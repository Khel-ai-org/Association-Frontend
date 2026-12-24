"use client";
import { useCallback, useMemo } from "react";
import { usePermissions } from "./usePermissions";
import { ASSIGNMENT_RESTRICTED_JOBS, PERM } from "../access/accessMap";

/**
 * Assignment-based visibility. A user who holds a restricted job (e.g. Match Referee) and cannot manage
 * fixtures only sees tournaments/matches they are assigned to. A tournament-level assignment covers all its matches.
 * Not restricted (or RBAC not live yet) = everything is visible. The backend should filter too; this is a stopgap.
 */
export function useAssignmentScope() {
  const { rbacActive, assignments, can, user } = usePermissions();

  const restricted = useMemo(
    () =>
      rbacActive &&
      !can(PERM.fixtureManage) &&
      (assignments.some((a) => ASSIGNMENT_RESTRICTED_JOBS.includes(String(a.role).toLowerCase())) ||
        (user?.roles ?? []).some((r) => ASSIGNMENT_RESTRICTED_JOBS.includes(String(r).toLowerCase()))),
    [rbacActive, can, assignments, user]
  );

  const isTournamentAssigned = useCallback(
    (id: string) => !restricted || assignments.some((a) => a.resourceType === "tournament" && a.resourceId === id),
    [restricted, assignments]
  );
  const isMatchAssigned = useCallback(
    (matchId?: string | null) => !restricted || (!!matchId && assignments.some((a) => a.resourceType === "match" && a.resourceId === matchId)),
    [restricted, assignments]
  );

  return { restricted, isTournamentAssigned, isMatchAssigned };
}
