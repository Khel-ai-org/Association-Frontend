"use client";

import React, { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, ChevronLeft, ChevronRight, Users, FileSpreadsheet, CalendarClock, CalendarDays, X, ExternalLink, ChevronDown, Check } from 'lucide-react';
import { Fixture, Ground } from '../../types/tournament';
import ScheduleMatchModal from './ScheduleMatchModal';
import TournamentWinner from './TournamentWinner';
import { progressFromStats, statusFromStats, tournamentMatchStats, TOURNAMENT_STATUS_BADGE, isTournamentCancelled, CANCELLED_BADGE, formatTournamentDateRange } from '../../utils/tournamentStatus';
import { usePermissions } from '../../hooks/usePermissions';
import { PERM } from '../../access/accessMap';
import { useAssignmentScope } from '../../hooks/useAssignmentScope';

interface TournamentDetails {
  id: string;
  name: string;
  team_count: number;
  location: string | null;
  start_date: string;
  end_date: string;
  match_type?: string;
  test_days?: number | null;
  type?: string | null;
  status?: string;
  cancellation_reason?: string | null;
  grounds?: Ground[];
}

// Unified row shown in the table: either a fixture linked to a real live
// match, a fixture still awaiting scheduling, or a legacy core match record
// with no fixture behind it at all.
interface MatchRow {
  key: string;
  linkId: string | null; // navigate to match details using this id directly
  matchLabel: string;
  team1: string;
  team2: string;
  date: string | null;
  time: string;
  statusLabel: string;
  badgeColor: string;
  type: string;
  matchType: string; // format of the linked live match (T10 / T20 / ODI / Test); '' until the match is scheduled
  searchText: string;
  isLinked: boolean; // true = "Already Scheduled" (match + match_id present); false = needs "Schedule Match"
  groundId?: string;
  venueName: string; // '' when no venue is set yet
  fixture?: Fixture;
}

interface UpcomingMatchesProps {
  tournamentId: string | null;
  selectedGroundId?: string | null;
  selectedMatchId?: string | null;
  onSelectMatch?: (id: string) => void;
}

// Short team name: 1 word -> first 3 letters ("India" -> "IND"), 2 words -> both initials ("Punjab Kings" -> "PK"),
// 3+ words -> first 3 initials ("Kolkata Knight Riders" -> "KKR").
const shortTeamName = (name?: string | null) => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase();
};

// 't10' -> 'T10', 'test' -> 'Test'
const formatMatchFormat = (value: unknown) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  return text.toLowerCase() === 'test' ? 'Test' : text.toUpperCase();
};

