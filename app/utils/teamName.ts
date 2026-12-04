// Team-name rule shared by every place a team is added or renamed:
// letters, digits, spaces and . & ' - only; trimmed; at most 40 characters.
// (Mirror this rule on the backend — the client check alone isn't enough.)
export const TEAM_NAME_MAX = 40;
const ALLOWED = /^[A-Za-z0-9 .&'-]+$/;

// Trim and collapse runs of spaces.
export const normalizeTeamName = (value: string) => value.trim().replace(/\s+/g, ' ');

// Returns an error message, or '' when the name is valid. Empty input is not an error here
// (callers decide whether blank means "skip" or "required").
export const teamNameError = (value: string): string => {
  const name = normalizeTeamName(value);
  if (!name) return '';
  if (name.length > TEAM_NAME_MAX) return `Team name can be at most ${TEAM_NAME_MAX} characters.`;
  if (!ALLOWED.test(name)) return "Team name can only contain letters, numbers, spaces and . & ' -";
  if (!/[A-Za-z0-9]/.test(name)) return 'Team name must contain a letter or number.';
  return '';
};
