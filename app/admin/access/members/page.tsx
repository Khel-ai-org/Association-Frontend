"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Loader2, MoreVertical } from "lucide-react";
import { usePermissions } from "../../hooks/usePermissions";
import { PERM } from "../accessMap";
import { adminFetch, asList, friendlyAdminError, AdminApiError } from "../../utils/adminApi";
import { ROLE_STATUS_CHIP, ROLE_STATUS_LABEL, MEMBER_STATUS_LABEL, daysUntil, initials, roleRank, type RoleStatus } from "../../utils/rbac";

interface MemberRole { role_id: string; key: string; name: string; status: RoleStatus; expires_at?: string | null }
interface Member { id: string; user_id: string; status: string; email?: string; name?: string; roles: MemberRole[] }
interface RoleOption { id: string; key: string; name: string; kind: string }
interface MenuItem { label: string; danger?: boolean; disabled?: boolean; title?: string; run: () => void }

type Confirm = { title: string; message: string; run: () => Promise<void> } | null;
type Modal = { type: 'addRole'; member: Member } | { type: 'removeRole'; member: Member } | null;

const PAGE_SIZE = 10;
const MEMBER_CHIP: Record<string, string> = { active: 'bg-green-50 text-green-700', suspended: 'bg-slate-100 text-slate-600', removed: 'bg-red-50 text-red-600' };

