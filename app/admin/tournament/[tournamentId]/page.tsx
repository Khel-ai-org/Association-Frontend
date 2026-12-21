"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";
import { usePermissions } from "../../hooks/usePermissions";
import { PERM } from "../../access/accessMap";

// Old default landing for a tournament. Kept as a redirect so any existing
// bookmarks/links to /admin/tournament/:id keep working — the new default
// landing for a tournament is its Teams page.
export default function TournamentRootRedirect() {
  const params = useParams();
  const router = useRouter();
  const tournamentId = params.tournamentId as string;
  const { can } = usePermissions();
  const landing = can(PERM.tournamentTeamManage) ? 'teams' : 'matches';

  useEffect(() => {
    if (tournamentId) {
      router.replace(`/admin/tournament/${tournamentId}/${landing}`);
    }
  }, [tournamentId, router, landing]);

  return null;
}
