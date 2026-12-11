// Shared lifecycle-status + date-range formatting for tournament cards.
// Used by every place a tournament is shown as a card/row (ActiveTournament.tsx,
// ground/Tournament.tsx, dashboard/TournamentDetails.tsx,
// tournament/UpcomingMatches.tsx's header) so "ended" (and Live/Upcoming)
// render identically everywhere instead of each file growing its own
// slightly-different copy.

export type TournamentLifecycleStatus = 'LIVE' | 'UPCOMING' | 'COMPLETED';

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

export interface TournamentMatchStats { done: number; total: number; live: number }

// Counts finished / in-progress matches from a tournament's fixtures (each fixture's nested `match.status`).
export function tournamentMatchStats(fixtures: { match?: { status?: string | null } | null }[] | null | undefined): TournamentMatchStats {
  const list = fixtures ?? [];
  const st = (f: { match?: { status?: string | null } | null }) => String(f?.match?.status ?? '').trim().toLowerCase();
  return {
    total: list.length,
    done: list.filter((f) => COMPLETED_MATCH_STATUSES.has(st(f))).length,
    live: list.filter((f) => LIVE_MATCH_STATUSES.has(st(f))).length,
  };
}

// Progress shown on tournament cards/headers: 70% matches completed + 30% dates elapsed.
// Falls back to date progress alone while no fixtures exist.
export function progressFromStats(stats: TournamentMatchStats | null | undefined, startDate?: string | null, endDate?: string | null): number {
  const dateProgress = tournamentProgress(startDate, endDate);
  if (!stats || stats.total === 0) return dateProgress;
  return Math.round((stats.done / stats.total) * 100 * 0.7 + dateProgress * 0.3);
}

// Status from matches AND dates. Every match finished -> COMPLETED; a match in progress (or some already
// played before the start date) -> LIVE; otherwise the dates decide. Cancelled is handled separately.
export function statusFromStats(stats: TournamentMatchStats | null | undefined, startDate?: string | null, endDate?: string | null): TournamentLifecycleStatus {
  const byDate = getTournamentLifecycleStatus(startDate, endDate);
  if (!stats || stats.total === 0) return byDate;
  if (stats.done === stats.total) return 'COMPLETED';
  if (stats.live > 0) return 'LIVE';
  if (stats.done > 0 && byDate === 'UPCOMING') return 'LIVE';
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
