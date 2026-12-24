"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, X } from "lucide-react";
import { usePermissions } from "../../hooks/usePermissions";
import { PERM } from "../accessMap";
import { adminFetch, asList, friendlyAdminError, AdminApiError } from "../../utils/adminApi";
import { initials } from "../../utils/rbac";
import type { Fixture } from "../../types/tournament";

interface TournamentOpt { id: string; name: string }
interface Assignment { id: string; membership_id: string; user_id?: string; email?: string; name?: string; role_id: string; role_key: string; resource_type: string; resource_id: string }
interface MemberRole { role_id: string; key: string; status: string }
interface Member { id: string; name?: string; email?: string; status: string; roles?: MemberRole[] }
interface RoleOpt { id: string; key: string; name: string; kind: string }
interface Target { matchId: string; label: string; jobKey: string }

const backend = () => process.env.NEXT_PUBLIC_Backend_URL;
// The three officiating jobs, in column order. Role keys come from GET /roles.
const JOBS: { key: string; label: string }[] = [
  { key: 'scorer', label: 'Scorer' },
  { key: 'umpire', label: 'Umpire' },
  { key: 'referee', label: 'Referee' },
];
// A job accepts its standard role or the association's custom copy (e.g. scorer / scorer_custom).
// The same test picks who can be assigned and which column an assignment shows in.
const jobMatches = (roleKey: string, jobKey: string) => {
  const base = roleKey.replace(/_custom$/, '');
  return base === jobKey || (jobKey === 'referee' && base === 'match_referee');
};

