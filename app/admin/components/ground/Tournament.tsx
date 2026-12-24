"use client";

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Search, ChevronLeft, ChevronRight, Users, CalendarDays } from 'lucide-react';
import stadiumImage from '../../../../public/stadium.png'; // Ensure this path is correct
import { tournamentMatchStats, progressFromStats, statusFromStats, type TournamentMatchStats, tournamentStart, tournamentEnd, TOURNAMENT_STATUS_BADGE, isTournamentCancelled, CANCELLED_BADGE, formatTournamentDateRange } from '../../utils/tournamentStatus';
import MatchTypeFilter from '../tournament/MatchTypeFilter';
import TournamentWinner from '../tournament/TournamentWinner';
import { usePermissions } from '../../hooks/usePermissions';
import { PERM } from '../../access/accessMap';
import { useAssignmentScope } from '../../hooks/useAssignmentScope';

interface Tournament {
  id: string;
  name: string;
  type?: string | null;
  location: string | null;
  match_type?: string;
  team_count: number;
  start_date: string;
  end_date: string;
  created_at?: string;
  status?: string;
  cancellation_reason?: string | null;
}

interface TournamentListProps {
  groundId: string | null;
}

const TournamentList: React.FC<TournamentListProps> = ({ groundId }) => {
  // Users who cannot manage teams (e.g. Umpire, Referee) go straight to the tournament's matches.
  const { can } = usePermissions();
  const { restricted, isTournamentAssigned, isMatchAssigned } = useAssignmentScope();
  const canManageTeams = can(PERM.tournamentTeamManage);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchTypeFilter, setMatchTypeFilter] = useState<string>('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [loadError, setLoadError] = useState('');
  // Completed / total fixtures per tournament id, loaded after the list.
  const [matchStats, setMatchStats] = useState<Record<string, TournamentMatchStats>>({});

  const itemsPerPage = 12; // 3 rows * 4 columns

  useEffect(() => {
    // Ignore a slow response that belongs to a ground we have already left.
    let stale = false;
    const fetchTournaments = async () => {
      if (!groundId) return;
      // Never show the previous ground's tournaments while this one loads (or if it fails).
      setTournaments([]);
      setMatchStats({});
      setCurrentPage(1);
      setLoading(true);
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/ground/tournaments/${groundId}`, {
          credentials: 'include',
          method: 'GET'
        });
        if (stale) return;

        if (!response.ok) {
          setLoadError(response.status >= 500
            ? 'Something went wrong on our side while loading tournaments. Please try again in a moment.'
            : 'We could not load the tournaments for this ground. Please refresh the page.');
          return;
        }
        setLoadError('');
        {
          const data = await response.json();
          if (stale) return;
          const now = new Date();

          // Sort Logic: Live -> Upcoming -> Completed -> Cancelled
          const sorted = (Array.isArray(data) ? (data as Tournament[]) : []).sort((a, b) => {
            const aStart = tournamentStart(a.start_date) ?? new Date(NaN);
            const aEnd = tournamentEnd(a.end_date) ?? new Date(NaN);
            const bStart = tournamentStart(b.start_date) ?? new Date(NaN);
            const bEnd = tournamentEnd(b.end_date) ?? new Date(NaN);

            const getWeight = (start: Date, end: Date, cancelled: boolean) => {
              if (cancelled) return 3;                 // Cancelled last
              if (now >= start && now <= end) return 0; // Live
              if (now < start) return 1;               // Upcoming
              return 2;                                // Past
            };

            const weightA = getWeight(aStart, aEnd, isTournamentCancelled(a.status));
            const weightB = getWeight(bStart, bEnd, isTournamentCancelled(b.status));
            if (weightA !== weightB) return weightA - weightB;
            // Live (weight 0): most recently created first (falls back to the
            // latest start date if the API doesn't send created_at).
            if (weightA === 0) {
              const aCreated = new Date(a.created_at ?? a.start_date).getTime() || 0;
              const bCreated = new Date(b.created_at ?? b.start_date).getTime() || 0;
              return bCreated - aCreated;
            }
            // Completed (weight 2): most recently ended first. Live/Upcoming:
            // unchanged — soonest to start first.
            if (weightA === 2) {
              // Most recently ended first; ties broken by most recently created.
              const byEnd = bEnd.getTime() - aEnd.getTime();
              if (byEnd !== 0) return byEnd;
              return (new Date(b.created_at ?? b.start_date).getTime() || 0) - (new Date(a.created_at ?? a.start_date).getTime() || 0);
            }
            return aStart.getTime() - bStart.getTime();
          });

          setTournaments(sorted);
        }
      } catch (error) {
        console.error("Error fetching tournaments:", error);
        setLoadError('Could not reach the server. Please check your internet connection and try again.');
      } finally {
        if (!stale) setLoading(false);
      }
    };

    fetchTournaments();
    return () => { stale = true; };
  }, [groundId]);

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

  // Search filter
  const filtered = useMemo(() => {
    return tournaments.filter(t =>
      (matchTypeFilter === 'All' || (String(t.match_type ?? '').toUpperCase() === matchTypeFilter)) &&
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) &&
      // Match Referees only see tournaments they are assigned to (directly or through one of its matches)
      (!restricted || isTournamentAssigned(t.id) || !!matchStats[t.id]?.assigned)
    // Expired tournaments (dates over, no teams, no fixtures) go to the end; the sort is stable so the rest keep their order.
    ).sort((a, b) => {
      const ex = (t: Tournament) => (statusFromStats(matchStats[t.id], t.start_date, t.end_date) === 'EXPIRED' && !isTournamentCancelled(t.status) ? 1 : 0);
      return ex(a) - ex(b);
    });
  }, [tournaments, searchQuery, matchTypeFilter, matchStats, restricted, isTournamentAssigned]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(filtered.length / itemsPerPage));
  const currentItems = filtered.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );


  return (
    <div className="w-full space-y-6">
      <div className="bg-white border border-gray-200 shadow-xs rounded-[24px] p-6">
        {/* Header */}
        <div className="flex flex-col md:flex-row justify-between items-center mb-6 gap-4">
          <h2 className="text-xl font-bold text-slate-900">Tournaments</h2>
          <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
          <MatchTypeFilter
            value={matchTypeFilter}
            onChange={(v) => { setMatchTypeFilter(v); setCurrentPage(1); }}
          />
          <div className="relative w-full md:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            <input
              type="text"
              placeholder="Search tournament..."
              className="w-full pl-10 pr-4 py-2 bg-gray-50 rounded-lg border border-gray-100 text-sm outline-none focus:ring-1 focus:ring-blue-500 text-gray-500"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>
          </div>
        </div>

        {/* Updated Grid (4 Columns) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {loading ? (
            <div className="col-span-full py-20 text-center text-slate-400 animate-pulse">Loading tournaments...</div>
          ) : loadError ? (
            <div className="col-span-full py-20 text-center border-2 border-dashed border-red-100 rounded-[24px] text-red-600 text-sm">
              {loadError}
            </div>
          ) : currentItems.length > 0 ? (
            currentItems.map((t) => {
              const stats = matchStats[t.id];
              const lifecycleStatus = statusFromStats(stats, t.start_date, t.end_date);
              const isCancelled = isTournamentCancelled(t.status);
              const isLive = lifecycleStatus === 'LIVE' && !isCancelled;
              const isExpired = lifecycleStatus === 'EXPIRED' && !isCancelled;
              const progress = progressFromStats(stats, t.start_date, t.end_date);

              return (
                <Link
                  key={t.id}
                  href={`/admin/tournament/${t.id}/${canManageTeams ? 'teams' : 'matches'}`}
                  aria-disabled={isExpired || undefined}
                onClick={isExpired ? (e) => e.preventDefault() : undefined}
                className={`flex flex-col border border-slate-100 transition-all rounded-xl bg-white overflow-hidden group ${isExpired ? 'opacity-70 blur-[0.4px] grayscale cursor-not-allowed hover:border-slate-100 hover:shadow-none active:scale-100' : 'hover:border-blue-400 hover:shadow-md active:scale-[0.98]'}`}
                >
                  <div className="relative aspect-[12/5] overflow-hidden">
                    <Image
                      src={stadiumImage}
                      alt="Stadium"
                      fill
                      sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw"
                      loading="eager"
                      className="object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent p-4 flex flex-col justify-between">
                      <div className="flex justify-end">
                        <span className={`text-[10px] font-bold px-2 py-1 rounded-[6px] flex items-center gap-1 ${isCancelled ? CANCELLED_BADGE : TOURNAMENT_STATUS_BADGE[lifecycleStatus]}`}>
                          {isLive && <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse"></span>}
                          {isCancelled ? 'CANCELLED' : lifecycleStatus}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-white/90 uppercase tracking-wider">{t.match_type || 'T20'}</p>
                    </div>
                  </div>

                  <div className="p-4 flex flex-col flex-grow">
                    <h3 className="text-md font-semibold text-slate-800 leading-tight mb-3 group-hover:text-blue-600 transition-colors line-clamp-1">
                      {t.name}
                    </h3>

                    <div>
                      <div className="flex items-center justify-between text-xs text-slate-700">
                        <div className="flex items-center gap-1.5">
                          <UsersIcon />
                          <span>{t.team_count || 0} Teams</span>
                        </div>
                        {stats && stats.total > 0 && (
                          <span className="font-semibold text-slate-700" title="Completed matches / total matches">
                            {stats.done}/{stats.total} Matches
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-2">
                        <CalendarDays className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{formatTournamentDateRange(t.start_date, t.end_date)}</span>
                      </div>
                      {isCancelled && (
                        <div className="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-800 truncate">
                          <span className="font-semibold">Cancelled:</span>{' '}
                          <span title={t.cancellation_reason || undefined}>{t.cancellation_reason || 'No reason provided.'}</span>
                        </div>
                      )}
                      {/* shown whenever the final has been decided, even if the end date hasn't passed yet */}
                      {lifecycleStatus !== 'UPCOMING' && <TournamentWinner tournamentId={t.id} isSeries={t.type === 'bilateral_series'} />}

                      {lifecycleStatus === 'COMPLETED' || lifecycleStatus === 'EXPIRED' ? (
                        <div className="pt-2 text-[11px] font-semibold text-slate-500">{lifecycleStatus === 'EXPIRED' ? 'Tournament expired' : 'Tournament completed'}</div>
                      ) : (
                        <div className="pt-2">
                          <div className="flex items-center justify-between text-[10px] text-slate-700 mb-1">
                            <span>TOURNAMENT PROGRESS</span>
                            <span className="text-emerald-600 font-bold">{progress}% Complete</span>
                          </div>
                          <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-emerald-500 rounded-full transition-all duration-700"
                              style={{ width: `${progress}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })
          ) : (
            <div className="col-span-full py-20 text-center border-2 border-dashed border-gray-100 rounded-[24px] text-slate-400">
              {tournaments.length === 0
                ? 'No tournaments have been scheduled at this ground yet.'
                : 'No tournaments match your search or filter.'}
            </div>
          )}
        </div>
      </div>

      {/* Pagination */}
      
        <div className="flex items-center justify-center gap-2">
          <button
            disabled={currentPage <= 1}
            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-500 bg-white border border-gray-100 rounded-md disabled:opacity-50"
          >
            <ChevronLeft className="w-4 h-4" /> Back
          </button>

          <div className="flex gap-1">
            {[...Array(totalPages)].map((_, i) => (
              <button
                key={i}
                onClick={() => setCurrentPage(i + 1)}
                className={`w-9 h-9 rounded-md text-sm font-semibold transition-all ${
                  currentPage === i + 1
                    ? 'bg-[#0F1117] text-white'
                    : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {i + 1}
              </button>
            ))}
          </div>

          <button
            disabled={currentPage >= totalPages}
            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-500 bg-white border border-gray-100 rounded-md disabled:opacity-50"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      
    </div>
  );
};
const UsersIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">
  <ellipse cx="12" cy="16.5" rx="6" ry="2.5" stroke="#808898" strokeWidth="1.5" strokeLinejoin="round"/>
   <circle cx="12" cy="8" r="3" stroke="#808898" strokeWidth="1.5" strokeLinejoin="round"/>
   <path d="M6.44824 13.2617C5.53706 13.756 4.83407 14.3699 4.41992 15.0596C4.17325 15.1255 3.9467 15.2008 3.74316 15.2822C3.34305 15.4423 3.06937 15.6142 2.9082 15.7666C2.74873 15.9175 2.75 15.9965 2.75 16C2.75 16.0035 2.74873 16.0825 2.9082 16.2334C3.06937 16.3858 3.34305 16.5577 3.74316 16.7178C3.8315 16.7531 3.92468 16.7858 4.02148 16.8184C4.10001 17.4499 4.40998 18.0442 4.9043 18.5771C4.26833 18.468 3.68596 18.3105 3.18555 18.1104C2.68105 17.9085 2.22269 17.6492 1.87793 17.3232C1.53149 16.9956 1.25 16.5488 1.25 16C1.25 15.4512 1.53149 15.0044 1.87793 14.6768C2.22269 14.3508 2.68105 14.0915 3.18555 13.8896C4.06942 13.5361 5.20852 13.3131 6.44824 13.2617Z" fill="#808898"/>
   <path d="M17.5518 13.2617C18.7915 13.3131 19.9306 13.5361 20.8145 13.8896C21.319 14.0915 21.7773 14.3508 22.1221 14.6768C22.4685 15.0044 22.75 15.4512 22.75 16C22.75 16.5488 22.4685 16.9956 22.1221 17.3232C21.7773 17.6492 21.319 17.9085 20.8145 18.1104C20.3138 18.3106 19.7311 18.468 19.0947 18.5771C19.5893 18.0441 19.899 17.45 19.9775 16.8184C20.0747 16.7857 20.1682 16.7532 20.2568 16.7178C20.657 16.5577 20.9306 16.3858 21.0918 16.2334C21.2513 16.0825 21.25 16.0035 21.25 16C21.25 15.9965 21.2513 15.9175 21.0918 15.7666C20.9306 15.6142 20.657 15.4423 20.2568 15.2822C20.053 15.2007 19.8261 15.1255 19.5791 15.0596C19.1649 14.3701 18.4628 13.7559 17.5518 13.2617Z" fill="#808898"/>
  <path d="M17 6.25C18.5188 6.25 19.75 7.48122 19.75 9C19.75 10.5188 18.5188 11.75 17 11.75C16.5144 11.7499 16.0591 11.6223 15.6631 11.4014C16.0061 11.0321 16.294 10.6114 16.5137 10.1514C16.6632 10.2146 16.8274 10.25 17 10.25C17.6904 10.25 18.25 9.69036 18.25 9C18.25 8.30964 17.6904 7.75 17 7.75C16.998 7.75 16.9961 7.74999 16.9941 7.75C16.9686 7.23137 16.8632 6.73384 16.6914 6.26855C16.7928 6.25722 16.8956 6.25001 17 6.25Z" fill="#808898"/>
   <path d="M7 6.25C7.10405 6.25 7.20657 6.2573 7.30762 6.26855C7.13591 6.73372 7.03139 7.23152 7.00586 7.75C7.00391 7.74999 7.00195 7.75 7 7.75C6.30964 7.75 5.75 8.30964 5.75 9C5.75 9.69036 6.30964 10.25 7 10.25C7.17225 10.25 7.33604 10.2144 7.48535 10.1514C7.70493 10.6113 7.99302 11.0321 8.33594 11.4014C7.94011 11.622 7.48536 11.75 7 11.75C5.48122 11.75 4.25 10.5188 4.25 9C4.25 7.48122 5.48122 6.25 7 6.25Z" fill="#808898"/>
 </svg>
);


export default TournamentList;