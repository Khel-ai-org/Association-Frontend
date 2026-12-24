"use client";
import React, { useEffect, useState } from "react";
import { Loader2, CheckCircle2, XCircle } from "lucide-react";
import { adminFetch, asList, friendlyAdminError, AdminApiError } from "../../utils/adminApi";
import { permissionLabel } from "../../utils/rbac";

interface Member { id: string; user_id: string; name?: string; email?: string }
interface PermGroup { resource: string; permissions: { key: string; description?: string }[] }
interface TraceStep { step: string; ok: boolean; detail?: string }
interface Explain { found?: boolean; allowed: boolean; reason: string; permission: string; trace: TraceStep[] }
interface Effective { roles?: string[]; permissions?: string[]; memberships?: unknown[]; assignments?: { role: string; resourceType: string; resourceId: string }[] }

const RESOURCES = ['', 'tournament', 'match', 'team', 'ground', 'player', 'association'];
const REASON: Record<string, string> = {
  allowed: 'Allowed',
  inactive: "This person's account or membership isn't active",
  unknown_permission: 'That permission does not exist',
  no_grant: 'None of their roles give this permission',
  out_of_scope: 'They have the permission, but not for this item (wrong scope)',
  condition_failed: 'A condition is not met (for example the match has already started)',
  explicit_deny: 'A role explicitly denies this',
};
const STEP_LABEL: Record<string, string> = {
  principal_active: 'Person is active',
  collect_grants: 'Permissions collected from their roles',
  scope_match: 'Scope matches this item',
  conditions: 'Conditions are met',
  deny_override: 'No explicit deny',
};

export default function CheckPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [perms, setPerms] = useState<string[]>([]);
  const [userId, setUserId] = useState('');
  const [permission, setPermission] = useState('');
  const [resType, setResType] = useState('');
  const [resId, setResId] = useState('');
  const [result, setResult] = useState<Explain | null>(null);
  const [effective, setEffective] = useState<Effective | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [m, p] = await Promise.all([adminFetch<unknown>('/members'), adminFetch<unknown>('/permissions')]);
        setMembers(asList<Member>(m));
        setPerms(asList<PermGroup>(p).flatMap((g) => g.permissions.map((x) => x.key)));
      } catch (e) {
        if (e instanceof AdminApiError && e.status === 404 && e.code === 'ERROR') setUnavailable(true);
        else setError(friendlyAdminError(e, 'Could not load this page.'));
      } finally { setLoading(false); }
    })();
  }, []);

  const run = async () => {
    setError(''); setResult(null); setEffective(null);
    if (!userId || !permission) { setError('Choose a person and an action.'); return; }
    setBusy(true);
    try {
      const body: Record<string, unknown> = { userId, permission };
      if (resType && resId.trim()) body.resource = { type: resType, id: resId.trim() };
      const [r, eff] = await Promise.all([
        adminFetch<Explain>('/access/explain', { method: 'POST', body: JSON.stringify(body) }),
        adminFetch<Effective>(`/users/${userId}/effective-access`).catch(() => null),
      ]);
      setResult(r); setEffective(eff);
    } catch (e) { setError(friendlyAdminError(e)); }
    finally { setBusy(false); }
  };

  if (loading) return <div className="bg-white rounded-[24px] border border-slate-100 p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>;
  if (unavailable) return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
      <h2 className="text-lg font-bold text-slate-900">Access Management isn&apos;t available on the server yet</h2>
      <p className="text-sm text-slate-500 mt-1">The backend RBAC API hasn&apos;t been enabled for this environment.</p>
    </div>
  );

  return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Access Check</h2>
        <p className="text-xs text-slate-500">Pick a person and an action to see whether they can do it, and why.</p>
      </div>

      {/* Reads like a sentence: Can [person] do [action] on [item] ? */}
      <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-4">
        <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
          <span className="text-sm font-semibold text-slate-700 pb-2.5">Can</span>
          <div><label className="block text-[11px] text-slate-500 mb-1">Person</label>
            <select value={userId} onChange={(e) => setUserId(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white w-52">
              <option value="">Choose a person…</option>
              {members.map((m) => <option key={m.id} value={m.user_id}>{m.name || m.email}</option>)}
            </select></div>
          <span className="text-sm font-semibold text-slate-700 pb-2.5">do</span>
          <div><label className="block text-[11px] text-slate-500 mb-1">Action</label>
            <select value={permission} onChange={(e) => setPermission(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white w-56">
              <option value="">Choose an action…</option>
              {perms.map((k) => <option key={k} value={k}>{permissionLabel(k)} ({k})</option>)}
            </select></div>
          <span className="text-sm font-semibold text-slate-700 pb-2.5">on</span>
          <div><label className="block text-[11px] text-slate-500 mb-1">Item type</label>
            <select value={resType} onChange={(e) => setResType(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white">
              {RESOURCES.map((r) => <option key={r} value={r}>{r ? r.charAt(0).toUpperCase() + r.slice(1) : 'Anything'}</option>)}
            </select></div>
          <div><label className="block text-[11px] text-slate-500 mb-1">Item id (optional)</label>
            <input value={resId} onChange={(e) => setResId(e.target.value)} disabled={!resType} placeholder="Tournament or match id" className="text-slate-900 placeholder:text-slate-500 px-3 py-2.5 rounded-xl border border-slate-300 text-sm disabled:bg-slate-100 w-48" /></div>
          <span className="text-sm font-semibold text-slate-700 pb-2.5">?</span>
          <button onClick={run} disabled={busy} className="px-5 py-2.5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50">{busy ? 'Checking…' : 'Check'}</button>
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-4 py-2.5">{error}</div>}

      {result && (
        <div className={`rounded-2xl border p-4 ${result.allowed ? 'border-green-200 bg-green-50/50' : 'border-red-200 bg-red-50/50'}`}>
          <p className={`flex items-center gap-2 text-base font-bold ${result.allowed ? 'text-green-700' : 'text-red-600'}`}>
            {result.allowed ? <CheckCircle2 className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
            {result.allowed ? 'Allowed' : 'Not allowed'}
          </p>
          <p className="text-sm text-slate-600 mt-1">{REASON[result.reason] ?? result.reason}</p>
          <ol className="mt-3 space-y-1.5">
            {result.trace?.map((t, i) => (
              <li key={i} className="flex items-start gap-2 text-sm">
                {t.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 text-green-600 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 text-red-500 shrink-0" />}
                <span className="text-slate-700">{STEP_LABEL[t.step] ?? t.step}{t.detail && <span className="text-slate-400"> ({t.detail})</span>}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {effective && (
        <div className="rounded-2xl border border-slate-100 p-4">
          <p className="text-sm font-bold text-slate-900 mb-2">What this person can do overall</p>
          {effective.roles && effective.roles.length > 0 && <p className="text-xs text-slate-500 mb-2">Roles: <span className="font-semibold text-slate-700">{effective.roles.join(', ')}</span></p>}
          {effective.assignments && effective.assignments.length > 0 && <p className="text-xs text-slate-500 mb-2">Assignments: {effective.assignments.map((a) => `${a.role} on ${a.resourceType}`).join(', ')}</p>}
          <div className="flex flex-wrap gap-1">{(effective.permissions ?? []).map((p) => <span key={p} className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{p}</span>)}</div>
        </div>
      )}
    </div>
  );
}
