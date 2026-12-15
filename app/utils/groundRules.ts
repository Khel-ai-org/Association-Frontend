// Shared validation for Create / Edit Ground (name, location, sanity ranges, duplicates).

export const GROUND_TEXT_MAX = 100;
export const BOUNDARY_HARD_MAX = 100; // metres — anything above is not allowed
export const BOUNDARY_TYPICAL_MIN = 40;
export const BOUNDARY_TYPICAL_MAX = 100;
export const CAPACITY_TYPICAL_MIN = 50;

export const normalizeText = (v: string) => v.trim().replace(/\s+/g, ' ');
// Case/space-insensitive key used to compare names and locations.
const key = (v: string) => normalizeText(v).toLowerCase();

// Name / location: trimmed, at most 100 chars, at least 2 letters (digits and punctuation are
// fine — 'Ground No. 2', "St. Xavier's - B" — but '!!!@@@' or '123' alone are not).
export const groundTextError = (value: string, label: string): string => {
  const v = normalizeText(value);
  if (!v) return `${label} is required`;
  if (v.length > GROUND_TEXT_MAX) return `${label} can be at most ${GROUND_TEXT_MAX} characters (now ${v.length})`;
  if ((v.match(/\p{L}/gu) || []).length < 2) return `${label} must contain at least 2 letters`;
  return '';
};

// Hard limit on boundaries (used by the numeric validator).
export const boundaryTooLarge = (v: string) => Number(v) > BOUNDARY_HARD_MAX;

// Soft checks: values that are possible but unusual — the user can still save after confirming.
export const groundWarnings = (f: {
  straightBoundary: string | number;
  sideBoundary: string | number;
  groundCapacity: string | number;
}): string[] => {
  const out: string[] = [];
  const b = (label: string, raw: string | number) => {
    const n = Number(raw);
    if (n > 0 && (n < BOUNDARY_TYPICAL_MIN || n > BOUNDARY_TYPICAL_MAX))
      out.push(`${label} boundary of ${n} m looks unusual (typical: ${BOUNDARY_TYPICAL_MIN}–${BOUNDARY_TYPICAL_MAX} m).`);
  };
  b('Straight', f.straightBoundary);
  b('Side', f.sideBoundary);
  const cap = Number(f.groundCapacity);
  if (cap > 0 && cap < CAPACITY_TYPICAL_MIN) out.push(`Capacity of ${cap} looks unusual (under ${CAPACITY_TYPICAL_MIN}).`);
  return out;
};

// Inline "looks unusual" hints shown while typing (the same ranges groundWarnings asks to confirm on save).
// Empty when the value is blank, invalid (the field's own error covers that) or in the usual range.
export const boundaryHint = (raw: string | number): string => {
  const n = Number(raw);
  if (!String(raw ?? '').trim() || !(n > 0) || n > BOUNDARY_HARD_MAX) return '';
  return n < BOUNDARY_TYPICAL_MIN ? `Looks unusually small (typical: ${BOUNDARY_TYPICAL_MIN}–${BOUNDARY_TYPICAL_MAX} m)` : '';
};
export const capacityHint = (raw: string | number): string => {
  const n = Number(raw);
  if (!String(raw ?? '').trim() || !(n > 0)) return '';
  return n < CAPACITY_TYPICAL_MIN ? `Looks unusually small (under ${CAPACITY_TYPICAL_MIN})` : '';
};

type GroundLike = { id: string; name: string; location: string };

// exact = same name AND same location (blocked); nameOnly = same name, different location (warn).
export const findDuplicateGrounds = (
  existing: GroundLike[],
  name: string,
  location: string,
  excludeId?: string
): { exact?: GroundLike; nameOnly?: GroundLike } => {
  const others = existing.filter((g) => g.id !== excludeId);
  const exact = others.find((g) => key(g.name) === key(name) && key(g.location) === key(location));
  if (exact) return { exact };
  return { nameOnly: others.find((g) => key(g.name) === key(name)) };
};
