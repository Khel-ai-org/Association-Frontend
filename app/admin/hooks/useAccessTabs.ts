"use client";
import { useMemo } from "react";
import { usePermissions } from "./usePermissions";
import { ACCESS_TABS } from "../access/accessTabs";

/**
 * Access Management pages the user may open.
 * RBAC live: each page needs its permission. Before that (legacy mode) only the association Admin
 * sees them, so other roles never get a section whose API they cannot use.
 */
export function useAccessTabs() {
  const { can, rbacActive, user } = usePermissions();
  const legacyAdmin = String(user?.role ?? "").toLowerCase() === "admin" || user?.userType === "business_admin";
  const tabs = useMemo(
    () => ACCESS_TABS.filter((t) => (rbacActive ? can(t.permission) : legacyAdmin)),
    [can, rbacActive, legacyAdmin]
  );
  return { tabs, rbacActive };
}
