"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Lock, Star, Info } from "lucide-react";
import { usePermissions } from "../../hooks/usePermissions";
import { PERM } from "../accessMap";
import { adminFetch, asList, friendlyAdminError, AdminApiError } from "../../utils/adminApi";
import { permissionLabel, roleRank } from "../../utils/rbac";

interface Role { id: string; key: string; name: string; kind: string; is_system: boolean }
interface Perm { key: string; resource: string; audited?: boolean; sensitive?: boolean }
interface Cell { roleId?: string; permission: string; scope: string; effect: 'allow' | 'deny'; conditions: string[] }
interface Matrix { roles: Role[]; permissions: Perm[]; cells: Cell[] }
interface PermGroup { resource: string; permissions: { key: string; description?: string }[] }

const SCOPES = [
  { v: '', label: '—' },
  { v: 'OWN', label: 'Own' },
  { v: 'ASSIGNED', label: 'Assigned' },
  { v: 'ASSOCIATION', label: 'Assoc' },
  { v: 'PUBLIC', label: 'Public' },
];
const SCOPE_SHORT: Record<string, string> = { OWN: 'Own', ASSIGNED: 'Assigned', ASSOCIATION: 'Assoc', PUBLIC: 'Public', PLATFORM: 'Platform', SELF: 'Self' };
const cellKey = (c: Cell) => `${c.permission}|${c.scope}|${c.effect}|${[...(c.conditions ?? [])].sort().join(',')}`;
const labelOf = (c: Cell) => `${permissionLabel(c.permission)} @ ${SCOPE_SHORT[c.scope] ?? c.scope}${c.effect === 'deny' ? ' (deny)' : ''}${c.conditions?.length ? ` [${c.conditions.join(', ')}]` : ''}`;

