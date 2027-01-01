/** Shared per-project access and role rules. Owners and admins always have full access. */

export type ProjectRole = 'viewer' | 'editor'
export type EffectiveProjectRole = 'owner' | 'admin' | 'editor' | 'viewer' | null

export function isTruthyFlag(value: unknown): boolean {
  return value === true || value === 't' || value === 'true'
}

export function isProjectRole(value: unknown): value is ProjectRole {
  return value === 'viewer' || value === 'editor'
}

/**
 * Whether a workspace member may see a project (and scans attached to it).
 * Unrestricted projects are visible to every member. Restricted projects are
 * visible only to owners, admins, and users listed in `project_members`.
 */
export function hasProjectAccess(role: unknown, accessRestricted: unknown, isListed: unknown): boolean {
  if (role === 'owner' || role === 'admin') return true
  if (!isTruthyFlag(accessRestricted)) return true
  return isTruthyFlag(isListed)
}

/**
 * Effective role for a workspace member on a specific project:
 * - Workspace owners and admins always retain their workspace role.
 * - A member with an explicit `project_members` grant uses that grant's role (`viewer` or `editor`).
 * - A member on an unrestricted project with no explicit grant defaults to `editor` for backward compatibility.
 * - A member on a restricted project with no grant has `null` (no access).
 */
export function effectiveProjectRole(
  workspaceRole: unknown,
  accessRestricted: unknown,
  memberProjectRole: unknown
): EffectiveProjectRole {
  if (workspaceRole === 'owner' || workspaceRole === 'admin') return workspaceRole
  if (isProjectRole(memberProjectRole)) return memberProjectRole
  if (!isTruthyFlag(accessRestricted)) return 'editor'
  return null
}

/**
 * Whether a workspace member may perform editor actions (rescan, cancel scan) on a project.
 */
export function canEditProject(
  workspaceRole: unknown,
  accessRestricted: unknown,
  memberProjectRole: unknown
): boolean {
  const effective = effectiveProjectRole(workspaceRole, accessRestricted, memberProjectRole)
  return effective === 'owner' || effective === 'admin' || effective === 'editor'
}

/**
 * Scans with no `project_id` stay visible to every workspace member.
 * A scan attached to a project uses {@link hasProjectAccess}.
 */
export function canAccessProjectScan(
  role: unknown,
  projectId: unknown,
  accessRestricted: unknown,
  isListed: unknown
): boolean {
  if (projectId == null || projectId === '') return true
  return hasProjectAccess(role, accessRestricted, isListed)
}