// "YYYY-MM-DD" of an ISO date-time in the user's local timezone.
const toLocalDayKey = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const UpcomingMatches: React.FC<UpcomingMatchesProps> = ({
  tournamentId,
  selectedGroundId,
  selectedMatchId,
}) => {
  const router = useRouter();
  // View-only users (Umpire, Referee) get no scoring/scheduling actions here.
  const { can } = usePermissions();
  const canScore = can(PERM.matchScore);
  const canToss = can(PERM.matchTossSet);
  const canReschedule = can(PERM.matchReschedule);
  const canLink = can(PERM.matchLink);
  const { restricted, isTournamentAssigned, isMatchAssigned } = useAssignmentScope();
  const [tournament, setTournament] = useState<TournamentDetails | null>(null);
  const [activeFilter, setActiveFilter] = useState('All');
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!filterOpen) return;
    const onDown = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) setFilterOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFilterOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [filterOpen]);
  const [searchQuery, setSearchQuery] = useState("");
  // Day-wise filter: a plain "YYYY-MM-DD" (empty = all days).
  const [dayFilter, setDayFilter] = useState('');
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [loading, setLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [scheduleFixture, setScheduleFixture] = useState<Fixture | null>(null);
  const [isEditingSchedule, setIsEditingSchedule] = useState(false);
  // Ticks so a scheduled match's "Starts at ..." flips to "Start Match" on its own.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);

  const itemsPerPage = 12;
  const filters = ['All', 'Live', 'Upcoming', 'Expired', 'Finished', 'Abandoned', 'Cancelled'];

  // --- Fetch Tournament Details ---
  useEffect(() => {
    const fetchTournamentDetails = async () => {
      if (!tournamentId) return;
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${tournamentId}`, {
          method: 'GET',
          credentials: 'include'
        });
        if (response.ok) {
          const data = await response.json();
          setTournament(data);
        }
      } catch (error) {
        console.error("Error fetching tournament details:", error);
      }
    };

    fetchTournamentDetails();
  }, [tournamentId]);

  // --- Progress Calculation ---
  // Teams actually added to this tournament (undefined until loaded); used for the Expired status.
  const [teamCount, setTeamCount] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!tournamentId) return;
    let cancelled = false;
    fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${tournamentId}/teams`, { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d) setTeamCount((Array.isArray(d) ? d : d?.teams || []).length); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [tournamentId]);
  const matchStats = useMemo(() => tournamentMatchStats(fixtures, teamCount), [fixtures, teamCount]);
  const calculateProgress = () => progressFromStats(matchStats, tournament?.start_date, tournament?.end_date);
  const lifecycleStatus = statusFromStats(matchStats, tournament?.start_date, tournament?.end_date);

  // --- Fetch scoring-API fixtures (new) ---
  const fetchFixtures = async (id: string) => {
    setLoading(true);
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${id}/matches`,
        {
          method: 'GET',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        }
      );
      if (response.ok) {
        const data = await response.json();
        console.log("Fetched fixtures:", data);
        // Match Referees only see the matches they are assigned to (all of them if assigned to the whole tournament).
        const all: Fixture[] = Array.isArray(data) ? data : data?.matches || [];
        setFixtures(restricted && !isTournamentAssigned(id) ? all.filter((f) => isMatchAssigned(f.match_id)) : all);
      }
    } catch (error) {
      console.error("Error fetching fixtures:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tournamentId) fetchFixtures(tournamentId);
  }, [tournamentId]);

  const handleExport = () => {
    window.location.href = `${process.env.NEXT_PUBLIC_Backend_URL}/export/auth?tournamentId=${tournamentId}`;
  };

  // 'semifinal_1' -> 'Semifinal 1', 'eliminator' -> 'Eliminator'
  const formatMatchType = (type: string) =>
    type
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

  // --- Build rows directly from scoring-API fixtures ---
  // A fixture is only "Already Scheduled" once BOTH `match` and `match_id`
  // are populated (i.e. it's been linked to a real live/scoreable match) —
  // navigate to match details using `match_id` directly, no lookup needed.
  // Until then, `venue`/`scheduled_date` may already be set (round-robin at
  // generation time), which is shown in its own Venue column, not the Action
  // column — the Action column only reflects link status.
  const tournamentCancelled = isTournamentCancelled(tournament?.status);
  const rows: MatchRow[] = useMemo(() => {
    const fixtureRows: MatchRow[] = fixtures.map((fixture) => {
      const isLinked = !!(fixture.match && fixture.match_id);

      const label = fixture.group
        ? `Match ${fixture.match_number} (${fixture.group.name})`
        : fixture.match_type !== 'group'
        ? `Match ${fixture.match_number} (${formatMatchType(fixture.match_type)})`
        : `Match ${fixture.match_number}`;

      const team1 = fixture.home_team?.name || 'TBD';
      const team2 = fixture.away_team?.name || 'TBD';

      let statusLabel = 'Upcoming';
      let badgeColor = 'bg-green-500';
      let type = 'Upcoming';
      if (isLinked) {
        // Once linked, the nested live match's own `status` field is the
        // real source of truth — not this fixture/schedule row's own status.
        const liveStatus = fixture.match?.status;
        const normalized = typeof liveStatus === 'string' ? liveStatus.toLowerCase() : '';
        if (normalized === 'in_progress' || normalized === 'live') {
          statusLabel = 'Live';
          badgeColor = 'bg-[#D11B1B]';
          type = 'Live';
        } else if (normalized === 'completed' || normalized === 'finished') {
          statusLabel = 'Completed';
          badgeColor = 'bg-emerald-600';
          type = 'Finished';
        } else if (normalized === 'abandoned') {
          statusLabel = 'Abandoned';
          badgeColor = 'bg-gray-700';
          type = 'Abandoned';
        } else if (['scheduled', 'upcoming', 'not_started', 'yet_to_start', 'pending', 'toss'].includes(normalized.replace(/[\s-]+/g, '_'))) {
          // Scheduled but not live yet — keeps its own "Scheduled" badge as before;
          // `type` stays 'Upcoming' only so the Expired check below can apply.
          statusLabel = formatMatchType(normalized);
          badgeColor = 'bg-slate-500';
        } else if (typeof liveStatus === 'string' && liveStatus) {
          // Any other real, already-known status (Cancelled, No Result,
          // etc.) — not "never happened", so it must NOT fall into the
          // Expired check below. `type` has to move off 'Upcoming' here too,
          // not just `statusLabel`, or the date check below clobbers it.
          statusLabel = formatMatchType(liveStatus);
          badgeColor = 'bg-slate-500';
          type = statusLabel;
        }
      }
      // Still sitting as "Upcoming" (never went live) but the whole tournament
      // has already ended — surface that as its own state instead of silently
      // calling it "Upcoming" forever. A passed scheduled date alone does not expire it.
      // The tournament runs through the whole last day — it only ends at 11:59 PM
      // (local) on its end date, not at the start of it.
      let tournamentEnded = false;
      if (tournament?.end_date) {
        const [y, m, d] = tournament.end_date.slice(0, 10).split('-').map(Number);
        const endOfLastDay = new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
        tournamentEnded = !Number.isNaN(endOfLastDay.getTime()) && endOfLastDay < new Date();
      }
      // Any match that never went live / finished (Upcoming, Scheduled or any other
      // not-started status) expires with the tournament; only real end states stay.
      const neverStarted = !['Live', 'Finished', 'Abandoned'].includes(type) && !/cancel|no result|abort/i.test(type);
      if (neverStarted && tournamentEnded) {
        statusLabel = 'Expired';
        badgeColor = 'bg-amber-600';
        type = 'Expired';
      }
      // A cancelled tournament: every match that never went live / finished is cancelled too.
      if (tournamentCancelled && neverStarted) {
        statusLabel = 'Cancelled';
        badgeColor = 'bg-amber-600';
        type = 'Cancelled';
      }

      return {
        key: `fixture-${fixture.id}`,
        linkId: isLinked ? fixture.match_id : null,
        matchLabel: label,
        team1,
        team2,
        date: fixture.scheduled_date,
        time: fixture.scheduled_date
          ? `${new Date(fixture.scheduled_date).toLocaleDateString('en-GB')}, ${new Date(fixture.scheduled_date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
          : 'TBD',
        statusLabel,
        badgeColor,
        type,
        matchType: formatMatchFormat(fixture.match?.match_type),
        searchText: `${fixture.match_number} ${team1} ${team2}`,
        isLinked,
        groundId: fixture.venue_id || fixture.venue || undefined,
        // `venue` is the ground name (older records hold the ground id) — prefer the tournament's ground by id.
        venueName:
          tournament?.grounds?.find((g) => g.id === (fixture.venue_id || fixture.venue))?.name || fixture.venue || '',
        fixture,
      };
    });

    // Status order: Live, Upcoming/Scheduled, Finished, Abandoned, Expired (Cancelled and anything else last).
    // Within a status: earliest date first; no date goes last, ties keep match-number order.
    const STATUS_ORDER = ['Live', 'Upcoming', 'Finished', 'Abandoned', 'Expired'];
    const rank = (r: MatchRow) => {
      const i = STATUS_ORDER.indexOf(r.type);
      return i === -1 ? STATUS_ORDER.length : i;
    };
    const time = (r: MatchRow) => (r.date ? new Date(r.date).getTime() : Infinity);
    return fixtureRows.sort((x, y) => {
      if (rank(x) !== rank(y)) return rank(x) - rank(y);
      const d = time(x) - time(y);
      if (d !== 0 && !Number.isNaN(d)) return d;
      return (x.fixture?.match_number ?? 0) - (y.fixture?.match_number ?? 0);
    });
  }, [fixtures, tournament?.end_date, tournament?.grounds, tournamentCancelled]);

  // Search & Filter Logic
  const filtered = rows.filter((r) => {
    const matchesSearch = r.searchText.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesFilter = activeFilter === 'All' || r.type === activeFilter;
    // Compare on the user's local calendar day, same as the Date/Time column.
    const matchesDay = !dayFilter || (!!r.date && toLocalDayKey(r.date) === dayFilter);
    return matchesSearch && matchesFilter && matchesDay;
  });

  const totalPages = Math.ceil(filtered.length / itemsPerPage) || 1;
  const currentItems = filtered.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  return (
    <div className="space-y-6">
      {/* Tournament Header */}
      {tournament && (
        <div className="w-full bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <div className="flex items-center gap-2 shrink-0">
              <h1 className="text-lg font-bold text-slate-900 break-words">{tournament.name}</h1>
              <span className={`text-[10px] font-bold px-2 py-1 rounded-md shrink-0 ${tournamentCancelled ? CANCELLED_BADGE : TOURNAMENT_STATUS_BADGE[lifecycleStatus]}`}>
                {tournamentCancelled ? 'CANCELLED' : lifecycleStatus}
              </span>
            </div>
            {tournament.match_type && (
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 shrink-0">
                {formatMatchFormat(tournament.match_type)}
              </span>
            )}
            <div className="hidden lg:block h-8 w-[1px] bg-slate-200 shrink-0" />
            <div className="flex items-center gap-2 text-slate-700 whitespace-nowrap shrink-0">
              <Users className="w-5 h-5 text-slate-400" />
              <span className="text-sm font-medium">{tournament.team_count} Teams</span>
            </div>
            <div className="text-slate-300 shrink-0 hidden sm:block">•</div>
            <div className="flex items-center gap-2 text-slate-700 whitespace-nowrap shrink-0">
              <CalendarDays className="w-5 h-5 text-slate-400" />
              <span className="text-sm font-medium">{formatTournamentDateRange(tournament.start_date, tournament.end_date)}</span>
            </div>
            <div className="hidden lg:block h-8 w-[1px] bg-slate-200 shrink-0" />
            <div className="flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto lg:ml-auto border-t sm:border-t-0 border-slate-100 pt-3 sm:pt-0">
              {lifecycleStatus === 'COMPLETED' || lifecycleStatus === 'EXPIRED' ? (
              <span className="text-md font-bold text-slate-500">{lifecycleStatus === 'EXPIRED' ? 'Tournament expired' : 'Tournament completed'}</span>
            ) : (<>
              <span className="text-sm font-medium text-slate-700">Tournament Progress -</span>
              <span className="text-md font-bold text-green-600">{calculateProgress()}% Complete</span>
            </>)}
            </div>
          </div>
          {tournamentCancelled && (
            <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
              <span className="font-semibold">This tournament was cancelled.</span> Reason: {tournament.cancellation_reason || 'No reason provided.'}
            </div>
          )}
          <TournamentWinner tournamentId={tournamentId} variant="header" isSeries={tournament.type === 'bilateral_series'} />
        </div>
      )}

      {/* Matches Content */}
      <div className="w-full bg-white rounded-[24px] border border-slate-100 p-4 sm:p-6 shadow-xs">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">Matches</h2>
          <Link
            href={`/admin/appealAnalysis/${tournamentId}?name=${encodeURIComponent(tournament?.name || '')}`}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#0F1117] hover:bg-slate-800 text-white text-sm font-medium rounded-xl transition-all cursor-pointer shadow-xs whitespace-nowrap"
          >
            Appeal Analysis
          </Link>
        </div>

        <div className="flex flex-col md:flex-row md:items-center gap-3 mb-2">
<div className="relative w-full md:w-56 shrink-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-700 w-4 h-4" />
            <input
              type="text"
              placeholder="Search match ID or teams..."
              className="w-full pl-10 pr-4 py-2 text-gray-700 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
            />
          </div>


            <div className="relative w-full md:w-44 shrink-0">
              <input
                type="date"
                aria-label="Filter matches by day"
                min={tournament?.start_date?.slice(0, 10)}
                max={tournament?.end_date?.slice(0, 10)}
                value={dayFilter}
                onChange={(e) => { setDayFilter(e.target.value); setCurrentPage(1); }}
                onClick={(e) => e.currentTarget.showPicker?.()}
                className={`w-full pl-3 ${dayFilter ? 'pr-9' : 'pr-3'} py-2 text-gray-700 bg-slate-50 border border-slate-100 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer`}
              />
              {dayFilter && (
                <button
                  type="button"
                  aria-label="Clear day filter"
                  onClick={() => { setDayFilter(''); setCurrentPage(1); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div ref={filterRef} className="relative w-full md:w-44 md:ml-auto shrink-0">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen((o) => !o)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm text-gray-700 bg-slate-50 border border-slate-100 rounded-xl focus:ring-2 focus:ring-blue-500 outline-none cursor-pointer"
              >
                <span className="truncate">Status: <span className="font-semibold">{activeFilter}</span></span>
                <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${filterOpen ? 'rotate-180' : ''}`} />
              </button>
              {filterOpen && (
                <ul role="listbox" className="absolute right-0 top-full mt-2 w-full min-w-[10rem] bg-white border border-slate-100 rounded-xl shadow-xl z-30 py-1 max-h-64 overflow-y-auto">
                  {filters.map((filter) => (
                    <li
                      key={filter}
                      role="option"
                      aria-selected={activeFilter === filter}
                      onClick={() => { setActiveFilter(filter); setCurrentPage(1); setFilterOpen(false); }}
                      className={`flex items-center justify-between px-4 py-2.5 text-sm cursor-pointer transition-colors hover:bg-slate-50 ${activeFilter === filter ? 'font-semibold text-slate-900' : 'text-gray-700'}`}
                    >
                      {filter}
                      {activeFilter === filter && <Check className="w-4 h-4 text-blue-600" />}
                    </li>
                  ))}
                </ul>
              )}
            </div>
        </div>

        {/* Fixture / Match Table */}
        <div className="overflow-x-auto mb-8">
          <table className="w-full min-w-[960px] text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
                <th className="py-3 px-3 font-semibold">Match Details</th>
                <th className="py-3 px-3 font-semibold">Matchup</th>
                <th className="py-3 px-3 font-semibold">Venue</th>
                <th className="py-3 px-3 font-semibold">Date/Time</th>
                <th className="py-3 px-3 font-semibold">Status</th>
                <th className="py-3 px-3 font-semibold">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-slate-400 animate-pulse">Loading matches...</td>
                </tr>
              ) : currentItems.length > 0 ? (
                currentItems.map((row) => {
                  const rowContent = (
                    <>
                      <td className="py-4 px-3 font-medium text-slate-800">
                        {row.linkId ? (
                          <span className="inline-flex items-center gap-1 group-hover:text-blue-600" title="Open match details">
                            {row.matchLabel}
                            <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600" />
                          </span>
                        ) : (
                          row.matchLabel
                        )}
                      </td>
                      <td className="py-4 px-3">
                        <div className="flex items-center gap-2">
                          <span className="min-w-[28px] h-7 px-1.5 rounded-full bg-yellow-300 flex items-center justify-center text-[9px] font-bold text-slate-900">
                            {shortTeamName(row.team1)}
                          </span>
                          <span className="font-medium text-slate-700 text-xs">{row.team1}</span>
                          <span className="text-slate-400 text-xs">vs</span>
                          <span className="min-w-[28px] h-7 px-1.5 rounded-full bg-indigo-300 flex items-center justify-center text-[9px] font-bold text-slate-900">
                            {shortTeamName(row.team2)}
                          </span>
                          <span className="font-medium text-slate-700 text-xs">{row.team2}</span>
                        </div>
                      </td>
                      <td className="py-4 px-3">
                        <span className="text-slate-600 text-xs" title={row.venueName || undefined}>
                          {row.venueName || '—'}
                        </span>
                      </td>
                      <td className="py-4 px-3 text-slate-600">{row.time}</td>
                      <td className="py-4 px-3">
                        <span className={`text-white text-[10px] px-2 py-1 rounded-md font-bold uppercase tracking-wider ${row.badgeColor}`}>
                          {row.statusLabel}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {row.type === 'Live' ? (!canScore ? null : (
                          // Match is actually in progress — go straight to scoring-frontend's
                          // scorer page, not its matches list.
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const isTest = String(row.fixture?.match?.match_type || '').toLowerCase() === 'test';
                              window.location.href = `${process.env.NEXT_PUBLIC_SCORING_FRONTEND_URL}/pages/dashboard/${isTest ? 'testScorer' : 'scorer'}/${row.fixture?.match_id}`;
                            }}
                            title="Opens the scoring app"
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 text-xs font-semibold whitespace-nowrap cursor-pointer underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Start Scoring →
                          </button>
                        )) : row.type === 'Finished' || row.type === 'Abandoned' ? (!canScore ? null : (
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const isTest = String(row.fixture?.match?.match_type || '').toLowerCase() === 'test';
                              window.location.href = `${process.env.NEXT_PUBLIC_SCORING_FRONTEND_URL}/pages/dashboard/${isTest ? 'testScoreboard' : 'scoreboard'}/${row.fixture?.match_id}`;
                            }}
                            title="Opens the scoring app"
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 text-xs font-semibold whitespace-nowrap cursor-pointer underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> View Scoreboard →
                          </button>
                        )) : tournamentCancelled && row.type === 'Cancelled' ? (
                          <span className="inline-flex items-center px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 text-xs font-semibold" title="This tournament has been cancelled">Cancelled</span>
                        ) : row.type === 'Expired' ? (
                          <span className="inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-100 text-slate-500 text-xs font-semibold">Expired</span>
                        ) : row.isLinked ? (
                          <div className="flex flex-col items-start gap-1.5">
                          {/* Scheduled time hasn't arrived yet — no Start Match, just the start time. */}
                          {row.date && new Date(row.date).getTime() > now ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-100 text-amber-700 text-xs font-semibold">
                              Starts at {new Date(row.date).toLocaleDateString('en-GB')}, {new Date(row.date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          ) : !canToss ? null : (
                          // Scheduled but toss not recorded yet — open scoring-frontend's Toss modal for this match.
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              if (tournamentId) {
                                window.location.href = `${process.env.NEXT_PUBLIC_SCORING_FRONTEND_URL}/pages/dashboard/tournament/${tournamentId}?openToss=${row.fixture?.match_id}`;
                              }
                            }}
                            title="Opens the scoring app"
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 text-xs font-semibold whitespace-nowrap cursor-pointer underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Start Match →
                          </button>
                          )}
                            {canReschedule && !/cancel|no result|abort/i.test(row.type) && (
                            <button
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setIsEditingSchedule(true);
                                setScheduleFixture(row.fixture || null);
                              }}
                              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 text-xs font-semibold whitespace-nowrap cursor-pointer underline"
                            >
                              <CalendarDays className="w-3.5 h-3.5" /> Edit Schedule
                            </button>
                            )}
                          </div>
                        ) : !row.fixture?.home_team || !row.fixture?.away_team ? (
                          // A team is still TBD (e.g. a playoff slot waiting on results) — can't be scheduled yet.
                          <span className="inline-flex items-center px-3 py-1.5 rounded-lg bg-slate-100 text-slate-500 text-xs font-semibold whitespace-nowrap" title="Teams for this match are not decided yet">
                            TBD
                          </span>
                        ) : !canLink ? null : (
                          <button
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setIsEditingSchedule(false);
                              setScheduleFixture(row.fixture || null);
                            }}
                            className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 text-xs font-semibold whitespace-nowrap cursor-pointer"
                          >
                            <CalendarClock className="w-3.5 h-3.5" /> Schedule Match →
                          </button>
                        )}
                      </td>
                    </>
                  );

                  return (
                    <tr
                      key={row.key}
                      onClick={() => row.linkId && router.push(`/admin/ground/matchdetail/${row.linkId}?status=${encodeURIComponent(row.statusLabel)}&tid=${encodeURIComponent(tournamentId ?? '')}`)}
                      className={`border-b border-slate-50 transition-colors ${
                        row.linkId ? 'group hover:bg-slate-50/70 cursor-pointer' : ''
                      } ${selectedMatchId === row.linkId ? 'bg-blue-50/50' : ''}`}
                    >
                      {rowContent}
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="py-16 text-center text-slate-400 border-2 border-dashed border-slate-50 rounded-3xl">
                    No {activeFilter === 'All' ? '' : `${activeFilter.toLowerCase()} `}matches found{dayFilter ? ` on ${new Date(`${dayFilter}T00:00`).toLocaleDateString('en-GB')}` : ''}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination Section */}
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-2 pt-6">
          <button
            disabled={currentPage === 1}
            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
            className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 bg-white border border-gray-100 rounded-md disabled:opacity-50"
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
                    ? 'bg-[#0F1117] text-white shadow-md'
                    : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {i + 1}
              </button>
            ))}
          </div>

          <button
            disabled={currentPage === totalPages}
            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
            className="flex items-center gap-1 px-3 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 bg-white border border-gray-100 rounded-md disabled:opacity-50"
          >
            Next <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      <ScheduleMatchModal
        isOpen={!!scheduleFixture}
        onClose={() => setScheduleFixture(null)}
        fixture={scheduleFixture}
        isEdit={isEditingSchedule}
        tournamentId={tournamentId || ''}
        grounds={tournament?.grounds || []}
        allFixtures={fixtures}
        matchType={tournament?.match_type}
        testDays={tournament?.test_days}
        tournamentStartDate={tournament?.start_date}
        tournamentEndDate={tournament?.end_date}
        onScheduled={() => {
          fetchFixtures(tournamentId || '');
        }}
      />
    </div>
  );
};

export default UpcomingMatches;
