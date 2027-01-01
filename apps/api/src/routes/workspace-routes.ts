import { hasBlockingStripeSubscription } from '../services/workspace-delete-guard.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

import type { WorkspaceDatabase } from '../db/types.js'
import { hasProjectAccess, isProjectRole, isTruthyFlag, type ProjectRole } from '../services/project-access.js'
import { checkFeature } from '../services/entitlements.js'
import { lockAndCheckSeat, type SeatLimitError } from '../services/seats.js'
import {
  decodeAuditCursor,
  isAuditAction,
  listAuditEvents,
  recordAuditEvent,
  type AuditAction
} from '../services/workspace-audit.js'

export type {
  WorkspaceQueryResult,
  WorkspaceQuery,
  WorkspaceTransaction,
  WorkspaceDatabase
} from '../db/types.js'

export interface WorkspaceInvitationDependencies {
  frontendUrl: string
  deliverInvitation: (
    email: string,
    workspaceName: string,
    inviterName: string,
    acceptanceUrl: string
  ) => Promise<void>
  onDeliveryFailure: (error: unknown) => void
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function sessionToken(authorization: string | undefined) {
  if (!authorization?.startsWith('Bearer ')) return ''
  return authorization.slice(7).trim()
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase()
}

export async function authenticatedUserId(
  authorization: string | undefined,
  database: Pick<WorkspaceDatabase, 'query'>
) {
  const token = sessionToken(authorization)
  if (!token) return null

  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [digest(token)]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

function unauthenticated(reply: {
  code: (status: number) => { send: (payload: unknown) => unknown }
}) {
  return reply.code(401).send({ success: false, message: 'An active session is required.' })
}


const WORKSPACE_ROLES = ['owner', 'admin', 'member'] as const
type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return value === 'owner' || value === 'admin' || value === 'member'
}

/**
 * Member-management rule (RBAC step 1):
 * - Owners may change any member's role (including promoting someone to owner)
 *   and may remove any member, subject only to last-owner protection.
 * - Admins may change or remove members and admins, but may not change or
 *   remove owners and may not promote anyone to owner. Only owners manage owners.
 */
function canManageWorkspaceMember(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
  nextRole?: WorkspaceRole
): boolean {
  if (actorRole === 'owner') return true
  if (actorRole !== 'admin') return false
  if (targetRole === 'owner' || nextRole === 'owner') return false
  return true
}

/**
 * Member-removal rule:
 * - Owners cannot be removed by anyone (including themselves); transfer ownership first.
 * - Non-owner members (admin or member) may remove themselves (leave).
 * - Only owners can remove admins; owners and admins can remove members.
 */
function canRemoveWorkspaceMember(
  actorRole: WorkspaceRole,
  targetRole: WorkspaceRole,
  isSelf: boolean
): { allowed: true } | { allowed: false; message: string } {
  if (targetRole === 'owner') {
    return { allowed: false, message: 'Workspace owners cannot be removed. Transfer ownership first.' }
  }
  if (isSelf) return { allowed: true }
  if (actorRole === 'owner') return { allowed: true }
  if (actorRole === 'admin' && targetRole === 'member') return { allowed: true }
  if (actorRole === 'admin' && targetRole === 'admin') {
    return { allowed: false, message: 'Only a workspace owner can remove an admin.' }
  }
  return { allowed: false, message: "You don't have permission to remove members." }
}

function memberRoleOf(rows: Array<Record<string, unknown>>, userId: string): WorkspaceRole | null {
  const role = rows.find(row => row.user_id === userId)?.role
  return isWorkspaceRole(role) ? role : null
}

function readMemberIds(value: unknown): string[] | null {
  if (value === undefined) return []
  if (!Array.isArray(value)) return null
  const ids: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') return null
    const id = item.trim()
    if (!id) return null
    if (!seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return ids
}

async function deleteProjectMemberships(
  query: WorkspaceDatabase['query'],
  workspaceId: string,
  userId: string
) {
  await query(
    `DELETE FROM project_members
     WHERE user_id = $2
       AND project_id IN (SELECT id FROM projects WHERE workspace_id = $1)`,
    [workspaceId, userId]
  )
}

type ProjectAccessGrant = { userId: string; role: ProjectRole }

function readProjectGrants(body: Record<string, unknown>): ProjectAccessGrant[] | null {
  if (body.grants !== undefined) {
    if (!Array.isArray(body.grants)) return null
    const grants: ProjectAccessGrant[] = []
    const seen = new Set<string>()
    for (const item of body.grants) {
      const record = readRecord(item)
      const userId = typeof record?.user_id === 'string' ? record.user_id.trim() : ''
      const role = record?.role
      if (!userId || !isProjectRole(role)) return null
      if (!seen.has(userId)) {
        seen.add(userId)
        grants.push({ userId, role })
      }
    }
    return grants
  }
  const memberIds = readMemberIds(body.member_ids)
  if (!memberIds) return null
  return memberIds.map(userId => ({ userId, role: 'editor' }))
}

function serializeAccessMembers(rows: Array<Record<string, unknown>>) {
  return rows.map(row => ({
    id: row.id,
    role: row.role,
    project_role: isProjectRole(row.project_role) ? row.project_role : 'editor',
    created_at: row.created_at
  }))
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function registerWorkspaceRoutes(app: FastifyInstance, database: WorkspaceDatabase) {
  app.get('/api/workspaces', async (request, reply) => {
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthenticated(reply)

    const result = await database.query(
      `SELECT w.id, w.name, wm.role, w.plan, w.billing_status, w.seat_limit, w.created_at, w.updated_at
       FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.user_id = $1
       ORDER BY w.created_at, w.id`,
      [userId]
    )
    return { success: true, workspaces: result.rows }
  })

  app.delete<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId', async (request, reply) => {
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthenticated(reply)
    const { workspaceId } = request.params
    if (!UUID_PATTERN.test(workspaceId)) {
      return reply.code(400).send({ success: false, code: 'INVALID_ID', message: 'workspaceId must be a UUID.' })
    }
    // Every table referencing workspaces(id) (or its projects/scans) cascades, so deleting the row is enough.
    const outcome = await database.transaction(async query => {
      const exists = await query(
        'SELECT id, stripe_subscription_id, billing_status FROM workspaces WHERE id = $1 FOR UPDATE',
        [workspaceId]
      )
      if (!exists.rows[0]) return 'missing' as const
      // Serialize this owner's deletions so two concurrent deletes cannot both pass the last-workspace check.
      await query('SELECT pg_advisory_xact_lock(hashtext($1))', [`workspace-delete:${userId}`])
      const member = await query('SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2', [workspaceId, userId])
      const role = member.rows[0]?.role
      if (typeof role !== 'string') return 'missing' as const
      if (role !== 'owner') return 'forbidden' as const
      const owned = await query(
        `SELECT 1 FROM workspace_members WHERE user_id = $1 AND role = 'owner' AND workspace_id <> $2 LIMIT 1`,
        [userId, workspaceId]
      )
      if (!owned.rows[0]) return 'last' as const
      // Checked on the locked row, so a concurrent billing webhook cannot slip in between check and delete.
      if (hasBlockingStripeSubscription(exists.rows[0])) return 'subscription' as const
      await query('DELETE FROM workspaces WHERE id = $1', [workspaceId])
      return 'deleted' as const
    })
    if (outcome === 'missing') return reply.code(404).send({ success: false, code: 'NOT_FOUND', message: 'Workspace not found.' })
    if (outcome === 'forbidden') {
      return reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Only the workspace owner can delete a workspace.' })
    }
    if (outcome === 'subscription') {
      return reply.code(409).send({
        success: false,
        code: 'ACTIVE_SUBSCRIPTION',
        message: "Cancel this workspace's active subscription in Plan & billing before deleting the workspace."
      })
    }
    if (outcome === 'last') {
      return reply.code(409).send({
        success: false,
        code: 'LAST_WORKSPACE_CANNOT_BE_DELETED',
        message: 'You cannot delete your only workspace. Create another workspace first.'
      })
    }
    // The workspace's audit rows are deleted with it, so record the deletion as a structured server log (ids only).
    request.log.info({ event: 'workspace.deleted', workspaceId, actorUserId: userId }, 'workspace deleted')
    return { success: true, deletedWorkspaceId: workspaceId }
  })

  app.get<{ Params: { workspaceId: string } }>('/api/workspaces/:workspaceId', async (request, reply) => {
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthenticated(reply)

    const result = await database.query(
      `SELECT w.id, w.name, wm.role, w.plan, w.billing_status, w.seat_limit, w.created_at, w.updated_at
       FROM workspace_members wm
       JOIN workspaces w ON w.id = wm.workspace_id
       WHERE wm.workspace_id = $1 AND wm.user_id = $2`,
      [request.params.workspaceId, userId]
    )
    const workspace = result.rows[0]
    if (!workspace) return reply.code(404).send({ success: false, message: 'Workspace not found.' })
    return { success: true, workspace }
  })

  app.post('/api/workspaces', async (request, reply) => {
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthenticated(reply)

    const body = readRecord(request.body)
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (name.length < 1 || name.length > 120) {
      return reply.code(400).send({
        success: false,
        message: 'Workspace name must be between 1 and 120 characters.'
      })
    }

    const id = randomUUID()
    const workspace = await database.transaction(async query => {
      const result = await query(
        `INSERT INTO workspaces (id, name, created_by)
         VALUES ($1, $2, $3)
         RETURNING id, name, created_at, updated_at`,
        [id, name, userId]
      )
      const createdWorkspace = result.rows[0]
      if (!createdWorkspace) throw new Error('Workspace insert did not return a record.')
      await query(
        'INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, $3)',
        [id, userId, 'owner']
      )
      return createdWorkspace
    })

    return reply.code(201).send({
      success: true,
      workspace: { ...workspace, role: 'owner' }
    })
  })

  app.get<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/projects',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      if (membership.rows.length === 0) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const result = await database.query(
        `SELECT p.id, p.name, p.description, p.created_at, p.updated_at,
                COALESCE(st.scan_count, 0)::int AS scan_count, st.latest_scan_id, st.latest_scan_at
         FROM projects p
         LEFT JOIN LATERAL (
           SELECT COUNT(*)::int AS scan_count,
                  (ARRAY_AGG(s.id ORDER BY s.created_at DESC, s.id DESC))[1] AS latest_scan_id,
                  MAX(s.created_at) AS latest_scan_at
           FROM workspace_scans s
           WHERE s.workspace_id = p.workspace_id AND s.project_id = p.id
         ) st ON TRUE
         JOIN workspace_members wm
           ON wm.workspace_id = p.workspace_id AND wm.user_id = $2
         WHERE p.workspace_id = $1
           AND (
             wm.role IN ('owner', 'admin')
             OR p.access_restricted IS NOT TRUE
             OR EXISTS (
               SELECT 1
               FROM project_members pm
               WHERE pm.project_id = p.id AND pm.user_id = $2
             )
           )
         ORDER BY p.updated_at DESC, p.id`,
        [request.params.workspaceId, userId]
      )
      return {
        success: true,
        projects: result.rows.map(({ scan_count, latest_scan_id, latest_scan_at, ...project }) => ({
          ...project,
          scanCount: Number(scan_count ?? 0),
          latestScanId: typeof latest_scan_id === 'string' ? latest_scan_id : null,
          latestScanAt: latest_scan_at instanceof Date
            ? latest_scan_at.toISOString()
            : typeof latest_scan_at === 'string' ? latest_scan_at : null
        }))
      }
    }
  )

  app.post<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/projects',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      if (role !== 'owner' && role !== 'admin') {
        return reply.code(403).send({
          success: false,
          message: 'Workspace admin access is required to create projects.'
        })
      }

      const body = readRecord(request.body)
      const name = typeof body?.name === 'string' ? body.name.trim() : ''
      const description = typeof body?.description === 'string' ? body.description.trim() : ''
      if (
        name.length < 1 ||
        name.length > 120 ||
        (body?.description !== undefined && typeof body.description !== 'string') ||
        description.length > 2000
      ) {
        return reply.code(400).send({
          success: false,
          message: 'Provide a project name up to 120 characters and a description up to 2000 characters.'
        })
      }

      const id = randomUUID()
      const result = await database.query(
        `INSERT INTO projects (id, workspace_id, name, description, created_by)
         SELECT $1, $2, $3, $4, $5
         WHERE EXISTS (
           SELECT 1
           FROM workspace_members
           WHERE workspace_id = $2 AND user_id = $5 AND role IN ('owner', 'admin')
         )
         RETURNING id, name, description, created_at, updated_at`,
        [id, request.params.workspaceId, name, description, userId]
      )
      const project = result.rows[0]
      if (project) {
        await recordAuditEvent(database.query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'project.created',
          targetType: 'project',
          targetId: id,
          details: { projectId: id, name }
        })
      }
      if (!project) {
        return reply.code(403).send({
          success: false,
          message: 'Workspace admin access is required to create projects.'
        })
      }
      return reply.code(201).send({ success: true, project })
    }
  )

  app.delete<{ Params: { workspaceId: string; projectId: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const { workspaceId, projectId } = request.params
      if (!UUID_PATTERN.test(workspaceId) || !UUID_PATTERN.test(projectId)) {
        return reply.code(400).send({ success: false, message: 'workspaceId and projectId must be UUIDs.' })
      }
      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      if (role !== 'owner' && role !== 'admin') {
        return reply.code(403).send({ success: false, message: 'Workspace admin access is required to delete projects.' })
      }
      // Scans keep their history (project_id ON DELETE SET NULL); project members cascade.
      const deleted = await database.transaction(async query => {
        const result = await query('DELETE FROM projects WHERE id = $1 AND workspace_id = $2 RETURNING id, name', [projectId, workspaceId])
        const row = result.rows[0]
        if (!row) return null
        await recordAuditEvent(query, {
          workspaceId,
          actorUserId: userId,
          action: 'project.deleted',
          targetType: 'project',
          targetId: projectId,
          details: { projectId, name: row.name }
        })
        return row
      })
      if (!deleted) return reply.code(404).send({ success: false, message: 'Project not found.' })
      return { success: true, deletedProjectId: projectId }
    }
  )

  app.get<{ Params: { workspaceId: string; projectId: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const result = await database.query(
        `SELECT p.id, p.name, p.description, p.created_at, p.updated_at, p.access_restricted,
                EXISTS (
                  SELECT 1 FROM project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = $3
                ) AS is_listed
         FROM projects p
         WHERE p.workspace_id = $1 AND p.id = $2`,
        [request.params.workspaceId, request.params.projectId, userId]
      )
      const project = result.rows[0]
      if (!project || !hasProjectAccess(role, project.access_restricted, project.is_listed)) {
        return reply.code(404).send({ success: false, message: 'Project not found.' })
      }

      return {
        success: true,
        project: {
          id: project.id,
          name: project.name,
          description: project.description,
          created_at: project.created_at,
          updated_at: project.updated_at
        }
      }
    }
  )

  app.get<{ Params: { workspaceId: string; projectId: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/access',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const result = await database.query(
        `SELECT p.id, p.access_restricted,
                EXISTS (
                  SELECT 1 FROM project_members pm
                  WHERE pm.project_id = p.id AND pm.user_id = $3
                ) AS is_listed
         FROM projects p
         WHERE p.workspace_id = $1 AND p.id = $2`,
        [request.params.workspaceId, request.params.projectId, userId]
      )
      const project = result.rows[0]
      if (!project || !hasProjectAccess(role, project.access_restricted, project.is_listed)) {
        return reply.code(404).send({ success: false, message: 'Project not found.' })
      }

      const listed = await database.query(
        `SELECT wm.user_id AS id, wm.role, pm.role AS project_role, pm.created_at
         FROM project_members pm
         JOIN workspace_members wm
           ON wm.user_id = pm.user_id AND wm.workspace_id = $1
         WHERE pm.project_id = $2
         ORDER BY wm.user_id`,
        [request.params.workspaceId, request.params.projectId]
      )
      return {
        success: true,
        access: {
          restricted: isTruthyFlag(project.access_restricted),
          members: serializeAccessMembers(listed.rows)
        }
      }
    }
  )

  app.put<{ Params: { workspaceId: string; projectId: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/access',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const body = readRecord(request.body)
      if (!body || typeof body.restricted !== 'boolean') {
        return reply.code(400).send({
          success: false,
          message: 'restricted must be true or false.'
        })
      }
      const grants = readProjectGrants(body)
      if (!grants) {
        return reply.code(400).send({
          success: false,
          message: body.grants !== undefined
            ? 'grants must be an array of { user_id, role } with role viewer or editor.'
            : 'member_ids must be an array of member ids.'
        })
      }
      const memberIds = grants.map(grant => grant.userId)
      const memberRoles = grants.map(grant => grant.role)
      const restricted = body.restricted
      const rbacFeature = await checkFeature(database.query, request.params.workspaceId, 'rbac')
      if (!rbacFeature.ok) return reply.code(403).send(rbacFeature.error)

      const result = await database.transaction(async query => {
        const membership = await query(
          `SELECT role
           FROM workspace_members
           WHERE workspace_id = $1 AND user_id = $2
           FOR UPDATE`,
          [request.params.workspaceId, userId]
        )
        const actorRole = membership.rows[0]?.role
        if (!isWorkspaceRole(actorRole)) {
          return { status: 404 as const, message: 'Workspace not found.' }
        }

        const locked = await query(
          `SELECT p.id, p.access_restricted,
                  EXISTS (
                    SELECT 1 FROM project_members pm
                    WHERE pm.project_id = p.id AND pm.user_id = $3
                  ) AS is_listed
           FROM projects p
           WHERE p.workspace_id = $1 AND p.id = $2
           FOR UPDATE`,
          [request.params.workspaceId, request.params.projectId, userId]
        )
        const project = locked.rows[0]
        if (!project || !hasProjectAccess(actorRole, project.access_restricted, project.is_listed)) {
          return { status: 404 as const, message: 'Project not found.' }
        }
        if (actorRole !== 'owner' && actorRole !== 'admin') {
          return {
            status: 403 as const,
            message: 'Workspace admin access is required to update project access.'
          }
        }

        if (memberIds.length > 0) {
          const members = await query(
            `SELECT user_id
             FROM workspace_members
             WHERE workspace_id = $1 AND user_id = ANY($2::text[])`,
            [request.params.workspaceId, memberIds]
          )
          if (members.rows.length !== memberIds.length) {
            return {
              status: 400 as const,
              message: 'Every listed user must be a member of this workspace.'
            }
          }
        }

        const previousMembers = await query(
          'SELECT user_id FROM project_members WHERE project_id = $1 ORDER BY user_id',
          [request.params.projectId]
        )
        const previousRestricted = isTruthyFlag(project.access_restricted)

        await query(
          `UPDATE projects
           SET access_restricted = $3, updated_at = NOW()
           WHERE workspace_id = $1 AND id = $2`,
          [request.params.workspaceId, request.params.projectId, restricted]
        )
        await query(
          'DELETE FROM project_members WHERE project_id = $1',
          [request.params.projectId]
        )
        if (memberIds.length > 0) {
          await query(
            `INSERT INTO project_members (project_id, user_id, role)
             SELECT $1, t.user_id, t.role
             FROM unnest($2::text[], $3::text[]) AS t(user_id, role)`,
            [request.params.projectId, memberIds, memberRoles]
          )
        }

        const listed = await query(
          `SELECT wm.user_id AS id, wm.role, pm.role AS project_role, pm.created_at
           FROM project_members pm
           JOIN workspace_members wm
             ON wm.user_id = pm.user_id AND wm.workspace_id = $1
           WHERE pm.project_id = $2
           ORDER BY wm.user_id`,
          [request.params.workspaceId, request.params.projectId]
        )
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'project.access_changed',
          targetType: 'project',
          targetId: request.params.projectId,
          details: {
            restricted,
            previous_restricted: previousRestricted,
            member_ids: memberIds,
            grants: grants.map(grant => ({ user_id: grant.userId, role: grant.role })),
            previous_member_ids: previousMembers.rows.map(row => String(row.user_id))
          }
        })
        return {
          status: 200 as const,
          access: {
            restricted,
            members: serializeAccessMembers(listed.rows)
          }
        }
      })

      if (result.status !== 200) {
        return reply.code(result.status).send({ success: false, message: result.message })
      }
      return { success: true, access: result.access }
    }
  )

  app.patch<{ Params: { workspaceId: string; memberId: string } }>(
    '/api/workspaces/:workspaceId/members/:memberId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const body = readRecord(request.body)
      const role = typeof body?.role === 'string' ? body.role.trim() : ''
      if (!isWorkspaceRole(role)) {
        return reply.code(400).send({
          success: false,
          message: 'Role must be owner, admin, or member.'
        })
      }
      const rbacFeature = await checkFeature(database.query, request.params.workspaceId, 'rbac')
      if (!rbacFeature.ok) return reply.code(403).send(rbacFeature.error)

      const result = await database.transaction(async query => {
        const locked = await query(
          `SELECT user_id, role
           FROM workspace_members
           WHERE workspace_id = $1
             AND (role = 'owner' OR user_id IN ($2, $3))
           FOR UPDATE`,
          [request.params.workspaceId, userId, request.params.memberId]
        )
        const actorRole = memberRoleOf(locked.rows, userId)
        if (!actorRole) {
          return { status: 404 as const, message: 'Workspace not found.' }
        }
        if (actorRole !== 'owner' && actorRole !== 'admin') {
          return {
            status: 403 as const,
            message: "You don't have permission to manage members."
          }
        }

        const targetRole = memberRoleOf(locked.rows, request.params.memberId)
        if (!targetRole) {
          return { status: 404 as const, message: 'Member not found.' }
        }
        if (!canManageWorkspaceMember(actorRole, targetRole, role)) {
          return {
            status: 403 as const,
            message: "You don't have permission to manage members."
          }
        }
        if (targetRole === 'owner' && role !== 'owner') {
          const ownerCount = locked.rows.filter(row => row.role === 'owner').length
          if (ownerCount <= 1) {
            return { status: 409 as const, message: 'A workspace must keep at least one owner.' }
          }
        }

        const updated = await query(
          `UPDATE workspace_members
           SET role = $3
           WHERE workspace_id = $1 AND user_id = $2
           RETURNING user_id, role, created_at`,
          [request.params.workspaceId, request.params.memberId, role]
        )
        const member = updated.rows[0]
        if (!member) {
          return { status: 404 as const, message: 'Member not found.' }
        }
        if (targetRole !== role) {
          await recordAuditEvent(query, {
            workspaceId: request.params.workspaceId,
            actorUserId: userId,
            action: 'member.role_changed',
            targetType: 'member',
            targetId: request.params.memberId,
            details: { from: targetRole, to: role }
          })
        }
        return {
          status: 200 as const,
          member: { id: member.user_id, role: member.role, created_at: member.created_at }
        }
      })

      if (result.status !== 200) {
        return reply.code(result.status).send({ success: false, message: result.message })
      }
      return { success: true, member: result.member }
    }
  )

  app.delete<{ Params: { workspaceId: string; memberId: string } }>(
    '/api/workspaces/:workspaceId/members/:memberId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const result = await database.transaction(async query => {
        const locked = await query(
          `SELECT user_id, role
           FROM workspace_members
           WHERE workspace_id = $1
             AND (role = 'owner' OR user_id IN ($2, $3))
           FOR UPDATE`,
          [request.params.workspaceId, userId, request.params.memberId]
        )
        const actorRole = memberRoleOf(locked.rows, userId)
        if (!actorRole) {
          return { status: 404 as const, message: 'Workspace not found.' }
        }

        const targetRole = memberRoleOf(locked.rows, request.params.memberId)
        if (!targetRole) {
          return { status: 404 as const, message: 'Member not found.' }
        }
        const decision = canRemoveWorkspaceMember(actorRole, targetRole, request.params.memberId === userId)
        if (!decision.allowed) {
          return { status: 403 as const, message: decision.message }
        }

        const removed = await query(
          `DELETE FROM workspace_members
           WHERE workspace_id = $1 AND user_id = $2
           RETURNING user_id`,
          [request.params.workspaceId, request.params.memberId]
        )
        if (removed.rows.length === 0) {
          return { status: 404 as const, message: 'Member not found.' }
        }
        await deleteProjectMemberships(query, request.params.workspaceId, request.params.memberId)
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'member.removed',
          targetType: 'member',
          targetId: request.params.memberId,
          details: {
            role: targetRole,
            self: request.params.memberId === userId
          }
        })
        return { status: 200 as const }
      })

      if (result.status !== 200) {
        return reply.code(result.status).send({ success: false, message: result.message })
      }
      return { success: true }
    }
  )

  app.post<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/transfer-ownership',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const body = readRecord(request.body)
      const memberId = typeof body?.memberId === 'string' ? body.memberId.trim() : ''
      if (!memberId) {
        return reply.code(400).send({
          success: false,
          message: 'A member id is required.'
        })
      }
      if (body?.stayAsAdmin !== undefined && typeof body.stayAsAdmin !== 'boolean') {
        return reply.code(400).send({
          success: false,
          message: 'stayAsAdmin must be true or false.'
        })
      }
      const stayAsAdmin = body?.stayAsAdmin !== false
      if (memberId === userId) {
        return reply.code(400).send({
          success: false,
          message: 'You cannot transfer ownership to yourself.'
        })
      }

      const result = await database.transaction(async query => {
        const locked = await query(
          `SELECT user_id, role
           FROM workspace_members
           WHERE workspace_id = $1
             AND (role = 'owner' OR user_id IN ($2, $3))
           FOR UPDATE`,
          [request.params.workspaceId, userId, memberId]
        )
        const actorRole = memberRoleOf(locked.rows, userId)
        if (!actorRole) {
          return { status: 404 as const, message: 'Workspace not found.' }
        }
        if (actorRole !== 'owner') {
          return {
            status: 403 as const,
            message: 'Only an owner can transfer ownership.'
          }
        }

        const targetRole = memberRoleOf(locked.rows, memberId)
        if (!targetRole) {
          return { status: 404 as const, message: 'Member not found.' }
        }
        if (targetRole !== 'admin') {
          return {
            status: 400 as const,
            message: 'Ownership can only be transferred to an existing admin.'
          }
        }

        // Promote the new owner first so last-owner protection holds when the
        // acting owner is then demoted to admin or removed in this transaction.
        const updated = await query(
          `UPDATE workspace_members
           SET role = $3
           WHERE workspace_id = $1 AND user_id = $2
           RETURNING user_id, role, created_at`,
          [request.params.workspaceId, memberId, 'owner']
        )
        const member = updated.rows[0]
        if (!member) {
          return { status: 404 as const, message: 'Member not found.' }
        }

        if (stayAsAdmin) {
          const demoted = await query(
            `UPDATE workspace_members
             SET role = $3
             WHERE workspace_id = $1 AND user_id = $2
             RETURNING user_id, role, created_at`,
            [request.params.workspaceId, userId, 'admin']
          )
          if (!demoted.rows[0]) {
            return { status: 404 as const, message: 'Workspace not found.' }
          }
        } else {
          const removed = await query(
            `DELETE FROM workspace_members
             WHERE workspace_id = $1 AND user_id = $2
             RETURNING user_id`,
            [request.params.workspaceId, userId]
          )
          if (removed.rows.length === 0) {
            return { status: 404 as const, message: 'Workspace not found.' }
          }
          await deleteProjectMemberships(query, request.params.workspaceId, userId)
        }

        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'ownership.transferred',
          targetType: 'member',
          targetId: memberId,
          details: {
            from_user_id: userId,
            to_user_id: memberId,
            previous_role: targetRole,
            stay_as_admin: stayAsAdmin,
            left: !stayAsAdmin
          }
        })
        return {
          status: 200 as const,
          member: { id: member.user_id, role: member.role, created_at: member.created_at },
          left: !stayAsAdmin
        }
      })

      if (result.status !== 200) {
        return reply.code(result.status).send({ success: false, message: result.message })
      }
      return { success: true, member: result.member, left: result.left }
    }
  )

  app.get<{
    Params: { workspaceId: string }
    Querystring: { limit?: string; cursor?: string; action?: string; project?: string }
  }>(
    '/api/workspaces/:workspaceId/audit',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      if (role !== 'owner' && role !== 'admin') {
        return reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Workspace admin access is required.' })
      }
      // Workspace activity is available to owners and admins on every plan (no plan gate).

      const rawLimit = request.query.limit
      let limit = 50
      if (rawLimit !== undefined && rawLimit !== '') {
        if (!/^[0-9]+$/.test(rawLimit)) {
          return reply.code(400).send({
            success: false,
            message: 'limit must be an integer between 1 and 100.'
          })
        }
        limit = Number(rawLimit)
        if (limit < 1 || limit > 100) {
          return reply.code(400).send({
            success: false,
            message: 'limit must be an integer between 1 and 100.'
          })
        }
      }

      const rawAction = typeof request.query.action === 'string' ? request.query.action.trim() : ''
      let action: AuditAction | undefined
      if (rawAction) {
        if (!isAuditAction(rawAction)) {
          return reply.code(400).send({
            success: false,
            message: 'action must be a known audit action.'
          })
        }
        action = rawAction
      }

      const rawCursor = typeof request.query.cursor === 'string' ? request.query.cursor.trim() : ''
      const cursor = rawCursor ? decodeAuditCursor(rawCursor) : undefined
      if (rawCursor && !cursor) {
        return reply.code(400).send({
          success: false,
          message: 'cursor is invalid.'
        })
      }

      const projectId = typeof request.query.project === 'string' ? request.query.project.trim() : ''

      const page = await listAuditEvents(database.query, {
        workspaceId: request.params.workspaceId,
        action,
        projectId: projectId || undefined,
        cursor: cursor ?? undefined,
        limit
      })
      return { success: true, events: page.events, next_cursor: page.nextCursor }
    }
  )

}

