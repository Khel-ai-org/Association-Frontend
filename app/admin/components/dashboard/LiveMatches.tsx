// components/dashboard/LiveMatches.tsx
"use client"

import { useEffect, useState, useMemo, useRef } from 'react';
import Link from 'next/link';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { Fixture } from '../../types/tournament';
import { isTournamentCancelled } from '../../utils/tournamentStatus';
import { createLogger } from '@/app/utils/logger';

const log = createLogger('LiveMatches');

interface TournamentSummary {
  id: string;
  name: string;
  end_date?: string;
  status?: string;
}

// One row per tournament fixture, flattened for display — built entirely
// from the scoring-API's own `/tournaments/:externalId/matches` fixtures,
// not from the core backend's `/matches/active-matches` aggregate endpoint.
interface DashboardMatch {
  key: string;
  linkId: string | null; // `fixture.match_id` once linked to a live match — null until then
  matchNumber: number;
  teamA: string;
  teamB: string;
  scheduledDate: string | null;
  status: 'Live' | 'Upcoming' | 'Expired' | 'Recent';
  tournamentId: string;
  tournamentName: string;
}

// Statuses of a linked match that mean it is over / will not be played, so it doesn't belong
// in Live & Upcoming. Anything else that isn't live (e.g. "scheduled", "upcoming", "not started")
// is a match still to be played and is shown as Upcoming.
const SETTLED_STATUSES = new Set([
  'completed', 'finished', 'abandoned', 'cancelled', 'canceled', 'no_result', 'noresult',
  'forfeited', 'walkover', 'result', 'closed', 'ended',
]);
const LIVE_STATUSES = new Set(['in_progress', 'live']);
// Settled matches that actually finished with a result — these feed the "Recent" tab.
const COMPLETED_STATUSES = new Set(['completed', 'finished', 'result', 'ended']);
const RECENT_LIMIT = 4;
const normalizeStatus = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s-]+/g, '_') : '');

const SCORING_API_BASE = process.env.NEXT_PUBLIC_Backend_URL || "http://localhost:5500/api/v1";

