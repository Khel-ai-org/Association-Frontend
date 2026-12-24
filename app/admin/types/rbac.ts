// Shapes returned by GET /user/me once the backend RBAC rollout is live.
// Every RBAC field is optional: until the backend sends `permissions`, the app runs in "legacy mode".

export interface RbacMembershipRole {
  role_id?: string;
  key: string;
  name?: string;
  status?: 'pending' | 'active' | 'suspended' | 'removed';
}

export interface RbacMembership {
  membershipId?: string;
  associationId?: string;
  roles?: RbacMembershipRole[];
}

export interface RbacAssignment {
  assignmentId?: string;
  role: string; // e.g. 'scorer' | 'umpire' | 'match_referee' | 'co_manager'
  resourceType: 'match' | 'tournament' | 'team' | 'ground' | string;
  resourceId: string;
  associationId?: string;
}

export interface CurrentUser {
  id?: string;
  userType?: string;
  /** Legacy single role string (kept by the backend during the transition). */
  role?: string;
  isApprovedByAssociation?: boolean;
  isApprovedByBusinessAdmin?: boolean;
  // ---- RBAC ----
  permissions?: string[];
  roles?: string[];
  memberships?: RbacMembership[];
  assignments?: RbacAssignment[];
  platformRoles?: string[];
  [key: string]: unknown;
}

/** A resource a permission is being checked against (scope checks such as own/assigned). */
export interface ResourceRef {
  type: 'tournament' | 'match' | 'team' | 'ground' | 'player' | 'association';
  id?: string;
  /** user id of the creator/owner, used for "own" scope checks (e.g. a ground's owner) */
  ownerId?: string | null;
}
