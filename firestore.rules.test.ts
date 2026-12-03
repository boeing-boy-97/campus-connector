/**
 * Security Rules Verification Suite (Phase 0 — Payload-First Security TDD)
 * Run with @firebase/rules-unit-testing against Firestore Emulator.
 */
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, updateDoc, serverTimestamp } from 'firebase/firestore';

export async function runSecurityTests() {
  const testEnv = await initializeTestEnvironment({
    projectId: 'campus-connect-rules-test',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });

  try {
    const u1 = testEnv.authenticatedContext('u1', { email: 'u1@college.edu', email_verified: true });
    const u2 = testEnv.authenticatedContext('u2', { email: 'u2@college.edu', email_verified: true });
    const u3 = testEnv.authenticatedContext('u3', { email: 'u3@college.edu', email_verified: true });

    const db1 = u1.firestore();
    const db2 = u2.firestore();
    const db3 = u3.firestore();

    // Seed valid students via security-rules-disabled setup
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      await setDoc(doc(adminDb, 'students', 'u2'), {
        id: 'u2',
        college_id: 'college_edu',
        full_name: 'Student Two',
        branch: 'CS',
        year: 2,
        bio: 'Building campus tools',
        gender: 'prefer_not_to_say',
        interests: ['AI'],
        profile_photos: [],
        intent_flags: { friendship: true, study: true, dating: false, hackathon: false, project: false },
        verification_status: 'pending',
        is_active: true,
        is_profile_complete: true,
        created_at: new Date(),
        updated_at: new Date(),
      });
      await setDoc(doc(adminDb, 'students/u2/private/details'), {
        uid: 'u2',
        college_email: 'u2@college.edu',
        date_of_birth: '2004-01-01',
        consent_version: '1.0.0',
        consent_given_at: new Date(),
        updated_at: new Date(),
      });
      await setDoc(doc(adminDb, 'matches', 'match_1'), {
        student_a_id: 'u1',
        student_b_id: 'u2',
        college_id: 'college_edu',
        match_type: 'friendship',
        status: 'active',
        matched_at: new Date(),
        updated_at: new Date(),
      });
    });

    // 1. Shadow field injection
    await assertFails(
      setDoc(doc(db1, 'students', 'u1'), {
        id: 'u1',
        college_id: 'college_edu',
        full_name: 'Alex',
        branch: 'CS',
        year: 2,
        bio: 'Hello world!',
        gender: 'prefer_not_to_say',
        interests: [],
        profile_photos: [],
        intent_flags: { friendship: true },
        verification_status: 'pending',
        is_active: true,
        is_profile_complete: true,
        role: 'admin',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );

    // 2. State shortcutting (verification_status: 'approved')
    await assertFails(
      setDoc(doc(db1, 'students', 'u1'), {
        id: 'u1',
        college_id: 'college_edu',
        full_name: 'Alex',
        branch: 'CS',
        year: 2,
        bio: 'Hello world!',
        gender: 'prefer_not_to_say',
        interests: [],
        profile_photos: [],
        intent_flags: { friendship: true },
        verification_status: 'approved',
        is_active: true,
        is_profile_complete: true,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );

    // 3. Identity spoofing
    await assertFails(
      setDoc(doc(db1, 'students', 'u3'), {
        id: 'u3',
        college_id: 'college_edu',
        full_name: 'Spoof',
        branch: 'CS',
        year: 1,
        bio: 'Spoofing another user',
        gender: 'prefer_not_to_say',
        interests: [],
        profile_photos: [],
        intent_flags: { friendship: true },
        verification_status: 'pending',
        is_active: true,
        is_profile_complete: true,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );

    // Valid student create succeeds
    await assertSucceeds(
      setDoc(doc(db1, 'students', 'u1'), {
        id: 'u1',
        college_id: 'college_edu',
        full_name: 'Alex',
        branch: 'CS',
        year: 2,
        bio: 'Hello world!',
        gender: 'prefer_not_to_say',
        interests: ['Coding'],
        profile_photos: [],
        intent_flags: { friendship: true, study: true, dating: false, hackathon: false, project: false },
        verification_status: 'pending',
        is_active: true,
        is_profile_complete: true,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );

    // 4. PII cross-user read
    await assertFails(getDoc(doc(db1, 'students/u2/private/details')));

    // 5. Verification escalation on update
    await assertFails(
      updateDoc(doc(db1, 'students', 'u1'), {
        verification_status: 'approved',
        updated_at: serverTimestamp(),
      })
    );

    // 6. Timestamp forgery
    await assertFails(
      setDoc(doc(db1, 'connect_requests', 'req_bad_ts'), {
        from_id: 'u1',
        to_id: 'u2',
        college_id: 'college_edu',
        match_type: 'friendship',
        status: 'pending',
        created_at: new Date('2020-01-01T00:00:00Z'),
        updated_at: serverTimestamp(),
      })
    );

    // 7. Self-connect request
    await assertFails(
      setDoc(doc(db1, 'connect_requests', 'req_self'), {
        from_id: 'u1',
        to_id: 'u1',
        college_id: 'college_edu',
        match_type: 'friendship',
        status: 'pending',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );

    // 8. Orphan connect request
    await assertFails(
      setDoc(doc(db1, 'connect_requests', 'req_orphan'), {
        from_id: 'u1',
        to_id: 'nonexistent_uid',
        college_id: 'college_edu',
        match_type: 'friendship',
        status: 'pending',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );

    // 9. Terminal state mutation on connect_request
    await assertSucceeds(
      setDoc(doc(db1, 'connect_requests', 'req_valid'), {
        from_id: 'u1',
        to_id: 'u2',
        college_id: 'college_edu',
        match_type: 'friendship',
        status: 'pending',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(db2, 'connect_requests', 'req_valid'), {
        status: 'accepted',
        updated_at: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(db2, 'connect_requests', 'req_valid'), {
        status: 'pending',
        updated_at: serverTimestamp(),
      })
    );

    // 10. Oversized message
    await assertFails(
      setDoc(doc(db1, 'messages', 'msg_big'), {
        match_id: 'match_1',
        sender_id: 'u1',
        participants: ['u1', 'u2'],
        text: 'a'.repeat(2005),
        is_deleted: false,
        sent_at: serverTimestamp(),
      })
    );

    // 11. Message spoofing in unowned match
    await assertFails(
      setDoc(doc(db3, 'messages', 'msg_unowned'), {
        match_id: 'match_1',
        sender_id: 'u3',
        participants: ['u1', 'u2'],
        text: 'Intruder',
        is_deleted: false,
        sent_at: serverTimestamp(),
      })
    );

    // 12. Path ID poisoning
    await assertFails(
      setDoc(doc(db1, 'connect_requests', 'bad$id!!with*invalid'), {
        from_id: 'u1',
        to_id: 'u2',
        college_id: 'college_edu',
        match_type: 'friendship',
        status: 'pending',
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      })
    );
  } finally {
    await testEnv.cleanup();
  }
}
