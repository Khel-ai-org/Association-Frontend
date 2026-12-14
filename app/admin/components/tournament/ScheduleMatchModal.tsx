"use client";

import React, { useEffect, useState } from 'react';
import { X, CalendarDays, ChevronDown, Clock } from 'lucide-react';
import { Fixture, Ground } from '../../types/tournament';
import StatusModal from '@/app/components/auth/StatusModal';
import { createLogger } from '@/app/utils/logger';

const log = createLogger('ScheduleMatch');

interface ScheduleMatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  fixture: Fixture | null;
  tournamentId: string;
  grounds: Ground[];
  onScheduled: () => void;
  // Tournament's own date range — the match can't be scheduled outside it.
  tournamentStartDate?: string;
  tournamentEndDate?: string;
  // All fixtures of the tournament — used to warn about clashing schedules.
  allFixtures?: Fixture[];
  // Re-scheduling an already scheduled match: prefills the current slot and
  // skips creating the core admin-match record again.
  isEdit?: boolean;
  // Tournament format (T10 / T20 / ODI / TEST / CUSTOM) — decides how long a match blocks its ground.
  matchType?: string;
  testDays?: number | null;
}

export default function ScheduleMatchModal({
  isOpen,
  onClose,
  fixture,
  tournamentId,
  grounds,
  onScheduled,
  tournamentStartDate,
  tournamentEndDate,
  allFixtures = [],
  isEdit = false,
  matchType,
  testDays,
}: ScheduleMatchModalProps) {
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  // Clock-style picker (same as scoring-frontend's friendly-match form): pick the
  // hour on the dial, then the minute in 15-minute steps, plus AM / PM.
  const [showClock, setShowClock] = useState(false);
  const [clockStep, setClockStep] = useState<'hour' | 'minute'>('hour');
  const [clockHour, setClockHour] = useState<number | null>(null); // 1-12
  // No default — the user must choose AM or PM themselves.
  const [clockAmPm, setClockAmPm] = useState<'AM' | 'PM' | null>(null);
  const formatTimeLabel = (value: string) => {
    if (!value) return '';
    const [h, m] = value.split(':').map(Number);
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  };
  const pickMinute = (minute: number) => {
    if (clockHour === null || clockAmPm === null) return;
    const h24 = (clockHour % 12) + (clockAmPm === 'PM' ? 12 : 0);
    setScheduleTime(`${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
    setShowClock(false);
  };
  const dialPosition = (index: number, total: number, radius: number) => {
    const angle = (index / total) * 2 * Math.PI - Math.PI / 2;
    return { left: `calc(50% + ${Math.cos(angle) * radius}px)`, top: `calc(50% + ${Math.sin(angle) * radius}px)` };
  };
  // `<input type="date">` needs a plain "YYYY-MM-DD", not a full ISO timestamp.
  const minDate = tournamentStartDate ? tournamentStartDate.slice(0, 10) : undefined;
  const maxDate = tournamentEndDate ? tournamentEndDate.slice(0, 10) : undefined;
  const [selectedGroundId, setSelectedGroundId] = useState('');
  const [groundDropdownOpen, setGroundDropdownOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showSuccess, setShowSuccess] = useState(false);
  const [wasEdit, setWasEdit] = useState(false);
  // Non-empty = a schedule clash is blocking submission; user must change the slot or cancel.
  const [conflicts, setConflicts] = useState<string[]>([]);
  // Popup shown when the chosen ground + date/time is already taken by another match.
  const [clashPopup, setClashPopup] = useState('');

  useEffect(() => {
    if (isOpen) {
      // Always start unselected — the user must actively pick a ground,
      // rather than one being silently defaulted for them.
      setSelectedGroundId('');
      setGroundDropdownOpen(false);
      setConflicts([]);
      setClockHour(null);
      setClockAmPm(null);
      setClockStep('hour');
      if (isEdit && fixture) {
        const current = fixture.scheduled_date ? new Date(fixture.scheduled_date) : null;
        if (current && !isNaN(current.getTime())) {
          const pad = (n: number) => String(n).padStart(2, '0');
          setScheduleDate(`${current.getFullYear()}-${pad(current.getMonth() + 1)}-${pad(current.getDate())}`);
          setScheduleTime(`${pad(current.getHours())}:${pad(current.getMinutes())}`);
          const h = current.getHours();
          setClockHour(h % 12 === 0 ? 12 : h % 12);
          setClockAmPm(h < 12 ? 'AM' : 'PM');
        }
        const ground = grounds.find((g) => g.id === fixture.venue || g.name === fixture.venue);
        if (ground) setSelectedGroundId(ground.id);
      }
    }
  }, [isOpen, fixture]);

  const successModal = (
    <StatusModal
      isOpen={showSuccess}
      onClose={() => setShowSuccess(false)}
      type="success"
      zIndexClass="z-[200]"
      title={wasEdit ? 'Schedule Updated' : 'Match Scheduled'}
      message={wasEdit ? 'The match schedule has been updated' : 'The Match Has been Scheduled for the Tournament'}
    />
  );

  const clashModal = (
    <StatusModal
      isOpen={!!clashPopup}
      onClose={() => setClashPopup('')}
      type="error"
      zIndexClass="z-[200]"
      title="Ground Already Booked"
      message={clashPopup}
    />
  );

  if (!isOpen || !fixture) return <>{successModal}{clashModal}</>;

  const resetAndClose = () => {
    setScheduleDate('');
    setScheduleTime('');
    setShowClock(false);
    setConflicts([]);
    setError('');
    onClose();
  };

  const handleSubmit = async () => {
    log.info('submit started', { tournamentId, fixtureId: fixture?.id, isEdit, scheduleDate, scheduleTime, selectedGroundId });
    if (!scheduleDate) {
      log.warn('validation failed', { reason: 'Please pick a schedule date.' });
      setError('Please pick a schedule date.');
      return;
    }
    if (!scheduleTime) {
      log.warn('validation failed', { reason: 'Please pick a schedule time.' });
      setError('Please pick a schedule time.');
      return;
    }
    if (minDate && scheduleDate < minDate) {
      log.warn('validation failed', { reason: `Schedule date can't be before the tournament's start date (${minDate}).` });
      setError(`Schedule date can't be before the tournament's start date (${minDate}).`);
      return;
    }
    if (maxDate && scheduleDate > maxDate) {
      log.warn('validation failed', { reason: `Schedule date can't be after the tournament's end date (${maxDate}).` });
      setError(`Schedule date can't be after the tournament's end date (${maxDate}).`);
      return;
    }
    if (!selectedGroundId) {
      log.warn('validation failed', { reason: 'This tournament has no ground linked yet.' });
      setError('This tournament has no ground linked yet.');
      return;
    }
    if (!tournamentId) {
      log.warn('validation failed', { reason: 'This tournament is missing its scoring-service id — cannot schedule yet.' });
      setError('This tournament is missing its scoring-service id — cannot schedule yet.');
      return;
    }

    // Backend requires an ISO-8601 date-time with an explicit offset; build it
    // from the user's local date + time and send as UTC ("Z").
    const scheduledAt = new Date(`${scheduleDate}T${scheduleTime}`);
    if (isNaN(scheduledAt.getTime())) {
      log.warn('validation failed', { reason: 'Invalid schedule date or time.' });
      setError('Invalid schedule date or time.');
      return;
    }
    const scheduledIso = scheduledAt.toISOString();
    log.debug('computed schedule', { local: `${scheduleDate}T${scheduleTime}`, iso: scheduledIso, isPast: scheduledAt.getTime() < Date.now() });

    {
      const sameDay = (iso: string) => {
        const d = new Date(iso);
        return (
          d.getFullYear() === scheduledAt.getFullYear() &&
          d.getMonth() === scheduledAt.getMonth() &&
          d.getDate() === scheduledAt.getDate()
        );
      };
      const DAY = 24 * 60 * 60 * 1000;
      const HOUR = 60 * 60 * 1000;
      const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      // Time-based formats block the ground for a fixed window from the start time;
      // ODI / TEST block whole calendar days (1 day / N days).
      const spanFor = (d: Date, format?: string, days?: number | null): [number, number] => {
        const fmt = (format || '').toUpperCase();
        const dayCount = fmt === 'TEST' ? Math.max(days || 5, 1) : fmt === 'ODI' ? 1 : 0;
        if (dayCount > 0) return [startOfDay(d), startOfDay(d) + dayCount * DAY];
        const windowMs = fmt === 'T10' ? 2 * HOUR : fmt === 'T20' ? 3.5 * HOUR : HOUR;
        return [d.getTime(), d.getTime() + windowMs];
      };
      const [mineStart, mineEnd] = spanFor(scheduledAt, matchType, testDays);
      const when = (d: Date) =>
        `${d.toLocaleDateString()} ${formatTimeLabel(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)}`;

      const myTeams = [fixture.home_team?.id, fixture.away_team?.id].filter(Boolean);
      const groundName = grounds.find((g) => g.id === selectedGroundId)?.name || 'this ground';
      const found: string[] = [];
      const groundClashes: string[] = [];

      // Matches of this tournament plus every other tournament, so a ground can't be
      // double-booked across tournaments either.
      type Candidate = { f: Fixture; format?: string; days?: number | null; tournamentName?: string };
      const candidates: Candidate[] = allFixtures.map((f) => ({ f, format: matchType, days: testDays }));
      setSubmitting(true);
      try {
        const base = process.env.NEXT_PUBLIC_Backend_URL;
        type TournamentLite = { id: string; name?: string; match_type?: string; test_days?: number | null };
        const pick = (d: any): TournamentLite[] => (Array.isArray(d) ? d : d?.data || d?.tournaments || []);
        const listRes = await fetch(`${base}/api/v1/tournaments?page=1&per_page=100`, { credentials: 'include' });
        if (listRes.ok) {
          const first = await listRes.json();
          const list: TournamentLite[] = pick(first);
          // Later pages too, so a clash in any tournament is caught.
          const pages = first?.pagination?.pages || first?.pages || 1;
          for (let pg = 2; pg <= pages; pg++) {
            const r = await fetch(`${base}/api/v1/tournaments?page=${pg}&per_page=100`, { credentials: 'include' });
            if (r.ok) list.push(...pick(await r.json()));
          }
          await Promise.all(
            list
              .filter((t) => t.id !== tournamentId)
              .map(async (t) => {
                try {
                  const res = await fetch(`${base}/api/v1/tournaments/${t.id}/matches`, { credentials: 'include' });
                  if (!res.ok) return;
                  const data = await res.json();
                  const fx: Fixture[] = Array.isArray(data) ? data : data?.matches || [];
                  fx.forEach((f) => candidates.push({ f, format: t.match_type, days: t.test_days, tournamentName: t.name }));
                } catch (e) {
                  log.warn('could not load other tournament fixtures', { id: t.id, e });
                }
              })
          );
        } else {
          log.warn('could not list tournaments for cross-tournament clash check', { status: listRes.status });
        }
      } catch (e) {
        log.warn('cross-tournament clash check skipped', e);
      }
      setSubmitting(false);

      for (const { f: other, format, days, tournamentName } of candidates) {
        if (other.id === fixture.id || !other.scheduled_date) continue;
        const otherDate = new Date(other.scheduled_date);
        if (isNaN(otherDate.getTime())) continue;
        const otherName = `Match ${other.match_number} (${other.home_team?.name || 'TBD'} vs ${other.away_team?.name || 'TBD'})${tournamentName ? ` of ${tournamentName}` : ''}`;
        // Compare by ground id first (venue_id), then fall back to the venue text (an id on older
        // records, otherwise the ground name — ignoring case and extra spaces).
        const norm = (v?: string | null) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
        const sameGround =
          (!!other.venue_id && other.venue_id === selectedGroundId) ||
          other.venue === selectedGroundId ||
          (!!norm(other.venue) && norm(other.venue) === norm(groundName));
        if (sameGround) {
          const [oStart, oEnd] = spanFor(otherDate, format, days);
          if (mineStart < oEnd && oStart < mineEnd) {
            groundClashes.push(`${otherName} at ${when(otherDate)}`);
            continue;
          }
        }
        if (tournamentName || !sameDay(other.scheduled_date)) continue;
        const shared = [other.home_team, other.away_team].filter((t) => t && myTeams.includes(t.id));
        if (shared.length > 0) {
          found.push(
            `${shared.map((t) => t!.name).join(' & ')} already play${shared.length === 1 ? 's' : ''} on this day in ${otherName}.`
          );
        }
      }
      if (groundClashes.length > 0) {
        const msg = `On this date, time and ground (${groundName}) a match is already scheduled: ${groundClashes.join('; ')}.`;
        log.warn('ground clash', groundClashes);
        setClashPopup(msg);
        return;
      }
      if (found.length > 0) {
        log.warn('schedule conflicts', found);
        setConflicts(found);
        return;
      }
    }
    setConflicts([]);

    setSubmitting(true);
    setError('');
    try {
      // venue_id is validated server-side as a real UUID — sending the
      // ground's name there 500s. The live match's own `ground_name` ending
      // up as a UUID instead of a name is a separate backend bug (it copies
      // this value verbatim rather than resolving it) that can't be worked
      // around from here without breaking this endpoint; send the real id.
      const patchBody = {
        scheduled_date: scheduledIso,
        venue: grounds.find((g) => g.id === selectedGroundId)?.name || 'Unknown Ground',
        venue_id: selectedGroundId,
      };
      log.info('PATCH schedule', { tournamentId, fixtureId: fixture.id, patchBody });
      const scheduleResponse = await fetch(
        `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${tournamentId}/matches/${fixture.id}`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchBody),
        }
      );

      log.info('schedule response', { status: scheduleResponse.status, ok: scheduleResponse.ok });
      if (!scheduleResponse.ok) {
        const errorData = await scheduleResponse.json().catch(() => null);
        log.error('schedule failed', { status: scheduleResponse.status, errorData });
        // Validation errors may come back as a string, an array of strings, or an `errors`/`details` list.
        const raw = errorData?.message ?? errorData?.error ?? errorData?.errors ?? errorData?.details;
        const detail = Array.isArray(raw)
          ? raw.map((r: unknown) => (typeof r === 'string' ? r : JSON.stringify(r))).join('; ')
          : typeof raw === 'string'
            ? raw
            : raw
              ? JSON.stringify(raw)
              : '';
        setError(detail || `Failed to schedule match (HTTP ${scheduleResponse.status})`);
        setSubmitting(false);
        return;
      }

      // The PATCH above is the whole save: the merged backend stores the schedule on the
      // fixture itself. The old extra POST /matches (core-API admin match record) no longer
      // exists on the new backend (404) and nothing reads that record any more, so it was removed.

      log.info('schedule saved');
      onScheduled();
      resetAndClose();
      setWasEdit(isEdit);
      setShowSuccess(true);
    } catch (err) {
      log.error('network/unexpected error while scheduling match', err);
      setError('Network error. Failed to schedule match');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-[440px] rounded-[32px] shadow-2xl relative">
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
              <CalendarDays className="w-7 h-7 text-[#5D5FEF]" />
            </div>
            <h2 className="text-2xl font-bold text-slate-900">{isEdit ? 'Edit Schedule' : 'Schedule Match'}</h2>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-semibold text-slate-500 mb-1.5">Schedule Date</label>
              <input
                type="date"
                min={minDate}
                max={maxDate}
                className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:border-blue-500 outline-none text-sm text-gray-700 cursor-pointer"
                value={scheduleDate}
                onChange={(e) => setScheduleDate(e.target.value)}
                onClick={(e) => e.currentTarget.showPicker?.()}
              />
              {(minDate || maxDate) && (
                <p className="text-[11px] text-slate-600 mt-1">
                  Must be between the tournament's start and end date
                  <br />
                  ({[minDate, maxDate].filter(Boolean).join(' – ')})
                </p>
              )}
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-500 mb-1.5">Schedule Time</label>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setClockStep('hour');
                    setShowClock((o) => !o);
                  }}
                  className={`w-full px-4 py-3 rounded-xl border border-slate-200 outline-none text-sm flex items-center justify-between gap-2 hover:border-slate-300 transition-all cursor-pointer ${scheduleTime ? 'text-gray-700' : 'text-gray-400'}`}
                >
                  <span>{scheduleTime ? formatTimeLabel(scheduleTime) : 'Select time'}</span>
                  <Clock className="w-4 h-4 text-slate-500" />
                </button>

                {showClock && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowClock(false)} />
                    <div className="absolute right-0 bottom-full mb-2 z-50 w-[260px] bg-white border border-slate-100 rounded-2xl shadow-2xl p-4">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-sm font-bold text-slate-900">
                          {clockStep === 'hour' ? 'Select hour' : 'Select minutes'}
                          {clockHour !== null && (
                            <span className="ml-2 text-[#5D5FEF]">{clockHour}:{clockStep === 'minute' ? '--' : ''}</span>
                          )}
                        </p>
                        <div className="flex bg-slate-100 p-0.5 rounded-lg">
                          {(['AM', 'PM'] as const).map((p) => (
                            <button
                              key={p}
                              type="button"
                              onClick={() => setClockAmPm(p)}
                              className={`px-2.5 py-1 rounded-md text-xs font-bold transition ${clockAmPm === p ? 'bg-[#5D5FEF] text-white' : 'text-slate-500'}`}
                            >
                              {p}
                            </button>
                          ))}
                        </div>
                      </div>

                      {clockAmPm === null && (
                        <p className="text-xs font-semibold text-amber-600 mb-2">Select AM or PM first</p>
                      )}
                      <div className="relative mx-auto w-[220px] h-[220px] rounded-full bg-slate-50 border border-slate-100">
                        <span className="absolute w-2 h-2 rounded-full bg-[#5D5FEF] -translate-x-1/2 -translate-y-1/2" style={{ left: '50%', top: '50%' }} />
                        {clockStep === 'hour'
                          ? Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                              <button
                                key={h}
                                type="button"
                                onClick={() => {
                                  if (clockAmPm === null) return;
                                  setClockHour(h);
                                  setClockStep('minute');
                                }}
                                style={dialPosition(h, 12, 88)}
                                className={`absolute w-9 h-9 -translate-x-1/2 -translate-y-1/2 rounded-full text-sm font-semibold transition ${
                                  clockHour === h ? 'bg-[#5D5FEF] text-white' : 'text-slate-800 hover:bg-indigo-100'
                                }`}
                              >
                                {h}
                              </button>
                            ))
                          : [0, 15, 30, 45].map((m, i) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => pickMinute(m)}
                                style={dialPosition(i, 4, 80)}
                                className="absolute w-11 h-11 -translate-x-1/2 -translate-y-1/2 rounded-full text-sm font-bold text-slate-800 hover:bg-[#5D5FEF] hover:text-white transition bg-white border border-slate-200"
                              >
                                {String(m).padStart(2, '0')}
                              </button>
                            ))}
                      </div>

                      {clockStep === 'minute' && (
                        <button type="button" onClick={() => setClockStep('hour')} className="mt-3 w-full text-xs font-semibold text-slate-500 hover:text-black">
                          ← Change hour
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
            <div className="relative">
              <label className="block text-sm font-semibold text-slate-500 mb-1.5">Ground</label>
              {grounds.length > 0 ? (
                <>
                  <div
                    onClick={() => setGroundDropdownOpen((prev) => !prev)}
                    className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-white text-sm cursor-pointer flex justify-between items-center outline-none transition-all"
                  >
                    <span className={`truncate ${selectedGroundId ? 'text-gray-700' : 'text-gray-400'}`}>
                      {selectedGroundId
                        ? (() => {
                            const g = grounds.find((g) => g.id === selectedGroundId);
                            return g ? `${g.name} (${g.location})` : 'Select Ground';
                          })()
                        : 'Select Ground'}
                    </span>
                    <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${groundDropdownOpen ? 'rotate-180' : ''}`} />
                  </div>
                  {groundDropdownOpen && (
                    <div className="absolute left-0 w-full bottom-full mb-1 bg-white border border-slate-200 rounded-xl shadow-lg z-20 max-h-48 overflow-y-auto">
                      {grounds.map((g) => (
                        <div
                          key={g.id}
                          onClick={() => {
                            setSelectedGroundId(g.id);
                            setGroundDropdownOpen(false);
                          }}
                          title={`${g.name} (${g.location})`}
                          className="px-4 py-2.5 text-sm text-gray-700 hover:bg-slate-50 cursor-pointer truncate"
                        >
                          {g.name} ({g.location})
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <input
                  type="text"
                  readOnly
                  value="No ground linked to this tournament"
                  className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-50 outline-none text-sm text-gray-600"
                />
              )}
            </div>

            {error && <p className="text-red-500 text-sm text-center">{error}</p>}

            {conflicts.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <p className="font-bold">Schedule clash detected</p>
                <ul className="list-disc pl-4 space-y-0.5">
                  {conflicts.map((c, i) => (
                    <li key={i}>{c}</li>
                  ))}
                </ul>
                <p className="font-semibold pt-1">This match can't be scheduled in this slot. Pick a different date, time or ground.</p>
              </div>
            )}

            {conflicts.length > 0 ? (
              <button
                onClick={() => setConflicts([])}
                className="w-full border border-slate-200 text-slate-700 py-3.5 rounded-2xl font-bold text-sm hover:bg-slate-50 transition-all"
              >
                Cancel
              </button>
            ) : (
              <button
                onClick={handleSubmit}
                disabled={submitting}
                className="w-full bg-[#0F1117] text-white py-3.5 rounded-2xl font-bold text-sm hover:bg-slate-800 transition-all disabled:opacity-50"
              >
                {submitting ? (isEdit ? 'Saving...' : 'Scheduling...') : isEdit ? 'Save' : 'Done'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
    {successModal}
    {clashModal}
    </>
  );
}
