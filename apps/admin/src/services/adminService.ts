import { auth, db } from './firebase';
import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

function formatDob(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') return raw;
  if (typeof (raw as Timestamp).toDate === 'function') {
    return (raw as Timestamp).toDate().toLocaleDateString('en-IN');
  }
  return null;
}

function sanitizeCollegeDocId(domain: string): string {
  const clean = domain
    .trim()
    .toLowerCase()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return clean || `college_${Date.now()}`;
}

// ── Dashboard Stats ────────────────────────────────────────────────────────────
export async function getDashboardStats() {
  const [totalStudents, pendingVerification, verifiedStudents, activeMatches, totalColleges, openReports] =
    await Promise.all([
      getCountFromServer(collection(db, 'students')),
      getCountFromServer(query(collection(db, 'students'), where('verification_status', '==', 'pending'))),
      getCountFromServer(query(collection(db, 'students'), where('verification_status', '==', 'approved'))),
      getCountFromServer(query(collection(db, 'matches'), where('status', '==', 'active'))),
      getCountFromServer(query(collection(db, 'colleges'), where('verified_status', '==', 'approved'))),
      getCountFromServer(query(collection(db, 'reports'), where('status', '==', 'pending'))),
    ]);

  const recentSnap = await getDocs(
    query(
      collection(db, 'verification_requests'),
      where('review_status', '==', 'pending'),
      orderBy('submitted_at', 'asc'),
      limit(5)
    )
  );

  const recent_verifications = await Promise.all(
    recentSnap.docs.map(async (d) => {
      const vr = d.data();
      const [studentSnap, privateSnap, collegeSnap] = await Promise.all([
        getDoc(doc(db, 'students', vr.student_id)).catch(() => null),
        getDoc(doc(db, 'students', vr.student_id, 'private', 'details')).catch(() => null),
        getDoc(doc(db, 'colleges', vr.college_id)).catch(() => null),
      ]);
      const student = studentSnap?.exists() ? studentSnap.data() : {};
      const priv = privateSnap?.exists() ? privateSnap.data() : {};
      const college = collegeSnap?.exists() ? collegeSnap.data() : {};
      return {
        id: d.id,
        ...vr,
        name: student.full_name || 'Student',
        email: priv.college_email || '',
        college_name: college.name || vr.college_id,
        profile_photo: Array.isArray(student.profile_photos) ? student.profile_photos[0] : '',
        submitted_at: (vr.submitted_at as Timestamp | undefined)?.toDate().toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
        }),
      };
    })
  );

  return {
    total_students: totalStudents.data().count,
    pending_verification: pendingVerification.data().count,
    verified_students: verifiedStudents.data().count,
    active_matches: activeMatches.data().count,
    total_colleges: totalColleges.data().count,
    open_reports: openReports.data().count,
    recent_verifications,
  };
}

// ── Pending Counts (for nav badges) ───────────────────────────────────────────
export async function getPendingCounts() {
  const [verification, reports] = await Promise.all([
    getCountFromServer(query(collection(db, 'verification_requests'), where('review_status', '==', 'pending'))),
    getCountFromServer(query(collection(db, 'reports'), where('status', '==', 'pending'))),
  ]);

  return {
    verification: verification.data().count,
    reports: reports.data().count,
  };
}

// ── Verification Queue ─────────────────────────────────────────────────────────
export async function getVerificationQueue() {
  const snap = await getDocs(
    query(
      collection(db, 'verification_requests'),
      where('review_status', '==', 'pending'),
      orderBy('submitted_at', 'asc'),
      limit(50)
    )
  );

  const items = await Promise.all(
    snap.docs.map(async (d) => {
      const vr = d.data();
      const [studentSnap, privateSnap, collegeSnap] = await Promise.all([
        getDoc(doc(db, 'students', vr.student_id)).catch(() => null),
        getDoc(doc(db, 'students', vr.student_id, 'private', 'details')).catch(() => null),
        getDoc(doc(db, 'colleges', vr.college_id)).catch(() => null),
      ]);

      const student = studentSnap?.exists() ? studentSnap.data() : {};
      const priv = privateSnap?.exists() ? privateSnap.data() : {};
      const college = collegeSnap?.exists() ? collegeSnap.data() : {};

      return {
        id: d.id,
        request_id: d.id,
        student_id: vr.student_id,
        uniform_photo_url: vr.uniform_photo_url,
        id_card_photo_url: vr.id_card_photo_url,
        name: student.full_name || 'Student',
        college_email: priv.college_email || '',
        college_name: college.name || vr.college_id,
        branch: student.branch,
        year: student.year,
        gender: student.gender,
        dob: formatDob(priv.date_of_birth ?? student.date_of_birth),
        intent_flags: student.intent_flags,
        profile_photos: student.profile_photos,
        profile_photo: Array.isArray(student.profile_photos) ? student.profile_photos[0] : '',
        submitted_at: (vr.submitted_at as Timestamp | undefined)?.toDate().toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }),
      };
    })
  );

  return items;
}

