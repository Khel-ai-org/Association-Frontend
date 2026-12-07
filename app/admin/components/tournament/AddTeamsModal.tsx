"use client";

import React, { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { X, Users, Upload, Plus, Trash2, ChevronDown, ChevronRight } from 'lucide-react';
import { Team } from '../../types/tournament';
import StatusModal from '@/app/components/auth/StatusModal';
import { createLogger } from '@/app/utils/logger';
import { normalizeTeamName, teamNameError } from '@/app/utils/teamName';
import { apiErrorMessage } from '@/app/utils/apiError';

const log = createLogger('AddTeams');

interface AddTeamsModalProps {
  isOpen: boolean;
  onClose: () => void;
  // The scoring service's own tournament id — teams live there, not in the
  // core backend, so this must be externalTournamentId, not the core id.
  tournamentId: string;
  // Max teams allowed (set at tournament creation) and the teams already in it.
  teamCount: number;
  addedTeams: Team[];
  onTeamsAdded: () => void;
}

export default function AddTeamsModal({ isOpen, onClose, tournamentId, teamCount, addedTeams, onTeamsAdded }: AddTeamsModalProps) {
  const [manualRows, setManualRows] = useState<string[]>([]);
  const [isManualOpen, setIsManualOpen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [existingTeams, setExistingTeams] = useState<Team[]>([]);
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [showSuccess, setShowSuccess] = useState(false);
  // Captured right before the form resets, so the success popup can still
  // say how many teams were actually submitted.
  const [addedCount, setAddedCount] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const manualRowRefs = useRef<(HTMLInputElement | null)[]>([]);
  // Whenever a new manual row appears (via the + button, Enter, or opening
  // the section for the first time), move focus straight into it instead of
  // leaving the cursor on whatever was last clicked.
  useEffect(() => {
    if (isManualOpen) manualRowRefs.current[manualRows.length - 1]?.focus();
  }, [manualRows.length, isManualOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const fetchExistingTeams = async () => {
      try {
        const response = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/teams/all-names`, {
          method: 'GET',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
        });
        if (response.ok) {
          const data = await response.json();
          setExistingTeams(Array.isArray(data) ? data : data?.teams || []);
        }
      } catch (err) {
        console.error('Error fetching existing teams:', err);
      }
    };

    fetchExistingTeams();
  }, [isOpen]);

  const successModal = (
    <StatusModal
      isOpen={showSuccess}
      onClose={() => setShowSuccess(false)}
      type="success"
      title={addedCount === 1 ? 'Team Added' : 'Teams Added'}
      message={
        addedCount === 1
          ? '1 team has been added to the tournament.'
          : `${addedCount} teams have been added to the tournament.`
      }
    />
  );

  if (!isOpen) return successModal;

  const addedNames = new Set(addedTeams.map((t) => t.name.trim().toLowerCase()));
  const remainingSlots = Math.max(teamCount - addedTeams.length, 0);
  const availableTeams = existingTeams.filter((t) => !addedNames.has(t.name.trim().toLowerCase()));

  // Unique new team names currently queued (selected + typed), excluding ones already in the tournament.
  const collectNewNames = (rows: string[], ids: string[]) => {
    const selected = ids
      .map((id) => existingTeams.find((t) => t.id === id)?.name)
      .filter((name): name is string => !!name);
    const typed = rows.map(normalizeTeamName).filter(Boolean);
    const seen = new Set<string>();
    return [...selected, ...typed].filter((name) => {
      const key = name.toLowerCase();
      if (seen.has(key) || addedNames.has(key)) return false;
      seen.add(key);
      return true;
    });
  };
  const queuedCount = collectNewNames(manualRows, selectedTeamIds).length;
  const limitReached = queuedCount >= remainingSlots;

  const resetAndClose = () => {
    setManualRows([]);
    setIsManualOpen(false);
    setIsDropdownOpen(false);
    setSelectedTeamIds([]);
    setFileName('');
    setError('');
    onClose();
  };

  const toggleManualSection = () => {
    setIsManualOpen((prev) => {
      const opening = !prev;
      if (opening) {
        setManualRows((rows) => (rows.length === 0 ? [''] : rows));
      }
      return opening;
    });
  };

  const addManualRow = () => {
    if (manualRows.length + selectedTeamIds.length >= remainingSlots) {
      setError(`Only ${remainingSlots} more team${remainingSlots === 1 ? '' : 's'} can be added to this tournament.`);
      return;
    }
    setError('');
    setManualRows((prev) => [...prev, '']);
  };
  const removeManualRow = (index: number) => setManualRows((prev) => prev.filter((_, i) => i !== index));
  const updateManualRow = (index: number, value: string) =>
    setManualRows((prev) => prev.map((n, i) => (i === index ? value : n)));

  const toggleExistingTeam = (id: string) => {
    if (!selectedTeamIds.includes(id) && limitReached) {
      setError(`Only ${remainingSlots} more team${remainingSlots === 1 ? '' : 's'} can be added to this tournament.`);
      return;
    }
    setError('');
    setSelectedTeamIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(`Selected: ${file.name}`);
    setIsManualOpen(true);

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rows: unknown[][] = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

        const names = rows
          .filter((row, index) => index !== 0 && row?.[0] && String(row[0]).trim() !== '')
          .map((row) => String(row[0]).trim());

        const room = Math.max(remainingSlots - selectedTeamIds.length, 0);
        setManualRows(names.slice(0, room));
        setError(
          names.length > room
            ? `Only ${remainingSlots} more team${remainingSlots === 1 ? '' : 's'} can be added — imported the first ${room}.`
            : ''
        );
      } catch (err) {
        console.error('Error parsing file:', err);
        setError('Could not read that file. Try a .csv, .xls, or .xlsx export.');
      }
    };
    reader.readAsArrayBuffer(file);
    // Allow re-selecting the same file later
    e.target.value = '';
  };

  // A typed name that repeats an earlier row, a team picked from the list, or a team already in this tournament.
  const duplicateMessage = (i: number): string => {
    const key = normalizeTeamName(manualRows[i] ?? '').toLowerCase();
    if (!key) return '';
    if (addedNames.has(key)) return 'This team is already in the tournament';
    const pickedNames = selectedTeamIds
      .map((id) => existingTeams.find((t) => t.id === id)?.name?.trim().toLowerCase())
      .filter(Boolean);
    if (pickedNames.includes(key)) return 'You already selected this team from the list';
    if (manualRows.slice(0, i).some((n) => normalizeTeamName(n).toLowerCase() === key)) return 'Duplicate name: this team is already entered above';
    return '';
  };

  const handleSubmit = async () => {
    log.info('submit started', { tournamentId, queued: queuedCount, remainingSlots, teamCount });
    // Manually-typed rows and imported rows both land in manualRows already;
    // "Select Teams" picks existing teams by id, so resolve those back to
    // their names too — this endpoint takes team names only, not ids.
    // De-duped, and teams already in the tournament are skipped.
    const teamNames = collectNewNames(manualRows, selectedTeamIds);

    const firstDuplicate = manualRows.findIndex((_, i) => duplicateMessage(i));
    if (firstDuplicate !== -1) {
      const msg = `"${normalizeTeamName(manualRows[firstDuplicate])}": ${duplicateMessage(firstDuplicate).toLowerCase()}. Remove the duplicate and try again.`;
      log.warn('validation failed', { reason: msg });
      setError(msg);
      return;
    }
    const invalid = manualRows.map((n) => teamNameError(n)).find(Boolean);
    if (invalid) {
      log.warn('validation failed', { reason: invalid });
      setError(invalid);
      return;
    }
    if (teamNames.length === 0) {
      log.warn('validation failed', { reason: 'Add or select at least one team before submitting.' });
      setError('Add or select at least one team before submitting.');
      return;
    }
    if (teamNames.length > remainingSlots) {
      log.warn('validation failed', { reason: `You can add only ${remainingSlots} more team${remainingSlots === 1 ? '' : 's'} (limit ${teamCount}).` });
      setError(`You can add only ${remainingSlots} more team${remainingSlots === 1 ? '' : 's'} (limit ${teamCount}).`);
      return;
    }
    if (!tournamentId) {
      log.warn('validation failed', { reason: 'This tournament is missing its scoring-service id — cannot add teams yet.' });
      setError('This tournament is missing its scoring-service id — cannot add teams yet.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/tournaments/${tournamentId}/teams`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ team_names: teamNames }),
        }
      );

      log.info('add teams response', { status: response.status, ok: response.ok, names: teamNames });
      if (response.ok) {
        setAddedCount(teamNames.length);
        onTeamsAdded();
        resetAndClose();
        setShowSuccess(true);
      } else {
        const message = await apiErrorMessage(response, 'The teams could not be added. Please check the names and try again.');
        log.error('add teams failed', { status: response.status, message });
        setError(message);
      }
    } catch (err) {
      log.error('network/unexpected error while adding teams', err);
      setError('Could not reach the server. Please check your internet connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="bg-white w-full max-w-[480px] h-[85vh] rounded-[24px] shadow-2xl relative flex flex-col">
        <button
          onClick={resetAndClose}
          className="absolute top-6 right-6 p-2 rounded-full hover:bg-slate-100 transition-colors z-50"
          aria-label="Close modal"
        >
          <X className="w-6 h-6 text-slate-400 hover:text-slate-900" />
        </button>

        {/* Header */}
        <div className="pt-8 px-8 pb-2 text-center shrink-0">
          <div className="w-16 h-16 bg-[#F4F7FE] rounded-full flex items-center justify-center mx-auto mb-4">
            <Users className="w-7 h-7 text-[#5D5FEF]" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900">Add Teams</h2>
          <p className="text-sm text-slate-500 mt-1">
            {addedTeams.length + queuedCount} of {teamCount} teams · {Math.max(remainingSlots - queuedCount, 0)} slot{remainingSlots - queuedCount === 1 ? '' : 's'} left
          </p>
          {queuedCount > 0 && (
            <p className="text-xs font-semibold text-[#5D5FEF] mt-1">
              {queuedCount} team{queuedCount === 1 ? '' : 's'} selected to add
            </p>
          )}
        </div>

        {/* Body — independently scrollable */}
        <div className="flex-1 overflow-y-auto px-8 pb-6">
          {addedTeams.length > 0 && (
            <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-semibold text-slate-500 mb-2">Teams already added</p>
              <div className="flex flex-wrap gap-1.5 max-h-[100px] overflow-y-auto">
                {addedTeams.map((t) => (
                  <span key={t.id} className="px-2.5 py-1 rounded-full bg-white border border-slate-200 text-xs text-slate-700">
                    {t.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          {remainingSlots === 0 && (
            <p className="text-sm text-amber-600 text-center mb-3">This tournament already has all {teamCount} teams.</p>
          )}

          {/* Import Teams */}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="w-full flex items-center gap-2 px-4 py-3.5 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-sm text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <Upload className="w-4 h-4" /> Import Teams
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={handleFileUpload}
          />
          {fileName && <p className="text-xs text-blue-600 text-center mt-1.5">{fileName}</p>}

          <p className="text-center text-slate-400 text-sm my-3">or</p>

          {/* Add Team Manually */}
          <button
            onClick={toggleManualSection}
            className="w-full flex items-center justify-between gap-2 px-4 py-3.5 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-sm text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <span className="flex items-center gap-2">
              <Users className="w-4 h-4" /> Add Team Manually
            </span>
            {isManualOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>

          {isManualOpen && (
            <div className="max-h-[200px] min-h-[60px] overflow-y-auto border border-slate-200 rounded-xl bg-white p-2.5 mt-2.5 space-y-2">
              {manualRows.map((name, i) => (
                <div key={i}>
                <div className="flex items-center gap-2">
                  <input
                    ref={(el) => { manualRowRefs.current[i] = el; }}
                    type="text"
                    placeholder="Team Name"
                    className={`flex-1 px-3 py-2.5 rounded-lg border outline-none text-sm text-gray-700 ${(teamNameError(name) || duplicateMessage(i)) ? 'border-red-400' : 'border-slate-200 focus:border-blue-500'}`}
                    value={name}
                    onChange={(e) => updateManualRow(i, e.target.value)}
                    onKeyDown={(e) => {
                      // Enter on the last row adds a new one and jumps the
                      // cursor into it, same as clicking the + button.
                      if (e.key === 'Enter' && i === manualRows.length - 1) {
                        e.preventDefault();
                        addManualRow();
                      }
                    }}
                  />
                  <button
                    onClick={addManualRow}
                    className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg bg-emerald-500 text-white font-bold hover:bg-emerald-600"
                    aria-label="Add another row"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => removeManualRow(i)}
                    className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg bg-red-500 text-white font-bold hover:bg-red-600"
                    aria-label="Remove row"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {(teamNameError(name) || duplicateMessage(i)) && <p className="text-red-500 text-xs mt-1 ml-1">{teamNameError(name) || duplicateMessage(i)}</p>}
                </div>
              ))}
            </div>
          )}

          {/* Select Teams */}
          <button
            onClick={() => setIsDropdownOpen((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 px-4 py-3.5 rounded-xl border border-slate-200 bg-slate-50 font-semibold text-sm text-slate-600 hover:bg-slate-100 transition-colors mt-3"
          >
            Select Teams <span>▼</span>
          </button>

          {isDropdownOpen && (
            <div className="max-h-[200px] overflow-y-auto border border-slate-200 rounded-xl bg-white mt-2.5">
              {availableTeams.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-6">No other teams available.</p>
              ) : (
                availableTeams.map((team) => (
                  <label
                    key={team.id}
                    className="flex items-center gap-3 px-3 py-2.5 border-b border-slate-100 last:border-b-0 hover:bg-slate-50 cursor-pointer text-sm text-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={selectedTeamIds.includes(team.id)}
                      onChange={() => toggleExistingTeam(team.id)}
                    />
                    {team.name}
                  </label>
                ))
              )}
            </div>
          )}

          {error && <p className="text-red-500 text-sm text-center mt-4">{error}</p>}
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-100 shrink-0">
          <button
            onClick={handleSubmit}
            disabled={submitting || remainingSlots === 0}
            className="w-full bg-[#0F1117] text-white py-3.5 rounded-2xl font-bold text-sm hover:bg-slate-800 transition-all disabled:opacity-50"
          >
            {submitting ? 'Adding...' : 'Done'}
          </button>
        </div>
      </div>
    </div>
    {successModal}
    </>
  );
}
