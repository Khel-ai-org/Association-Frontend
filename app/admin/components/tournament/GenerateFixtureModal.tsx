"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Trophy, ChevronDown } from 'lucide-react';
import { Team, Ground } from '../../types/tournament';
import StatusModal from '@/app/components/auth/StatusModal';
import { createLogger } from '@/app/utils/logger';

const log = createLogger('GenerateFixture');

interface GenerateFixtureModalProps {
  isOpen: boolean;
  onClose: () => void;
  // The scoring service's own tournament id — fixtures live there, not in
  // the core backend.
  tournamentId: string;
  teams: Team[];
  grounds: Ground[];
  // Bilateral series: pick the 2 teams + number of matches; no groups/playoffs.
  isBilateral?: boolean;
  startDate?: string;
  onGenerated: () => void;
}

const GROUP_LETTERS = 'ABCDEFGHIJ';

export default function GenerateFixtureModal({
  isOpen,
  onClose,
  tournamentId,
  teams,
  grounds,
  isBilateral = false,
  startDate,
  onGenerated,
}: GenerateFixtureModalProps) {
  // Bilateral series — the two teams (empty until picked) and how many matches they play.
  const [seriesTeams, setSeriesTeams] = useState<[string, string]>(['', '']);
  const [openSeriesSlot, setOpenSeriesSlot] = useState<0 | 1 | null>(null);
  const [numberOfMatches, setNumberOfMatches] = useState('');
  // Chosen by the user inside the modal — empty until picked, then the matching fields appear.
  const [format, setFormat] = useState<'group' | 'league' | ''>('');
  const isGroupMode = format === 'group';
  const [groupCount, setGroupCount] = useState(2);
  // Raw text so the field can be edited freely; clamped to 2-10 on blur.
  const [groupCountInput, setGroupCountInput] = useState('2');
  const [groupAssignments, setGroupAssignments] = useState<Record<string, string[]>>({});
  // Empty until the user picks one — no default.
  const [playoffTeams, setPlayoffTeams] = useState('');
  const [qualifyDropdownOpen, setQualifyDropdownOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showSuccess, setShowSuccess] = useState(false);
  const [openGroupDropdown, setOpenGroupDropdown] = useState<string | null>(null);

  const groupNames = useMemo(
    () => Array.from({ length: groupCount }, (_, i) => `Group ${GROUP_LETTERS[i] || i + 1}`),
    [groupCount]
  );

  // Group counts must divide the team count evenly (equal-sized groups), 2-10,
  // with at least 2 teams per group.
  const validGroupCounts = useMemo(() => {
    const n = teams.length;
    return Array.from({ length: 9 }, (_, i) => i + 2).filter((g) => n % g === 0 && g <= n / 2);
  }, [teams.length]);

  // Snap to the nearest valid group count when the current one doesn't divide the team count.
  useEffect(() => {
    if (!isGroupMode || validGroupCounts.length === 0 || validGroupCounts.includes(groupCount)) return;
    const nearest = validGroupCounts.reduce((a, b) => (Math.abs(b - groupCount) < Math.abs(a - groupCount) ? b : a));
    setGroupCount(nearest);
    setGroupCountInput(String(nearest));
  }, [isGroupMode, validGroupCounts, groupCount]);

  useEffect(() => {
    // Keep only the buckets that still exist when groupCount shrinks/grows
    setGroupAssignments((prev) => {
      const next: Record<string, string[]> = {};
      groupNames.forEach((g) => {
        next[g] = prev[g] || [];
      });
      return next;
    });
  }, [groupNames]);

  // Once every earlier group has at least one team, fill the last group with all the teams left
  // over (one time, when that becomes true). It stays editable — teams can still be added/removed.
  const wasFilled = useRef(false);
  useEffect(() => {
    if (!isGroupMode || groupNames.length < 2) {
      wasFilled.current = false;
      return;
    }
    const last = groupNames[groupNames.length - 1];
    const filled = groupNames.slice(0, -1).every((g) => (groupAssignments[g] || []).length > 0);
    if (filled && !wasFilled.current) {
      const used = new Set(Object.values(groupAssignments).flat());
      const leftover = teams.filter((t) => !used.has(t.id)).map((t) => t.id);
      if (leftover.length > 0) {
        setGroupAssignments((prev) => ({ ...prev, [last]: [...(prev[last] || []), ...leftover] }));
      }
    }
    wasFilled.current = filled;
  }, [isGroupMode, groupNames, groupAssignments, teams]);

  // Bilateral series: the two teams are the series' teams, so pick them automatically.
  // Only fills slots that are still empty or no longer exist, so a manual change is kept.
  useEffect(() => {
    if (!isOpen || !isBilateral || teams.length < 2) return;
    setSeriesTeams((prev) => {
      const ids = teams.map((t) => t.id);
      const a = ids.includes(prev[0]) ? prev[0] : '';
      const b = ids.includes(prev[1]) && prev[1] !== a ? prev[1] : '';
      const free = ids.filter((id) => id !== a && id !== b);
      const nextA = a || free.shift() || '';
      const nextB = b || free.shift() || '';
      return nextA === prev[0] && nextB === prev[1] ? prev : [nextA, nextB];
    });
  }, [isOpen, isBilateral, teams]);

  const successModal = (
    <StatusModal
      isOpen={showSuccess}
      onClose={() => setShowSuccess(false)}
      type="success"
      title="Fixture Generated"
      message="Tournament Fixtures Have been Generated Successfully"
    />
  );

  if (!isOpen) return successModal;

  const resetAndClose = () => {
    setError('');
    setFormat('');
    onClose();
  };

  const lastGroup = groupNames[groupNames.length - 1];
  // Teams placed in the groups before the last one.
  const earlierTeamIds = new Set(groupNames.slice(0, -1).flatMap((g) => groupAssignments[g] || []));
  const assignedTeamIds = new Set(Object.values(groupAssignments).flat());

  // Upper bound for teams that can qualify for the playoffs: all the teams. In group mode the
  // count is per group, so it can't exceed the smallest group that has teams assigned.
  const groupSizes = groupNames.map((g) => groupAssignments[g]?.length || 0).filter((n) => n > 0);
  const maxQualify = Math.max(1, isGroupMode && groupSizes.length > 0 ? Math.min(...groupSizes) : teams.length);
  // 0 = nothing chosen yet (or the earlier choice no longer fits, e.g. after groups changed).
  const chosenQualify = Number(playoffTeams);
  // Any number from 1 up to the team count (league) or the smallest group's size (group mode).
  // League: at least 2 teams must qualify (1 isn't a playoff). Group mode keeps 1 (per group).
  const minQualify = isGroupMode ? 1 : 2;
  const qualifyOptions = Array.from(
    { length: teams.length > 0 ? Math.max(0, maxQualify - minQualify + 1) : 0 },
    (_, i) => i + minQualify
  );
  const qualifyValue = qualifyOptions.includes(chosenQualify) ? chosenQualify : 0;
  const groupHint = validGroupCounts.length
    ? `Allowed: ${validGroupCounts.join(', ')} (must divide ${teams.length} teams evenly)`
    : `${teams.length} teams can't be split into equal groups`;

  const renderQualifyDropdown = (suffix: string, openUp: boolean) => (
    <div className="relative">
      <div
        onClick={() => setQualifyDropdownOpen((o) => !o)}
        className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm cursor-pointer flex justify-between items-center outline-none transition-all"
      >
        <span className={qualifyValue ? 'text-gray-700' : 'text-gray-400'}>
          {qualifyValue ? `${qualifyValue} ${qualifyValue === 1 ? 'Team' : 'Teams'}${suffix}` : 'Select teams'}
        </span>
        <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${qualifyDropdownOpen ? 'rotate-180' : ''}`} />
      </div>
      {qualifyDropdownOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setQualifyDropdownOpen(false)} />
          <div className={`absolute left-0 w-full ${openUp ? 'bottom-full mb-1' : 'mt-1'} bg-white border border-slate-200 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto overscroll-contain`}>
            {qualifyOptions.length === 0 && (
              <div className="px-4 py-2.5 text-sm text-gray-400">Not enough teams{suffix ? ' in a group' : ''}</div>
            )}
            {qualifyOptions.map((n) => (
              <div
                key={n}
                onClick={() => {
                  setPlayoffTeams(String(n));
                  setQualifyDropdownOpen(false);
                }}
                className={`px-4 py-2.5 text-sm cursor-pointer hover:bg-slate-50 ${qualifyValue === n ? 'text-[#5D5FEF] font-semibold bg-indigo-50/50' : 'text-gray-700'}`}
              >
                {n} {n === 1 ? 'Team' : 'Teams'}{suffix}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );

  // Earlier groups can also take teams currently sitting in the last group (they move over);
  // the last group can only take teams that aren't in any group.
  const availableForGroup = (group: string) =>
    teams.filter((t) =>
      group === lastGroup
        ? !assignedTeamIds.has(t.id) || groupAssignments[group]?.includes(t.id)
        : !earlierTeamIds.has(t.id) || groupAssignments[group]?.includes(t.id)
    );

  const toggleTeamInGroup = (group: string, teamId: string) => {
    setGroupAssignments((prev) => {
      const current = prev[group] || [];
      const adding = !current.includes(teamId);
      const next = adding ? [...current, teamId] : current.filter((id) => id !== teamId);
      const updated = { ...prev, [group]: next };
      // A team moved into an earlier group leaves the last group.
      if (adding && group !== lastGroup) {
        updated[lastGroup] = (prev[lastGroup] || []).filter((id) => id !== teamId);
      }
      return updated;
    });
  };

  const renderSeriesTeamPicker = (slot: 0 | 1) => {
    const selectedId = seriesTeams[slot];
    const otherId = seriesTeams[slot === 0 ? 1 : 0];
    const options = teams.filter((t) => t.id !== otherId);
    return (
      <div className="relative">
        <label className="block text-sm font-semibold text-slate-500 mb-1.5">Team {slot + 1}<span className="text-red-500"> *</span></label>
        <div
          onClick={() => setOpenSeriesSlot((s) => (s === slot ? null : slot))}
          className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm cursor-pointer flex justify-between items-center outline-none transition-all"
        >
          <span className={selectedId ? 'text-gray-700' : 'text-gray-400'}>
            {teams.find((t) => t.id === selectedId)?.name ?? 'Select team'}
          </span>
          <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${openSeriesSlot === slot ? 'rotate-180' : ''}`} />
        </div>
        {openSeriesSlot === slot && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setOpenSeriesSlot(null)} />
            <div className="absolute left-0 w-full mt-1 bg-white border border-slate-200 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto overscroll-contain">
              {options.length === 0 && <div className="px-4 py-2.5 text-sm text-gray-400">No teams available</div>}
              {options.map((t) => (
                <div
                  key={t.id}
                  onClick={() => {
                    setSeriesTeams((prev) => (slot === 0 ? [t.id, prev[1]] : [prev[0], t.id]));
                    setOpenSeriesSlot(null);
                  }}
                  className={`px-4 py-2.5 text-sm cursor-pointer hover:bg-slate-50 ${selectedId === t.id ? 'text-[#5D5FEF] font-semibold bg-indigo-50/50' : 'text-gray-700'}`}
                >
                  {t.name}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    );
  };

  const postFixtures = async (body: Record<string, unknown>) => {
    log.info('POST fixtures', { tournamentId, body });
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${tournamentId}/fixtures`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );

      log.info('fixtures response', { status: response.status, ok: response.ok });
      if (response.ok) {
        onGenerated();
        resetAndClose();
        setShowSuccess(true);
      } else {
        const errorData = await response.json().catch(() => null);
        log.error('fixture generation failed', { status: response.status, errorData });
        setError(errorData?.message || 'Failed to generate fixtures');
      }
    } catch (err) {
      log.error('network/unexpected error while generating fixtures', err);
      setError('Network error. Failed to generate fixtures');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    log.info('submit started', { format, isBilateral, teamCount: teams.length, groupCount: groupCountInput, playoffTeams });
    if (teams.length === 0) {
      log.warn('validation failed', { reason: 'Add teams before generating fixtures.' });
      setError('Add teams before generating fixtures.');
      return;
    }
    if (!tournamentId) {
      log.warn('validation failed', { reason: 'This tournament is missing its scoring-service id — cannot generate fixtures yet.' });
      setError('This tournament is missing its scoring-service id — cannot generate fixtures yet.');
      return;
    }

    if (isBilateral) {
      const [teamA, teamB] = seriesTeams;
      if (!teamA || !teamB) {
        log.warn('validation failed', { reason: 'Select both teams for the series.' });
        setError('Select both teams for the series.');
        return;
      }
      const matches = Number(numberOfMatches);
      if (!Number.isInteger(matches) || matches < 1) {
        log.warn('validation failed', { reason: 'Enter the number of matches (at least 1).' });
        setError('Enter the number of matches (at least 1).');
        return;
      }
      await postFixtures({
        team_ids: [teamA, teamB],
        algorithm: 'bilateral_series',
        number_of_matches: matches,
        venues: null,
      });
      return;
    }

    if (!format) {
      log.warn('validation failed', { reason: 'Select Group or League tournament.' });
      setError('Select Group or League tournament.');
      return;
    }

    if (isGroupMode && !validGroupCounts.includes(Number(groupCountInput))) {
      log.warn('validation failed', { reason: groupHint + '.' });
      setError(groupHint + '.');
      return;
    }

    const team_ids = isGroupMode ? Array.from(assignedTeamIds) : teams.map((t) => t.id);
    if (isGroupMode && team_ids.length === 0) {
      log.warn('validation failed', { reason: 'Assign at least one team to a group.' });
      setError('Assign at least one team to a group.');
      return;
    }

    if (!qualifyValue) {
      log.warn('validation failed', { reason: 'Select how many teams qualify for the playoffs.' });
      setError('Select how many teams qualify for the playoffs.');
      return;
    }

    const group_configuration = isGroupMode
      ? Object.fromEntries(groupNames.map((g) => [g, groupAssignments[g] || []]))
      : null;

    await postFixtures({
      team_ids,
      group_configuration,
      // No visible Date/Venue fields in this modal (matching the
      // reference app) — derived silently from the tournament itself.
      //start_date: startDate ? startDate.slice(0, 10) : new Date().toISOString().slice(0, 10),
      venues: null,
      no_of_teams_qualify_playoffs: qualifyValue,
    });
  };

  return (
    <>
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-[620px] rounded-[32px] shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button
          onClick={resetAndClose}
          className="absolute top-6 right-6 p-2 rounded-full hover:bg-slate-100 transition-colors z-50"
          aria-label="Close modal"
        >
          <X className="w-6 h-6 text-slate-400 hover:text-slate-900" />
        </button>

        <div className="p-8">
          <div className="flex flex-col items-center mb-6">
            <div className="w-16 h-16 bg-[#F4F7FE] rounded-full flex items-center justify-center mb-4">
              <Trophy className="w-7 h-7 text-[#5D5FEF]" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900">{isBilateral ? 'Generate Bilateral Series' : 'Generate Tournament Fixtures'}</h2>
            <p className="text-slate-500 text-sm mt-1 text-center">
              {isBilateral ? 'Select the two teams and how many matches they play' : 'Configure your tournament structure and generate fixtures'}
            </p>
          </div>

          <div className="space-y-4">
            {isBilateral && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {renderSeriesTeamPicker(0)}
                  {renderSeriesTeamPicker(1)}
                </div>
                <div>
                  <label className="block text-sm font-semibold text-slate-500 mb-1.5">No. of Matches<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="Enter no. of matches"
                    value={numberOfMatches}
                    onChange={(e) => setNumberOfMatches(e.target.value.replace(/\D/g, '').slice(0, 2))}
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-blue-500 outline-none text-sm text-gray-700"
                  />
                </div>
              </>
            )}

            {!isBilateral && (
              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Tournament Format<span className="text-red-500"> *</span></label>
                <div className="flex bg-white rounded-xl border border-slate-200 p-1">
                  {([['group', 'Group Tournament'], ['league', 'League Tournament']] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                        setFormat(value);
                        setError('');
                        setPlayoffTeams('');
                      }}
                      className={`flex-1 px-3 py-2 text-sm font-semibold rounded-lg transition-all ${
                        format === value ? 'bg-[#0F1117] text-white' : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-500 mt-1.5">
                  {format === 'group'
                    ? 'Group: teams are split into groups. Each team plays the others in its own group, and the top teams of every group move on to the playoffs.'
                    : format === 'league'
                      ? 'League: all teams sit in one table and play each other. The top teams in that table move on to the playoffs.'
                      : 'Choose Group (teams split into groups) or League (everyone plays everyone in one table).'}
                </p>
              </div>
            )}

            {!isBilateral && format && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">No. of Total Teams</label>
                <input
                  type="text"
                  readOnly
                  value={teams.length}
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 outline-none text-sm text-gray-600"
                />
              </div>

              {isGroupMode ? (
                <div>
                  <label className="block text-sm font-semibold text-slate-500 mb-1.5">No. of Groups<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={groupCountInput}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                      setGroupCountInput(digits);
                      const n = Number(digits);
                      if (validGroupCounts.includes(n)) setGroupCount(n);
                    }}
                    onBlur={() => {
                      // Revert to the last valid count if the typed one doesn't divide the team count.
                      setGroupCountInput(String(groupCount));
                    }}
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-blue-500 outline-none text-sm text-gray-700"
                  />
                  {groupCountInput !== '' && !validGroupCounts.includes(Number(groupCountInput)) ? (
                    <p className="text-red-500 text-xs mt-1">{groupHint}</p>
                  ) : (
                    <p className="text-slate-400 text-xs mt-1">{groupHint}</p>
                  )}
                </div>
              ) : (
                <div>
                  <label className="block text-sm font-semibold text-slate-500 mb-1.5">Teams Qualifying for Playoffs<span className="text-red-500"> *</span></label>
                  {renderQualifyDropdown('', true)}
                </div>
              )}
            </div>
            )}

            {!isBilateral && isGroupMode && (
              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-2">Select Teams in Each Group<span className="text-red-500"> *</span></label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {groupNames.map((group) => (
                    <div key={group} className="border border-slate-200 rounded-xl p-3">
                      <p className="text-xs font-bold text-slate-600 mb-2">{group}</p>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {(groupAssignments[group] || []).map((teamId) => {
                          const team = teams.find((t) => t.id === teamId);
                          return (
                            <span
                              key={teamId}
                              className="flex items-center gap-1 bg-slate-100 text-slate-700 text-xs font-medium px-2 py-1 rounded-full"
                            >
                              {team?.name || teamId}
                              <button onClick={() => toggleTeamInGroup(group, teamId)} className="text-slate-400 hover:text-red-500">
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenGroupDropdown((prev) => (prev === group ? null : group))}
                          className="w-full flex justify-between items-center px-3 py-2 rounded-lg border border-slate-200 outline-none text-xs text-gray-600 bg-white cursor-pointer"
                        >
                          <span>Add team...</span>
                          <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${openGroupDropdown === group ? 'rotate-180' : ''}`} />
                        </button>
                        {openGroupDropdown === group && (
                          <div className="absolute left-0 w-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-20 max-h-40 overflow-y-auto overscroll-contain">
                            {availableForGroup(group).filter((t) => !(groupAssignments[group] || []).includes(t.id)).length === 0 ? (
                              <div className="px-3 py-2 text-xs text-slate-400">No teams available</div>
                            ) : (
                              availableForGroup(group)
                                .filter((t) => !(groupAssignments[group] || []).includes(t.id))
                                .map((t) => (
                                  <div
                                    key={t.id}
                                    onClick={() => {
                                      toggleTeamInGroup(group, t.id);
                                      setOpenGroupDropdown(null);
                                    }}
                                    className="px-3 py-2 text-xs text-gray-700 hover:bg-slate-50 cursor-pointer"
                                  >
                                    {t.name}
                                  </div>
                                ))
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!isBilateral && isGroupMode && (
              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Teams Qualifying for Playoffs<span className="text-red-500"> *</span></label>
                {renderQualifyDropdown(' each Group', true)}
              </div>
            )}

            {error && <p className="text-red-500 text-sm text-center">{error}</p>}

            <div className="flex items-center gap-3 pt-4 border-t border-slate-100">
              <button
                onClick={resetAndClose}
                className="flex-1 border border-slate-200 text-slate-700 py-3.5 rounded-2xl font-semibold text-sm hover:bg-slate-50 transition-all"
              >
                Cancel
              </button>
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="flex-1 bg-[#0F1117] text-white py-3.5 rounded-2xl font-bold text-sm hover:bg-slate-800 transition-all disabled:opacity-50"
              >
                {submitting ? 'Generating...' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
    {successModal}
    </>
  );
}
