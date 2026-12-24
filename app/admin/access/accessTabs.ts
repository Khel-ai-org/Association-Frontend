import { Users, KeyRound, CalendarDays, ScrollText, ShieldCheck } from 'lucide-react';
import { PERM } from './accessMap';

// The five Access Management pages. Used by the Settings sidebar and the section's own header.
export const ACCESS_TABS = [
  { id: 'members', title: 'Members', sub: 'People, roles and approvals', href: '/admin/access/members', icon: Users, permission: PERM.staffView },
  { id: 'roles', title: 'Roles & Permissions', sub: 'Role creation and permission matrix', href: '/admin/access/roles', icon: KeyRound, permission: PERM.rbacView },
  { id: 'assignments', title: 'Assignments', sub: 'Match and tournament responsibilities', href: '/admin/access/assignments', icon: CalendarDays, permission: PERM.staffView },
  { id: 'audit', title: 'Audit Log', sub: 'History of access changes', href: '/admin/access/audit', icon: ScrollText, permission: PERM.auditView },
  { id: 'check', title: 'Access Check', sub: 'Why a user can or cannot do something', href: '/admin/access/check', icon: ShieldCheck, permission: PERM.rbacView },
] as const;

export type AccessTab = (typeof ACCESS_TABS)[number];
