import { MATCH_TYPES, type MatchType } from './campus.ts';

export interface PeerCandidate {
  id: string;
  full_name: string;
  bio?: string;
  branch?: string;
  year?: number;
  interests?: string[];
  verification_status?: string;
  college_id?: string;
  intent_flags?: Record<string, boolean>;
  created_at?: unknown;
}

export interface PeerCompatibility {
  score: number;
  sharedInterests: string[];
  sharedIntents: MatchType[];
  sameBranch: boolean;
  yearDelta: number | null;
  highlights: string[];
}

export type RankedPeer<T extends PeerCandidate = PeerCandidate> = T & {
  compatibility: PeerCompatibility;
};

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCreatedMillis(ts: unknown): number {
  return (ts as { toMillis?: () => number })?.toMillis?.() ?? 0;
}

/**
 * Computes deterministic compatibility score and transparent match reasons
 * between the signed-in student and a campus peer.
 */
export function scorePeerCompatibility(
  currentUser: PeerCandidate | null | undefined,
  peer: PeerCandidate
): PeerCompatibility {
  const myInterests = new Set((currentUser?.interests ?? []).map(normalizeToken).filter(Boolean));
  const sharedInterests: string[] = [];
  const seenInterests = new Set<string>();

  for (const raw of peer.interests ?? []) {
    const norm = normalizeToken(raw);
    if (!norm || seenInterests.has(norm)) continue;
    if (myInterests.has(norm)) {
      seenInterests.add(norm);
      sharedInterests.push(raw.trim());
    }
  }

  const sharedIntents: MatchType[] = MATCH_TYPES.filter(
    (t) => Boolean(currentUser?.intent_flags?.[t.id]) && Boolean(peer.intent_flags?.[t.id])
  ).map((t) => t.id);

  const myBranch = normalizeToken(currentUser?.branch ?? '');
  const peerBranch = normalizeToken(peer.branch ?? '');
  const sameBranch = Boolean(myBranch && peerBranch && myBranch === peerBranch);

  const yearDelta =
    typeof currentUser?.year === 'number' && typeof peer.year === 'number'
      ? Math.abs(currentUser.year - peer.year)
      : null;

  const sameCollege = Boolean(
    currentUser?.college_id && peer.college_id && currentUser.college_id === peer.college_id
  );
  const isVerified = peer.verification_status === 'approved';

  const interestScore = Math.min(45, sharedInterests.length * 15);
  const intentScore = Math.min(25, sharedIntents.length * 10);
  const branchScore = sameBranch ? 15 : 0;
  const yearScore = yearDelta === 0 ? 10 : yearDelta === 1 ? 5 : 0;
  const trustScore = (isVerified ? 5 : 0) + (sameCollege ? 5 : 0);

  const score = Math.min(100, interestScore + intentScore + branchScore + yearScore + trustScore);

  const highlights: string[] = [];
  if (sharedInterests.length > 0) {
    highlights.push(
      sharedInterests.length === 1
        ? `Shared interest: ${sharedInterests[0]}`
        : `${sharedInterests.length} shared interests`
    );
  }
  if (sharedIntents.length > 0) {
    const intentLabel = sharedIntents
      .slice(0, 2)
      .map((i) => i.charAt(0).toUpperCase() + i.slice(1))
      .join(' & ');
    highlights.push(`Aligned on ${intentLabel}`);
  }
  if (sameBranch) {
    highlights.push('Same branch');
  } else if (yearDelta === 0 && typeof peer.year === 'number') {
    highlights.push(`Same year (Year ${peer.year})`);
  }

  return {
    score,
    sharedInterests,
    sharedIntents,
    sameBranch,
    yearDelta,
    highlights,
  };
}

/**
 * Ranks discovery candidates by compatibility score (descending),
 * breaking ties by verified status, recency, and name.
 */
export function rankPeers<T extends PeerCandidate>(
  currentUser: PeerCandidate | null | undefined,
  peers: T[]
): RankedPeer<T>[] {
  return peers
    .map((peer) => ({
      ...peer,
      compatibility: scorePeerCompatibility(currentUser, peer),
    }))
    .sort((a, b) => {
      if (b.compatibility.score !== a.compatibility.score) {
        return b.compatibility.score - a.compatibility.score;
      }
      const verifiedA = a.verification_status === 'approved' ? 1 : 0;
      const verifiedB = b.verification_status === 'approved' ? 1 : 0;
      if (verifiedB !== verifiedA) return verifiedB - verifiedA;

      const createdDiff = getCreatedMillis(b.created_at) - getCreatedMillis(a.created_at);
      if (createdDiff !== 0) return createdDiff;

      return (a.full_name || '').localeCompare(b.full_name || '');
    });
}
