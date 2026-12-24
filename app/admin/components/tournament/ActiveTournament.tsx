
"use client";

import { useEffect, useState, useMemo, useCallback } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import stadiumImage from '../../../../public/stadium.png';
import { ChevronLeft, ChevronRight, PlusSquare, Edit3, CalendarDays, Trash2, Ban } from 'lucide-react';
import CreateTournamentModal from './CreateTournamentModal';
import EditTournamentModal from './EditTournamentModal';
import { tournamentMatchStats, progressFromStats, statusFromStats, type TournamentMatchStats, tournamentStart, tournamentEnd, TOURNAMENT_STATUS_BADGE, isTournamentCancelled, CANCELLED_BADGE, formatTournamentDateRange } from '../../utils/tournamentStatus';
import { usePermissions } from '../../hooks/usePermissions';
import { PERM } from '../../access/accessMap';
import MatchTypeFilter from './MatchTypeFilter';
import TournamentWinner from './TournamentWinner';
import StatusModal from '@/app/components/auth/StatusModal';
import { apiErrorMessage } from '@/app/utils/apiError';
import { useAssignmentScope } from '../../hooks/useAssignmentScope';
import { useOwnedAccess } from '../../hooks/useOwnedAccess';

interface Tournament {
  id: string;
  name: string;
  type?: string | null;
  location: string | null;
  match_type?: string;
  team_count: number;
  start_date: string;
  end_date: string;
  status?: string;
  cancellation_reason?: string | null;
  winner_team_id?: string | null;
  created_at: string;
  // who created it (field name depends on the backend; see hooks/useOwnedAccess.ts)
  created_by?: string | { id?: string } | null;
  [key: string]: unknown;
}

