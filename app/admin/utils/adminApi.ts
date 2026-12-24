// Thin client for the RBAC admin API: ${NEXT_PUBLIC_Backend_URL}/api/v1/admin/*
// Auth is the httpOnly session cookie (credentials are added by lib/backendFetch.ts).
// Errors arrive as { code, message } and are turned into messages an association admin can act on.

export class AdminApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Friendly text per backend error code (see RBAC_ADMIN_FRONTEND_GUIDE.md section 3).
const CODE_MESSAGES: Record<string, string> = {
  FORBIDDEN: "You don't have permission to do this.",
  PRIVILEGE_ESCALATION: "You can't give someone access that you don't have yourself.",
  SYSTEM_ROLE_READONLY: "System roles can't be edited. Clone the role to customise it.",
  CANNOT_EDIT_OWN_ROLES: "You can't change your own roles.",
  NOT_AN_APPROVER: "You can't approve this role.",
  LAST_ADMIN: "This is the last active Admin. An association must keep at least one.",
  ROLE_CONFLICT: "This role can't be combined with a role the person already holds.",
  DOUBLE_BOOKED: "This person is already booked on another match around the same time.",
  INVALID_TRANSITION: "That action isn't available for this role's current status. Refresh and try again.",
  ROLE_IN_USE: "This role is still held by someone, so it can't be deleted.",
  ROLE_ALREADY_HELD: "This person already has this role.",
  ALREADY_ASSIGNED: "This person is already assigned to this job.",
  ALREADY_REMOVED: "This was already removed.",
  MEMBER_HAS_NO_ACTIVE_ROLE: "This person has no active role yet (still awaiting approval).",
  EMAIL_AND_ROLES_REQUIRED: "Enter an email and choose at least one role.",
  NOT_AN_ASSIGNMENT_ROLE: "This role can't be assigned to a match yet. Please ask the backend team to enable it.",
  NOT_FOUND: "Not found. Please refresh and try again.",
};

export const friendlyAdminError = (e: unknown, fallback = 'Something went wrong. Please try again.'): string => {
  if (e instanceof AdminApiError) {
    if (e.status === 429) return 'Too many changes in a short time. Please wait a moment and try again.';
    if (e.status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
    return CODE_MESSAGES[e.code] || e.message || fallback;
  }
  return 'Could not reach the server. Please check your connection and try again.';
};

const base = () => `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/admin`;

export async function adminFetch<T = unknown>(
  path: string,
  init: RequestInit & { associationId?: string } = {}
): Promise<T> {
  const { associationId, headers, body, ...rest } = init;
  const h = new Headers(headers);
  if (body !== undefined && !h.has('Content-Type')) h.set('Content-Type', 'application/json');
  // Khel Super Admin acts inside one association with this header.
  if (associationId) h.set('X-Association-Id', associationId);

  const res = await fetch(`${base()}${path}`, { ...rest, body, headers: h, credentials: 'include' });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new AdminApiError(res.status, data?.code ?? 'ERROR', data?.message ?? res.statusText, data?.details);
  }
  return data as T;
}

/** Many list endpoints may return a bare array or { data: [...] }. */
export const asList = <T,>(v: unknown, key = 'data'): T[] =>
  Array.isArray(v) ? (v as T[]) : Array.isArray((v as Record<string, unknown>)?.[key]) ? ((v as Record<string, unknown>)[key] as T[]) : [];