export default function AssignmentsPage() {
  const { can, rbacActive } = usePermissions();
  const canAssign = !rbacActive || can(PERM.officialsAssign);

  const [tournaments, setTournaments] = useState<TournamentOpt[]>([]);
  const [tournamentId, setTournamentId] = useState('');
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [roles, setRoles] = useState<RoleOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [target, setTarget] = useState<Target | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${backend()}/api/v1/tournaments?per_page=100`, { credentials: 'include' });
        if (res.ok) setTournaments(asList<TournamentOpt>(await res.json()));
        const [m, r] = await Promise.all([adminFetch<unknown>('/members'), adminFetch<unknown>('/roles')]);
        setMembers(asList<Member>(m).filter((x) => x.status === 'active'));
        setRoles(asList<RoleOpt>(r));
      } catch (e) {
        if (e instanceof AdminApiError && e.status === 404 && e.code === 'ERROR') setUnavailable(true);
        else setError(friendlyAdminError(e, 'Could not load assignments.'));
      } finally { setLoading(false); }
    })();
  }, []);

  const loadTournament = useCallback(async (id: string) => {
    if (!id) { setFixtures([]); setAssignments([]); return; }
    setLoadingMatches(true); setError('');
    try {
      const res = await fetch(`${backend()}/api/v1/tournaments/${id}/matches`, { credentials: 'include' });
      const fx = asList<Fixture>(res.ok ? await res.json() : [], 'matches');
      setFixtures(fx);
      const results = await Promise.all(
        fx.filter((f) => f.match_id).map((f) => adminFetch<unknown>(`/assignments?resourceType=match&resourceId=${f.match_id}`).catch(() => []))
      );
      setAssignments(results.flatMap((r) => asList<Assignment>(r)));
    } catch (e) { setError(friendlyAdminError(e, 'Could not load this tournament.')); }
    finally { setLoadingMatches(false); }
  }, []);
  useEffect(() => { loadTournament(tournamentId); }, [tournamentId, loadTournament]);

  const matchRows = useMemo(() => fixtures.filter((f) => f.match_id), [fixtures]);
  const unscheduled = fixtures.length - matchRows.length;
  const cell = (matchId: string, jobKey: string) =>
    assignments.filter((a) => a.resource_type === 'match' && a.resource_id === matchId && jobMatches(a.role_key, jobKey));

  const remove = async (a: Assignment) => {
    setError(''); setNotice('');
    try { await adminFetch(`/assignments/${a.id}`, { method: 'DELETE' }); setNotice('Assignment removed.'); await loadTournament(tournamentId); }
    catch (e) { setError(friendlyAdminError(e)); }
  };

  if (loading) return <div className="bg-white rounded-[24px] border border-slate-100 p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>;
  if (unavailable) return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
      <h2 className="text-lg font-bold text-slate-900">Roles &amp; Access isn&apos;t available on the server yet</h2>
      <p className="text-sm text-slate-500 mt-1">The backend RBAC API hasn&apos;t been enabled for this environment.</p>
    </div>
  );

  return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Assignments</h2>
          <p className="text-xs text-slate-500">Assign scorers, umpires and referees to matches. Their role decides what they can do; the assignment decides where.</p>
        </div>
        <select value={tournamentId} onChange={(e) => setTournamentId(e.target.value)} className="text-slate-900 placeholder:text-slate-500 py-2 px-3 rounded-xl border border-slate-300 text-sm bg-white min-w-[240px]">
          <option value="">Choose a tournament…</option>
          {tournaments.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-4 py-2.5">{error}</div>}
      {notice && <div className="rounded-xl bg-green-50 border border-green-100 text-green-700 text-sm px-4 py-2.5">{notice}</div>}

      {!tournamentId ? (
        <p className="py-10 text-center text-sm text-slate-400">Choose a tournament to see and manage its assignments.</p>
      ) : loadingMatches ? (
        <div className="py-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left min-w-[860px]">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
                  <th className="pb-3 px-3 font-bold">Match</th>
                  <th className="pb-3 font-bold">Date &amp; time</th>
                  {JOBS.map((j) => <th key={j.key} className="pb-3 font-bold">{j.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {matchRows.map((f) => (
                  <tr key={f.id} className="border-b border-slate-50 align-top">
                    <td className="py-3 px-3">
                      <p className="text-sm font-semibold text-slate-900">Match {f.match_number}</p>
                      <p className="text-xs text-slate-500">{f.home_team?.name ?? 'TBD'} vs {f.away_team?.name ?? 'TBD'}</p>
                    </td>
                    <td className="py-3 text-xs text-slate-600 whitespace-nowrap">
                      {f.scheduled_date ? new Date(f.scheduled_date).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Date not set'}
                    </td>
                    {JOBS.map((j) => {
                      const list = cell(f.match_id as string, j.key);
                      return (
                        <td key={j.key} className="py-3 pr-3">
                          <div className="flex flex-col items-start gap-1.5">
                            {list.map((a) => (
                              <span key={a.id} className="inline-flex items-center gap-2 pl-1 pr-1.5 py-1 rounded-full bg-slate-100 text-xs font-medium text-slate-700">
                                <span className="w-5 h-5 rounded-full bg-white text-[9px] font-bold flex items-center justify-center text-slate-600">{initials(a.name, a.email)}</span>
                                {a.name || a.email}
                                {canAssign && <button onClick={() => remove(a)} aria-label="Remove assignment" className="p-0.5 rounded hover:bg-slate-200"><X className="w-3 h-3" /></button>}
                              </span>
                            ))}
                            {canAssign && (
                              <button onClick={() => setTarget({ matchId: f.match_id as string, label: `Match ${f.match_number}`, jobKey: j.key })} className="text-xs font-semibold px-3 py-1 rounded-full border border-slate-200 text-slate-600 hover:bg-slate-50">
                                Assign
                              </button>
                            )}
                            {!canAssign && list.length === 0 && <span className="text-xs text-slate-400">—</span>}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {matchRows.length === 0 && <tr><td colSpan={5} className="py-10 text-center text-sm text-slate-400">No scheduled matches yet.</td></tr>}
              </tbody>
            </table>
          </div>
          {unscheduled > 0 && <p className="text-[11px] text-slate-400">{unscheduled} fixture{unscheduled === 1 ? '' : 's'} not scheduled yet. They can be assigned once scheduled.</p>}
        </>
      )}

      {target && (
        <AssignPanel
          target={target}
          members={members}
          roles={roles}
          matchIds={matchRows.map((f) => f.match_id as string)}
          onClose={() => setTarget(null)}
          onDone={async (msg) => { setTarget(null); setNotice(msg); await loadTournament(tournamentId); }}
        />
      )}
    </div>
  );
}

function AssignPanel({ target, members, roles, matchIds, onClose, onDone }: {
  target: Target; members: Member[]; roles: RoleOpt[]; matchIds: string[];
  onClose: () => void; onDone: (msg: string) => Promise<void>;
}) {
  const [membershipId, setMembershipId] = useState('');
  const [allMatches, setAllMatches] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [clash, setClash] = useState<{ scheduled_at?: string }[] | null>(null);

  const job = JOBS.find((j) => j.key === target.jobKey);
  // The role sent to the server: the standard one for the job (referee may come back as match_referee).
  const role = roles.find((r) => r.key === target.jobKey || (target.jobKey === 'referee' && r.key === 'match_referee'));
  // Only active members who hold this role can be picked.
  const people = members.filter((m) => m.roles?.some((r) => r.status === 'active' && jobMatches(r.key, target.jobKey)));

  const submit = async (allowDoubleBooking = false) => {
    setError(''); setClash(null);
    if (!membershipId) { setError('Choose a person.'); return; }
    if (!role) { setError(`The ${job?.label ?? 'selected'} role was not found.`); return; }
    setSaving(true);
    try {
      const flag = allowDoubleBooking ? { allowDoubleBooking: true } : {};
      if (allMatches) {
        await adminFetch('/assignments/bulk', { method: 'POST', body: JSON.stringify({ items: matchIds.map((matchId) => ({ matchId, membershipId, roleKey: role.key, ...flag })) }) });
        await onDone(`Assigned to ${matchIds.length} matches.`);
      } else {
        await adminFetch('/assignments', { method: 'POST', body: JSON.stringify({ membershipId, roleId: role.id, resourceType: 'match', resourceId: target.matchId, ...flag }) });
        await onDone('Assigned.');
      }
    } catch (e) {
      if (e instanceof AdminApiError && e.code === 'DOUBLE_BOOKED' && Array.isArray(e.details)) setClash(e.details as { scheduled_at?: string }[]);
      setError(friendlyAdminError(e));
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !saving && onClose()}>
      <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3 className="text-lg font-bold text-slate-900">Assign {job?.label}</h3>
        <p className="text-xs text-slate-500 mt-1">{target.label}</p>
        <label className="block text-sm font-medium text-slate-700 mt-4 mb-1">Person</label>
        <select value={membershipId} onChange={(e) => setMembershipId(e.target.value)} className="text-slate-900 placeholder:text-slate-500 w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="">Choose…</option>
          {people.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
        </select>
        {people.length === 0 && <p className="text-xs text-slate-400 mt-1.5">No active member has the {job?.label} role yet. Add it from the Members tab.</p>}
        {matchIds.length > 1 && (
          <label className="flex items-center gap-2 text-sm text-slate-700 mt-3 cursor-pointer">
            <input type="checkbox" checked={allMatches} onChange={(e) => setAllMatches(e.target.checked)} /> Assign to all {matchIds.length} matches in this tournament (all or nothing)
          </label>
        )}
        {error && (
          <div className="mt-3 rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-3 py-2">
            {error}
            {clash && clash.length > 0 && <ul className="mt-1 text-xs list-disc ml-4">{clash.map((c, i) => <li key={i}>{c.scheduled_at ? new Date(c.scheduled_at).toLocaleString('en-GB') : 'Another match at the same time'}</li>)}</ul>}
          </div>
        )}
        <div className="flex gap-3 mt-6">
          <button onClick={onClose} disabled={saving} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          {clash ? (
            <button onClick={() => submit(true)} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-amber-600 text-white text-sm font-semibold hover:bg-amber-700 disabled:opacity-50">Assign anyway</button>
          ) : (
            <button onClick={() => submit(false)} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50">{saving ? 'Saving…' : 'Assign'}</button>
          )}
        </div>
      </div>
    </div>
  );
}
