/**
 * Unit regression tests for student matching compatibility scoring,
 * deterministic peer ranking, 18+ age validation, and document ID sanitization.
 *
 * Run: npm --prefix apps/student run test:algorithm
 */

import assert from 'node:assert/strict';
import { checkAgeAtLeast, sanitizeCollegeId, sanitizeDocId } from '../../src/utils/campus.ts';
import { rankPeers, scorePeerCompatibility } from '../../src/utils/matchingAlgorithm.ts';

// 1. Age validation (18+ enforcement matching backend BUSINESS_RULES.MIN_AGE)
const refDate = new Date(Date.UTC(2026, 5, 15)); // 2026-06-15

assert.equal(checkAgeAtLeast('2008-06-15', 18, refDate).valid, true, 'Exact 18th birthday should be valid');
assert.equal(checkAgeAtLeast('2008-06-16', 18, refDate).valid, false, 'One day before 18th birthday should be rejected');
assert.equal(checkAgeAtLeast('2010-01-01', 18, refDate).valid, false, 'Under-18 should be rejected');
assert.equal(checkAgeAtLeast('1900-01-01', 18, refDate).valid, false, 'Age > 100 should be rejected');
assert.equal(checkAgeAtLeast('2004-02-31', 18, refDate).valid, false, 'Invalid calendar date Feb 31 should be rejected');
assert.equal(checkAgeAtLeast('not-a-date', 18, refDate).valid, false, 'Malformed date string should be rejected');
assert.equal(checkAgeAtLeast('2004-02-29', 18, refDate).valid, true, 'Leap day 2004-02-29 should be valid');

// 2. Sanitization helpers (match Firestore rules isValidId ^[a-zA-Z0-9_-]{1,128}$)
assert.equal(sanitizeCollegeId('alex@mit.edu'), 'mit_edu');
assert.equal(sanitizeCollegeId(undefined), 'campus_default');
const longId = sanitizeDocId(`match_${'a'.repeat(80)}_${'b'.repeat(80)}_${Date.now()}`);
assert.ok(longId.length >= 1 && longId.length <= 128, 'Sanitized doc ID must stay <= 128 chars');
assert.match(longId, /^[a-zA-Z0-9_-]+$/, 'Sanitized doc ID must satisfy Firestore rule regex');
assert.match(sanitizeDocId('user.name+tag@domain!'), /^[a-zA-Z0-9_-]+$/);

// 3. Compatibility scoring
const me = {
  id: 'me_1',
  full_name: 'Aarav Patel',
  branch: 'Computer Science',
  year: 2,
  college_id: 'mit_edu',
  interests: ['AI', 'Hackathons', 'Photography'],
  intent_flags: { study: true, hackathon: true, friendship: true },
};

const strongPeer = {
  id: 'peer_strong',
  full_name: 'Diya Verma',
  branch: 'computer science ',
  year: 2,
  college_id: 'mit_edu',
  verification_status: 'approved',
  interests: [' ai ', 'hackathons', 'AI', 'Chess'],
  intent_flags: { study: true, hackathon: true },
};

const mediumPeer = {
  id: 'peer_medium',
  full_name: 'Rohan Nair',
  branch: 'Computer Science',
  year: 3,
  college_id: 'mit_edu',
  verification_status: 'pending',
  interests: ['Photography'],
  intent_flags: { friendship: true },
};

const weakPeer = {
  id: 'peer_weak',
  full_name: 'Kabir Sen',
  branch: 'Mechanical',
  year: 4,
  college_id: 'other_edu',
  verification_status: 'pending',
  interests: ['Robotics'],
  intent_flags: { dating: true },
};

const strongCompat = scorePeerCompatibility(me, strongPeer);
assert.equal(strongCompat.sharedInterests.length, 2, 'Should dedupe case-insensitive interests');
assert.equal(strongCompat.sameBranch, true, 'Should match branch case-insensitively with trim');
assert.equal(strongCompat.yearDelta, 0);
// 30 (2 interests) + 20 (2 intents) + 15 (same branch) + 10 (same year) + 10 (verified + same college) = 85
assert.equal(strongCompat.score, 85);
assert.ok(strongCompat.highlights.includes('2 shared interests'));
assert.ok(strongCompat.highlights.includes('Same branch'));

const weakCompat = scorePeerCompatibility(me, weakPeer);
assert.equal(weakCompat.score, 0);
assert.equal(weakCompat.highlights.length, 0);

// 4. Deterministic ranking + verified tie-break
const tiedPending = {
  id: 'tie_pending',
  full_name: 'Aaron Alpha',
  branch: 'Electrical',
  year: 4,
  college_id: 'other_edu',
  verification_status: 'pending',
  interests: ['AI'], // 15 pts
};

const tiedVerified = {
  id: 'tie_verified',
  full_name: 'Zara Zeta',
  branch: 'Electrical',
  year: 4,
  college_id: 'other_edu',
  verification_status: 'approved',
  interests: [], // 5 pts verified
};

const ranked = rankPeers(me, [weakPeer, mediumPeer, tiedVerified, strongPeer, tiedPending]);
assert.deepEqual(
  ranked.map((p) => p.id),
  ['peer_strong', 'peer_medium', 'tie_pending', 'tie_verified', 'peer_weak'],
  'Peers should rank strictly from highest compatibility score to lowest'
);

// Exact score tie breaks by verified status before name
const exactTieA = {
  id: 'tie_a',
  full_name: 'Alice',
  verification_status: 'pending',
  interests: ['AI'], // 15 pts
  created_at: { toMillis: () => 2000 },
};
const exactTieB = {
  id: 'tie_b',
  full_name: 'Bob',
  verification_status: 'approved',
  // 0 interests, +5 verified, +10 yearDelta=0 -> 15 pts
  year: 2,
  created_at: { toMillis: () => 1000 },
};

const tieRanked = rankPeers(me, [exactTieA, exactTieB]);
assert.deepEqual(
  tieRanked.map((p) => p.id),
  ['tie_b', 'tie_a'],
  'Equal compatibility score should break ties by approved verification first'
);

console.log('All matching algorithm, age gate, and ID sanitization checks OK');
