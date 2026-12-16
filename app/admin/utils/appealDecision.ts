// The backend stores an appeal's decision as one of three values:
//   "Umpire's Call" | "Retained" | "Overturned"   (or null while undecided)
// The UI shows "Overturned" as "Lost". Always keep sending/comparing the raw
// backend value — only pass it through this helper for display.
export function decisionLabel(value?: string | null): string {
  return value === 'Overturned' ? 'Lost' : value || '';
}

// DRS column: what the stored decision means for the review that was taken.
//   Retained   -> the umpire's decision stood, so the review was lost
//   Overturned -> the decision changed, so the review is kept
//   Umpire's Call -> unchanged
export function drsReviewOutcome(value?: string | null): string {
  if (value === 'Retained') return 'Review Lost';
  if (value === 'Overturned') return 'Review Retained';
  if (value === "Umpire's Call") return "Umpire's Call";
  return '';
}