export default function RolesPage() {
  const { can, rbacActive } = usePermissions();
  const canGrant = !rbacActive || can(PERM.rbacGrantManage);

  const [matrix, setMatrix] = useState<Matrix | null>(null);
  const [descriptions, setDescriptions] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  // Edited roles only: roleId -> the role's full list of grants as currently drafted.
  const [drafts, setDrafts] = useState<Record<string, Cell[]>>({});
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const [m, p] = await Promise.all([adminFetch<Matrix>('/matrix'), adminFetch<unknown>('/permissions').catch(() => [])]);
      setMatrix({ roles: m.roles ?? [], permissions: m.permissions ?? [], cells: m.cells ?? [] });
      const d: Record<string, string> = {};
      asList<PermGroup>(p).forEach((g) => g.permissions?.forEach((x) => { if (x.description) d[x.key] = x.description; }));
      setDescriptions(d);
      setUnavailable(false);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 404 && e.code === 'ERROR') setUnavailable(true);
      else setError(friendlyAdminError(e, 'Could not load roles.'));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Only the association's own roles, in a fixed order; platform roles (Ops Admin/Operators) stay hidden.
  const roles = useMemo(
    () => (matrix?.roles ?? [])
      .filter((r) => r.kind !== 'platform' || (rbacActive && can('platform.role.manage')))
      .sort((a, b) => roleRank(a.key) - roleRank(b.key)),
    [matrix, rbacActive, can]
  );
  const groups = useMemo(() => {
    const g: Record<string, Perm[]> = {};
    (matrix?.permissions ?? []).forEach((p) => { (g[p.resource] ||= []).push(p); });
    return Object.entries(g);
  }, [matrix]);

  const original = useCallback((roleId: string) => (matrix?.cells ?? []).filter((c) => c.roleId === roleId), [matrix]);
  const current = (roleId: string) => drafts[roleId] ?? original(roleId);

  const edit = (roleId: string, fn: (cells: Cell[]) => Cell[]) => {
    setNotice(''); setError('');
    setDrafts((d) => {
      const base = d[roleId] ?? original(roleId).map((c) => ({ ...c, conditions: [...(c.conditions ?? [])] }));
      const next = fn(base);
      // Back to the original = no longer "edited"
      const same = next.length === original(roleId).length && next.every((c) => original(roleId).some((o) => cellKey(o) === cellKey(c)));
      const { [roleId]: _drop, ...rest } = d; void _drop;
      return same ? rest : { ...rest, [roleId]: next };
    });
  };
  const setAllow = (roleId: string, perm: string, scope: string) => edit(roleId, (cells) => {
    const prev = cells.find((c) => c.permission === perm && c.effect === 'allow');
    const rest = cells.filter((c) => !(c.permission === perm && c.effect === 'allow'));
    return scope ? [...rest, { permission: perm, scope, effect: 'allow', conditions: prev?.conditions ?? [] }] : rest;
  });
  const toggleDeny = (roleId: string, perm: string) => edit(roleId, (cells) => {
    if (cells.some((c) => c.permission === perm && c.effect === 'deny')) return cells.filter((c) => !(c.permission === perm && c.effect === 'deny'));
    const allow = cells.find((c) => c.permission === perm && c.effect === 'allow');
    return [...cells, { permission: perm, scope: allow?.scope ?? 'ASSOCIATION', effect: 'deny', conditions: [] }];
  });

  const changes = useMemo(() => Object.keys(drafts).map((roleId) => {
    const o = original(roleId); const d = drafts[roleId];
    return {
      role: roles.find((r) => r.id === roleId),
      added: d.filter((c) => !o.some((x) => cellKey(x) === cellKey(c))),
      removed: o.filter((c) => !d.some((x) => cellKey(x) === cellKey(c))),
    };
  }), [drafts, original, roles]);
  const changeCount = changes.reduce((n, c) => n + c.added.length + c.removed.length, 0);

  const save = async () => {
    setSaving(true); setError('');
    try {
      // One role at a time; stop at the first failure and keep the rest as drafts.
      for (const roleId of Object.keys(drafts)) {
        const grants = drafts[roleId].map((c) => ({ permission: c.permission, scope: c.scope, effect: c.effect, conditions: c.conditions ?? [] }));
        await adminFetch(`/roles/${roleId}/grants`, { method: 'PUT', body: JSON.stringify({ grants }) });
        setDrafts((d) => { const { [roleId]: _x, ...rest } = d; void _x; return rest; });
      }
      setPreview(false);
      setNotice('Permissions saved. Changes apply within a few seconds.');
      await load();
    } catch (e) { setError(friendlyAdminError(e)); setPreview(false); await load(); }
    finally { setSaving(false); }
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
      <div>
        <h2 className="text-lg font-bold text-slate-900">Roles &amp; Permissions</h2>
        <p className="text-xs text-slate-500">Choose what each role can do. Scope says how far it reaches: Own items, Assigned items, or the whole Association.</p>
      </div>

      {!canGrant && <div className="flex items-center gap-2 rounded-xl bg-slate-50 border border-slate-100 text-slate-600 text-sm px-4 py-2.5"><Info className="w-4 h-4" /> You can view permissions but not change them.</div>}
      {error && <div className="rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-4 py-2.5">{error}</div>}
      {notice && <div className="rounded-xl bg-green-50 border border-green-100 text-green-700 text-sm px-4 py-2.5">{notice}</div>}

      <div className="overflow-auto max-h-[62vh] border border-slate-100 rounded-xl">
        <table className="min-w-full text-sm border-separate border-spacing-0">
          <thead>
            <tr>
              <th className="sticky top-0 left-0 z-30 bg-white text-left px-4 py-3 text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-100 min-w-[230px]">Permission</th>
              {roles.map((r) => (
                <th key={r.id} className={`sticky top-0 z-20 px-3 py-3 text-left text-xs font-bold text-slate-800 border-b border-slate-100 min-w-[150px] ${drafts[r.id] ? 'bg-indigo-50' : 'bg-white'}`}>
                  {r.name}{drafts[r.id] && <span className="ml-1.5 text-[9px] font-bold text-indigo-600">EDITED</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map(([resource, perms]) => (
              <React.Fragment key={resource}>
                <tr>
                  <td colSpan={roles.length + 1} className="bg-slate-50 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-500 cursor-pointer select-none" onClick={() => setCollapsed((c) => ({ ...c, [resource]: !c[resource] }))}>
                    {collapsed[resource] ? '▸' : '▾'} {resource}
                  </td>
                </tr>
                {!collapsed[resource] && perms.map((p) => (
                  <tr key={p.key} className="hover:bg-slate-50/60">
                    <td className="sticky left-0 z-10 bg-white px-4 py-2 border-b border-slate-50 text-slate-700" title={descriptions[p.key] ?? p.key}>
                      <span className="text-[13px]">{permissionLabel(p.key)}</span>
                      {p.audited && <Star className="inline w-3 h-3 ml-1.5 text-amber-500" />}
                      {p.sensitive && <Lock className="inline w-3 h-3 ml-1 text-red-500" />}
                    </td>
                    {roles.map((r) => {
                      const cells = current(r.id);
                      const allow = cells.find((c) => c.permission === p.key && c.effect === 'allow');
                      const deny = cells.some((c) => c.permission === p.key && c.effect === 'deny');
                      const odd = allow && !SCOPES.some((s) => s.v === allow.scope);
                      const changed = !!drafts[r.id] && (cells.filter((c) => c.permission === p.key).map(cellKey).sort().join() !== original(r.id).filter((c) => c.permission === p.key).map(cellKey).sort().join());
                      return (
                        <td key={r.id} className={`px-3 py-1.5 border-b border-slate-50 ${changed ? 'bg-indigo-50/50' : ''}`}>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={allow?.scope ?? ''}
                              disabled={!canGrant}
                              onChange={(e) => setAllow(r.id, p.key, e.target.value)}
                              className={`text-xs rounded-md py-1 px-1.5 border bg-white disabled:bg-slate-100 disabled:text-slate-500 text-slate-900 font-medium ${deny ? 'border-red-400' : 'border-slate-300'}`}
                            >
                              {SCOPES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
                              {odd && <option value={allow!.scope}>{SCOPE_SHORT[allow!.scope] ?? allow!.scope}</option>}
                            </select>
                            {canGrant && (
                              <button type="button" title={deny ? 'Explicitly denied (click to undo)' : 'Explicitly deny'} onClick={() => toggleDeny(r.id, p.key)} className={`text-[9px] font-bold px-1.5 py-1 rounded ${deny ? 'bg-red-600 text-white' : 'bg-slate-100 text-slate-400 hover:text-slate-600'}`}>DENY</button>
                            )}
                            {!canGrant && deny && <span className="text-[9px] font-bold px-1.5 py-1 rounded bg-red-50 text-red-600">DENY</span>}
                          </div>
                          {allow?.conditions?.length ? <div className="mt-1 flex flex-wrap gap-1">{allow.conditions.map((c) => <span key={c} className="text-[9px] px-1 py-0.5 rounded bg-slate-100 text-slate-500">{c}</span>)}</div> : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <p className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>— No access</span><span>Own / Assigned / Assoc = how far it reaches</span><span className="text-red-500 font-semibold">DENY = blocked even if another role allows it</span>
          <span className="inline-flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" /> logged action</span>
          <span className="inline-flex items-center gap-1"><Lock className="w-3 h-3 text-red-500" /> sensitive</span>
        </p>
        {canGrant && (
          <div className="flex items-center gap-2">
            {changeCount > 0 && <span className="text-xs text-slate-500">{changeCount} change{changeCount === 1 ? '' : 's'}</span>}
            <button disabled={changeCount === 0} onClick={() => setDrafts({})} className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40">Discard</button>
            <button disabled={changeCount === 0} onClick={() => setPreview(true)} className="px-4 py-2 rounded-xl bg-[#0F1117] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-40">Preview &amp; save</button>
          </div>
        )}
      </div>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !saving && setPreview(false)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-lg shadow-xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="text-lg font-bold text-slate-900">Save these changes?</h3>
            <div className="mt-3 space-y-4 text-sm">
              {changes.filter((c) => c.added.length + c.removed.length > 0).map((c) => (
                <div key={c.role?.id}>
                  <p className="font-bold text-slate-900">{c.role?.name}</p>
                  <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                    {c.added.map((x) => <li key={`a${cellKey(x)}`} className="text-green-700">+ {labelOf(x)}</li>)}
                    {c.removed.map((x) => <li key={`r${cellKey(x)}`} className="text-red-600">− {labelOf(x)}</li>)}
                  </ul>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-400 mt-3">You can only give permissions you hold yourself. Changes apply within a few seconds.</p>
            <div className="flex gap-3 mt-5">
              <button onClick={() => setPreview(false)} disabled={saving} className="flex-1 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-800 hover:bg-slate-50">Back</button>
              <button onClick={save} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#0F1117] text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-50">{saving ? 'Saving…' : 'Save changes'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
