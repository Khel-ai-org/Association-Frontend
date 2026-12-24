"use client";
import React from "react";
import { usePermissions } from "../../hooks/usePermissions";
import type { ResourceRef } from "../../types/rbac";

/** Renders children only when the user holds the permission (any of them if an array). */
export default function Can({
  permission,
  resource,
  fallback = null,
  children,
}: {
  permission: string | string[];
  resource?: ResourceRef;
  fallback?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { can } = usePermissions();
  return <>{can(permission, resource) ? children : fallback}</>;
}
