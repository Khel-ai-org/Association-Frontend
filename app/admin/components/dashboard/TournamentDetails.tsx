 "use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { tournamentMatchStats, progressFromStats, statusFromStats, type TournamentMatchStats, TOURNAMENT_STATUS_BADGE, formatTournamentDateRange, isTournamentCancelled, CANCELLED_BADGE, tournamentStart, tournamentEnd } from "../../utils/tournamentStatus";
import { usePermissions } from "../../hooks/usePermissions";
import { PERM } from "../../access/accessMap";
import { useAssignmentScope } from "../../hooks/useAssignmentScope";

interface Tournament {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status?: string | null;
}

export default function TournamentDetails() {
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  const [matchStats, setMatchStats] = useState<Record<string, TournamentMatchStats>>({});
  const router = useRouter();
  const { can } = usePermissions();
  const canManageTeams = can(PERM.tournamentTeamManage);
  const { restricted, isTournamentAssigned, isMatchAssigned } = useAssignmentScope();

  // Opens the tournament's matches page if it has any fixtures, otherwise its teams page.
  const openTournament = async (id: string) => {
    let hasMatches = false;
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${id}/matches`, {
        method: 'GET',
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        const fixtures = Array.isArray(data) ? data : data?.matches || [];
        hasMatches = fixtures.length > 0;
      }
    } catch (error) {
      console.error("Failed to check tournament matches:", error);
    }
    router.push(`/admin/tournament/${id}/${hasMatches || !canManageTeams ? 'matches' : 'teams'}`);
  };

  useEffect(() => {
  const fetchTournaments = async () => {
    try {
      
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments?per_page=100`,
        {
          method: 'GET',
          credentials: "include",
        }
      );

      if (response.ok) {
        const json = await response.json();
        setTournaments(json.data);
      } else if (response.status === 403) {
        console.error("Access Denied: your account is not yet approved.");
      }
    } catch (error) {
      console.error("Failed to fetch operator tournament details:", error);
    } finally {
      setLoading(false);
    }
  };

  fetchTournaments();
}, []);

  // Each tournament's fixtures, so progress and status reflect matches finished and not only the dates.
  useEffect(() => {
    if (tournaments.length === 0) return;
    let cancelled = false;
    (async () => {
      const entries = await Promise.all(
        tournaments.map(async (t) => {
          try {
            const base = `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${t.id}`;
            const [res, teamsRes] = await Promise.all([
              fetch(`${base}/matches`, { credentials: 'include' }),
              fetch(`${base}/teams`, { credentials: 'include' }).catch(() => null),
            ]);
            if (!res.ok) return null;
            const data = await res.json();
            const fixtures: any[] = Array.isArray(data) ? data : data?.matches || [];
            let teamCount: number | undefined;
            if (teamsRes && teamsRes.ok) {
              const td = await teamsRes.json();
              teamCount = (Array.isArray(td) ? td : td?.teams || []).length;
            }
            return [t.id, tournamentMatchStats(fixtures, teamCount, isMatchAssigned)] as const;
          } catch {
            return null;
          }
        })
      );
      if (!cancelled) setMatchStats(Object.fromEntries(entries.filter((e): e is NonNullable<typeof e> => !!e)));
    })();
    return () => { cancelled = true; };
  }, [tournaments, isMatchAssigned]);

  const styleConfig = [
    { color: "bg-[#AAB5FF]", bg: "bg-indigo-100" },
    { color: "bg-[#FFD15C]", bg: "bg-amber-100" },
    { color: "bg-[#96DFFF]", bg: "bg-cyan-100" },
  ];

  // Order: Live -> Upcoming -> Completed -> Cancelled -> Expired.
  const sortedTournaments = useMemo(() => {
    const WEIGHT = { LIVE: 0, UPCOMING: 1, COMPLETED: 2, CANCELLED: 3, EXPIRED: 4 } as const;
    const statusOf = (t: Tournament) =>
      isTournamentCancelled(t.status) ? 'CANCELLED' : statusFromStats(matchStats[t.id], t.start_date, t.end_date);
    const time = (d: Date | null) => d?.getTime() ?? 0;
    return tournaments
      .filter((t) => !restricted || isTournamentAssigned(t.id) || !!matchStats[t.id]?.assigned)
      .sort((a, b) => {
      const sa = statusOf(a);
      const sb = statusOf(b);
      if (sa !== sb) return WEIGHT[sa] - WEIGHT[sb];
      if (sa === 'UPCOMING') return time(tournamentStart(a.start_date)) - time(tournamentStart(b.start_date)); // soonest first
      if (sa === 'LIVE') return time(tournamentStart(b.start_date)) - time(tournamentStart(a.start_date)); // latest started first
      return time(tournamentEnd(b.end_date)) - time(tournamentEnd(a.end_date)); // most recently ended first
    });
  }, [tournaments, matchStats, restricted, isTournamentAssigned]);

  if (loading)
    return (
      <div className="w-full lg:w-[350px] p-6 bg-white rounded-[24px] animate-pulse h-[350px]" />
    );

  return (
    <div className="bg-white p-6 rounded-[24px] border border-slate-100 shadow-sm w-full lg:w-[350px]">
      <h2 className="text-lg font-bold text-[#0D0D12] mb-6 shrink-0">
        Tournament Details
      </h2>

      
      <div className="space-y-4 overflow-y-auto h-[250px] pr-2 no-scrollbar snap-y snap-mandatory scroll-smooth">
        {sortedTournaments.length > 0 ? (
          sortedTournaments.map((t, index) => {
            const stats = matchStats[t.id];
            const progress = progressFromStats(stats, t.start_date, t.end_date);
            const styles = styleConfig[index % styleConfig.length];
            const lifecycleStatus = statusFromStats(stats, t.start_date, t.end_date);
            const isCancelled = isTournamentCancelled(t.status);
            const isExpired = lifecycleStatus === 'EXPIRED' && !isCancelled;

            return (
              <div
                key={t.id}
                role="link"
                tabIndex={isExpired ? -1 : 0}
                aria-disabled={isExpired || undefined}
                onClick={isExpired ? undefined : () => openTournament(t.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !isExpired) openTournament(t.id); }}
                className={`snap-start pb-2 rounded-lg transition-colors ${isExpired ? 'opacity-70 blur-[0.4px] grayscale cursor-not-allowed' : 'cursor-pointer hover:bg-slate-50'}`}
              >
                <div className="flex justify-between items-center mb-1.5">
                  <p className="text-md font-medium text-slate-800 truncate pr-2">
                    {t.name}
                  </p>
                  {lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'EXPIRED' && <p className="text-md font-bold text-black">{progress}%</p>}
                </div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="flex items-center gap-1 text-[10px] text-slate-500">
                    <CalendarDays className="w-3 h-3 shrink-0" />
                    {formatTournamentDateRange(t.start_date, t.end_date)}
                  </span>
                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${isCancelled ? CANCELLED_BADGE : TOURNAMENT_STATUS_BADGE[lifecycleStatus]}`}>
                    {isCancelled ? 'CANCELLED' : lifecycleStatus}
                  </span>
                </div>
                {lifecycleStatus === 'COMPLETED' || lifecycleStatus === 'EXPIRED' ? (
                  <p className="text-xs font-semibold text-slate-500">{lifecycleStatus === 'EXPIRED' ? 'Tournament expired' : 'Tournament completed'}</p>
                ) : (
                <div className="flex gap-1">
                  {Array.from({ length: 20 }).map((_, i) => (
                    <div
                      key={i}
                      className={`h-6 w-full rounded-sm transition-colors duration-500 ${
                        i < progress / 5 ? styles.color : styles.bg
                      }`}
                    />
                  ))}
                </div>
                )}
              </div>
            );
          })
        ) : (
          <p className="text-slate-400 text-center py-4">No tournaments found</p>
        )}
      </div>

      {/* Helper indicator if there are more than 3 */}
      {tournaments.length > 3 && (
        <div className="mt-4 flex justify-center">
          <div className="text-[10px] font-bold text-slate-300 animate-bounce">
            Scroll to see more ↓
          </div>
        </div>
      )}

      <style jsx>{`
        /* Hide scrollbar for Chrome, Safari and Opera */
        .no-scrollbar::-webkit-scrollbar {
          display: none;
        }
        /* Hide scrollbar for IE, Edge and Firefox */
        .no-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
      `}</style>
    </div>
  );
}


// components/dashboard/TournamentDetails.tsx
// import React from 'react';

// const tournaments = [
//   { name: "NCR Premier League", progress: 70, color: "bg-[#AAB5FF]" ,bg:"bg-indigo-100" },
//   { name: "Champions T20 League", progress: 43, color: "bg-[#FFD15C]" ,bg:"bg-amber-100" },
//   { name: "Karnataka Super League", progress: 26, color: "bg-[#96DFFF]" ,bg:"bg-cyan-100" },
// ];

// export default function TournamentDetails() {
//   return (
//     <div className="bg-white p-6 rounded-[24px] border border-slate-100 shadow-sm w-full lg:w-[350px]">
//       <h2 className="text-lg font-bold text-[#0D0D12] mb-6">Tournament Details</h2>
//       <div className="space-y-8">
//         {tournaments.map((t) => (
//           <div key={t.name}>
//             <div className="flex justify-between items-center mb-2">
//               <p className="text-md  text-slate-800">{t.name}</p>
//               <p className="text-md  text-black">{t.progress}%</p>
              
//             </div>
//             <div className="flex gap-1">
//               {Array.from({ length: 20 }).map((_, i) => (
//                 <div 
//                   key={i} 
//                   className={`h-6 w-full rounded-sm ${i < (t.progress / 5) ? t.color : t.bg}`} 
//                 />
//               ))}
//             </div>
//           </div>
//         ))}
//       </div>
//     </div>
//   );
// }

//login for server acess
// chmod 400 jyoti-association-backend.pem
// (base) apple@apples-MacBook-Air Downloads % ssh -i jyoti-association-backend.pem admin@3.110.193.0