export default function ActiveTournaments() {
  // Users who cannot manage teams (e.g. Umpire, Referee) go straight to the tournament's matches.
  const { can } = usePermissions();
  const { canOwned } = useOwnedAccess();
  const { restricted, isTournamentAssigned, isMatchAssigned } = useAssignmentScope();
  const canManageTeams = can(PERM.tournamentTeamManage);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [loading, setLoading] = useState(true);
  // Completed / total fixtures per tournament id, loaded after the list.
  const [matchStats, setMatchStats] = useState<Record<string, TournamentMatchStats>>({});
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [editTournamentId, setEditTournamentId] = useState<string | null>(null);
  // Tournaments whose winner is already declared can't be edited any more.
  const [winnerDeclared, setWinnerDeclared] = useState<Record<string, boolean>>({});

  // Delete flow: confirm popup -> DELETE call -> success/error popup.
  const [deleteTarget, setDeleteTarget] = useState<Tournament | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [statusInfo, setStatusInfo] = useState<{ type: 'success' | 'error'; title: string; message: string } | null>(null);

  // Cancel flow: reason popup -> PATCH status=cancelled -> success/error popup.
  const [cancelTarget, setCancelTarget] = useState<Tournament | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelReasonError, setCancelReasonError] = useState('');
  const [cancelling, setCancelling] = useState(false);

  // Pagination & Search States
  const [currentPage, setCurrentPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [matchTypeFilter, setMatchTypeFilter] = useState<string>('All');
  const itemsPerPage = 12; // 4 columns * 3 rows

  const fetchTournaments = useCallback(async () => {
    try {
      // The API paginates (default page is small), so ask for big pages and read every page —
      // otherwise only the first few tournaments load and the grid never gets a 2nd page.
      const base = `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments`;
      const response = await fetch(`${base}?page=1&per_page=100`, { credentials: "include" });

      if (!response.ok) throw new Error(`Error: ${response.status}`);

      const json = await response.json();
      const data: Tournament[] = [...(json.data || [])];
      const pages: number = json.pagination?.pages || json.pages || json.total_pages || 1;
      if (pages > 1) {
        const rest = await Promise.all(
          Array.from({ length: pages - 1 }, (_, i) =>
            fetch(`${base}?page=${i + 2}&per_page=100`, { credentials: "include" })
              .then((r) => (r.ok ? r.json() : { data: [] }))
              .catch(() => ({ data: [] }))
          )
        );
        rest.forEach((r) => data.push(...(r.data || [])));
      }
      console.log("Tournament",data);
      const now = new Date();

      const sortedData = data.sort((a, b) => {
        const aStart = tournamentStart(a.start_date) ?? new Date(NaN);
        const aEnd = tournamentEnd(a.end_date) ?? new Date(NaN);
        const bStart = tournamentStart(b.start_date) ?? new Date(NaN);
        const bEnd = tournamentEnd(b.end_date) ?? new Date(NaN);

        const getStatusWeight = (start: Date, end: Date, cancelled: boolean) => {
          if (cancelled) return 3; // Cancelled always sorts last
          if (now >= start && now <= end) return 0;
          if (now < start) return 1;
          return 2;
        };

        const weightA = getStatusWeight(aStart, aEnd, isTournamentCancelled(a.status));
        const weightB = getStatusWeight(bStart, bEnd, isTournamentCancelled(b.status));

        if (weightA !== weightB) return weightA - weightB;
        // Live (weight 0): most recently created first.
        if (weightA === 0) {
          const aCreated = new Date(a.created_at).getTime() || 0;
          const bCreated = new Date(b.created_at).getTime() || 0;
          return bCreated - aCreated;
        }
        // Completed (weight 2): most recently ended first. Live/Upcoming:
        // unchanged — soonest to start first.
        if (weightA === 2) {
          // Most recently ended first; ties broken by most recently created.
          const byEnd = bEnd.getTime() - aEnd.getTime();
          if (byEnd !== 0) return byEnd;
          return (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0);
        }
        return aStart.getTime() - bStart.getTime();
      });

      setTournaments(sortedData);
    } catch (error) {
      console.error("Failed to fetch tournaments:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);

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

  // Filter Logic
  const filteredTournaments = useMemo(() => {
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

  // Pagination Logic
  const totalPages = Math.ceil(filteredTournaments.length / itemsPerPage);
  const currentItems = filteredTournaments.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const confirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${target.id}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      if (!res.ok) {
        setDeleteTarget(null);
        setStatusInfo({ type: 'error', title: 'Could not delete tournament', message: await apiErrorMessage(res, `“${target.name}” could not be deleted. Please try again.`) });
        return;
      }
      setTournaments((prev) => prev.filter((x) => x.id !== target.id));
      setDeleteTarget(null);
      setStatusInfo({ type: 'success', title: 'Tournament deleted', message: `“${target.name}” has been deleted.` });
    } catch {
      setDeleteTarget(null);
      setStatusInfo({ type: 'error', title: 'Could not delete tournament', message: await apiErrorMessage(null, '') });
    } finally {
      setDeleting(false);
    }
  };

  const closeCancel = () => { setCancelTarget(null); setCancelReason(''); setCancelReasonError(''); };

  const confirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    const reason = cancelReason.trim();
    if (!reason) { setCancelReasonError('Please tell us why this tournament is being cancelled.'); return; }
    if (reason.length < 5) { setCancelReasonError('Please give a little more detail (at least 5 characters).'); return; }
    const target = cancelTarget;
    setCancelling(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${target.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellation_reason: reason }),
      });
      if (!res.ok) {
        let message = await apiErrorMessage(res, `“${target.name}” could not be cancelled. Please try again.`);
        if (res.status === 409) message = 'This tournament can’t be cancelled because a match is in progress or the tournament is already completed.';
        closeCancel();
        setStatusInfo({ type: 'error', title: 'Could not cancel tournament', message });
        return;
      }
      setTournaments((prev) => prev.map((x) => x.id === target.id ? { ...x, status: 'cancelled', cancellation_reason: reason } : x));
      closeCancel();
      fetchTournaments(); // re-sort so cancelled tournaments move to the end
      setStatusInfo({ type: 'success', title: 'Tournament cancelled', message: `“${target.name}” has been cancelled.` });
    } catch {
      closeCancel();
      setStatusInfo({ type: 'error', title: 'Could not cancel tournament', message: await apiErrorMessage(null, '') });
    } finally {
      setCancelling(false);
    }
  };

  useEffect(() => {
    if (!cancelTarget) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !cancelling) closeCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelTarget, cancelling]);

  // Escape cancels the confirmation (unless a delete is in progress).
  useEffect(() => {
    if (!deleteTarget) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !deleting) setDeleteTarget(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deleteTarget, deleting]);

  // If a delete empties the last page, step back so the grid isn't blank.
  useEffect(() => {
    if (currentPage > 1 && currentPage > totalPages) setCurrentPage(Math.max(1, totalPages));
  }, [currentPage, totalPages]);


  if (loading) {
    return (
      <div className="bg-white p-6 rounded-[24px] border border-gray-200 animate-pulse">
        <div className="h-8 w-64 bg-gray-200 rounded mb-8"></div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="h-[320px] bg-gray-100 rounded-[20px]"></div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex justify-end mb-3">
        {can(PERM.tournamentCreate) && (
        <button
          onClick={() => setIsCreateModalOpen(true)}
          className="flex items-center gap-2 bg-[#0F1117] text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-slate-800 transition-colors"
        >
          <PlusSquare className="w-5 h-5" />
          Create Tournament
        </button>
        )}
      </div>

    <div className="bg-white p-6 rounded-[24px] border border-gray-200 shadow-xs w-full">
      {/* Header with Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">Active Tournaments</h2>

        <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
          <MatchTypeFilter
            value={matchTypeFilter}
            onChange={(v) => { setMatchTypeFilter(v); setCurrentPage(1); }}
          />
        <div className="relative w-full md:w-72">
          <input
            type="text"
            placeholder="Search tournaments..."
            value={searchQuery}
            onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1); // Reset to page 1 on search
            }}
            className="w-full pl-10 pr-4 py-2 bg-slate-50 text-slate-900 placeholder:text-slate-500 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
          />
          <SearchIcon className="absolute left-3 top-2.5 text-slate-600" />
        </div>
        </div>
      </div>

      {/* Grid Layout (4 Cols, 3 Rows Max per page) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {currentItems.length > 0 ? (
          currentItems.map((t) => {
            const stats = matchStats[t.id];
            const lifecycleStatus = statusFromStats(stats, t.start_date, t.end_date);
            const isCancelled = isTournamentCancelled(t.status);
            const isLive = lifecycleStatus === 'LIVE' && !isCancelled;
            // Expired (dates over, no teams, no fixtures): shown blurred and not openable (delete still works).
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
                    <div className="flex justify-between items-start">
                      <span className={`text-[10px] font-bold px-2 py-1 rounded-[6px] flex items-center gap-1 ${isCancelled ? CANCELLED_BADGE : TOURNAMENT_STATUS_BADGE[lifecycleStatus]}`}>
                        {isLive && <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse"></span>}
                        {isCancelled ? 'CANCELLED' : lifecycleStatus}
                      </span>
                      {canOwned(PERM.tournamentDelete, t) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDeleteTarget(t);
                        }}
                        className="p-1.5 bg-white/90 text-red-600 hover:bg-red-600 hover:text-white rounded-lg transition-colors cursor-pointer"
                        title="Delete Tournament"
                        aria-label={`Delete ${t.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-white/90 uppercase tracking-wider">{t.match_type || 'T20'}</p>
                  </div>
                </div>
                
                <div className="p-4 flex flex-col flex-grow">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h3 className="text-md font-semibold text-slate-800 leading-tight group-hover:text-blue-600 transition-colors truncate">
                      {t.name}
                    </h3>
                    {lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'EXPIRED' && !winnerDeclared[t.id] && !isCancelled && (
                      <div className="flex items-center gap-0.5 shrink-0">
                      {canOwned(PERM.tournamentEdit, t) && (
                      <button
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditTournamentId(t.id);
                        }}
                        className="p-1 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors shrink-0 cursor-pointer"
                        title="Edit Tournament"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      )}
                      {canOwned(PERM.tournamentCancel, t) && (
                      <button
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCancelTarget(t);
                          setCancelReason('');
                          setCancelReasonError('');
                        }}
                        className="p-1 text-amber-600 hover:bg-amber-50 rounded-lg transition-colors shrink-0 cursor-pointer"
                        title="Cancel Tournament"
                        aria-label={`Cancel ${t.name}`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                      )}
                      </div>
                    )}
                  </div>

                  <div  >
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
                    {/* shown whenever the final has been decided, even if the tournament's end date hasn't passed yet */}
                    {lifecycleStatus !== 'UPCOMING' && <TournamentWinner tournamentId={t.id} isSeries={t.type === 'bilateral_series'} onResolved={(has) => setWinnerDeclared((prev) => (!!prev[t.id] === has ? prev : { ...prev, [t.id]: has }))} />}

                    {lifecycleStatus === 'COMPLETED' || lifecycleStatus === 'EXPIRED' ? (
                      <div className="pt-2 text-[11px] font-semibold text-slate-500">{lifecycleStatus === 'EXPIRED' ? 'Tournament expired' : 'Tournament completed'}</div>
                    ) : (
                      <div className="pt-2">
                        <div className="flex items-center justify-between text-[10px]  text-slate-700 mb-1">
                          <span>TOURNAMENT PROGRESS</span>
                          <span className="text-emerald-600 font-bold">{progress}% Complete</span>
                        </div>
                        <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                          <div 
                            className="h-full bg-emerald-500 rounded-full transition-all duration-700" 
                            style={{ width: `${progress}%` }}
                          ></div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </Link>
            );
          })
        ) : (
          <div className="col-span-full text-slate-400 py-20 text-center font-medium">
            No tournaments match your search.
          </div>
        )}
      </div>
      </div>

      {/* Pagination Controls */}
