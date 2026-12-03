# Campus Connect — Security Specification

## 1. Data Invariants

1. **Identity & Authentication**: All client reads and writes require Firebase Authentication (`request.auth != null`), and all write operations require a verified email (`request.auth.token.email_verified == true`).
2. **No Self-Assigned Roles**: Users cannot set `role`, `isAdmin`, or `verification_status: 'approved'` on creation or update. Admin privileges are verified exclusively via `admins/{uid}` document existence or the bootstrapped verified admin email.
3. **PII Isolation**: Sensitive fields (`college_email`, `date_of_birth`, `consent_version`, `consent_given_at`) are isolated in `students/{studentId}/private/{docId}` and readable only by the owning student or an admin.
4. **Immutable Ownership & Timestamps**: `id`, `uid`, `from_id`, `sender_id`, `created_at`, `matched_at`, and `sent_at` cannot be altered after creation. Creation timestamps must equal `request.time` and update timestamps must equal `request.time`.
5. **Strict Schema Enforcement**: Every document create and update validates required keys, allowlisted keys (`hasOnly`), field types, string length bounds, ID regex (`^[a-zA-Z0-9_\-]+$`, max 128 chars), and bounded array sizes.
6. **Terminal State Locking**: Once a `connect_request` transitions from `pending` to `accepted`/`declined`, or a `match` transitions to `unmatched`, non-admin clients cannot mutate its status again.
7. **Participant Isolation in Queries**: `list` queries on `connect_requests`, `matches`, `messages`, `notifications`, `reports`, and `blocks` require `resource.data` ownership/participation checks without performing `get()`/`exists()` inside `allow list`.

## 2. The "Dirty Dozen" Payloads

1. **Shadow Field Injection on Student Create**:
   `{ "id": "u1", "college_id": "mit", "full_name": "Alex", "branch": "CS", "year": 2, "bio": "Hello world", "verification_status": "pending", "is_active": true, "is_profile_complete": true, "role": "admin", "created_at": "SERVER_TIME", "updated_at": "SERVER_TIME" }` -> **Expected: PERMISSION_DENIED** (ghost key `role` rejected by `hasOnly`).
2. **State Shortcutting on Student Create**:
   `{ "id": "u1", "college_id": "mit", "full_name": "Alex", "branch": "CS", "year": 2, "bio": "Hello world", "verification_status": "approved", "is_active": true, "is_profile_complete": true, "created_at": "SERVER_TIME", "updated_at": "SERVER_TIME" }` -> **Expected: PERMISSION_DENIED** (`verification_status` must be `'pending'`).
3. **Identity Spoofing on Student Create**:
   Authenticated as `u1`, attempting to write `students/u2` with `"id": "u2"` -> **Expected: PERMISSION_DENIED** (`isOwner(studentId)` fails).
4. **PII Cross-User Read on Private Subcollection**:
   Authenticated as `u1`, reading `students/u2/private/details` -> **Expected: PERMISSION_DENIED** (`isOwner` fails).
5. **Verification Escalation on Student Update**:
   Authenticated as `u1`, updating `students/u1` with `{ "verification_status": "approved", "updated_at": "SERVER_TIME" }` -> **Expected: PERMISSION_DENIED** (`affectedKeys().hasOnly(...)` excludes `verification_status`).
6. **Timestamp Forgery on Create**:
   Authenticated as `u1`, creating `students/u1` with `"created_at": "2020-01-01T00:00:00Z"` instead of `request.time` -> **Expected: PERMISSION_DENIED** (`created_at == request.time` fails).
7. **Self-Connect Request**:
   Authenticated as `u1`, creating `connect_requests/r1` with `"from_id": "u1", "to_id": "u1"` -> **Expected: PERMISSION_DENIED** (`from_id != to_id` fails).
8. **Orphan Connect Request to Non-Existent Student**:
   Authenticated as `u1`, creating `connect_requests/r2` with `"to_id": "nonexistent_uid"` -> **Expected: PERMISSION_DENIED** (`exists(.../students/nonexistent_uid)` fails).
9. **Terminal State Mutation on Connect Request**:
   Authenticated as `u2` (`to_id`), updating an already `accepted` request back to `pending` -> **Expected: PERMISSION_DENIED** (`existing().status == 'pending'` fails).
10. **Oversized String / Resource Poisoning on Message**:
    Authenticated as `u1`, creating `messages/m1` with `text` of 5,000 characters -> **Expected: PERMISSION_DENIED** (`text.size() <= 2000` fails).
11. **Message Spoofing in Unowned Match**:
    Authenticated as `u3` (not in `match_1`), creating `messages/m2` with `"match_id": "match_1", "sender_id": "u3"` -> **Expected: PERMISSION_DENIED** (parent match participant check fails).
12. **Path ID Poisoning**:
    Authenticated as `u1`, creating `connect_requests/bad$id!!with*invalid` -> **Expected: PERMISSION_DENIED** (`isValidId(requestId)` regex check fails).
