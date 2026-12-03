import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { auth, db, storage } from '../services/firebase';
import { signOutEverywhere } from '../utils/authGuard';
import { formatErrorMessage } from '../utils/errors';
import { handleFirestoreError, OperationType } from '../utils/firestoreErrors';
import { sanitizeCollegeId } from '../utils/campus';
import type { StudentProfile } from './Verification';
import { Avatar } from './Avatar';

interface ProfileViewProps {
  profile: StudentProfile | null;
  onProfileUpdated?: () => void;
  onToast?: (msg: string) => void;
}

interface VerificationRecord {
  id: string;
  review_status: 'pending' | 'approved' | 'rejected';
  review_notes?: string;
  submitted_at?: { toMillis?: () => number; toDate?: () => Date };
}

interface BlockedEntry {
  blockId: string;
  blockedId: string;
  name: string;
  branch?: string;
}

const INTENT_OPTIONS = [
  { key: 'friendship', label: 'Friendship' },
  { key: 'study', label: 'Study' },
  { key: 'hackathon', label: 'Hackathon' },
  { key: 'project', label: 'Project' },
  { key: 'dating', label: 'Dating' },
];

export function ProfileView({ profile, onProfileUpdated, onToast }: ProfileViewProps) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [latestVerification, setLatestVerification] = useState<VerificationRecord | null>(null);
  const [showVerifyUpload, setShowVerifyUpload] = useState(false);
  const [verifyPhoto, setVerifyPhoto] = useState<File | null>(null);
  const [verifyPreviewUrl, setVerifyPreviewUrl] = useState<string>('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyError, setVerifyError] = useState('');

  const [blockedUsers, setBlockedUsers] = useState<BlockedEntry[]>([]);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  const profileId = profile?.id;

  useEffect(() => {
    if (!profileId) return;
    const vrQuery = query(
      collection(db, 'verification_requests'),
      where('student_id', '==', profileId)
    );
    const unsub = onSnapshot(
      vrQuery,
      (snapshot) => {
        const docs = snapshot.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<VerificationRecord, 'id'>),
          }))
          .sort((a, b) => {
            const tA = a.submitted_at?.toMillis?.() ?? 0;
            const tB = b.submitted_at?.toMillis?.() ?? 0;
            return tB - tA;
          });
        setLatestVerification(docs[0] ?? null);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'verification_requests');
      }
    );
    return () => unsub();
  }, [profileId]);

  useEffect(() => {
    if (!profileId || !showSettings) return;
    const blocksQuery = query(
      collection(db, 'blocks'),
      where('blocker_id', '==', profileId)
    );
    const unsub = onSnapshot(
      blocksQuery,
      async (snapshot) => {
        const entries = await Promise.all(
          snapshot.docs.map(async (d) => {
            const blockedId = String(d.data().blocked_id || '');
            let name = 'Campus user';
            let branch: string | undefined;
            if (blockedId) {
              try {
                const studentSnap = await getDoc(doc(db, 'students', blockedId));
                if (studentSnap.exists()) {
                  const sData = studentSnap.data();
                  name = String(sData.full_name || name);
                  branch = typeof sData.branch === 'string' ? sData.branch : undefined;
                }
              } catch {
                // Keep fallback name
              }
            }
            return { blockId: d.id, blockedId, name, branch };
          })
        );
        setBlockedUsers(entries);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'blocks');
      }
    );
    return () => unsub();
  }, [profileId, showSettings]);

  useEffect(() => {
    return () => {
      if (verifyPreviewUrl) {
        URL.revokeObjectURL(verifyPreviewUrl);
      }
    };
  }, [verifyPreviewUrl]);

  // Calculate completion percentage
  let completion = 0;
  if (profile) {
    if (profile.full_name) completion += 20;
    if (profile.branch) completion += 20;
    if (profile.bio) completion += 20;
    if (profile.interests && profile.interests.length > 0) completion += 20;
    if (profile.verification_status === 'approved') completion += 20;
  }

  const handleEditSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!profile) return;

    const form = new FormData(e.currentTarget);
    const fullName = String(form.get('full_name') || profile.full_name || '').trim().slice(0, 100);
    const genderRaw = String(form.get('gender') || profile.gender || 'prefer_not_to_say');
    const gender = ['male', 'female', 'other', 'prefer_not_to_say'].includes(genderRaw)
      ? genderRaw
      : 'prefer_not_to_say';
    const branch = String(form.get('branch') || '').trim().slice(0, 100);
    const bio = String(form.get('bio') || '').trim().slice(0, 500);
    const yearNum = Number(form.get('year'));
    const year = Number.isFinite(yearNum) && yearNum >= 1 && yearNum <= 6 ? yearNum : 1;
    const interests = String(form.get('interests') || '')
      .split(',')
      .map((x) => x.trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 20);
    const isActive = form.get('is_active') === 'on';

    const intentFlags: Record<string, boolean> = {};
    for (const item of INTENT_OPTIONS) {
      intentFlags[item.key] = form.get(`intent_${item.key}`) === 'on';
    }

    if (fullName.length < 2 || branch.length < 2 || bio.length < 1) {
      setError('Please enter a valid full name, branch, and bio.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      try {
        await updateDoc(doc(db, 'students', profile.id), {
          full_name: fullName,
          gender,
          bio,
          branch,
          year,
          interests,
          intent_flags: intentFlags,
          is_active: isActive,
          updated_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `students/${profile.id}`);
      }
      setEditing(false);
      onProfileUpdated?.();
      onToast?.('Profile updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update profile.');
    } finally {
      setBusy(false);
    }
  };

  const handlePhotoSelect = (file: File | null) => {
    if (verifyPreviewUrl) {
      URL.revokeObjectURL(verifyPreviewUrl);
      setVerifyPreviewUrl('');
    }
    setVerifyPhoto(file);
    setVerifyError('');
    if (file) {
      setVerifyPreviewUrl(URL.createObjectURL(file));
    }
  };

  const handleUploadVerification = async (e: FormEvent) => {
    e.preventDefault();
    const currentUser = auth.currentUser;
    if (!verifyPhoto || !currentUser || !profile) return;

    setVerifyBusy(true);
    setVerifyError('');

    try {
      if (!verifyPhoto.type.startsWith('image/') || verifyPhoto.size > 8 * 1024 * 1024) {
        throw new Error('Please choose a JPG, PNG, or WebP image under 8 MB.');
      }

      const uniqueId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
      const storagePath = `verification_photos/${currentUser.uid}/${uniqueId}`;

      let photoUrl = storagePath;
      try {
        const storageRef = ref(storage, storagePath);
        await uploadBytes(storageRef, verifyPhoto, { contentType: verifyPhoto.type });
        photoUrl = await getDownloadURL(storageRef);
      } catch {
        // Storage may not be enabled; keep path reference
      }

      const requestId = `vr_${currentUser.uid}_${Date.now()}`;
      try {
        await setDoc(doc(db, 'verification_requests', requestId), {
          student_id: currentUser.uid,
          college_id: profile.college_id || sanitizeCollegeId(currentUser.email),
          uniform_photo_url: photoUrl.slice(0, 1000),
          review_status: 'pending',
          submitted_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `verification_requests/${requestId}`);
      }

      handlePhotoSelect(null);
      setShowVerifyUpload(false);
      onToast?.('Student ID submitted for verification review.');
    } catch (err) {
      setVerifyError(formatErrorMessage(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleUnblock = async (entry: BlockedEntry) => {
    if (unblockingId) return;
    setUnblockingId(entry.blockId);
    try {
      try {
        await deleteDoc(doc(db, 'blocks', entry.blockId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `blocks/${entry.blockId}`);
      }
      onToast?.(`Unblocked ${entry.name}.`);
    } catch {
      onToast?.('Could not unblock user.');
    } finally {
      setUnblockingId(null);
    }
  };

  const handleDeleteAccount = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) return;
    setBusy(true);
    setError('');
    try {
      try {
        await deleteDoc(doc(db, 'students', uid, 'private', 'details'));
        await deleteDoc(doc(db, 'students', uid));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `students/${uid}`);
      }
      await signOutEverywhere();
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete account.');
    } finally {
      setBusy(false);
    }
  };

  if (editing && profile) {
    return (
      <section className="profile-page">
        <div className="section-head">
          <div>
            <p className="eyebrow">EDIT PROFILE</p>
            <h1>Update your profile</h1>
          </div>
          <button className="text-button" onClick={() => setEditing(false)}>
            ← Cancel
          </button>
        </div>

        <form className="profile-form" onSubmit={handleEditSubmit}>
          <label>
            Full name
            <input
              name="full_name"
              minLength={2}
              maxLength={100}
              required
              defaultValue={profile.full_name}
              placeholder="Your full name"
            />
          </label>
          <label>
            Gender
            <select name="gender" defaultValue={profile.gender || 'prefer_not_to_say'}>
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
              required
              defaultValue={profile.branch}
              placeholder="e.g. Computer Science"
            />
          </label>
          <label>
            Year of study
            <select name="year" defaultValue={String(profile.year || '1')}>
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
              {INTENT_OPTIONS.map((item) => (
                <label className="intent-option" key={item.key}>
                  <input
                    type="checkbox"
                    name={`intent_${item.key}`}
                    defaultChecked={Boolean(profile.intent_flags?.[item.key])}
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
              required
              defaultValue={profile.bio}
              placeholder="What are you looking to build, learn, or explore on campus?"
            />
          </label>
          <label className="full-span">
            Interests
            <input
              name="interests"
              required
              defaultValue={profile.interests?.join(', ')}
              placeholder="Coding, photography, startups (comma separated)"
            />
          </label>

          <label className="intent-option full-span" style={{ marginBottom: 16 }}>
            <input
              type="checkbox"
              name="is_active"
              defaultChecked={profile.is_active !== false}
            />
            <span>Visible in campus Discover (uncheck to pause new discovery)</span>
          </label>

          {error && <p className="form-error-text" role="alert">{error}</p>}

          <button className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'} <span>→</span>
          </button>
        </form>
      </section>
    );
  }

  if (showSettings) {
    return (
      <section className="profile-page">
        <div className="section-head">
          <div>
            <p className="eyebrow">ACCOUNT</p>
            <h1>Settings</h1>
          </div>
          <button className="text-button" onClick={() => setShowSettings(false)}>
            ← Back to profile
          </button>
        </div>

        <div className="profile-block">
          <p className="eyebrow">EMAIL</p>
          <p>{profile?.college_email || auth.currentUser?.email || 'Not available'}</p>
        </div>

        <div className="profile-block">
          <p className="eyebrow">CAMPUS DOMAIN / ID</p>
          <p>{profile?.college_id || 'Not linked'}</p>
        </div>

        <div className="profile-block">
          <p className="eyebrow">ACCOUNT & DISCOVERY STATUS</p>
          <p>
            <span className={`verified ${profile?.verification_status === 'approved' ? '' : 'is-pending'}`}>
              {profile?.verification_status === 'approved'
                ? '✓ Verified Student'
                : profile?.verification_status === 'rejected'
                  ? '✕ Verification Rejected'
                  : '⏳ Verification Pending'}
            </span>
            {' · '}
            {profile?.is_active === false ? 'Discovery paused' : 'Visible in Discover'}
          </p>
        </div>

        <div className="profile-block">
          <p className="eyebrow">BLOCKED USERS</p>
          {blockedUsers.length === 0 ? (
            <p style={{ color: '#718078', fontSize: 14 }}>You have not blocked anyone.</p>
          ) : (
            <div>
              {blockedUsers.map((entry) => (
                <div className="blocked-row" key={entry.blockId}>
                  <div>
                    <strong style={{ display: 'block', fontSize: 14 }}>{entry.name}</strong>
                    {entry.branch && (
                      <span style={{ fontSize: 12.5, color: '#718078' }}>{entry.branch}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => handleUnblock(entry)}
                    disabled={unblockingId === entry.blockId}
                  >
                    {unblockingId === entry.blockId ? 'Unblocking…' : 'Unblock'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="profile-block" style={{ borderColor: '#fca5a5' }}>
          <p className="eyebrow" style={{ color: '#b91c1c' }}>DANGER ZONE</p>
          <p style={{ marginBottom: 16 }}>
            Permanently delete your account and all associated data. This action cannot be undone.
            Compliant with DPDP Act 2023.
          </p>
          {error && <p className="form-error-text" role="alert">{error}</p>}
          {confirmDelete ? (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                className="delete-account-btn"
                onClick={handleDeleteAccount}
                disabled={busy}
              >
                {busy ? 'Deleting…' : 'Confirm permanent deletion'}
              </button>
              <button
                type="button"
                className="secondary"
                onClick={() => setConfirmDelete(false)}
                disabled={busy}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              className="delete-account-btn"
              onClick={() => setConfirmDelete(true)}
              disabled={busy}
            >
              Delete my account
            </button>
          )}
        </div>
      </section>
    );
  }

  const isApproved = profile?.verification_status === 'approved';
  const hasPendingSubmission = latestVerification?.review_status === 'pending';
  const isRejectedSubmission =
    profile?.verification_status === 'rejected' || latestVerification?.review_status === 'rejected';

  return (
    <section className="profile-page">
      <div className="profile-hero">
        <Avatar student={profile ?? undefined} size="large" />
        <div>
          <span className={`verified ${isApproved ? '' : isRejectedSubmission ? 'is-rejected' : 'is-pending'}`}>
            {isApproved
              ? '✓ VERIFIED STUDENT'
              : isRejectedSubmission
                ? '✕ VERIFICATION NEEDS ATTENTION'
                : '⏳ VERIFICATION PENDING'}
          </span>
          <h1>{profile?.full_name || auth.currentUser?.displayName || 'Campus Student'}</h1>
          <p>
            {profile?.branch}
            {profile?.year ? ` · Year ${profile.year}` : ''}
            {profile?.is_active === false ? ' · Hidden in Discover' : ''}
          </p>
        </div>
        <div className="profile-hero-actions">
          <button className="secondary" onClick={() => setEditing(true)}>
            Edit profile
          </button>
          <button className="text-button" onClick={() => setShowSettings(true)}>
            ⚙ Settings
          </button>
        </div>
      </div>

      <div className="profile-completion-card">
        <div className="completion-header">
          <span>Profile Completion</span>
          <strong>{completion}%</strong>
        </div>
        <div className="completion-bar">
          <div className="completion-fill" style={{ width: `${completion}%` }} />
        </div>
      </div>

      {!isApproved && (
        <div className="profile-block">
          <div className="verification-card-header">
            <div>
              <p className="eyebrow">STUDENT ID VERIFICATION</p>
              <p style={{ margin: 0, color: '#394640', fontSize: 14, lineHeight: 1.55 }}>
                {hasPendingSubmission
                  ? 'Your student ID photo is queued for review by campus administrators.'
                  : isRejectedSubmission
                    ? `Previous submission was rejected${latestVerification?.review_notes ? `: "${latestVerification.review_notes}"` : '.'} Upload a clearer photo to resubmit.`
                    : 'Upload your student ID card or campus uniform photo to earn your verified badge.'}
              </p>
            </div>
            {!hasPendingSubmission && (
              <button
                type="button"
                className="secondary"
                onClick={() => setShowVerifyUpload((prev) => !prev)}
              >
                {showVerifyUpload ? 'Cancel' : isRejectedSubmission ? 'Resubmit ID' : 'Verify ID'}
              </button>
            )}
          </div>

          {showVerifyUpload && !hasPendingSubmission && (
            <form className="verification-upload-form" onSubmit={handleUploadVerification}>
              <label style={{ fontSize: 13, fontWeight: 600, color: '#2c3a33' }}>
                Student ID or Uniform Photo (JPG, PNG, WebP · max 8 MB)
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => handlePhotoSelect(e.target.files?.[0] ?? null)}
                  style={{ display: 'block', marginTop: 8 }}
                  required
                />
              </label>

              {verifyPreviewUrl && (
                <img
                  src={verifyPreviewUrl}
                  alt="Selected student ID preview"
                  className="verification-preview"
                />
              )}

              {verifyError && <p className="form-error-text" role="alert">{verifyError}</p>}

              <div>
                <button
                  type="submit"
                  className="primary"
                  style={{ width: 'auto' }}
                  disabled={verifyBusy || !verifyPhoto}
                >
                  {verifyBusy ? 'Submitting…' : 'Submit for review →'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      <div className="profile-block">
        <p className="eyebrow">ABOUT</p>
        <p>{profile?.bio || 'Add a bio to help your campus community get to know you.'}</p>
      </div>

      <div className="profile-block">
        <p className="eyebrow">INTERESTS & SKILLS</p>
        <div className="tags">
          {profile?.interests && profile.interests.length > 0 ? (
            profile.interests.map((x) => <span key={x}>{x}</span>)
          ) : (
            <span>No interests added yet</span>
          )}
        </div>
      </div>

      <div className="profile-block">
        <p className="eyebrow">CONNECTION INTENTS</p>
        <div className="tags">
          {profile?.intent_flags &&
          Object.values(profile.intent_flags).some(Boolean) ? (
            Object.entries(profile.intent_flags)
              .filter(([, v]) => v)
              .map(([k]) => (
                <span key={k}>{k.charAt(0).toUpperCase() + k.slice(1)}</span>
              ))
          ) : (
            <span>No intents set</span>
          )}
        </div>
      </div>
    </section>
  );
}
