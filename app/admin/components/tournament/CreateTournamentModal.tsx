"use client";

import React, { useEffect, useRef, useState } from 'react';
import { X, Trophy, ChevronDown, Search } from 'lucide-react';
import { Ground } from '../../types/tournament';
import StatusModal from '@/app/components/auth/StatusModal';
import { createLogger } from '@/app/utils/logger';
import { apiErrorMessage } from '@/app/utils/apiError';

const log = createLogger('CreateTournament');

interface CreateTournamentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: () => void;
}

// Mirrors scoring-frontend's own create-match modal
// (app/components/dashboard/FriendlyMatchList.tsx): T10/T20/ODI have a
// fixed overs count, TEST uses days instead of overs, CUSTOM leaves overs
// to the user. Keep these in sync with the backend's
// `TournamentMatchFormat` enum (Tournament.ts).
const MATCH_TYPES = ['T10', 'T20', 'ODI', 'TEST', 'CUSTOM'] as const;
type MatchType = typeof MATCH_TYPES[number];
const MATCH_TYPE_OVERS: Partial<Record<MatchType, number>> = { T10: 10, T20: 20, ODI: 50 };

// Sent to the scoring API as the tournament `type`: group/league teams play each
// other once (single) or twice, home and away (double), before the knockouts.
const TOURNAMENT_TYPES = [
  { value: 'round_robin_knockout_single', label: 'Single Round Robin', hint: 'Teams play each other once' },
  { value: 'round_robin_knockout_double', label: 'Double Round Robin', hint: 'Teams play each other twice' },
  { value: 'bilateral_series', label: 'Bilateral Series', hint: '2 teams play a series of matches' },
] as const;
type TournamentType = typeof TOURNAMENT_TYPES[number]['value'];

const initialFormData = {
  tournamentType: '' as TournamentType | '',
  name: '',
  groundIds: [] as string[],
  teamCount: '',
  matchType: '' as MatchType | '',
  oversPerMatch: '',
  testDays: '',
  startDate: '',
  endDate: '',
};

