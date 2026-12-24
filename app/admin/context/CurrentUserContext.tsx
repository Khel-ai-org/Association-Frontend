"use client";
import React, { createContext, useContext, useMemo } from "react";
import type { CurrentUser } from "../types/rbac";

interface CurrentUserValue {
  user: CurrentUser | null;
  /** true once the backend sends `permissions[]`; false = legacy mode (nothing is restricted by RBAC). */
  rbacActive: boolean;
}

const CurrentUserContext = createContext<CurrentUserValue>({ user: null, rbacActive: false });

export function CurrentUserProvider({ user, children }: { user: CurrentUser | null; children: React.ReactNode }) {
  const value = useMemo<CurrentUserValue>(
    () => ({ user, rbacActive: Array.isArray(user?.permissions) }),
    [user]
  );
  return <CurrentUserContext.Provider value={value}>{children}</CurrentUserContext.Provider>;
}

export const useCurrentUser = () => useContext(CurrentUserContext);
