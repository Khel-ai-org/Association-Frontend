"use client";
import { useCallback, useMemo } from "react";
import { useCurrentUser } from "../context/CurrentUserContext";
import type { ResourceRef } from "../types/rbac";

/**
 * Permission checks for the UI. Gate by permission key, never by role name.
 *
 * Legacy mode (backend not sending `permissions[]` yet): everything is allowed, so existing
 * screens behave exactly as before. UI hiding is a convenience only; the backend enforces.
 *
 * `resource` is accepted for future scope checks (own/assigned) once the backend sends per-item flags.
 */
export function usePermissions() {
  const { user, rbacActive } = useCurrentUser();

  const granted = useMemo(() => new Set(user?.permissions ?? []), [user]);
  const assignments = useMemo(() => user?.assignments ?? [], [user]);

  const can = useCallback(
    (permission: string | string[], resource?: ResourceRef): boolean => {
      if (!rbacActive) return true;
      const keys = Array.isArray(permission) ? permission : [permission];
      // The flat permissions[] has no scope, so `resource` is not used yet; per-item `can` flags
      // from the backend will refine ground ownership etc. The server is the real gate.
      void resource;
      return keys.some((k) => granted.has(k));
    },
    [rbacActive, granted]
  );

  const canAny = useCallback((permissions: string[]) => can(permissions), [can]);

  const isAssignedTo = useCallback(
    (resourceType: string, resourceId: string) =>
      !rbacActive || assignments.some((a) => a.resourceType === resourceType && a.resourceId === resourceId),
    [rbacActive, assignments]
  );

  return { can, canAny, isAssignedTo, rbacActive, user, assignments };
}
