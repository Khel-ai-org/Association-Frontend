"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Download, ChevronDown, ChevronRight } from "lucide-react";
import { adminFetch, asList, friendlyAdminError, AdminApiError } from "../../utils/adminApi";
import { initials } from "../../utils/rbac";

interface PersonOpt { user_id: string; name?: string; email?: string }

interface AuditRow {
  id: number | string; actor_user_id?: string; actor_name?: string; actor_email?: string; permission: string;
  resource_type?: string; resource_id?: string; decision: string; trace?: unknown; before?: unknown; after?: unknown; ip?: string; at: string;
}

const PAGE = 50;
const DECISION_CHIP: Record<string, string> = {
  allow: 'bg-green-50 text-green-700',
  deny: 'bg-red-50 text-red-600',
  shadow_deny: 'bg-amber-50 text-amber-700',
};
const DECISION_LABEL: Record<string, string> = { allow: 'Allowed', deny: 'Denied', shadow_deny: 'Would be denied' };

export default function AuditPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [offset, setOffset] = useState(0);
  const [permission, setPermission] = useState('');
  const [actor, setActor] = useState('');
  const [people, setPeople] = useState<PersonOpt[]>([]);
  const [decision, setDecision] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [open, setOpen] = useState<string | number | null>(null);
  const [exporting, setExporting] = useState(false);

  const query = useCallback((extra: Record<string, string | number> = {}) => {
    const p = new URLSearchParams();
    if (permission.trim()) p.set('permission', permission.trim());
    if (decision) p.set('decision', decision);
    if (actor) p.set('actorUserId', actor);
    // date inputs are local days; send whole-day ISO bounds
    if (from) p.set('from', new Date(`${from}T00:00:00`).toISOString());
    if (to) p.set('to', new Date(`${to}T23:59:59.999`).toISOString());
    Object.entries(extra).forEach(([k, v]) => p.set(k, String(v)));
    return p.toString();
  }, [permission, decision, actor, from, to]);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await adminFetch<unknown>(`/audit?${query({ limit: PAGE, offset })}`);
      setRows(asList<AuditRow>(data, 'rows').length ? asList<AuditRow>(data, 'rows') : asList<AuditRow>(data));
      setUnavailable(false);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 404 && e.code === 'ERROR') setUnavailable(true);
      else setError(friendlyAdminError(e, 'Could not load the audit log.'));
    } finally { setLoading(false); }
  }, [query, offset]);
  useEffect(() => { load(); }, [load]);
  // People for the "Person" filter.
  useEffect(() => {
    adminFetch<unknown>('/members').then((m) => setPeople(asList<PersonOpt>(m))).catch(() => {});
  }, []);

  // Plain links can't send the session, so download through fetch.
  const exportCsv = async () => {
    setExporting(true); setError('');
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_Backend_URL}/api/v1/admin/audit/export?${query()}`, { credentials: 'include' });
      if (!res.ok) throw new AdminApiError(res.status, 'ERROR', 'Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(friendlyAdminError(e, 'Could not export the audit log.')); }
    finally { setExporting(false); }
  };

  if (unavailable) return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
      <h2 className="text-lg font-bold text-slate-900">Access Management isn&apos;t available on the server yet</h2>
      <p className="text-sm text-slate-500 mt-1">The backend RBAC API hasn&apos;t been enabled for this environment.</p>
    </div>
  );

  const apply = () => { setOffset(0); load(); };

  return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-5 space-y-4">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Audit Log</h2>
          <p className="text-xs text-slate-500">Who changed access, what changed and when.</p>
        </div>
        <button onClick={exportCsv} disabled={exporting} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
          <Download className="w-4 h-4" /> {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div><label className="block text-[11px] text-slate-500 mb-1">Person</label>
          <select value={actor} onChange={(e) => setActor(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white w-48">
            <option value="">All people</option>
            {people.map((m) => <option key={m.user_id} value={m.user_id}>{m.name || m.email}</option>)}
          </select></div>
        <div><label className="block text-[11px] text-slate-500 mb-1">Action</label>
          <input value={permission} onChange={(e) => setPermission(e.target.value)} placeholder="e.g. staff.role.change" className="text-slate-900 placeholder:text-slate-500 px-3 py-2 rounded-xl border border-slate-300 text-sm w-52" /></div>
        <div><label className="block text-[11px] text-slate-500 mb-1">Result</label>
          <select value={decision} onChange={(e) => setDecision(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="">All</option><option value="allow">Allowed</option><option value="deny">Denied</option><option value="shadow_deny">Would be denied</option>
          </select></div>
        <div><label className="block text-[11px] text-slate-500 mb-1">From</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2 rounded-xl border border-slate-300 text-sm" /></div>
        <div><label className="block text-[11px] text-slate-500 mb-1">To</label><input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="text-slate-900 placeholder:text-slate-500 px-3 py-2 rounded-xl border border-slate-300 text-sm" /></div>
        <button onClick={apply} className="px-4 py-2 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800">Apply</button>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-4 py-2.5">{error}</div>}

      {loading ? (
        <div className="py-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[760px]">
            <thead>
              <tr className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
                <th className="pb-3 px-3 font-bold">Date &amp; time</th>
                <th className="pb-3 font-bold">Person</th>
                <th className="pb-3 font-bold">Action</th>
                <th className="pb-3 font-bold">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const isOpen = open === r.id;
                const hasDiff = r.before != null || r.after != null;
                const who = r.actor_name || r.actor_email || r.actor_user_id || 'System';
                return (
                  <React.Fragment key={r.id}>
                    <tr className="border-b border-slate-50 align-top">
                      <td className="py-3 px-3 text-xs text-slate-500 whitespace-nowrap">{new Date(r.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold flex items-center justify-center shrink-0">{initials(r.actor_name, r.actor_email)}</span>
                          <span className="text-sm font-semibold text-slate-800 max-w-[180px] truncate">{who}</span>
                        </div>
                      </td>
                      <td className="py-3">
                        <p className="font-mono text-xs text-slate-700">{r.permission}</p>
                        <span className={`inline-block mt-1 text-[11px] font-semibold px-2 py-0.5 rounded-md ${DECISION_CHIP[r.decision] ?? 'bg-slate-100 text-slate-600'}`}>{DECISION_LABEL[r.decision] ?? r.decision}</span>
                      </td>
                      <td className="py-3 text-xs text-slate-500">
                        {r.resource_type && <span className="mr-3">{r.resource_type}</span>}
                        {hasDiff && (
                          <button onClick={() => setOpen(isOpen ? null : r.id)} className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] hover:underline">
                            View changes {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-slate-50">
                        <td colSpan={4} className="px-3 pb-3">
                          <div className="grid md:grid-cols-2 gap-3">
                            <div><p className="text-[11px] font-bold text-slate-400 mb-1">BEFORE</p><pre className="text-[11px] bg-red-50/50 rounded-lg p-2 overflow-auto max-h-56">{JSON.stringify(r.before ?? null, null, 2)}</pre></div>
                            <div><p className="text-[11px] font-bold text-slate-400 mb-1">AFTER</p><pre className="text-[11px] bg-green-50/50 rounded-lg p-2 overflow-auto max-h-56">{JSON.stringify(r.after ?? null, null, 2)}</pre></div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {rows.length === 0 && <tr><td colSpan={4} className="py-10 text-center text-sm text-slate-400">No entries match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex items-center justify-between pt-1">
        <button disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - PAGE))} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm disabled:opacity-40">Newer</button>
        <span className="text-xs text-slate-400">Showing {rows.length === 0 ? 0 : offset + 1} to {offset + rows.length}</span>
        <button disabled={rows.length < PAGE || loading} onClick={() => setOffset(offset + PAGE)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm disabled:opacity-40">Older</button>
      </div>
    </div>
  );
}