// ── Review Verification ────────────────────────────────────────────────────────
export async function reviewVerification(
  studentId: string,
  action: 'approve' | 'reject',
  reason?: string,
  requestId?: string
) {
  const adminUid = auth.currentUser?.uid || 'admin';
  const nextStatus = action === 'approve' ? 'approved' : 'rejected';

  let targetRequestId = requestId;
  if (!targetRequestId) {
    const reqSnap = await getDocs(
      query(
        collection(db, 'verification_requests'),
        where('student_id', '==', studentId),
        where('review_status', '==', 'pending'),
        limit(1)
      )
    );
    targetRequestId = reqSnap.docs[0]?.id;
  }

  const batch = writeBatch(db);
  if (targetRequestId) {
    batch.update(doc(db, 'verification_requests', targetRequestId), {
      review_status: nextStatus,
      review_notes: (reason || '').slice(0, 500),
      reviewed_by: adminUid,
      reviewed_at: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'students', studentId), {
    verification_status: nextStatus,
    updated_at: serverTimestamp(),
  });

  const notifId = `notif_${studentId}_${Date.now()}`;
  batch.set(doc(db, 'notifications', notifId), {
    user_id: studentId,
    type: action === 'approve' ? 'verification_approved' : 'verification_rejected',
    title: action === 'approve' ? 'Verification approved!' : 'Verification rejected',
    body:
      action === 'approve'
        ? 'Your student verification has been approved. Your campus badge is now active.'
        : `Your verification could not be approved: ${reason || 'Please upload a clearer photo.'}`.slice(0, 500),
    is_read: false,
    created_at: serverTimestamp(),
  });

  const logId = `log_${adminUid}_${Date.now()}`;
  batch.set(doc(db, 'audit_logs', logId), {
    admin_id: adminUid,
    action: action === 'approve' ? 'approve_verification' : 'reject_verification',
    target_id: studentId,
    target_collection: 'students',
    created_at: serverTimestamp(),
  });

  await batch.commit();
  return { success: true, status: nextStatus };
}

// ── Users ─────────────────────────────────────────────────────────────────────
export async function getUsers(statusFilter?: string) {
  let q = query(collection(db, 'students'), orderBy('created_at', 'desc'), limit(100));
  if (statusFilter) {
    q = query(
      collection(db, 'students'),
      where('verification_status', '==', statusFilter),
      orderBy('created_at', 'desc'),
      limit(100)
    );
  }

  const snap = await getDocs(q);
  return Promise.all(
    snap.docs.map(async (d) => {
      const data = d.data();
      let collegeEmail = '';
      try {
        const privSnap = await getDoc(doc(db, 'students', d.id, 'private', 'details'));
        if (privSnap.exists()) {
          collegeEmail = String(privSnap.data().college_email || '');
        }
      } catch {
        // Ignore missing private doc
      }
      return { id: d.id, ...data, college_email: collegeEmail };
    })
  );
}

// ── Colleges ──────────────────────────────────────────────────────────────────
export async function getColleges() {
  const snap = await getDocs(query(collection(db, 'colleges'), orderBy('created_at', 'desc')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function createCollege(data: Record<string, unknown>) {
  const adminUid = auth.currentUser?.uid || 'admin';
  const domain = String(data.domain || '').trim().toLowerCase().slice(0, 120);
  const collegeId = sanitizeCollegeDocId(domain);
  const batch = writeBatch(db);

  batch.set(doc(db, 'colleges', collegeId), {
    id: collegeId,
    name: String(data.name || '').trim().slice(0, 160),
    short_name: String(data.short_name || '').trim().slice(0, 32),
    domain,
    logo_url: String(data.logo_url || '').trim(),
    primary_color: String(data.primary_color || '#6C63FF').trim(),
    secondary_color: String(data.secondary_color || '#E91E63').trim(),
    city: String(data.city || '').trim(),
    state: String(data.state || '').trim(),
    verified_status: 'approved',
    student_count: 0,
    created_at: serverTimestamp(),
    approved_at: serverTimestamp(),
    approved_by: adminUid,
  });

  batch.set(doc(db, 'audit_logs', `log_${adminUid}_${Date.now()}`), {
    admin_id: adminUid,
    action: 'create_college',
    target_id: collegeId,
    target_collection: 'colleges',
    created_at: serverTimestamp(),
  });

  await batch.commit();
  return { id: collegeId };
}

export async function approveCollege(collegeId: string, action: 'approve' | 'reject') {
  const adminUid = auth.currentUser?.uid || 'admin';
  const batch = writeBatch(db);

  batch.update(doc(db, 'colleges', collegeId), {
    verified_status: action === 'approve' ? 'approved' : 'rejected',
    approved_at: serverTimestamp(),
    approved_by: adminUid,
  });

  batch.set(doc(db, 'audit_logs', `log_${adminUid}_${Date.now()}`), {
    admin_id: adminUid,
    action: action === 'approve' ? 'approve_college' : 'reject_college',
    target_id: collegeId,
    target_collection: 'colleges',
    created_at: serverTimestamp(),
  });

  await batch.commit();
  return { success: true };
}

// ── Reports ───────────────────────────────────────────────────────────────────
export async function getReports() {
  const snap = await getDocs(
    query(collection(db, 'reports'), where('status', '==', 'pending'), orderBy('created_at', 'asc'), limit(100))
  );
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

export async function updateReportStatus(reportId: string, status: string, actionNotes?: string) {
  const adminUid = auth.currentUser?.uid || 'admin';
  await updateDoc(doc(db, 'reports', reportId), {
    status,
    action_taken: (actionNotes || '').slice(0, 500),
    reviewed_by: adminUid,
    updated_at: serverTimestamp(),
  });
}
