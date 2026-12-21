"use client";
import { useParams } from "next/navigation";
import RequirePermission from "../../../components/access/RequirePermission";
import { PERM } from "../../../access/accessMap";

// Teams pages are team/squad management; users without it go straight to the tournament's matches.
export default function TeamsLayout({ children }: { children: React.ReactNode }) {
  const params = useParams();
  const tournamentId = params.tournamentId as string;
  return (
    <RequirePermission permission={PERM.tournamentTeamManage} redirectTo={`/admin/tournament/${tournamentId}/matches`}>
      {children}
    </RequirePermission>
  );
}
