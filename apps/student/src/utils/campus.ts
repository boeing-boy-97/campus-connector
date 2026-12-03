export type MatchType = 'friendship' | 'study' | 'hackathon' | 'project' | 'dating';

export const MATCH_TYPES: { id: MatchType; label: string; hint: string }[] = [
  { id: 'friendship', label: 'Friendship', hint: 'Meet someone new on campus' },
  { id: 'study', label: 'Study', hint: 'Find a study partner or accountability buddy' },
  { id: 'hackathon', label: 'Hackathon', hint: 'Team up for upcoming hackathons' },
  { id: 'project', label: 'Project', hint: 'Collaborate on coursework or side projects' },
  { id: 'dating', label: 'Dating', hint: 'See if there is a spark on campus' },
];

export function sanitizeCollegeId(email: string | null | undefined): string {
  const domain = email?.split('@')[1]?.toLowerCase() ?? '';
  const sanitized = domain.replace(/[^a-zA-Z0-9_-]/g, '_');
  return sanitized.slice(0, 128) || 'campus_default';
}

export function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

/**
 * Validates that a YYYY-MM-DD birth date corresponds to someone between
 * `minYears` (default 18) and 100 years old as of `referenceDate`.
 */
export function checkAgeAtLeast(
  dobIso: string,
  minYears = 18,
  referenceDate: Date = new Date()
): { valid: boolean; reason?: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dobIso.trim());
  if (!match) {
    return { valid: false, reason: 'Please enter a valid date of birth.' };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dob = new Date(Date.UTC(year, month - 1, day));

  if (
    dob.getUTCFullYear() !== year ||
    dob.getUTCMonth() !== month - 1 ||
    dob.getUTCDate() !== day
  ) {
    return { valid: false, reason: 'Please enter a valid calendar date of birth.' };
  }

  const refYear = referenceDate.getUTCFullYear();
  const refMonth = referenceDate.getUTCMonth();
  const refDay = referenceDate.getUTCDate();

  let age = refYear - year;
  if (refMonth < month - 1 || (refMonth === month - 1 && refDay < day)) {
    age -= 1;
  }

  if (age < minYears) {
    return {
      valid: false,
      reason: `You must be at least ${minYears} years old to use Campus Connect.`,
    };
  }
  if (age > 100) {
    return { valid: false, reason: 'Please enter a valid date of birth.' };
  }
  return { valid: true };
}