export default function MembersPage() {
  const { can, user, rbacActive } = usePermissions();
  // Legacy mode (no permissions yet): the Admin can use every action; the server still decides.
  const canChange = !rbacActive || can(PERM.staffRoleChange);
  const canAddRole = !rbacActive || can([PERM.staffRoleAdd, PERM.staffRoleChange]);
  const canRemove = !rbacActive || can('staff.remove');
  // An Operator (who is not also an Admin) may only add roles to a member; no other actions.
  const roleKeys = [...(user?.roles ?? []), String(user?.role ?? '')].map((r) => String(r).toLowerCase());
  const operatorOnly = roleKeys.includes('operator') && !roleKeys.includes('admin') && user?.userType !== 'business_admin';

  const [members, setMembers] = useState<Member[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [roleFilter, setRoleFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [modal, setModal] = useState<Modal>(null);
  const [menuFor, setMenuFor] = useState<{ id: string; top: number; right: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const [m, r] = await Promise.all([adminFetch<unknown>('/members'), adminFetch<unknown>('/roles').catch(() => [])]);
      setMembers(asList<Member>(m));
      setRoles(asList<RoleOption>(r).filter((x) => x.kind !== 'platform').sort((a, b) => roleRank(a.key) - roleRank(b.key)));
      setUnavailable(false);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 404 && e.code === 'ERROR') setUnavailable(true);
      else setError(friendlyAdminError(e, 'Could not load members.'));
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // close the ⋮ menu on outside click / scroll
  useEffect(() => {
    if (!menuFor) return;
    const close = (e: Event) => { if (e.type === 'mousedown' && menuRef.current?.contains(e.target as Node)) return; setMenuFor(null); };
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('scroll', close, true); };
  }, [menuFor]);

  const myId = user?.id;
  const pendingCount = useMemo(() => members.reduce((n, m) => n + m.roles.filter((r) => r.status === 'pending').length, 0), [members]);
  const activeAdmins = useMemo(() => members.filter((m) => m.status === 'active' && m.roles.some((r) => r.key === 'admin' && r.status === 'active')).length, [members]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) =>
      (statusFilter === 'all' || m.status === statusFilter) &&
      (roleFilter === 'all' || m.roles.some((r) => r.key === roleFilter && r.status !== 'removed')) &&
      (!q || `${m.name ?? ''} ${m.email ?? ''}`.toLowerCase().includes(q)));
  }, [members, search, statusFilter, roleFilter]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((Math.min(page, totalPages) - 1) * PAGE_SIZE, Math.min(page, totalPages) * PAGE_SIZE);
  useEffect(() => { setPage(1); }, [search, statusFilter, roleFilter]);

  const act = async (key: string, path: string, method: 'POST' | 'DELETE' | 'PUT' = 'POST', body?: unknown, okMsg?: string) => {
    setBusy(key); setError(''); setNotice('');
    try {
      await adminFetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      if (okMsg) setNotice(okMsg);
      await load();
    } catch (e) { setError(friendlyAdminError(e)); }
    finally { setBusy(null); }
  };
  const ask = (title: string, message: string, run: () => Promise<void>) => setConfirm({ title, message, run });

  // Everything that can be done to one member, as a ⋮ menu.
  const menuItems = (m: Member): MenuItem[] => {
    const isMe = !!myId && m.user_id === myId;
    const lastAdmin = activeAdmins <= 1 && m.status === 'active' && m.roles.some((r) => r.key === 'admin' && r.status === 'active');
    const who = m.name || m.email || 'this member';
    const own = isMe ? "You can't change your own access" : undefined;
    const items: MenuItem[] = [];
    if (operatorOnly) {
      return canAddRole ? [{ label: 'Add role', disabled: isMe, title: own, run: () => setModal({ type: 'addRole', member: m }) }] : [];
    }
    if (canChange) {
      m.roles.filter((r) => r.status === 'pending').forEach((r) => {
        items.push({ label: `Approve ${r.name || r.key}`, disabled: isMe, title: own, run: () => act(`${m.id}:${r.role_id}`, `/members/${m.id}/roles/${r.role_id}/approve`, 'POST', undefined, 'Role approved.') });
        items.push({ label: `Reject ${r.name || r.key}`, danger: true, disabled: isMe, title: own, run: () => ask('Reject role', `Reject the ${r.name || r.key} role for ${who}?`, () => act(`${m.id}:${r.role_id}`, `/members/${m.id}/roles/${r.role_id}/reject`, 'POST', undefined, 'Role rejected.')) });
      });
      m.roles.filter((r) => r.status === 'active').forEach((r) => items.push({ label: `Pause ${r.name || r.key}`, disabled: isMe, title: own, run: () => act(`${m.id}:${r.role_id}`, `/members/${m.id}/roles/${r.role_id}/suspend`, 'POST', undefined, 'Role paused.') }));
      m.roles.filter((r) => r.status === 'suspended').forEach((r) => items.push({ label: `Reinstate ${r.name || r.key}`, disabled: isMe, title: own, run: () => act(`${m.id}:${r.role_id}`, `/members/${m.id}/roles/${r.role_id}/reinstate`, 'POST', undefined, 'Role reinstated.') }));
      items.push({ label: 'Add role', disabled: isMe, title: own, run: () => setModal({ type: 'addRole', member: m }) });
      if (m.roles.some((r) => r.status !== 'removed')) items.push({ label: 'Remove role', disabled: isMe, title: own, run: () => setModal({ type: 'removeRole', member: m }) });
      if (m.status === 'active') items.push({ label: 'Suspend', disabled: isMe || lastAdmin, title: own ?? (lastAdmin ? 'The last Admin is required' : undefined), run: () => ask('Suspend member', `Suspend ${who}? All their roles will be paused.`, () => act(m.id, `/members/${m.id}/suspend`, 'POST', undefined, 'Member suspended.')) });
      if (m.status === 'suspended') items.push({ label: 'Reinstate member', disabled: isMe, title: own, run: () => act(m.id, `/members/${m.id}/reinstate`, 'POST', undefined, 'Member reinstated.') });
    }
    if (canRemove && m.status !== 'removed') items.push({ label: 'Remove member', danger: true, disabled: isMe || lastAdmin, title: own ?? (lastAdmin ? 'The last Admin is required' : undefined), run: () => ask('Remove member', `Remove ${who} from the association? Their roles and assignments will be removed.`, () => act(m.id, `/members/${m.id}/remove`, 'POST', undefined, 'Member removed.')) });
    return items;
  };

  if (loading) return <div className="bg-white rounded-[24px] border border-slate-100 p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>;
  if (unavailable) return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-10 text-center">
      <h2 className="text-lg font-bold text-slate-900">Roles &amp; Access isn&apos;t available on the server yet</h2>
      <p className="text-sm text-slate-500 mt-1">The backend RBAC API hasn&apos;t been enabled for this environment.</p>
    </div>
  );

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>, id: string) => {
    if (menuFor?.id === id) { setMenuFor(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setMenuFor({ id, top: r.bottom + 4, right: window.innerWidth - r.right });
  };
  const menuMember = menuFor ? members.find((m) => m.id === menuFor.id) : null;

  return (
    <div className="bg-white rounded-[24px] border border-slate-100 p-5 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Members</h2>
          <p className="text-xs text-slate-500">
            View association members, their roles and status.
            {pendingCount > 0 && <span className="ml-2 text-amber-700 font-semibold">{pendingCount} role{pendingCount === 1 ? '' : 's'} awaiting approval</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or email" className="text-slate-900 placeholder:text-slate-500 pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-sm w-60 focus:outline-none focus:border-slate-600" />
          </div>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="text-slate-900 placeholder:text-slate-500 py-2 px-3 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all">Status</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="removed">Removed</option>
          </select>
          <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="text-slate-900 placeholder:text-slate-500 py-2 px-3 rounded-xl border border-slate-300 text-sm bg-white">
            <option value="all">Role</option>
            {roles.map((r) => <option key={r.id} value={r.key}>{r.name}</option>)}
          </select>
        </div>
      </div>

      {error && <div className="rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-4 py-2.5">{error}</div>}
      {notice && <div className="rounded-xl bg-green-50 border border-green-100 text-green-700 text-sm px-4 py-2.5">{notice}</div>}

      <div className="overflow-x-auto">
        <table className="w-full text-left min-w-[820px]">
          <thead>
            <tr className="text-[11px] uppercase tracking-wider text-slate-400 border-b border-slate-100">
              <th className="pb-3 px-3 font-bold">Name</th>
              <th className="pb-3 font-bold">Email</th>
              <th className="pb-3 font-bold">Roles</th>
              <th className="pb-3 font-bold">Status</th>
              <th className="pb-3 px-3 font-bold text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((m) => {
              const isMe = !!myId && m.user_id === myId;
              const lastAdmin = activeAdmins <= 1 && m.status === 'active' && m.roles.some((r) => r.key === 'admin' && r.status === 'active');
              return (
                <tr key={m.id} className="border-b border-slate-50 align-middle">
                  <td className="py-3 px-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-full bg-slate-100 text-slate-600 text-xs font-bold flex items-center justify-center shrink-0">{initials(m.name, m.email)}</span>
                      <p className="text-sm font-semibold text-slate-900">{m.name || '—'}{isMe && <span className="ml-1 text-[10px] font-bold text-slate-400">(you)</span>}</p>
                    </div>
                  </td>
                  <td className="py-3 text-sm text-slate-600">{m.email}</td>
                  <td className="py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {m.roles.filter((r) => r.status !== 'removed').map((r) => {
                        const left = daysUntil(r.expires_at);
                        return (
                          <span key={r.role_id} className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${ROLE_STATUS_CHIP[r.status]}`}>
                            {r.name || r.key} <span className="opacity-60">•</span> {ROLE_STATUS_LABEL[r.status]}
                            {left !== null && <span className="opacity-70">({left < 0 ? 'expired' : `${left}d left`})</span>}
                          </span>
                        );
                      })}
                      {lastAdmin && <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Required</span>}
                      {m.roles.filter((r) => r.status !== 'removed').length === 0 && <span className="text-xs text-slate-400">No roles</span>}
                    </div>
                  </td>
                  <td className="py-3"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${MEMBER_CHIP[m.status] ?? 'bg-slate-100 text-slate-600'}`}>{MEMBER_STATUS_LABEL[m.status] ?? m.status}</span></td>
                  <td className="py-3 px-3 text-right">
                    {(canChange || canRemove || (operatorOnly && canAddRole)) && (
                      <button onClick={(e) => openMenu(e, m.id)} disabled={busy === m.id || m.roles.some((r) => busy === `${m.id}:${r.role_id}`)} aria-label="Member actions" className="p-2 rounded-lg hover:bg-slate-100 text-slate-500 disabled:opacity-40">
                        {busy === m.id || m.roles.some((r) => busy === `${m.id}:${r.role_id}`) ? <Loader2 className="w-4 h-4 animate-spin" /> : <MoreVertical className="w-4 h-4" />}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
            {pageRows.length === 0 && <tr><td colSpan={5} className="py-10 text-center text-sm text-slate-400">{members.length === 0 ? 'No members yet.' : 'No members match your search.'}</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between">
        <p className="text-xs text-slate-500">
          {filtered.length === 0 ? 'No members' : `Showing ${(Math.min(page, totalPages) - 1) * PAGE_SIZE + 1} to ${Math.min(Math.min(page, totalPages) * PAGE_SIZE, filtered.length)} of ${filtered.length} members`}
          <span className="ml-3 text-slate-400">Role changes apply within a few seconds.</span>
        </p>
        {totalPages > 1 && (
          <div className="flex items-center gap-1.5">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm disabled:opacity-40">Previous</button>
            <span className="text-xs text-slate-500 px-1">{Math.min(page, totalPages)} / {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage(page + 1)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm disabled:opacity-40">Next</button>
          </div>
        )}
      </div>

      {menuFor && menuMember && (
        <div ref={menuRef} className="fixed z-50 w-52 bg-white rounded-xl border border-slate-200 shadow-lg py-1.5" style={{ top: menuFor.top, right: menuFor.right }}>
          {menuItems(menuMember).map((it, i) => (
            <button key={i} disabled={it.disabled} title={it.title} onClick={() => { setMenuFor(null); it.run(); }} className={`w-full text-left px-4 py-2 text-sm disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 ${it.danger ? 'text-red-600' : 'text-slate-700'}`}>
              {it.label}
            </button>
          ))}
          {menuItems(menuMember).length === 0 && <p className="px-4 py-2 text-xs text-slate-400">No actions available.</p>}
        </div>
      )}

      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setConfirm(null)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl text-center" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="text-lg font-bold text-slate-900">{confirm.title}</h3>
            <p className="text-sm text-slate-500 mt-2">{confirm.message}</p>
            <div className="flex gap-3 mt-6">
              <button onClick={() => setConfirm(null)} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={async () => { const run = confirm.run; setConfirm(null); await run(); }} className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700">Confirm</button>
            </div>
          </div>
        </div>
      )}

      {modal?.type === 'addRole' && (
        <RolePickerModal
          title={`Add role for ${modal.member.name || modal.member.email}`} intro="Pick the roles to add. Some roles need approval before they become active."
          roles={roles.filter((r) => !modal.member.roles.some((x) => x.role_id === r.id && x.status !== 'removed'))}
          submitLabel="Add role"
          onClose={() => setModal(null)}
          onSubmit={async (_e, roleIds) => { for (const roleId of roleIds) await adminFetch(`/members/${modal.member.id}/roles`, { method: 'POST', body: JSON.stringify({ roleId }) }); setModal(null); setNotice('Role added.'); await load(); }}
        />
      )}
      {modal?.type === 'removeRole' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setModal(null)}>
          <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h3 className="text-lg font-bold text-slate-900">Remove a role</h3>
            <p className="text-xs text-slate-500 mt-1">From {modal.member.name || modal.member.email}</p>
            <div className="mt-4 space-y-2">
              {modal.member.roles.filter((r) => r.status !== 'removed').map((r) => {
                const lastAdminRole = r.key === 'admin' && activeAdmins <= 1;
                return (
                  <button key={r.role_id} disabled={lastAdminRole} title={lastAdminRole ? 'The last Admin is required' : undefined}
                    onClick={() => { const mm = modal.member; setModal(null); ask('Remove role', `Remove the ${r.name || r.key} role from ${mm.name || mm.email}?`, () => act(`${mm.id}:${r.role_id}`, `/members/${mm.id}/roles/${r.role_id}`, 'DELETE', undefined, 'Role removed.')); }}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border border-slate-200 text-sm hover:bg-red-50 hover:border-red-200 disabled:opacity-40 disabled:cursor-not-allowed">
                    <span className="font-semibold text-slate-800">{r.name || r.key}</span><span className="text-xs text-slate-400">{ROLE_STATUS_LABEL[r.status]}</span>
                  </button>
                );
              })}
            </div>
            <button onClick={() => setModal(null)} className="w-full mt-4 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

// Used for both "Invite member" (email + roles) and "Add role" (roles only).
function RolePickerModal({ title, intro, roles, withEmail, submitLabel, onClose, onSubmit }: {
  title: string; intro: string; roles: RoleOption[]; withEmail?: boolean; submitLabel: string;
  onClose: () => void; onSubmit: (email: string, roleIds: string[]) => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toggle = (id: string) => setRoleIds((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const submit = async () => {
    setError('');
    if ((withEmail && !email.trim()) || roleIds.length === 0) { setError(withEmail ? 'Enter an email and choose at least one role.' : 'Choose at least one role.'); return; }
    setSaving(true);
    try { await onSubmit(email.trim(), roleIds); }
    catch (e) {
      // 404 on invite = that email has not registered yet
      setError(withEmail && e instanceof AdminApiError && e.status === 404 ? 'This person has not signed up yet. Ask them to create an account first.' : friendlyAdminError(e));
    } finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !saving && onClose()}>
      <div className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3 className="text-lg font-bold text-slate-900">{title}</h3>
        <p className="text-xs text-slate-500 mt-1">{intro}</p>
        {withEmail && (
          <>
            <label className="block text-sm font-medium text-slate-700 mt-4 mb-1">Email</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="Enter registered email" className="text-slate-900 placeholder:text-slate-500 w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-600" />
          </>
        )}
        <p className="text-sm font-medium text-slate-700 mt-4 mb-2">Select roles</p>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 max-h-48 overflow-y-auto">
          {roles.length === 0 && <p className="col-span-2 text-xs text-slate-400">No roles available.</p>}
          {roles.map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input type="checkbox" checked={roleIds.includes(r.id)} onChange={() => toggle(r.id)} /> {r.name}
            </label>
          ))}
        </div>
        {error && <div className="mt-3 rounded-xl bg-red-50 border border-red-100 text-red-700 text-sm px-3 py-2">{error}</div>}
        <div className="flex gap-3 mt-6">
          <button onClick={onClose} disabled={saving} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={submit} disabled={saving} className="flex-1 py-2.5 rounded-xl bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50">{saving ? 'Saving…' : submitLabel}</button>
        </div>
      </div>
    </div>
  );
}
