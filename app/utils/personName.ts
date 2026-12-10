// Person-name rules shared by player register / edit.
// Allowed: letters (any language), spaces and . ' - ; at least 2 letters; at most 50 characters.
export const PERSON_NAME_MAX = 50;

export const normalizePersonName = (v: string) => v.replace(/\s+/g, ' ').trim();

export const personNameError = (value: string, label: string): string => {
  const v = normalizePersonName(value);
  if (!v) return `${label} is required`;
  if (/\d/.test(v)) return `${label} cannot contain numbers`;
  if (!/^[\p{L} .'’-]+$/u.test(v)) return `${label} can only have letters, spaces and . ' -`;
  if ((v.match(/\p{L}/gu) || []).length < 2) return `${label} must have at least 2 letters`;
  if (v.length > PERSON_NAME_MAX) return `${label} must be ${PERSON_NAME_MAX} characters or fewer`;
  return '';
};