<div className="flex items-center justify-center pt-6 gap-3">
  <button 
    disabled={currentPage === 1 || totalPages <= 1}
    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
    className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 bg-white border border-gray-200 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
  >
    <ChevronLeft className="w-4 h-4" /> Back
  </button>
  
  <div className="flex gap-1">
    {[...Array(totalPages)].map((_, i) => (
      <button
        key={i}
        onClick={() => setCurrentPage(i + 1)}
        className={`w-8 h-8 rounded-md text-sm font-semibold transition-all ${
          currentPage === i + 1 
            ? 'bg-[#0F1117] text-white shadow-md' 
            : 'text-slate-500 hover:bg-slate-100'
        }`}
      >
        {i + 1}
      </button>
    ))}
  </div>

  <button 
    disabled={currentPage === totalPages || totalPages <= 1}
    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
    className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 bg-white border border-gray-200 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
  >
    Next <ChevronRight className="w-4 h-4" />
  </button>
</div>

      <CreateTournamentModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreated={fetchTournaments}
      />

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !deleting && setDeleteTarget(null)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl text-center" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="w-14 h-14 mx-auto mb-3 bg-red-100 rounded-full flex items-center justify-center">
              <Trash2 className="w-7 h-7 text-red-500" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Delete tournament?</h3>
            <p className="text-sm text-slate-600 mt-2">
              Are you sure you want to delete <span className="font-semibold">“{deleteTarget.name}”</span>? This cannot be undone.
            </p>
            <div className="flex justify-center gap-3 mt-6">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={deleting}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? 'Deleting…' : 'Yes, delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !cancelling && closeCancel()}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl text-center" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="w-14 h-14 mx-auto mb-3 bg-amber-100 rounded-full flex items-center justify-center">
              <Ban className="w-7 h-7 text-amber-600" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Cancel tournament?</h3>
            <p className="text-sm text-slate-600 mt-2">
              Why do you want to cancel <span className="font-semibold">“{cancelTarget.name}”</span>?
            </p>
            <textarea
              value={cancelReason}
              onChange={(e) => { setCancelReason(e.target.value); if (cancelReasonError) setCancelReasonError(''); }}
              maxLength={500}
              rows={3}
              placeholder="Enter the reason for cancelling"
              className={`mt-4 w-full text-left text-sm text-slate-900 placeholder:text-slate-400 bg-slate-50 border rounded-xl px-3 py-2 resize-none focus:outline-none focus:ring-2 focus:ring-amber-500/20 ${cancelReasonError ? 'border-red-400' : 'border-slate-300 focus:border-amber-500'}`}
              autoFocus
            />
            {cancelReasonError && <p className="text-xs text-red-600 mt-1 text-left">{cancelReasonError}</p>}
            <div className="flex justify-center gap-3 mt-5">
              <button
                onClick={closeCancel}
                disabled={cancelling}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                Keep Tournament
              </button>
              <button
                onClick={confirmCancel}
                disabled={cancelling}
                className="px-4 py-2 text-sm font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-60"
              >
                {cancelling ? 'Cancelling…' : 'Cancel Tournament'}
              </button>
            </div>
          </div>
        </div>
      )}

      <StatusModal
        isOpen={!!statusInfo}
        onClose={() => setStatusInfo(null)}
        type={statusInfo?.type ?? 'success'}
        title={statusInfo?.title ?? ''}
        message={statusInfo?.message ?? ''}
      />

      <EditTournamentModal
        isOpen={!!editTournamentId}
        onClose={() => setEditTournamentId(null)}
        onUpdated={fetchTournaments}
        tournamentId={editTournamentId || ''}
      />
    </div>
  );
}

