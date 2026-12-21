"use client";
import { useCallback } from "react";
import { usePermissions } from "./usePermissions";

type WithCreator = Record<string, unknown>;

/** Who created a record. The backend field name isn't fixed yet, so the common spellings are tried. */
export const creatorIdOf = (rec: WithCreator | null | undefined): string | null => {
  if (!rec) return null;
  const v = rec.created_by ?? rec.createdBy ?? rec.created_by_user_id ?? rec.creator_id ?? rec.owner_id ?? rec.ownerId;
  if (v && typeof v === 'object') return String((v as { id?: unknown }).id ?? '') || null;
  return v ? String(v) : null;
};

/**
 * For an Operator (who is not also an Admin), edit/delete/cancel apply only to records they created.
 * Admins and everyone else follow the plain permission. If the record doesn't say who created it,
 * an Operator is denied (safe default); the backend must enforce this too.
 */
export function useOwnedAccess() {
  const { can, user, rbacActive } = usePermissions();
  const roleKeys = [...(user?.roles ?? []), String(user?.role ?? '')].map((r) => String(r).toLowerCase());
  const operatorOnly = rbacActive && roleKeys.includes('operator') && !roleKeys.includes('admin') && user?.userType !== 'business_admin';

  const canOwned = useCallback(
    (permission: string, record: WithCreator): boolean => {
      if (!can(permission)) return false;
      if (!operatorOnly) return true;
      const owner = creatorIdOf(record);
      return !!owner && !!user?.id && owner === String(user.id);
    },
    [can, operatorOnly, user]
  );

  return { canOwned, operatorOnly };
}