export default function LiveMatches() {
  const [dashboardMatches, setDashboardMatches] = useState<DashboardMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<'Live' | 'Upcoming' | 'Recent'>('Live');
  const [loadError, setLoadError] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  // Cards sit in a horizontal strip; arrows let the admin reach cards that are off-screen.
  const scrollCards = (dir: 1 | -1) => scrollRef.current?.scrollBy({ left: dir * 320, behavior: 'smooth' });

  useEffect(() => {
    const fetchAll = async () => {
      setLoading(true);
      try {
        // 1. List every tournament (the scoring API's own ids key the fixtures).
        const listRes = await fetch(`${SCORING_API_BASE}/api/v1/tournaments?per_page=100`, {
          method: 'GET',
          credentials: 'include',
        });
        log.debug('tournament list response', { status: listRes.status });
        if (!listRes.ok) {
          log.error('failed to list tournaments', { status: listRes.status });
          return;
        }
        const listJson = await listRes.json();
        // Cancelled tournaments never show their matches on the dashboard.
        const resolved: TournamentSummary[] = ((listJson?.data || []) as TournamentSummary[]).filter((t) => !isTournamentCancelled(t.status));

        // 2. Fetch fixtures for every tournament.
        const fixtureResults = await Promise.all(
          resolved
            .map(async (t) => {
              try {
                const res = await fetch(
                  `${SCORING_API_BASE}/api/v1/tournaments/${t.id}/matches`,
                  { credentials: 'include',
                    method: 'GET',
                    headers: { 'Content-Type': 'application/json' },
                  }
                );
                if (!res.ok) {
                  log.warn('fixtures request failed', { tournamentId: t.id, status: res.status });
                  return [];
                }
                const data = await res.json();
                const fixtures: Fixture[] = Array.isArray(data) ? data : data?.matches || [];
                return fixtures.map((fixture) => ({ fixture, tournament: t }));
              } catch (error) {
                console.error(`Failed to fetch fixtures for tournament ${t.id}:`, error);
                return [];
              }
            })
        );

        // 4. Flatten, derive Live/Upcoming/Expired status, drop anything Finished.
        const withStatus = fixtureResults.flat().map(({ fixture, tournament }) => {
          const isLinked = !!(fixture.match && fixture.match_id);
          const liveStatus = isLinked ? normalizeStatus(fixture.match?.status) : '';
          return { fixture, tournament, isLinked, liveStatus };
        });

        const flattened: DashboardMatch[] = withStatus
          // This widget only has 3 states (Live/Upcoming/Expired) — any
          // fixture with a real, already-settled status (Completed, Finished,
          // Abandoned, Cancelled, No Result, ...) doesn't fit any of them and
          // is done anyway, so it's dropped here rather than being
          // misclassified as "Expired" just because its date has passed.
          .filter(({ fixture, liveStatus }) => {
            const keep = !SETTLED_STATUSES.has(liveStatus) || COMPLETED_STATUSES.has(liveStatus);
            if (!keep) log.debug('dropped (settled)', { fixtureId: fixture.id, status: liveStatus });
            return keep;
          })
          .map(({ fixture, tournament, isLinked, liveStatus }) => {
            // Never went Live but its scheduled date has already passed (or
            // the tournament itself has ended) — show it as Expired instead
            // of leaving it mislabeled Upcoming.
            // A match with its own scheduled date is judged by that date; the tournament's end
            // date is only used as a fallback when the match has no date yet.
            const tournamentEnded = !!tournament.end_date && new Date(tournament.end_date) < new Date();
            const isOverdue = fixture.scheduled_date
              ? new Date(fixture.scheduled_date) < new Date()
              : tournamentEnded;
            const status: DashboardMatch['status'] =
              COMPLETED_STATUSES.has(liveStatus)
                ? 'Recent'
                : LIVE_STATUSES.has(liveStatus)
                ? 'Live'
                : isOverdue
                ? 'Expired'
                : 'Upcoming';
            return {
              key: fixture.id,
              linkId: isLinked ? fixture.match_id : null,
              matchNumber: fixture.match_number,
              teamA: fixture.home_team?.name || 'TBD',
              teamB: fixture.away_team?.name || 'TBD',
              scheduledDate: fixture.scheduled_date,
              status,
              tournamentId: tournament.id,
              tournamentName: tournament.name,
            };
          })
          // This widget only shows what still needs playing — Expired
          // (overdue, never-scheduled) matches are computed above for their
          // own sake but don't belong here; they're dropped same as
          // Completed/Finished were.
          .filter((m) => m.status !== 'Expired')
          // An Upcoming match whose teams aren't decided yet (TBD) isn't shown here.
          .filter((m) => m.status === 'Live' || m.status === 'Recent' || (m.teamA !== 'TBD' && m.teamB !== 'TBD'))
          .sort((a, b) => {
            if (!a.scheduledDate) return 1;
            if (!b.scheduledDate) return -1;
            return new Date(a.scheduledDate).getTime() - new Date(b.scheduledDate).getTime();
          });

        log.info('dashboard matches built', {
          tournaments: resolved.length,
          fixtures: withStatus.length,
          live: flattened.filter((m) => m.status === 'Live').length,
          upcoming: flattened.filter((m) => m.status === 'Upcoming').length,
        });
        setDashboardMatches(flattened);
      } catch (error) {
        console.error("Failed to fetch live/upcoming matches:", error);
        setLoadError('Could not load matches. Please check your internet connection and refresh the page.');
      } finally {
        setLoading(false);
      }
    };
    fetchAll();
  }, []);

  // The 4 most recently completed matches (newest first).
  const recentMatches = useMemo(() => {
    return dashboardMatches
      .filter((m) => m.status === 'Recent')
      .sort((a, b) => (b.scheduledDate ? new Date(b.scheduledDate).getTime() : 0) - (a.scheduledDate ? new Date(a.scheduledDate).getTime() : 0))
      .slice(0, RECENT_LIMIT);
  }, [dashboardMatches]);

  const filteredMatches = useMemo(() => {
    const source = activeTab === 'Recent' ? recentMatches : dashboardMatches;
    return source.filter((m) => {
      if (m.status !== activeTab) return false;
      const searchTerm = searchQuery.trim().toLowerCase();
      return (
        m.teamA.toLowerCase().includes(searchTerm) ||
        m.teamB.toLowerCase().includes(searchTerm) ||
        m.matchNumber?.toString().includes(searchTerm)
      );
    });
  }, [dashboardMatches, recentMatches, searchQuery, activeTab]);

  const liveCount = useMemo(() => dashboardMatches.filter((m) => m.status === 'Live').length, [dashboardMatches]);
  const upcomingCount = useMemo(() => dashboardMatches.filter((m) => m.status === 'Upcoming').length, [dashboardMatches]);

  const recentCount = recentMatches.length;

  const uniqueTournamentIds = Array.from(new Set(dashboardMatches.map((m) => m.tournamentId)));

  if (loading) return <div className="p-10 text-center animate-pulse">Loading matches...</div>;

  return (
    <div className="bg-white p-4 md:p-5 rounded-[24px] border border-slate-100 shadow-xs">
      <style jsx global>{`
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
      `}</style>

      <div className="flex flex-col sm:flex-row justify-between items-center mb-4 gap-4">
        <h2 className="text-lg font-bold text-[#0D0D12] whitespace-nowrap">Live & Upcoming Matches</h2>

        <div className="flex items-center gap-4 w-full sm:w-auto justify-between sm:justify-end">
          <div className="relative flex-grow sm:flex-grow-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              placeholder="Search by ID or Team..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9 pr-4 py-1.5 text-sm border border-slate-200 rounded-lg w-full sm:w-64 transition-all text-slate-500"
            />
          </div>
        </div>
      </div>

      <div className="flex bg-slate-50 rounded-xl border border-slate-100 p-1 w-full sm:w-fit mb-4">
        {(['Live', 'Upcoming', 'Recent'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`flex-1 sm:flex-none px-4 py-1.5 text-sm font-medium transition-all rounded-lg cursor-pointer ${
              activeTab === tab
                ? 'bg-white shadow-sm text-slate-700 border border-slate-100'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {tab} ({tab === 'Live' ? liveCount : tab === 'Upcoming' ? upcomingCount : recentCount})
          </button>
        ))}
      </div>

      {loadError && (
        <p className="mb-3 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{loadError}</p>
      )}

      <div className="relative">
        {filteredMatches.length > 3 && (
          <>
            <button onClick={() => scrollCards(-1)} aria-label="Previous matches" className="hidden md:flex absolute -left-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 items-center justify-center rounded-full bg-white border border-slate-200 shadow hover:bg-slate-50 cursor-pointer">
              <ChevronLeft className="w-4 h-4 text-slate-700" />
            </button>
            <button onClick={() => scrollCards(1)} aria-label="Next matches" className="hidden md:flex absolute -right-3 top-1/2 -translate-y-1/2 z-10 w-8 h-8 items-center justify-center rounded-full bg-white border border-slate-200 shadow hover:bg-slate-50 cursor-pointer">
              <ChevronRight className="w-4 h-4 text-slate-700" />
            </button>
          </>
        )}
      <div ref={scrollRef} className="overflow-x-auto py-2 scroll-smooth">
        <div className="flex flex-nowrap gap-4 md:gap-6">
          {filteredMatches.map((m) => {
            const isLive = m.status === 'Live';
            const teamA = m.teamA;
            const teamB = m.teamB;

            const card = (
              <div className="p-3 rounded-[20px] border border-slate-100 relative bg-gray-50/30 cursor-pointer hover:border-blue-200 hover:shadow-md transition-all h-full">
                <span className={`absolute top-4 left-1/2 -translate-x-1/2 text-white text-[10px] px-2 py-0.5 rounded-md font-bold uppercase tracking-wider ${
                  isLive ? 'bg-[#D11B1B]' : m.status === 'Expired' ? 'bg-amber-600' : m.status === 'Recent' ? 'bg-slate-600' : 'bg-green-500'
                }`}>
                  {m.status}
                </span>

                <p className="text-center text-[13px] text-black mt-6 mb-4 font-medium">Match {m.matchNumber}</p>

                <div className="flex justify-between items-center px-1">
                  <div className="text-center">
                    <div className="flex flex-row gap-2 sm:gap-4 items-center justify-center mb-1">
                      <div className="w-8 h-8 sm:w-10 sm:h-10 bg-yellow-300 rounded-full mb-2 mx-auto overflow-hidden flex items-center justify-center text-[10px] font-bold text-slate-900">
                        {teamA.substring(0, 2).toUpperCase()}
                      </div>
                      <p className="font-bold text-black text-xs sm:text-sm">{teamA}</p>
                    </div>
                  </div>

                  <span className="text-[#D23624] font-semibold text-[10px] sm:text-xs bg-white p-1.5 sm:p-2 rounded-full shadow-sm">Vs</span>

                  <div className="text-center">
                    <div className="flex flex-row gap-2 sm:gap-4 items-center justify-center mb-2">
                      <p className="font-bold text-black text-xs sm:text-sm">{teamB}</p>
                      <div className="w-8 h-8 sm:w-10 sm:h-10 bg-indigo-300 rounded-full mb-2 mx-auto overflow-hidden flex items-center justify-center text-[10px] font-bold text-slate-900">
                        {teamB.substring(0, 2).toUpperCase()}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-4 text-center">
                  <p className="text-[13px] sm:text-[15px] text-slate-900">
                    Date - {m.scheduledDate ? new Date(m.scheduledDate).toLocaleDateString('en-GB') : 'Date TBD'}
                  </p>
                  {uniqueTournamentIds.length > 1 && (
                    <p className="text-[10px] sm:text-[11px] text-slate-400 mt-1 uppercase font-semibold">
                      {m.tournamentName}
                    </p>
                  )}
                </div>
              </div>
            );

            return (
              <div
                key={m.key}
                className="block transition-transform hover:scale-[1.02] active:scale-95 flex-none w-[280px] sm:w-[300px] md:w-[calc(33.33%-16px)] lg:w-[calc(25%-18px)]"
              >
                {m.linkId ? <Link href={`/admin/ground/matchdetail/${m.linkId}`}>{card}</Link> : card}
              </div>
            );
          })}

          {filteredMatches.length === 0 && (
             <div className="w-full py-10 text-center text-slate-400 italic">
                {searchQuery ? `No matches found matching "${searchQuery}"` : `No ${activeTab.toLowerCase()} matches found.`}
             </div>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
