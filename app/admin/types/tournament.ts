// Shared types for the Tournament -> Teams -> Fixtures -> Matches flow.
// Kept intentionally narrow: only concepts genuinely shared across multiple
// new files live here. Existing per-file Tournament/Match interfaces
// (ActiveTournament.tsx, Tournament.tsx, UpcomingMatches.tsx) are left as-is.

export interface Ground {
  id: string;
  name: string;
  location: string;
  pitchType?: string;
  straightBoundary?: string;
  sideBoundary?: string;
  numberOfPitches?: number | null;
  groundCapacity?: number | null;
}

// Shape of GET {ScoringAPI}/api/v1/tournaments/:id — `id` keys every scoring-API call.
export interface TournamentDetail {
  id: string;
  name: string;
  location: string | null;
  team_count: number;
  overs_per_match?: number;
  match_type?: string;
  test_days?: number | null;
  // round_robin / knockout / round_robin_knockout_single / _double / bilateral_series
  type?: string | null;
  start_date: string;
  end_date: string;
  status?: string;
  cancellation_reason?: string | null;
  grounds?: Ground[];
}

export interface Team {
  id: string;
  name: string;
  shortName?: string;
  // Fields as returned by GET {ScoringAPI}/tournaments/:externalId/teams
  short_name?: string;
  // Id of the underlying match-team — the one PUT /teams/:id expects.
  team_id?: string;
  team?: { id?: string; match_id?: string; innings?: number; short_name?: string };
}

// A fixture/schedule row as actually returned by
// GET {ScoringAPI}/api/v1/tournaments/:externalTournamentId/matches
// (verbatim field names/casing — do not camelCase these, they must match
// the real payload).
export interface FixtureTeam {
  id: string;
  name: string;
  short_name?: string;
}

export interface FixtureGroup {
  id: string;
  name: string;
  display_order?: number;
}

export interface Fixture {
  id: string; // this fixture/schedule row's own id — used for the schedule PATCH
  tournament_id: string;
  match_type: string; // 'group' | 'semifinal_1' | 'eliminator' | 'semifinal_2' | 'final' | ...
  status: string; // this schedule row's own status — NOT meaningful until `match`/`match_id` are set
  // Both populate together once the fixture is actually scheduled/linked to
  // a live match: `match_id` is the id, `match` is the nested match object
  // (its own `status` field is the real source of truth once present).
  // Navigate to match details using `match_id` directly — no extra lookup.
  match_id: string | null;
  match: { status?: string; [key: string]: unknown } | null;
  round_number?: number;
  match_number: number;
  scheduled_date: string | null;
  venue: string | null; // ground name (older records: ground id) — set at generation (round-robin) or via the schedule action
  venue_id?: string | null; // ground id
  home_team: FixtureTeam | null;
  away_team: FixtureTeam | null;
  group: FixtureGroup | null;
  notes?: string | null;
}

// Shape of an existing core-API "admin match record", as already consumed by
// UpcomingMatches.tsx via GET {Backend}/matches/tournament/:tournamentId
export interface CoreMatchRecord {
  id: string;
  match_id: number;
  name: string;
  date: string | null;
  ground_id?: string;
  tournament_id?: string;
  scoring_match_id?: string;
}
