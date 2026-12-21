// One place that says which permission each screen / action needs.
// Gate by permission key (never by role name): roles are editable in the Access dashboard.
// Keys follow the backend catalog (RBAC_PLAN.md §4); keys marked TODO are requested from the backend.

export const PERM = {
  // navigation / pages
  tournamentView: 'tournament.view',
  teamView: 'team.view',
  fixtureView: 'fixture.view',
  groundView: 'ground.view',            // TODO: backend adding for Officials
  playerView: 'player.view',            // TODO: backend adding
  statsView: 'stats.view',
  appealView: 'appeal.view',            // TODO: backend adding
  rbacView: 'rbac.view',
  staffView: 'staff.view',
  auditView: 'audit.view',
  officialsAssign: 'match.officials.assign',
  // actions
  tournamentCreate: 'tournament.create',
  tournamentEdit: 'tournament.edit',
  tournamentDelete: 'tournament.delete',
  tournamentCancel: 'tournament.cancel',
  groundCreate: 'ground.create',
  groundEdit: 'ground.edit',
  groundDelete: 'ground.delete',
  playerRegister: 'player.register',
  playerEdit: 'player.edit',
  playerDelete: 'player.delete',
  teamSquadEdit: 'team.squad.edit',
  // The Teams page is a team/squad management screen: Umpire/Referee do not hold this, so it stays hidden for them.
  tournamentTeamManage: 'tournament.team.manage',
  fixtureManage: 'fixture.manage',
  matchScore: 'match.score',
  matchTossSet: 'match.toss.set',
  matchReschedule: 'match.reschedule',
  matchLink: 'match.link',
  mrJudgementSet: 'ball.mr-judgement.set', // Match Referee's own comment/judgement tools on a ball
  appealEdit: 'appeal.edit',            // TODO: backend adding
  appealComment: 'appeal.comment',      // TODO: backend adding
  staffRoleChange: 'staff.role.change',
  staffRoleAdd: 'staff.role.add',
  rbacGrantManage: 'rbac.grant.manage',
  associationSettingsEdit: 'association.settings.edit',
} as const;

// Assignment jobs whose holders only see the tournaments/matches they are assigned to
// (frontend stopgap until the backend filters the list endpoints by assignment).
export const ASSIGNMENT_RESTRICTED_JOBS = ['match_referee', 'referee'];

export type PermissionKey = (typeof PERM)[keyof typeof PERM];

// Settings sidebar tab id -> permission needed to show it.
export const SETTINGS_TAB_PERMISSION: Record<string, PermissionKey | PermissionKey[] | null> = {
  Accounts: null,                  // everyone
  Association: null,               // everyone (view only unless associationSettingsEdit)
  Notifications: null,
  Grounds: PERM.groundEdit,
  Operators: PERM.staffRoleChange,
  Analytics: null,
  DeletedPlayers: PERM.playerDelete,
  Privacy: null,
};
