// Shared lifecycle-status + date-range formatting for tournament cards.
// Used by every place a tournament is shown as a card/row (ActiveTournament.tsx,
// ground/Tournament.tsx, dashboard/TournamentDetails.tsx,
// tournament/UpcomingMatches.tsx's header) so "ended" (and Live/Upcoming)
// render identically everywhere instead of each file growing its own
// slightly-different copy.

export type TournamentLifecycleStatus = 'LIVE' | 'UPCOMING' | 'COMPLETED' | 'EXPIRED';

// Tournament dates are whole days: it starts at 00:00 on the start date and stays live
// until 23:59:59 on the end date (local time), not until midnight at the start of that day.
function dayBound(value: string | null | undefined, endOfDay: boolean): Date | null {
  if (!value) return null;
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) {
    const fallback = new Date(value);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  return endOfDay ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
}
export const tournamentStart = (v?: string | null) => dayBound(v, false);
export const tournamentEnd = (v?: string | null) => dayBound(v, true);

export function getTournamentLifecycleStatus(startDate?: string | null, endDate?: string | null): TournamentLifecycleStatus {
  const now = new Date();
  const start = tournamentStart(startDate);
  const end = tournamentEnd(endDate);
  if (start && end && now >= start && now <= end) return 'LIVE';
  if (start && now < start) return 'UPCOMING';
  return 'COMPLETED';
}

// % of the tournament's days that have passed. One shared formula so every screen shows the same number
// (start = 00:00 on the first day, end = 23:59:59 on the last day; 100 only once the end has passed).
export function tournamentProgress(startDate?: string | null, endDate?: string | null): number {
  const start = tournamentStart(startDate)?.getTime();
  const end = tournamentEnd(endDate)?.getTime();
  if (start === undefined || end === undefined || Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  const now = Date.now();
  if (now < start) return 0;
  if (now > end) return 100;
  return Math.round(((now - start) / (end - start)) * 100);
}

const COMPLETED_MATCH_STATUSES = new Set(['completed', 'finished', 'result', 'ended']);
const LIVE_MATCH_STATUSES = new Set(['in_progress', 'live']);

// `teams` = teams actually added to the tournament (undefined while not loaded).
export interface TournamentMatchStats { done: number; total: number; live: number; teams?: number; assigned?: boolean }

// Counts finished / in-progress matches from a tournament's fixtures (each fixture's nested `match.status`).
export function tournamentMatchStats(fixtures: { match_id?: string | null; match?: { status?: string | null } | null }[] | null | undefined, teams?: number, isMatchAssigned?: (matchId?: string | null) => boolean): TournamentMatchStats {
  const list = fixtures ?? [];
  const st = (f: { match?: { status?: string | null } | null }) => String(f?.match?.status ?? '').trim().toLowerCase();
  return {
    total: list.length,
    teams,
    // true when at least one of the user's assigned matches is in this tournament (used to hide the rest)
    assigned: isMatchAssigned ? list.some((f) => !!f.match_id && isMatchAssigned(f.match_id)) : undefined,
    done: list.filter((f) => COMPLETED_MATCH_STATUSES.has(st(f))).length,
    live: list.filter((f) => LIVE_MATCH_STATUSES.has(st(f))).length,
  };
}

// Progress shown on tournament cards/headers: date-based only (start date -> end date).
// `stats` is kept in the signature for existing callers but is ignored.
export function progressFromStats(_stats: TournamentMatchStats | null | undefined, startDate?: string | null, endDate?: string | null): number {
  return tournamentProgress(startDate, endDate);
}

// Status from the start and end dates only. Cancelled is handled separately.
// Dates over but no teams added and no fixtures -> EXPIRED (stays COMPLETED until teams and fixtures have loaded).
export function statusFromStats(stats: TournamentMatchStats | null | undefined, startDate?: string | null, endDate?: string | null): TournamentLifecycleStatus {
  const byDate = getTournamentLifecycleStatus(startDate, endDate);
  if (byDate === 'COMPLETED' && stats && stats.total === 0 && stats.teams === 0) return 'EXPIRED';
  return byDate;
}

// Cancelled is an explicit status set by an admin (with a reason); it overrides the date-based lifecycle.
export const isTournamentCancelled = (status?: string | null): boolean => String(status ?? '').toLowerCase() === 'cancelled';
export const CANCELLED_BADGE = 'bg-amber-600 text-white';

// Tailwind classes for the badge's background+text, keyed by status.
export const TOURNAMENT_STATUS_BADGE: Record<TournamentLifecycleStatus, string> = {
  LIVE: 'bg-red-500 text-white',
  UPCOMING: 'bg-emerald-600 text-white',
  // Previously the same emerald as UPCOMING (a bug — the two were visually
  // indistinguishable); now its own distinct color everywhere.
  COMPLETED: 'bg-slate-500 text-white',
  EXPIRED: 'bg-zinc-400 text-white',
};

const formatOneDate = (value?: string | null): string => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

// "12 Oct 2026 - 20 Oct 2026"
export function formatTournamentDateRange(startDate?: string | null, endDate?: string | null): string {
  return `${formatOneDate(startDate)} - ${formatOneDate(endDate)}`;
}
