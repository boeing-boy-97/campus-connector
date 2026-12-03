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