// Minimal Icons for cleaner code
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




const SearchIcon = ({ className }: { className?: string }) => (
  <svg className={className} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
);


// import React from 'react';
// import Image from 'next/image'; 
// import stadiumImage from '../../../../public/stadium.png'; 



// export default function ActiveTournaments() {
//   const tournaments = Array(4).fill({
//     name: 'ICC Men\'s T20 World Cup 2024',
//     format: 'T20 INTERNATIONAL',
//     teams: 20,
//     location: 'USA & West Indies',
//     completion: 65,
//   });

//   return (
//     <div className="bg-white p-6 md:p-4 rounded-[24px] border border-gray-200 shadow-xs flex-grow w-full overflow-hidden">
//       <div className="flex items-center justify-between mb-2">
//         <h2 className="text-lg md:text-xl font-bold text-slate-900 tracking-tight">Active Tournaments</h2>
//       </div>

//       <div className="flex gap-4 md:gap-6 overflow-x-auto pb-6 scrollbar-hide">
//         {tournaments.map((t, i) => (
//           <div key={i} className="min-w-[320px] md:min-w-[350px] flex-1 border border-slate-100 rounded-[20px] bg-white overflow-hidden group">
//             <div className="relative aspect-[16/5] overflow-hidden">
//               <Image 
//                 src={stadiumImage} 
//                 alt="Stadium" 
//                 fill 
//                 className="object-cover group-hover:scale-105 transition-transform duration-300"
//               />
//               <div className="absolute inset-0 bg-black/40 p-4 flex flex-col justify-between">
//                 <div className="flex justify-end items-end">
//                   <span className={`text-[10px] font-bold px-2 py-1 rounded-[6px] flex items-center gap-1 ${
//                     i === 0 ? 'bg-[#ef4444] text-white' : 'bg-[#1e7f64] text-white'
//                   }`}>
//                     {i === 0 && <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse"></span>}
//                     {i === 0 ? 'LIVE' : 'UPCOMING'}
//                   </span>
//                 </div>
//                 <div>
//                     <p className="text-xs font-semibold text-gray-100 uppercase tracking-wider">{t.format}</p>
//                 </div>
//               </div>
//             </div>
            
