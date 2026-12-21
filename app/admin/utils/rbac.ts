// Display helpers shared by the Access Management screens.

export type RoleStatus = 'pending' | 'active' | 'suspended' | 'removed';

export const ROLE_STATUS_LABEL: Record<RoleStatus, string> = {
  pending: 'Awaiting approval',
  active: 'Active',
  suspended: 'Paused',
  removed: 'Removed',
};

export const ROLE_STATUS_CHIP: Record<RoleStatus, string> = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  active: 'bg-green-50 text-green-700 border-green-200',
  suspended: 'bg-slate-100 text-slate-600 border-slate-200',
  removed: 'bg-red-50 text-red-600 border-red-200 line-through',
};

export const MEMBER_STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  suspended: 'Suspended',
  removed: 'Removed',
};

/** Days left until a temporary role expires (null = no expiry, <0 = already expired). */
export const daysUntil = (iso?: string | null): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : Math.ceil((t - Date.now()) / 86_400_000);
};

// The only roles an association manages (from GET /roles). Shown in this order; platform roles (ops_*) are hidden.
export const ROLE_ORDER = ['admin', 'operator', 'umpire', 'referee', 'scorer', 'video_analyst', 'coach', 'player'];
export const roleRank = (key: string) => {
  const i = ROLE_ORDER.indexOf(key);
  return i === -1 ? 99 : i;
};

/** "tournament.edit" -> "Edit tournament";  "staff.approve.official" -> "Approve official (staff)" */
export const permissionLabel = (key: string): string => {
  const [resource, ...rest] = key.split('.');
  const action = rest.join(' ').replace(/[-_]/g, ' ');
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (rest.length === 0) return cap(resource);
  return rest.length === 1 ? `${cap(action)} ${resource}` : `${cap(action)} (${resource})`;
};

/** Initials for a small avatar bubble. */
export const initials = (name?: string, email?: string) => {
  const src = (name || email || '?').trim();
  const parts = src.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
};