export default function CreateTournamentModal({ isOpen, onClose, onCreated }: CreateTournamentModalProps) {
  const [formData, setFormData] = useState(initialFormData);
  const [grounds, setGrounds] = useState<Ground[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [isGroundDropdownOpen, setIsGroundDropdownOpen] = useState(false);
  const [groundSearch, setGroundSearch] = useState('');
  const groundDropdownRef = useRef<HTMLDivElement>(null);
  const [isMatchTypeDropdownOpen, setIsMatchTypeDropdownOpen] = useState(false);
  const matchTypeDropdownRef = useRef<HTMLDivElement>(null);
  const [isTournamentTypeDropdownOpen, setIsTournamentTypeDropdownOpen] = useState(false);
  const tournamentTypeDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (groundDropdownRef.current && !groundDropdownRef.current.contains(e.target as Node)) {
        setIsGroundDropdownOpen(false);
      }
      if (matchTypeDropdownRef.current && !matchTypeDropdownRef.current.contains(e.target as Node)) {
        setIsMatchTypeDropdownOpen(false);
      }
      if (tournamentTypeDropdownRef.current && !tournamentTypeDropdownRef.current.contains(e.target as Node)) {
        setIsTournamentTypeDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const fetchGrounds = async () => {
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/ground/my-grounds`, {
          method: 'GET',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        });
        if (response.ok) {
          const data: Ground[] = await response.json();
          setGrounds(data);
        }
      } catch (error) {
        console.error('Error fetching grounds:', error);
      }
    };

    fetchGrounds();
  }, [isOpen]);

  const handleClose = () => {
    setFormData(initialFormData);
    setErrors({});
    setIsGroundDropdownOpen(false);
    setGroundSearch('');
    setIsMatchTypeDropdownOpen(false);
    onClose();
  };

  // Selecting a match type resets overs/days the same way scoring-frontend's
  // CreateMatchModal does: fixed types get their fixed overs filled in,
  // CUSTOM clears overs for manual entry, TEST clears overs and defaults
  // days to 5 (1-5 is a standard Test match's day range).
  const handleMatchTypeChange = (value: MatchType) => {
    setFormData((prev) => ({
      ...prev,
      matchType: value,
      oversPerMatch: value === 'TEST' || value === 'CUSTOM' ? '' : String(MATCH_TYPE_OVERS[value] ?? ''),
      testDays: value === 'TEST' ? '5' : '',
    }));
    setIsMatchTypeDropdownOpen(false);
  };

  const computeErrors = () => {
    const newErrors: Record<string, string> = {};

    if (!formData.name.trim()) newErrors.name = 'Tournament name is required';
    if (formData.groundIds.length === 0) newErrors.groundIds = 'Please select at least one ground';
    if (!formData.teamCount || isNaN(Number(formData.teamCount)) || Number(formData.teamCount) <= 0) {
      newErrors.teamCount = 'Must be a valid number greater than 0';
    }
    if (!formData.tournamentType) {
      newErrors.tournamentType = 'Please select a tournament type';
    }
    if (!formData.matchType) {
      newErrors.matchType = 'Please select a match type';
    } else if (formData.matchType === 'TEST') {
      const days = Number(formData.testDays);
      if (!formData.testDays || isNaN(days) || days < 1 || days > 5) {
        newErrors.testDays = 'Must be a number between 1 and 5';
      }
    } else if (!formData.oversPerMatch || isNaN(Number(formData.oversPerMatch)) || Number(formData.oversPerMatch) <= 0) {
      newErrors.oversPerMatch = 'Must be a valid number greater than 0';
    }
    if (!formData.startDate) newErrors.startDate = 'Required';
    if (!formData.endDate) newErrors.endDate = 'Required';
    if (formData.startDate && formData.endDate) {
      if (new Date(formData.endDate) <= new Date(formData.startDate)) {
        newErrors.endDate = 'End date must be after start date';
      }
    }

    return newErrors;
  };

  const validateForm = () => {
    const newErrors = computeErrors();
    if (Object.keys(newErrors).length) log.warn('validation failed', newErrors);
    else log.debug('validation passed');
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // Once a field has shown an error, re-check it as the user edits: the message disappears the moment
  // the value becomes valid (no need to press submit again) and updates if it is still wrong.
  useEffect(() => {
    setErrors((prev) => {
      const keys = Object.keys(prev).filter((k) => k !== 'submit' && prev[k]);
      if (keys.length === 0) return prev;
      const fresh = computeErrors();
      const next: Record<string, string> = {};
      keys.forEach((k) => { if (fresh[k]) next[k] = fresh[k]; });
      if (prev.submit) next.submit = prev.submit;
      const same = Object.keys(next).length === Object.keys(prev).filter((k) => prev[k]).length && keys.every((k) => next[k] === prev[k]);
      return same ? prev : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    log.info('submit started', formData);
    if (!validateForm()) return;

    setSubmitting(true);
    log.debug('sending POST /api/v1/tournaments');
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name.trim(),
          type: formData.tournamentType,
          team_count: parseInt(formData.teamCount, 10),
          match_type: formData.matchType,
          test_days: formData.matchType === 'TEST' ? parseInt(formData.testDays, 10) : null,
          overs_per_match: formData.matchType === 'TEST' ? 0 : parseInt(formData.oversPerMatch, 10),
          start_date: formData.startDate,
          end_date: formData.endDate,
          groundIds: formData.groundIds,
        }),
      });

      log.info('create response', { status: response.status, ok: response.ok });
      if (response.ok) {
        handleClose();
        onCreated();
        setShowSuccess(true);
      } else {
        const message = await apiErrorMessage(response, 'The tournament could not be created. Please check the details and try again.');
        log.error('create failed', { status: response.status, message });
        setErrors({ submit: message });
      }
    } catch (error) {
      log.error('network/unexpected error while creating tournament', error);
      setErrors({ submit: 'Could not reach the server. Please check your internet connection and try again.' });
    } finally {
      setSubmitting(false);
    }
  };

  const successModal = (
    <StatusModal
      isOpen={showSuccess}
      onClose={() => setShowSuccess(false)}
      type="success"
      title="Tournament Created"
      message="New Tournament Has been Created Successfully"
    />
  );

  if (!isOpen) return successModal;

  return (
    <>
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-[560px] rounded-[32px] shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button
          onClick={handleClose}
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
            <h2 className="text-2xl font-bold text-slate-900">Create Tournament</h2>
            <p className="text-slate-500 text-sm mt-1">Enter Tournament Details &amp; Configuration</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="relative md:col-span-2" ref={tournamentTypeDropdownRef}>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Tournament Type<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setIsTournamentTypeDropdownOpen((prev) => !prev)}
                  className={`w-full px-4 py-3 rounded-xl border ${errors.tournamentType ? 'border-red-500' : 'border-slate-200'} bg-white text-sm cursor-pointer flex justify-between items-center outline-none transition-all`}
                >
                  <span className={formData.tournamentType ? 'text-gray-700' : 'text-gray-400'}>
                    {TOURNAMENT_TYPES.find((t) => t.value === formData.tournamentType)?.label ?? 'Select Tournament Type'}
                  </span>
                  <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${isTournamentTypeDropdownOpen ? 'rotate-180' : ''}`} />
                </div>
                {errors.tournamentType && <p className="text-red-500 text-xs mt-1">{errors.tournamentType}</p>}

                {isTournamentTypeDropdownOpen && (
                  <div className="absolute left-0 top-full w-full mt-2 bg-white border border-slate-100 rounded-xl shadow-xl z-50 p-2.5 space-y-0.5">
                    {TOURNAMENT_TYPES.map((t) => {
                      const selected = formData.tournamentType === t.value;
                      return (
                        <div
                          key={t.value}
                          onClick={() => {
                            const isBilateral = t.value === 'bilateral_series';
                            const wasBilateral = formData.tournamentType === 'bilateral_series';
                            setFormData({
                              ...formData,
                              tournamentType: t.value,
                              // Bilateral = exactly 2 teams; switching away frees the field again.
                              teamCount: isBilateral ? '2' : wasBilateral ? '' : formData.teamCount,
                            });
                            if (isBilateral) setErrors((prev) => ({ ...prev, teamCount: '' }));
                            setIsTournamentTypeDropdownOpen(false);
                          }}
                          className="px-2.5 py-2 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          <span className={`block text-sm ${selected ? 'text-blue-600 font-semibold' : 'text-slate-700'}`}>{t.label}</span>
                          <span className="block text-xs text-slate-400">{t.hint}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Tournament Name<span className="text-red-500"> *</span></label>
                <input
                  type="text"
                  placeholder="Enter Tournament Name"
                  className={`w-full px-4 py-3 rounded-xl border ${errors.name ? 'border-red-500' : 'border-slate-200'} focus:border-blue-500 outline-none text-sm text-gray-700`}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                />
                {errors.name && <p className="text-red-500 text-xs mt-1">{errors.name}</p>}
              </div>

              <div className="relative" ref={groundDropdownRef}>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Select Ground<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setIsGroundDropdownOpen((prev) => !prev)}
                  className={`w-full px-4 py-3 rounded-xl border ${errors.groundIds ? 'border-red-500' : 'border-slate-200'} bg-white text-sm cursor-pointer flex justify-between items-center outline-none transition-all`}
                >
                  <span className={`truncate ${formData.groundIds.length ? 'text-gray-700' : 'text-gray-400'}`}>
                    {formData.groundIds.length
                      ? grounds
                          .filter((g) => formData.groundIds.includes(g.id))
                          .map((g) => g.name)
                          .join(', ')
                      : 'Select Grounds'}
                  </span>
                  <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${isGroundDropdownOpen ? 'rotate-180' : ''}`} />
                </div>
                {errors.groundIds && <p className="text-red-500 text-xs mt-1">{errors.groundIds}</p>}

                {isGroundDropdownOpen && (
                  <div className="absolute left-0 w-full mt-2 bg-white border border-slate-100 rounded-xl shadow-xl z-50 p-2.5">
                    <div className="relative mb-2">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Search grounds..."
                        value={groundSearch}
                        onChange={(e) => setGroundSearch(e.target.value)}
                        className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-lg text-xs outline-none focus:border-blue-500 text-gray-700"
                      />
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-0.5">
                      {grounds
                        .filter(
                          (g) =>
                            g.name.toLowerCase().includes(groundSearch.toLowerCase()) ||
                            g.location.toLowerCase().includes(groundSearch.toLowerCase())
                        )
                        .map((g) => (
                          <label
                            key={g.id}
                            className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg hover:bg-slate-50 cursor-pointer text-sm text-slate-700"
                          >
                            <input
                              type="checkbox"
                              checked={formData.groundIds.includes(g.id)}
                              onChange={() =>
                                setFormData((prev) => ({
                                  ...prev,
                                  groundIds: prev.groundIds.includes(g.id)
                                    ? prev.groundIds.filter((id) => id !== g.id)
                                    : [...prev.groundIds, g.id],
                                }))
                              }
                            />
                            <span title={`${g.name} (${g.location})`} className="min-w-0 truncate">
                              {g.name} <span className="text-slate-400 text-xs">({g.location})</span>
                            </span>
                          </label>
                        ))}
                      {grounds.filter(
                        (g) =>
                          g.name.toLowerCase().includes(groundSearch.toLowerCase()) ||
                          g.location.toLowerCase().includes(groundSearch.toLowerCase())
                      ).length === 0 && <p className="text-xs text-slate-400 text-center py-3">No grounds found.</p>}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Team Count<span className="text-red-500"> *</span></label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="Enter no. of teams"
                  // A bilateral series is always 2 teams — fixed, not editable.
                  readOnly={formData.tournamentType === 'bilateral_series'}
                  className={`w-full px-4 py-3 rounded-xl border ${errors.teamCount ? 'border-red-500' : 'border-slate-200'} focus:border-blue-500 outline-none text-sm ${formData.tournamentType === 'bilateral_series' ? 'bg-slate-50 text-gray-500 cursor-not-allowed' : 'text-gray-700'}`}
                  value={formData.teamCount}
                  onChange={(e) => setFormData({ ...formData, teamCount: e.target.value.replace(/\D/g, '') })}
                />
                {errors.teamCount && <p className="text-red-500 text-xs mt-1">{errors.teamCount}</p>}
                {formData.tournamentType === 'bilateral_series' && !errors.teamCount && (
                  <p className="text-slate-400 text-xs mt-1">Fixed at 2 for a bilateral series</p>
                )}
              </div>

              <div className="relative" ref={matchTypeDropdownRef}>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Match Type<span className="text-red-500"> *</span></label>
                <div
                  onClick={() => setIsMatchTypeDropdownOpen((prev) => !prev)}
                  className={`w-full px-4 py-3 rounded-xl border ${errors.matchType ? 'border-red-500' : 'border-slate-200'} bg-white text-sm cursor-pointer flex justify-between items-center outline-none transition-all`}
                >
                  <span className={formData.matchType ? 'text-gray-700' : 'text-gray-400'}>
                    {formData.matchType || 'Select Match Type'}
                  </span>
                  <ChevronDown className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${isMatchTypeDropdownOpen ? 'rotate-180' : ''}`} />
                </div>
                {errors.matchType && <p className="text-red-500 text-xs mt-1">{errors.matchType}</p>}

                {isMatchTypeDropdownOpen && (
                  <div className="absolute left-0 bottom-full w-full mb-2 bg-white border border-slate-100 rounded-xl shadow-xl z-50 p-2.5 space-y-0.5">
                    {MATCH_TYPES.map((t) => (
                      <div
                        key={t}
                        onClick={() => handleMatchTypeChange(t)}
                        className={`px-2.5 py-2 rounded-lg hover:bg-slate-50 cursor-pointer text-sm ${formData.matchType === t ? 'text-blue-600 font-semibold' : 'text-slate-700'}`}
                      >
                        {t}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {!formData.matchType ? (
                // Keeps the row's space reserved so the form doesn't jump when a match type is picked.
                <div>
                  <label className="block text-sm font-semibold text-slate-500 mb-1.5">Over per Match</label>
                  <input type="text" value="" disabled readOnly placeholder="Select a match type first" className="w-full px-4 py-3 rounded-xl border border-slate-200 bg-slate-100 text-sm text-slate-500 cursor-not-allowed" />
                </div>
              ) : formData.matchType === 'TEST' ? (
                <div>
                  <label className="block text-sm font-semibold text-slate-500 mb-1.5">Test Days (1-5)<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g.- 5"
                    className={`w-full px-4 py-3 rounded-xl border ${errors.testDays ? 'border-red-500' : 'border-slate-200'} focus:border-blue-500 outline-none text-sm text-gray-700`}
                    value={formData.testDays}
                    onChange={(e) => setFormData({ ...formData, testDays: e.target.value.replace(/\D/g, '') })}
                  />
                  {errors.testDays && <p className="text-red-500 text-xs mt-1">{errors.testDays}</p>}
                </div>
              ) : (
                <div>
                  <label className="block text-sm font-semibold text-slate-500 mb-1.5">
                    Over per Match {formData.matchType === 'CUSTOM' ? '' : '(Fixed)'}<span className="text-red-500"> *</span></label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g.- 20"
                    disabled={formData.matchType !== 'CUSTOM'}
                    className={`w-full px-4 py-3 rounded-xl border ${errors.oversPerMatch ? 'border-red-500' : 'border-slate-200'} focus:border-blue-500 outline-none text-sm ${formData.matchType === 'CUSTOM' ? 'text-gray-700' : 'bg-slate-100 text-slate-500 cursor-not-allowed'}`}
                    value={formData.oversPerMatch}
                    onChange={(e) => setFormData({ ...formData, oversPerMatch: e.target.value.replace(/\D/g, '') })}
                  />
                  {errors.oversPerMatch && <p className="text-red-500 text-xs mt-1">{errors.oversPerMatch}</p>}
                </div>
              )}

              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">Start Date<span className="text-red-500"> *</span></label>
                <input
                  type="date"
                  className={`w-full px-4 py-3 rounded-xl border ${errors.startDate ? 'border-red-500' : 'border-slate-200'} focus:border-blue-500 outline-none text-sm text-gray-700 cursor-pointer`}
                  value={formData.startDate}
                  onChange={(e) => setFormData({ ...formData, startDate: e.target.value })}
                  onClick={(e) => e.currentTarget.showPicker?.()}
                />
                {errors.startDate && <p className="text-red-500 text-xs mt-1">{errors.startDate}</p>}
              </div>
              <div>
                <label className="block text-sm font-semibold text-slate-500 mb-1.5">End Date<span className="text-red-500"> *</span></label>
                <input
                  type="date"
                  className={`w-full px-4 py-3 rounded-xl border ${errors.endDate ? 'border-red-500' : 'border-slate-200'} focus:border-blue-500 outline-none text-sm text-gray-700 cursor-pointer`}
                  value={formData.endDate}
                  onChange={(e) => setFormData({ ...formData, endDate: e.target.value })}
                  onClick={(e) => e.currentTarget.showPicker?.()}
                />
                {errors.endDate && <p className="text-red-500 text-xs mt-1">{errors.endDate}</p>}
              </div>
            </div>

            {errors.submit && <p className="text-red-500 text-sm text-center">{errors.submit}</p>}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleClose}
                className="flex-1 border border-slate-200 text-slate-700 py-3.5 rounded-2xl font-semibold text-sm hover:bg-slate-50 transition-all"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 bg-[#0F1117] text-white py-3.5 rounded-2xl font-bold text-sm hover:bg-slate-800 transition-all disabled:opacity-50"
              >
                {submitting ? 'Starting...' : 'Start a Tournament →'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
    {successModal}
    </>
  );
}