//             <div className="p-3">
//               <h3 className="text-md font-semibold text-slate-800 leading-tight mb-2 tracking-tight">{t.name}</h3>
              
//               <div className="flex items-center gap-4 text-slate-500 text-sm mb-4">
//                 <div className="flex items-center gap-1.5">
//                     <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">
//   <ellipse cx="12" cy="16.5" rx="6" ry="2.5" stroke="#808898" strokeWidth="1.5" strokeLinejoin="round"/>
//   <circle cx="12" cy="8" r="3" stroke="#808898" strokeWidth="1.5" strokeLinejoin="round"/>
//   <path d="M6.44824 13.2617C5.53706 13.756 4.83407 14.3699 4.41992 15.0596C4.17325 15.1255 3.9467 15.2008 3.74316 15.2822C3.34305 15.4423 3.06937 15.6142 2.9082 15.7666C2.74873 15.9175 2.75 15.9965 2.75 16C2.75 16.0035 2.74873 16.0825 2.9082 16.2334C3.06937 16.3858 3.34305 16.5577 3.74316 16.7178C3.8315 16.7531 3.92468 16.7858 4.02148 16.8184C4.10001 17.4499 4.40998 18.0442 4.9043 18.5771C4.26833 18.468 3.68596 18.3105 3.18555 18.1104C2.68105 17.9085 2.22269 17.6492 1.87793 17.3232C1.53149 16.9956 1.25 16.5488 1.25 16C1.25 15.4512 1.53149 15.0044 1.87793 14.6768C2.22269 14.3508 2.68105 14.0915 3.18555 13.8896C4.06942 13.5361 5.20852 13.3131 6.44824 13.2617Z" fill="#808898"/>
//   <path d="M17.5518 13.2617C18.7915 13.3131 19.9306 13.5361 20.8145 13.8896C21.319 14.0915 21.7773 14.3508 22.1221 14.6768C22.4685 15.0044 22.75 15.4512 22.75 16C22.75 16.5488 22.4685 16.9956 22.1221 17.3232C21.7773 17.6492 21.319 17.9085 20.8145 18.1104C20.3138 18.3106 19.7311 18.468 19.0947 18.5771C19.5893 18.0441 19.899 17.45 19.9775 16.8184C20.0747 16.7857 20.1682 16.7532 20.2568 16.7178C20.657 16.5577 20.9306 16.3858 21.0918 16.2334C21.2513 16.0825 21.25 16.0035 21.25 16C21.25 15.9965 21.2513 15.9175 21.0918 15.7666C20.9306 15.6142 20.657 15.4423 20.2568 15.2822C20.053 15.2007 19.8261 15.1255 19.5791 15.0596C19.1649 14.3701 18.4628 13.7559 17.5518 13.2617Z" fill="#808898"/>
//   <path d="M17 6.25C18.5188 6.25 19.75 7.48122 19.75 9C19.75 10.5188 18.5188 11.75 17 11.75C16.5144 11.7499 16.0591 11.6223 15.6631 11.4014C16.0061 11.0321 16.294 10.6114 16.5137 10.1514C16.6632 10.2146 16.8274 10.25 17 10.25C17.6904 10.25 18.25 9.69036 18.25 9C18.25 8.30964 17.6904 7.75 17 7.75C16.998 7.75 16.9961 7.74999 16.9941 7.75C16.9686 7.23137 16.8632 6.73384 16.6914 6.26855C16.7928 6.25722 16.8956 6.25001 17 6.25Z" fill="#808898"/>
//   <path d="M7 6.25C7.10405 6.25 7.20657 6.2573 7.30762 6.26855C7.13591 6.73372 7.03139 7.23152 7.00586 7.75C7.00391 7.74999 7.00195 7.75 7 7.75C6.30964 7.75 5.75 8.30964 5.75 9C5.75 9.69036 6.30964 10.25 7 10.25C7.17225 10.25 7.33604 10.2144 7.48535 10.1514C7.70493 10.6113 7.99302 11.0321 8.33594 11.4014C7.94011 11.622 7.48536 11.75 7 11.75C5.48122 11.75 4.25 10.5188 4.25 9C4.25 7.48122 5.48122 6.25 7 6.25Z" fill="#808898"/>
// </svg>
//                   <span>{t.teams} Teams</span>
//                 </div>
//                 <span>•</span>
//                 <div className="flex items-center gap-1.5">
//                     <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20" fill="none">
//   <path d="M11.667 7.50023C11.667 8.42071 10.9208 9.1669 10.0003 9.1669C9.07985 9.1669 8.33366 8.42071 8.33366 7.50023C8.33366 6.57976 9.07985 5.83357 10.0003 5.83357C10.9208 5.83357 11.667 6.57976 11.667 7.50023Z" stroke="#808898" strokeWidth="1.3"/>
//   <path d="M15.8337 7.38119C15.8337 9.28483 14.4187 11.6641 12.869 13.2526C11.8496 14.2975 10.7719 15.0002 10.0003 15.0002C9.22877 15.0002 8.15105 14.2975 7.13163 13.2526C5.58196 11.6641 4.16699 9.28483 4.16699 7.38119C4.16699 4.22527 6.77866 1.6669 10.0003 1.6669C13.222 1.6669 15.8337 4.22527 15.8337 7.38119Z" stroke="#808898" strokeWidth="1.3"/>
//   <path d="M12.6285 13.4914C15.4742 13.8464 17.5 14.7611 17.5 15.8336C17.5 17.2143 14.1421 18.3336 10 18.3336C5.85786 18.3336 2.5 17.2143 2.5 15.8336C2.5 14.7611 4.52584 13.8464 7.37151 13.4914" stroke="#808898" strokeWidth="1.3" strokeLinecap="round"/>
// </svg>
//                   <span>{t.location}</span>
//                 </div>
//               </div>

//               <div className="mb-3">
//                 <div className="flex items-center justify-between text-xs  uppercase text-slate-800 mb-2">
//                   <span>Tournament Progress</span>
//                   <span className="text-[#2AA430] font-semibold">{t.completion}% Complete</span>
//                 </div>
//                 <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
//                     <div className="h-full bg-[#2AA430] rounded-full " style={{ width: `${t.completion}%` }}></div>
//                 </div>
//               </div>

//               <div className="flex items-center justify-end">
//                 <button className="text-sm font-bold text-slate-700 hover:text-green-500 transition-colors flex items-center gap-1">
//                   View Details
//                   <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M9 18l6-6-6-6"/></svg>
//                 </button>
//               </div>
//             </div>
//           </div>
//         ))}
//       </div>
//     </div>
//   );
// }




