// Validation for the Create/Edit Ground numeric fields. Input is never silently
// edited — the user's text is kept as typed and an inline message explains the problem.

// Boundaries (metres): any positive number, up to 2 decimal places (e.g. 62.5).
export const boundaryError = (raw: string): string => {
  const v = String(raw ?? '').trim();
  if (!v) return 'Enter a number greater than 0';
  if (v.startsWith('-')) return 'Value cannot be negative';
  if (!/^\d+(\.\d+)?$/.test(v)) return 'Enter a valid number (e.g. 62.5)';
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return 'Use at most 2 decimal places';
  if (Number(v) <= 0) return 'Enter a number greater than 0';
  if (Number(v) > 100) return 'Boundary cannot be more than 100 m';
  return '';
};

// Number of pitches / capacity: whole numbers only.
export const wholeNumberError = (raw: string): string => {
  const v = String(raw ?? '').trim();
  if (!v) return 'Enter a number greater than 0';
  if (v.startsWith('-')) return 'Value cannot be negative';
  if (/^\d*\.\d*$/.test(v)) return 'Whole numbers only (no decimals)';
  if (!/^\d+$/.test(v)) return 'Enter a valid whole number';
  if (Number(v) <= 0) return 'Enter a number greater than 0';
  return '';
};

export const GROUND_NUMBER_VALIDATORS = {
  straightBoundary: boundaryError,
  sideBoundary: boundaryError,
  numberOfPitches: wholeNumberError,
  groundCapacity: wholeNumberError,
} as const;