export function registerWorkspaceInvitationRoutes(
  app: FastifyInstance,
  database: WorkspaceDatabase,
  dependencies: WorkspaceInvitationDependencies
) {
  app.get<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/members',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      if (!membership.rows[0]) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const result = await database.query(
        `SELECT u.id, u.full_name, u.email, wm.role, wm.created_at
         FROM workspace_members wm
         JOIN users u ON u.id = wm.user_id
         WHERE wm.workspace_id = $1
         ORDER BY CASE wm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.full_name, u.id`,
        [request.params.workspaceId]
      )
      return { success: true, members: result.rows }
    }
  )

  app.get<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/invitations',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      if (role !== 'owner' && role !== 'admin') {
        return reply.code(403).send({ success: false, message: 'Workspace admin access is required.' })
      }

      const result = await database.query(
        `SELECT i.id, i.email, i.role, i.created_at, i.expires_at, u.full_name AS inviter_name
         FROM workspace_invitations i
         JOIN users u ON u.id = i.created_by
         WHERE i.workspace_id = $1
           AND i.accepted_at IS NULL
           AND i.revoked_at IS NULL
           AND i.expires_at > NOW()
         ORDER BY i.created_at, i.id`,
        [request.params.workspaceId]
      )
      return { success: true, invitations: result.rows }
    }
  )

  app.post<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/invitations',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const body = readRecord(request.body)
      const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : ''
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return reply.code(400).send({ success: false, message: 'Provide a valid invitation email address.' })
      }

      const workspaceResult = await database.query(
        `SELECT w.name AS workspace_name, wm.role, u.full_name AS inviter_name
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id AND wm.user_id = $2
         JOIN users u ON u.id = $2
         WHERE w.id = $1`,
        [request.params.workspaceId, userId]
      )
      const workspace = workspaceResult.rows[0]
      if (!workspace) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      if (workspace.role !== 'owner' && workspace.role !== 'admin') {
        return reply.code(403).send({ success: false, message: 'Workspace admin access is required.' })
      }

      const existingMember = await database.query(
        `SELECT 1 FROM workspace_members wm
         JOIN users u ON u.id = wm.user_id
         WHERE wm.workspace_id = $1 AND lower(u.email) = $2`,
        [request.params.workspaceId, email]
      )
      if (existingMember.rows.length > 0) {
        return reply.code(409).send({ success: false, message: 'This person is already a workspace member.' })
      }

      const activeInvitation = await database.query(
        `SELECT 1 FROM workspace_invitations
         WHERE workspace_id = $1 AND email = $2
           AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()`,
        [request.params.workspaceId, email]
      )
      if (activeInvitation.rows.length > 0) {
        return reply.code(409).send({ success: false, message: 'An active invitation already exists for this email.' })
      }

      const token = randomBytes(32).toString('base64url')
      const id = randomUUID()
      const invitationRecord = await database.transaction(async query => {
        const seatError = await lockAndCheckSeat(query, request.params.workspaceId)
        if (seatError) return seatError
        const invitation = await query(
          `INSERT INTO workspace_invitations (id, workspace_id, email, token_hash, created_by, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '7 days')
           ON CONFLICT (workspace_id, email) DO UPDATE
           SET id = EXCLUDED.id,
               token_hash = EXCLUDED.token_hash,
               created_by = EXCLUDED.created_by,
               created_at = NOW(),
               expires_at = EXCLUDED.expires_at,
               accepted_at = NULL,
               revoked_at = NULL
           WHERE workspace_invitations.accepted_at IS NOT NULL
              OR workspace_invitations.revoked_at IS NOT NULL
              OR workspace_invitations.expires_at <= NOW()
           RETURNING id, email, role, created_at, expires_at`,
          [id, request.params.workspaceId, email, digest(token), userId]
        )
        const record = invitation.rows[0]
        if (!record) return null
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'member.invited',
          targetType: 'invitation',
          targetId: String(record.id),
          details: { email: record.email, role: record.role }
        })
        return record
      })
      if (invitationRecord && invitationRecord.success === false) {
        return reply.code(403).send(invitationRecord)
      }
      if (!invitationRecord) {
        return reply.code(409).send({
          success: false,
          message: 'An active invitation already exists for this email.'
        })
      }

      const acceptanceUrl = new URL('/en/dashboard', dependencies.frontendUrl)
      acceptanceUrl.searchParams.set('invitation', token)
      try {
        await dependencies.deliverInvitation(
          email,
          String(workspace.workspace_name),
          String(workspace.inviter_name),
          acceptanceUrl.toString()
        )
      } catch (error) {
        dependencies.onDeliveryFailure(error)
        await database.transaction(async query => {
          await query(
            'UPDATE workspace_invitations SET revoked_at = NOW() WHERE id = $1 AND token_hash = $2',
            [id, digest(token)]
          )
          await recordAuditEvent(query, {
            workspaceId: request.params.workspaceId,
            actorUserId: userId,
            action: 'invite.revoked',
            targetType: 'invitation',
            targetId: id,
            details: { email, delivery_failed: true }
          })
        })
        return reply.code(503).send({
          success: false,
          message: 'Invitation email could not be delivered. Please try again.'
        })
      }
      return reply.code(201).send({
        success: true,
        invitation: { ...invitationRecord, inviter_name: workspace.inviter_name }
      })
    }
  )

  app.delete<{ Params: { workspaceId: string; invitationId: string } }>(
    '/api/workspaces/:workspaceId/invitations/:invitationId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const membership = await database.query(
        'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [request.params.workspaceId, userId]
      )
      const role = membership.rows[0]?.role
      if (typeof role !== 'string') {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      if (role !== 'owner' && role !== 'admin') {
        return reply.code(403).send({ success: false, message: 'Workspace admin access is required.' })
      }

      const result = await database.transaction(async query => {
        const updated = await query(
          `UPDATE workspace_invitations SET revoked_at = NOW()
           WHERE id = $1 AND workspace_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL
           RETURNING id, email`,
          [request.params.invitationId, request.params.workspaceId]
        )
        const invitation = updated.rows[0]
        if (!invitation) return null
        await recordAuditEvent(query, {
          workspaceId: request.params.workspaceId,
          actorUserId: userId,
          action: 'invite.revoked',
          targetType: 'invitation',
          targetId: String(invitation.id),
          details: { email: invitation.email }
        })
        return invitation
      })
      if (!result) {
        return reply.code(404).send({ success: false, message: 'Active invitation not found.' })
      }
      return { success: true }
    }
  )

  app.post('/api/workspace-invitations/accept', async (request, reply) => {
    const userId = await authenticatedUserId(request.headers.authorization, database)
    if (!userId) return unauthenticated(reply)

    const body = readRecord(request.body)
    const token = typeof body?.token === 'string' ? body.token : ''
    if (token.length < 32 || token.length > 128) {
      return reply.code(400).send({ success: false, message: 'Invitation token is invalid or expired.' })
    }

    const userResult = await database.query(
      'SELECT email, verified FROM users WHERE id = $1',
      [userId]
    )
    const user = userResult.rows[0]
    if (typeof user?.email !== 'string' || user.verified !== true) {
      return reply.code(403).send({ success: false, message: 'Verify your email before accepting an invitation.' })
    }

    let accepted: { workspaceId: string } | null
    try {
      accepted = await database.transaction(async query => {
      const invitationResult = await query(
        `SELECT id, workspace_id, email FROM workspace_invitations
         WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [digest(token)]
      )
      const invitation = invitationResult.rows[0]
      if (
        typeof invitation?.id !== 'string' ||
        typeof invitation.workspace_id !== 'string' ||
        typeof invitation.email !== 'string' ||
        normalizeEmail(invitation.email) !== normalizeEmail(user.email as string)
      ) return null

      const updated = await query(
        `UPDATE workspace_invitations SET accepted_at = NOW()
         WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > NOW()
         RETURNING workspace_id`,
        [invitation.id]
      )
      if (updated.rows.length === 0) return null
      const existing = await query(
        'SELECT 1 FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
        [invitation.workspace_id, userId]
      )
      if (existing.rows.length === 0) {
        const seatError = await lockAndCheckSeat(query, invitation.workspace_id as string)
        if (seatError) throw new SeatLimitRollback(seatError)
      }
      await query(
        `INSERT INTO workspace_members (workspace_id, user_id, role)
         VALUES ($1, $2, 'member')
         ON CONFLICT (workspace_id, user_id) DO NOTHING`,
        [invitation.workspace_id, userId]
      )
      await recordAuditEvent(query, {
        workspaceId: invitation.workspace_id,
        actorUserId: userId,
        action: 'invite.accepted',
        targetType: 'invitation',
        targetId: invitation.id,
        details: { email: invitation.email, member_id: userId }
      })
      return { workspaceId: invitation.workspace_id as string }
    })
    } catch (error) {
      // Seat limit reached: the transaction rolled back, so the invitation stays unaccepted and can be retried.
      if (error instanceof SeatLimitRollback) return reply.code(403).send(error.body)
      throw error
    }
    if (!accepted) {
      return reply.code(400).send({ success: false, message: 'Invitation is invalid, expired, already used, or addressed to another account.' })
    }
    return { success: true, workspaceId: accepted.workspaceId }
  })
}

class SeatLimitRollback extends Error {
  constructor(readonly body: SeatLimitError) { super('SEAT_LIMIT_REACHED') }
}
