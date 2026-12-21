// Where a user lands after login / when opening the Association app.
//   Scorer-only  -> scoring-frontend dashboard
//   Coach/player -> Takneek (see lib/takneek.ts)
//   everyone else (Admin, Operator, Umpire, Referee, Analyst ...) -> Association Home (/admin/dashboard)

// Any of these means the person also has Association-side work, so they are not "scorer only".
const ASSOCIATION_SIDE = [
  "admin", "organiser", "operator", "analyst", "video_analyst",
  "umpire", "match_referee", "referee", "business_admin",
];

const lower = (v: unknown) => String(v ?? "").trim().toLowerCase();

type LandingUser = {
  role?: string;
  userType?: string;
  roles?: unknown[];
  permissions?: unknown;
  assignments?: { role?: string }[];
  platformRoles?: unknown[];
};

/** True when the user's only job is scoring (a scorer who also umpires/organises still lands on Association Home). */
export function isScorerOnly(user: LandingUser | null | undefined): boolean {
  if (!user) return false;
  const legacy = lower(user.role);
  // Legacy mode (backend not sending RBAC fields yet): the single role string decides.
  if (!Array.isArray(user.permissions)) return legacy === "scorer";

  const held = new Set<string>([
    legacy,
    ...(user.roles ?? []).map(lower),
    ...(user.assignments ?? []).map((a) => lower(a?.role)),
  ]);
  const hasOtherWork =
    ASSOCIATION_SIDE.some((r) => held.has(r)) ||
    lower(user.userType) === "business_admin" ||
    (user.platformRoles?.length ?? 0) > 0;
  return held.has("scorer") && !hasOtherWork;
}

export const scoringDashboardUrl = () => `${process.env.NEXT_PUBLIC_SCORING_FRONTEND_URL}/pages/dashboard`;

/** Different app/origin, so a hard navigation (not the Next router). */
export function goToScoring(): void {
  window.location.href = scoringDashboardUrl();
}
