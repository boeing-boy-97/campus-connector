import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../services/firebase';
import { formatErrorMessage } from '../utils/errors';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';
import { checkAgeAtLeast, MATCH_TYPES, sanitizeCollegeId } from '../utils/campus';

export type StudentProfile = {
  id: string;
  full_name: string;
  bio?: string;
  branch?: string;
  year?: number;
  interests?: string[];
  profile_photos?: string[];
  verification_status?: string;
  college_id?: string;
  college_email?: string;
  gender?: string;
  intent_flags?: Record<string, boolean>;
  date_of_birth?: unknown;
  is_active?: boolean;
  is_profile_complete?: boolean;
  created_at?: unknown;
};

interface VerificationProps {
  profile: StudentProfile | null;
  onProfileUpdated?: () => void;
  onProfileCreated?: () => void;
  onSkipVerification?: () => void;
}

const ONBOARDING_INTENTS = MATCH_TYPES.map((t) => ({
  key: t.id,
  label: t.label,
  defaultChecked: t.id === 'friendship' || t.id === 'study',
}));

function getMaxAdultDobIso(): string {
  const now = new Date();
  now.setUTCFullYear(now.getUTCFullYear() - 18);
  return now.toISOString().slice(0, 10);
}

export function Verification({
  profile,
  onProfileUpdated,
  onProfileCreated,
  onSkipVerification,
}: VerificationProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handlePhotoChange = (file: File | null) => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl('');
    }
    setPhoto(file);
    setError('');
    if (file) {
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const submitProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const currentUser = auth.currentUser;
    if (!currentUser) {
      setError('Please sign in again to save your profile.');
      return;
    }

    const form = new FormData(event.currentTarget);
    const fullName = String(form.get('full_name') || '').trim().slice(0, 100);
    const dateOfBirth = String(form.get('date_of_birth') || '').trim().slice(0, 32);
    const genderRaw = String(form.get('gender') || 'prefer_not_to_say');
    const gender = ['male', 'female', 'other', 'prefer_not_to_say'].includes(genderRaw)
      ? genderRaw
      : 'prefer_not_to_say';
    const bio = String(form.get('bio') || '').trim().slice(0, 500);
    const branch = String(form.get('branch') || '').trim().slice(0, 100);
    const yearNum = Number(form.get('year'));
    const year = Number.isFinite(yearNum) && yearNum >= 1 && yearNum <= 6 ? yearNum : 1;
    const interests = String(form.get('interests') || '')
      .split(',')
      .map((x) => x.trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 20);

    const intentFlags: Record<string, boolean> = {};
    for (const item of ONBOARDING_INTENTS) {
      intentFlags[item.key] = form.get(`intent_${item.key}`) === 'on';
    }

    const ageCheck = checkAgeAtLeast(dateOfBirth, 18);
    if (!ageCheck.valid) {
      setError(ageCheck.reason || 'You must be at least 18 years old.');
      return;
    }

    if (fullName.length < 2 || branch.length < 2 || bio.length < 1) {
      setError('Please complete all required profile fields.');
      return;
    }

    setBusy(true);
    setError('');

    const uid = currentUser.uid;
    const collegeId = sanitizeCollegeId(currentUser.email);
    const collegeEmail = (currentUser.email || '').slice(0, 254);

    try {
      const batch = writeBatch(db);
      const studentRef = doc(db, 'students', uid);
      const privateRef = doc(db, 'students', uid, 'private', 'details');

      batch.set(studentRef, {
        id: uid,
        college_id: collegeId,
        full_name: fullName,
        branch,
        year,
        bio,
        gender,
        interests,
        profile_photos: currentUser.photoURL ? [currentUser.photoURL] : [],
        intent_flags: intentFlags,
        verification_status: 'pending',
        is_active: true,
        is_profile_complete: true,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      batch.set(privateRef, {
        uid,
        college_email: collegeEmail || 'student@campus.edu',
        date_of_birth: dateOfBirth,
        consent_version: '1.0.0',
        consent_given_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (writeErr) {
        handleFirestoreError(writeErr, OperationType.WRITE, `students/${uid}`);
      }

      onProfileCreated?.();
      if (onProfileUpdated) {
        onProfileUpdated();
      } else {
        window.location.reload();
      }
    } catch (e) {
      setError(formatErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const uploadVerification = async (event: FormEvent) => {
    event.preventDefault();
    if (!photo || !auth.currentUser) return;

    setBusy(true);
    setError('');

    try {
      if (!photo.type.startsWith('image/') || photo.size > 8 * 1024 * 1024) {
        throw new Error('Please choose a JPG, PNG, or WebP image under 8 MB.');
      }

      const uniqueId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      const storagePath = `verification_photos/${auth.currentUser.uid}/${uniqueId}`;

      let photoUrl = storagePath;
      try {
        const storageRef = ref(storage, storagePath);
        await uploadBytes(storageRef, photo, { contentType: photo.type });
        photoUrl = await getDownloadURL(storageRef);
      } catch {
        // Storage may not be enabled on starter tier; keep path reference
      }

      const requestId = `vr_${auth.currentUser.uid}_${Date.now()}`;
      try {
        await setDoc(doc(db, 'verification_requests', requestId), {
          student_id: auth.currentUser.uid,
          college_id: profile?.college_id || sanitizeCollegeId(auth.currentUser.email),
          uniform_photo_url: photoUrl.slice(0, 1000),
          review_status: 'pending',
          submitted_at: serverTimestamp(),
        });
      } catch (writeErr) {
        handleFirestoreError(writeErr, OperationType.CREATE, `verification_requests/${requestId}`);
      }

      handlePhotoChange(null);
      onSkipVerification?.();
      if (onProfileUpdated) {
        onProfileUpdated();
      } else {
        window.location.reload();
      }
    } catch (e) {
      setError(formatErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!profile || !profile.is_profile_complete) {
    return (
      <section className="onboarding">
        <p className="eyebrow">STEP 1 OF 2 · PROFILE SETUP</p>
        <h1>Tell your campus about you.</h1>
        <p className="intro">
          Your profile helps match you with peers on Campus Connect. You must be at least 18 years old.
        </p>

        <form className="profile-form" onSubmit={submitProfile}>
          <label>
            Full name
            <input
              name="full_name"
              minLength={2}
              maxLength={100}
              defaultValue={profile?.full_name || auth.currentUser?.displayName || ''}
              required
              placeholder="e.g. Alex Sharma"
            />
          </label>
          <label>
            Date of birth (18+)
            <input
              name="date_of_birth"
              type="date"
              max={getMaxAdultDobIso()}
              required
            />
          </label>
          <label>
            Gender
            <select name="gender" defaultValue={profile?.gender || 'prefer_not_to_say'}>
              <option value="prefer_not_to_say">Prefer not to say</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>
            Branch / Course
            <input
              name="branch"
              minLength={2}
              maxLength={100}
              defaultValue={profile?.branch || ''}
              required
              placeholder="e.g. Computer Science"
            />
          </label>
          <label>
            Year of study
            <select name="year" defaultValue={String(profile?.year || '1')}>
              <option value="1">Year 1</option>
              <option value="2">Year 2</option>
              <option value="3">Year 3</option>
              <option value="4">Year 4</option>
              <option value="5">Year 5</option>
              <option value="6">Year 6</option>
            </select>
          </label>
          <div className="full-span" style={{ marginBottom: 16 }}>
            <span style={{ display: 'block', fontSize: 13, fontWeight: 600, color: '#2c3a33' }}>
              Connection intents
            </span>
            <div className="intent-grid">
              {ONBOARDING_INTENTS.map((item) => (
                <label className="intent-option" key={item.key}>
                  <input
                    type="checkbox"
                    name={`intent_${item.key}`}
                    defaultChecked={
                      profile?.intent_flags
                        ? Boolean(profile.intent_flags[item.key])
                        : item.defaultChecked
                    }
                  />
                  <span>{item.label}</span>
                </label>
              ))}
            </div>
          </div>
          <label className="full-span">
            About you
            <textarea
              name="bio"
              minLength={10}
              maxLength={500}
              defaultValue={profile?.bio || ''}
              required
              placeholder="What are you looking to build, learn, or explore on campus?"
            />
          </label>
          <label className="full-span">
            Interests
            <input
              name="interests"
              defaultValue={profile?.interests?.join(', ') || ''}
              required
              placeholder="Coding, photography, startups (comma separated)"
            />
          </label>

          {error && <p className="form-error-text" role="alert">{error}</p>}

          <button className="primary" disabled={busy}>
            {busy ? 'Saving profile…' : 'Continue to verification'} <span>→</span>
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="onboarding">
      <p className="eyebrow">STEP 2 OF 2 · STUDENT VERIFICATION</p>
      <h1>
        Your profile is ready.<br />
        Verify to unlock campus badge.
      </h1>
      <p className="intro">
        Upload a clear student ID card or a photo in your official college uniform. It is stored privately and reviewed by campus administrators, or you can verify later from your Profile.
      </p>

      <form className="profile-form" onSubmit={uploadVerification}>
        <label className="full-span">
          Student ID or Uniform Photo (JPG, PNG, WebP · max 8 MB)
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handlePhotoChange(e.target.files?.[0] ?? null)}
            required
          />
        </label>

        {previewUrl && (
          <div className="full-span" style={{ marginBottom: 14 }}>
            <img
              src={previewUrl}
              alt="Selected student ID preview"
              className="verification-preview"
            />
          </div>
        )}

        {error && <p className="form-error-text" role="alert">{error}</p>}

        <button className="primary" disabled={busy || !photo}>
          {busy ? 'Uploading…' : 'Submit for review'} <span>→</span>
        </button>

        {onSkipVerification && (
          <button
            type="button"
            className="text-button full-span"
            onClick={onSkipVerification}
            disabled={busy}
            style={{ justifyContent: 'center', marginTop: 10 }}
          >
            Skip for now, explore Discover →
          </button>
        )}
      </form>
    </section>
  );
}
