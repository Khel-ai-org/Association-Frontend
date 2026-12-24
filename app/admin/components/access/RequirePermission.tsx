"use client";
import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { usePermissions } from "../../hooks/usePermissions";

/**
 * Route guard: renders children only when the user holds the permission.
 * Otherwise redirects to `redirectTo` (when given) or shows a "no access" message.
 * Hiding a page is a convenience; the backend must still enforce access.
 */
export default function RequirePermission({
  permission,
  redirectTo,
  children,
}: {
  permission: string | string[];
  redirectTo?: string;
  children: React.ReactNode;
}) {
  const { can } = usePermissions();
  const router = useRouter();
  const allowed = can(permission);

  useEffect(() => {
    if (!allowed && redirectTo) router.replace(redirectTo);
  }, [allowed, redirectTo, router]);

  if (allowed) return <>{children}</>;
  if (redirectTo) return null;
  return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
      <h2 className="text-lg font-bold text-slate-900">You don&apos;t have access to this page</h2>
      <p className="text-sm text-slate-500 mt-1">Ask your association admin if you need it.</p>
    </div>
  );
}
