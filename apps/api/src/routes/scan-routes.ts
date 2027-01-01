import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { MultipartFile } from '@fastify/multipart'
import { answerGraphQuestion, diffGraphs, GRAPH_QA_MAX_QUESTION_LENGTH, isGraphLike, type Graph } from '@atlasmith/engine'
import {
  assertAllowlistedGitHttpsUrl,
  limitsFromEnv
} from '@atlasmith/source-ingest'
import { serializeScan } from '../workers/scan-contracts.js'
import {
  abortRunningWorkspaceScan,
  encodeUploadPayload,
  enqueueWorkspaceScan
} from '../workers/scan-worker.js'
import { closePendingScanJob, enqueueScanJob } from '../workers/scan-queue.js'
import { canAccessProjectScan, canEditProject, hasProjectAccess } from '../services/project-access.js'
import { checkFeature, reserveServerScan, upgradeRequired, workspacePlan, type PlanError } from '../services/entitlements.js'
import { PLAN_CONFIG } from '../config/plans.js'
import { loadScanFileMeta } from '../services/scan-file-meta.js'
import { buildModuleGraph, MODULE_DEPTH_DEFAULT } from '../services/module-graph.js'
import { extractModuleSubgraph, normalizeModuleQuery } from '../services/module-subgraph.js'
import { compareScans } from '../services/scan-compare.js'
import { compareScanDrift, driftScan } from '../services/scan-drift-compare.js'
import { SCAN_HEALTH_METRICS_SQL } from '../services/workspace-health.js'
import { recordAuditEvent, recordScanCreated, repoLabel } from '../services/workspace-audit.js'
import { PROJECT_NOT_FOUND, PROJECT_UUID_RE, projectBelongsToWorkspace } from '../services/project-ownership.js'
import { bearerApiToken, verifyWorkspaceApiToken } from '../services/workspace-api-tokens.js'
import { findingsToCsv, findingsToSarif } from '../services/report-export.js'
import { parseTrendLimit, toLatestScan, toTrendPoints, TREND_SQL } from '../services/scan-trend.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

const SCAN_COLUMNS = `id, workspace_id, requested_by, source, source_url, source_branch, status, step,
                error_message, created_at, updated_at, started_at, finished_at, project_id`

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

async function authenticatedUserId(authorization: string | undefined, database: WorkspaceDatabase) {
  const token = sessionToken(authorization)
  if (!token) return null
  const result = await database.query(
    'SELECT user_id FROM auth_sessions WHERE token_hash = $1 AND expires_at > NOW()',
    [digest(token)]
  )
  const userId = result.rows[0]?.user_id
  return typeof userId === 'string' ? userId : null
}

type ScanReader = { kind: 'session'; userId: string } | { kind: 'token'; userId: ''; role: 'owner' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function loadWorkspaceMembership(
  database: WorkspaceDatabase,
  workspaceId: string,
  userId: string
): Promise<{ role: string } | null> {
  const membership = await database.query(
    'SELECT role FROM workspace_members WHERE workspace_id = $1 AND user_id = $2',
    [workspaceId, userId]
  )
  const role = membership.rows[0]?.role
  return typeof role === 'string' && role.length > 0 ? { role } : null
}

function unauthenticated(reply: { code: (status: number) => { send: (payload: unknown) => unknown } }) {
  return reply.code(401).send({ success: false, message: 'An active session is required.' })
}

function readOptionalProjectId(
  value: unknown
): { ok: true; projectId: string | null } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true, projectId: null }
  if (typeof value !== 'string') {
    return { ok: false, message: 'project_id must be a string.' }
  }
  const projectId = value.trim()
  if (!projectId) return { ok: true, projectId: null }
  return { ok: true, projectId }
}

async function resolveAccessibleProject(
  query: WorkspaceQuery,
  workspaceId: string,
  projectId: string,
  userId: string,
  role: string
): Promise<{ id: string; canEdit: boolean } | null> {
  const result = await query(
    `SELECT p.id, p.access_restricted,
            (pm.user_id IS NOT NULL) AS is_listed,
            pm.role AS project_role
     FROM projects p
     LEFT JOIN project_members pm
       ON pm.project_id = p.id AND pm.user_id = $3
     WHERE p.id = $1 AND p.workspace_id = $2`,
    [projectId, workspaceId, userId]
  )
  const project = result.rows[0]
  if (!project || !hasProjectAccess(role, project.access_restricted, project.is_listed)) return null
  return {
    id: String(project.id),
    canEdit: canEditProject(role, project.access_restricted, project.project_role ?? (project.is_listed ? 'editor' : null))
  }
}

async function insertScanWithOptionalProject(
  database: WorkspaceDatabase,
  workspaceId: string,
  userId: string,
  role: string,
  projectId: string | null,
  options: { gate?: boolean },
  insert: (query: WorkspaceQuery, resolvedProjectId: string | null) => ReturnType<WorkspaceQuery>
): Promise<{ denied: true; notFound?: true; forbidden?: true } | { denied: false; row: Record<string, unknown> } | { planError: PlanError }> {
  return database.transaction(async query => {
    if (options.gate !== false) {
      // Plan gate and monthly quota, counted atomically with the scan insert.
      const gate = await reserveServerScan(query, workspaceId)
      if (!gate.ok) return { planError: gate.error }
    }
    let resolved = projectId
    if (resolved) {
      // Strict ownership: the project must exist in this workspace before any scan row or job is created.
      if (!(await projectBelongsToWorkspace(query, workspaceId, resolved))) {
        return { denied: true as const, notFound: true as const }
      }
      const project = await resolveAccessibleProject(query, workspaceId, resolved, userId, role)
      if (!project) return { denied: true as const }
      if (!project.canEdit) return { denied: true as const, forbidden: true as const }
      resolved = project.id
    }
    const inserted = await insert(query, resolved)
    await recordScanCreated(query, userId, inserted.rows[0] as Record<string, unknown>)
    return { denied: false as const, row: inserted.rows[0] as Record<string, unknown> }
  })
}

async function loadAccessibleScan(
  query: WorkspaceQuery,
  workspaceId: string,
  scanId: string,
  userId: string,
  role: string
): Promise<Record<string, unknown> | null> {
  const result = await query(
    `SELECT s.id, s.workspace_id, s.requested_by, s.source, s.source_url, s.source_branch, s.status, s.step,
            s.error_message, s.created_at, s.updated_at, s.started_at, s.finished_at, s.project_id,
            s.graph_json, s.report_json, s.receipt_json,
            p.access_restricted AS project_access_restricted,
            (pm.user_id IS NOT NULL) AS project_is_listed,
            pm.role AS project_member_role
     FROM workspace_scans s
     LEFT JOIN projects p ON p.id = s.project_id
     LEFT JOIN project_members pm ON pm.project_id = s.project_id AND pm.user_id = $3
     WHERE s.workspace_id = $1 AND s.id = $2`,
    [workspaceId, scanId, userId]
  )
  const scan = result.rows[0]
  if (!scan) return null
  if (!canAccessProjectScan(role, scan.project_id, scan.project_access_restricted, scan.project_is_listed)) {
    return null
  }
  return scan
}

type MultipartScanRequest = FastifyRequest & {
  parts: () => AsyncIterableIterator<MultipartFile | { type: 'field'; fieldname: string; value: string }>
}

export const DEFAULT_MAX_FULL_GRAPH_RESPONSE_BYTES = 50 * 1024 * 1024

export interface WorkspaceScanRouteOptions {
  maxFullGraphResponseBytes?: number
}

function maxFullGraphResponseBytesFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.MAX_FULL_GRAPH_RESPONSE_BYTES)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_FULL_GRAPH_RESPONSE_BYTES
}

export function registerWorkspaceScanRoutes(
  app: FastifyInstance,
  database: WorkspaceDatabase,
  options: WorkspaceScanRouteOptions = {}
) {
  const limits = limitsFromEnv()
  const maxFullGraphResponseBytes = options.maxFullGraphResponseBytes ?? maxFullGraphResponseBytesFromEnv()
  const worker = { query: database.query }

  app.post<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/scans',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)

      const workspaceId = request.params.workspaceId
      const membership = await loadWorkspaceMembership(database, workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const contentType = String(request.headers['content-type'] ?? '')
      if (contentType.includes('multipart/form-data')) {
        // Refuse before the archive is read. The quota itself is checked and counted with the insert.
        const plan = await workspacePlan(database.query, workspaceId)
        if (!PLAN_CONFIG[plan].serverScans) {
          return reply.code(403).send(upgradeRequired(plan, 'Server-side scans need a paid plan.'))
        }
        return createUploadScan(
          request as MultipartScanRequest,
          reply,
          database,
          workspaceId,
          userId,
          membership.role,
          limits,
          worker
        )
      }

      const body = readRecord(request.body)
      const source = body?.source
      if (source !== 'git') {
        return reply.code(400).send({
          success: false,
          message: 'Provide JSON { source: "git", url, branch? } or multipart upload with source=upload.'
        })
      }

      const url = typeof body?.url === 'string' ? body.url.trim() : ''
      const branch = typeof body?.branch === 'string' && body.branch.trim() ? body.branch.trim() : null
      if (!url) {
        return reply.code(400).send({ success: false, message: 'Git scans require a repository URL.' })
      }

      try {
        assertAllowlistedGitHttpsUrl(url)
      } catch (error) {
        return reply.code(400).send({
          success: false,
          message: error instanceof Error ? error.message : 'Repository URL is not allowed.'
        })
      }

      const projectIdResult = readOptionalProjectId(body?.project_id)
      if (!projectIdResult.ok) {
        return reply.code(400).send({ success: false, message: projectIdResult.message })
      }

      const id = randomUUID()
      const inserted = await insertScanWithOptionalProject(
        database,
        workspaceId,
        userId,
        membership.role,
        projectIdResult.projectId,
        {},
        async (query, projectId) => {
          const inserted = await query(
            `INSERT INTO workspace_scans (
               id, workspace_id, requested_by, source, source_url, source_branch, project_id, status
             ) VALUES ($1, $2, $3, 'git', $4, $5, $6, 'queued')
             RETURNING ${SCAN_COLUMNS}`,
            [id, workspaceId, userId, url, branch, projectId]
          )
          // The job is recorded in the same transaction as the scan, so a crash cannot lose it.
          await enqueueScanJob(query, id)
          return inserted
        }
      )
      if ('planError' in inserted) return reply.code(403).send(inserted.planError)
      if (inserted.denied) {
        if (inserted.forbidden) {
          return reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Project editor access is required to start scans.' })
        }
        return reply.code(404).send(inserted.notFound ? PROJECT_NOT_FOUND : { success: false, message: 'Project not found.' })
      }
      enqueueWorkspaceScan(id, worker)
      return reply.code(202).send({ success: true, scan: serializeScan(inserted.row as never) })
    }
  )

  app.get<{ Params: { workspaceId: string } }>(
    '/api/workspaces/:workspaceId/scans',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      if (!(await loadWorkspaceMembership(database, request.params.workspaceId, userId))) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const result = await database.query(
        `SELECT s.id, s.workspace_id, s.requested_by, s.source, s.source_url, s.source_branch, s.status, s.step,
                s.error_message, s.created_at, s.updated_at, s.started_at, s.finished_at, s.project_id
         FROM workspace_scans s
         JOIN workspace_members wm
           ON wm.workspace_id = s.workspace_id AND wm.user_id = $2
         LEFT JOIN projects p ON p.id = s.project_id
         WHERE s.workspace_id = $1
           AND (
             s.project_id IS NULL
             OR wm.role IN ('owner', 'admin')
             OR p.access_restricted IS NOT TRUE
             OR EXISTS (
               SELECT 1
               FROM project_members pm
               WHERE pm.project_id = s.project_id AND pm.user_id = $2
             )
           )
         ORDER BY s.created_at DESC, s.id`,
        [request.params.workspaceId, userId]
      )
      return {
        success: true,
        scans: result.rows.map(row => serializeScan(row as never))
      }
    }
  )

  app.delete<{ Params: { workspaceId: string; scanId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const { workspaceId, scanId } = request.params
      if (!UUID_RE.test(workspaceId) || !UUID_RE.test(scanId)) {
        return reply.code(400).send({ success: false, message: 'workspaceId and scanId must be UUIDs.' })
      }
      const membership = await loadWorkspaceMembership(database, workspaceId, userId)
      if (!membership) return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      if (membership.role !== 'owner' && membership.role !== 'admin') {
        return reply.code(403).send({ success: false, message: 'Only workspace owners and admins can delete scans.' })
      }
      // Share links, queue jobs and idempotency keys reference workspace_scans ON DELETE CASCADE.
      const deleted = await database.transaction(async query => {
        const result = await query(
          `DELETE FROM workspace_scans WHERE id = $1 AND workspace_id = $2
           RETURNING id, project_id, source, source_url, source_branch`,
          [scanId, workspaceId]
        )
        const row = result.rows[0]
        if (!row) return null
        await recordAuditEvent(query, {
          workspaceId,
          actorUserId: userId,
          action: 'scan.deleted',
          targetType: 'scan',
          targetId: scanId,
          details: {
            scanId,
            projectId: typeof row.project_id === 'string' ? row.project_id : null,
            source: row.source,
            branch: typeof row.source_branch === 'string' ? row.source_branch : null,
            repoLabel: repoLabel(row.source_url)
          }
        })
        return row
      })
      if (!deleted) return reply.code(404).send({ success: false, message: 'Scan not found.' })
      return { success: true, deletedScanId: scanId }
    }
  )

  app.get<{ Params: { workspaceId: string; scanId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      return { success: true, scan: serializeScan(scan as never) }
    }
  )

  app.post<{ Params: { workspaceId: string; scanId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/cancel',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (
        scan.project_id != null &&
        scan.project_id !== '' &&
        !canEditProject(membership.role, scan.project_access_restricted, scan.project_member_role ?? (scan.project_is_listed ? 'editor' : null))
      ) {
        return reply.code(403).send({
          success: false,
          code: 'FORBIDDEN',
          message: 'Project editor access is required to cancel scans.'
        })
      }

      const status = String(scan.status)
      if (status === 'succeeded' || status === 'failed' || status === 'cancelled') {
        return reply.code(409).send({
          success: false,
          message: 'Scan has already finished.'
        })
      }

      const finishedAt = new Date()
      if (status === 'queued') {
        // One transaction: the scan is cancelled only while still queued, and its job is closed only if that
        // update changed a row. A worker that claimed the scan meanwhile keeps its job.
        const updated = await database.transaction(async query => {
          const result = await query(
            `UPDATE workspace_scans
             SET status = 'cancelled', step = NULL, finished_at = $1, updated_at = NOW(), upload_payload = NULL
             WHERE workspace_id = $2 AND id = $3 AND status = 'queued'
             RETURNING ${SCAN_COLUMNS}`,
            [finishedAt, request.params.workspaceId, request.params.scanId]
          )
          if (result.rows.length > 0) await closePendingScanJob(query, request.params.scanId)
          return result
        })
        if (updated.rows.length === 0) {
          return reply.code(409).send({ success: false, message: 'Scan has already started or finished.' })
        }
        return { success: true, scan: serializeScan(updated.rows[0] as never) }
      }

      const updated = await database.query(
        `UPDATE workspace_scans
         SET status = 'cancelled', step = NULL, finished_at = $1, updated_at = NOW()
         WHERE workspace_id = $2 AND id = $3 AND status = 'running'
         RETURNING ${SCAN_COLUMNS}`,
        [finishedAt, request.params.workspaceId, request.params.scanId]
      )
      if (updated.rows.length === 0) {
        return reply.code(409).send({
          success: false,
          message: 'Scan has already finished.'
        })
      }

      abortRunningWorkspaceScan(request.params.scanId)
      return { success: true, scan: serializeScan(updated.rows[0] as never) }
    }
  )

  app.get<{ Params: { workspaceId: string; scanId: string }; Querystring: { level?: string; depth?: string; module?: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/graph',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const level = request.query.level
      if (level !== undefined && level !== 'full' && level !== 'module' && level !== 'subgraph') {
        return reply.code(400).send({ success: false, message: 'level must be full, module, or subgraph.' })
      }
      const normalizedModule = level === 'subgraph' ? normalizeModuleQuery(request.query.module) : null
      if (level === 'subgraph' && !normalizedModule) {
        return reply.code(400).send({ success: false, message: 'A valid module path is required (?module=<path>).' })
      }
      let depth = MODULE_DEPTH_DEFAULT
      if (request.query.depth !== undefined) {
        if (!/^[1-3]$/.test(request.query.depth)) {
          return reply.code(400).send({ success: false, message: 'depth must be an integer from 1 to 3.' })
        }
        depth = Number(request.query.depth)
      }
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (scan.status === 'queued' || scan.status === 'running') {
        return reply.code(409).send({
          success: false,
          message: 'Graph is not ready yet.',
          status: scan.status
        })
      }
      if (scan.status === 'failed' || scan.graph_json == null) {
        return reply.code(404).send({ success: false, message: 'Graph is not available for this scan.' })
      }

      if (level === 'module') return { success: true, graph: buildModuleGraph(scan.graph_json, depth) }
      if (level === 'subgraph') {
        const extracted = extractModuleSubgraph(scan.graph_json, normalizedModule!)
        if (!extracted) {
          return reply.code(404).send({
            success: false,
            error: {
              code: 'MODULE_NOT_FOUND',
              message: `Module '${normalizedModule}' was not found in this scan.`
            }
          })
        }
        const serializedSubgraph = JSON.stringify(extracted.graph)
        const subgraphBytes = Buffer.byteLength(serializedSubgraph, 'utf8')
        if (subgraphBytes > maxFullGraphResponseBytes) {
          return reply.code(413).send({
            success: false,
            error: {
              code: 'GRAPH_TOO_LARGE',
              message: 'Subgraph exceeds the browser response limit; request ?level=module instead.',
              suggestedLevel: 'module',
              bytes: subgraphBytes,
              limitBytes: maxFullGraphResponseBytes
            }
          })
        }
        return reply
          .type('application/json; charset=utf-8')
          .send(`{"success":true,"graph":${serializedSubgraph},"subgraph":${JSON.stringify(extracted.summary)}}`)
      }
      const serializedGraph = typeof scan.graph_json === 'string' ? scan.graph_json : JSON.stringify(scan.graph_json)
      const bytes = Buffer.byteLength(serializedGraph, 'utf8')
      if (bytes > maxFullGraphResponseBytes) {
        return reply.code(413).send({
          success: false,
          error: {
            code: 'GRAPH_TOO_LARGE',
            message: 'Full graph exceeds the browser response limit; request ?level=module instead.',
            suggestedLevel: 'module',
            bytes,
            limitBytes: maxFullGraphResponseBytes
          }
        })
      }
      return reply.type('application/json; charset=utf-8').send(`{"success":true,"graph":${serializedGraph}}`)
    }
  )

  /**
   * Architecture diff between two scans of one project: `:scanId` is the head, `?base=<scanId>` the base.
   * Both scans must be readable by the caller (same rule as every other scan route; anything else is a 404)
   * and must belong to the same project. Optional `?maxEdges=<n>` caps the listed added/removed edges.
   */
  app.get<{ Params: { workspaceId: string; scanId: string }; Querystring: { base?: string; maxEdges?: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/diff',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      const diffFeature = await checkFeature(database.query, request.params.workspaceId, 'archDiff')
      if (!diffFeature.ok) return reply.code(403).send(diffFeature.error)

      const baseId = typeof request.query.base === 'string' ? request.query.base.trim() : ''
      if (!baseId) {
        return reply.code(400).send({ success: false, message: 'A base scan id is required (?base=<scanId>).' })
      }
      let maxEdges: number | undefined
      if (request.query.maxEdges !== undefined) {
        if (!/^[0-9]+$/.test(request.query.maxEdges) || Number(request.query.maxEdges) < 1 || Number(request.query.maxEdges) > 100_000) {
          return reply.code(400).send({ success: false, message: 'maxEdges must be an integer from 1 to 100000.' })
        }
        maxEdges = Number(request.query.maxEdges)
      }

      const head = await loadAccessibleScan(database.query, request.params.workspaceId, request.params.scanId, userId, membership.role)
      const base = await loadAccessibleScan(database.query, request.params.workspaceId, baseId, userId, membership.role)
      if (!head || !base) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (head.project_id == null || head.project_id === '' || head.project_id !== base.project_id) {
        return reply.code(400).send({ success: false, message: 'Both scans must belong to the same project.' })
      }
      for (const scan of [base, head]) {
        if (scan.status === 'queued' || scan.status === 'running') {
          return reply.code(409).send({ success: false, message: 'Graph is not ready yet.', scanId: scan.id, status: scan.status })
        }
        if (scan.status === 'failed' || scan.graph_json == null || !isGraphLike(scan.graph_json)) {
          return reply.code(404).send({ success: false, message: 'Graph is not available for this scan.' })
        }
      }

      const diff = diffGraphs(base.graph_json as Graph, head.graph_json as Graph, { maxEdges })
      return {
        success: true,
        projectId: String(head.project_id),
        base: { scanId: String(base.id), createdAt: base.created_at ?? null },
        head: { scanId: String(head.id), createdAt: head.created_at ?? null },
        diff
      }
    }
  )

  app.get<{
    Params: { workspaceId: string; projectId: string }
    Querystring: { limit?: string }
  }>(
    '/api/workspaces/:workspaceId/projects/:projectId/scans',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const { workspaceId, projectId } = request.params
      if (!UUID_RE.test(workspaceId) || !UUID_RE.test(projectId)) {
        return reply.code(400).send({ success: false, message: 'workspaceId and projectId must be UUIDs.' })
      }
      let limit = 25
      if (request.query.limit !== undefined && request.query.limit !== '') {
        if (!/^[0-9]+$/.test(request.query.limit) || Number(request.query.limit) < 1 || Number(request.query.limit) > 100) {
          return reply.code(400).send({ success: false, message: 'limit must be an integer from 1 to 100.' })
        }
        limit = Number(request.query.limit)
      }
      const denied = await checkProjectReadAccess(workspaceId, projectId, { kind: 'session', userId })
      if (denied) return reply.code(404).send(denied)
      const result = await database.query(
        `SELECT s.id, s.workspace_id, s.requested_by, s.source, s.source_url, s.source_branch, s.status, s.step,
                s.error_message, s.created_at, s.updated_at, s.started_at, s.finished_at, s.project_id
         FROM workspace_scans s
         WHERE s.workspace_id = $1 AND s.project_id = $2
         ORDER BY s.created_at DESC, s.id DESC
         LIMIT $3`,
        [workspaceId, projectId, limit]
      )
      return { success: true, projectId, scans: result.rows.map(row => serializeScan(row as never)) }
    }
  )

  app.get<{ Params: { workspaceId: string; projectId: string }; Querystring: { limit?: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/scans/trend',
    async (request, reply) => {
      const { workspaceId, projectId } = request.params
      const reader = await resolveScanReader(request.headers.authorization, workspaceId, reply)
      if (!reader) return reply
      if (!UUID_RE.test(workspaceId) || !UUID_RE.test(projectId)) {
        return reply.code(400).send({ success: false, message: 'workspaceId and projectId must be UUIDs.' })
      }
      const limit = parseTrendLimit(request.query.limit)
      if (limit === null) {
        return reply.code(400).send({ success: false, message: 'limit must be an integer from 1 to 50.' })
      }
      // Available on every plan (lightweight history read; no archDiff gate).
      const denied = await checkProjectReadAccess(workspaceId, projectId, reader)
      if (denied) return reply.code(404).send(denied)
      const rows = await database.query(TREND_SQL, [workspaceId, projectId, limit])
      return { success: true, projectId, points: toTrendPoints(rows.rows) }
    }
  )

  app.get<{ Params: { workspaceId: string; projectId: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/scans/latest',
    async (request, reply) => {
      const { workspaceId, projectId } = request.params
      const reader = await resolveScanReader(request.headers.authorization, workspaceId, reply)
      if (!reader) return reply
      if (!UUID_RE.test(workspaceId) || !UUID_RE.test(projectId)) {
        return reply.code(400).send({ success: false, message: 'workspaceId and projectId must be UUIDs.' })
      }
      // Available on every plan; same access rules and summary SQL as /trend.
      const denied = await checkProjectReadAccess(workspaceId, projectId, reader)
      if (denied) return reply.code(404).send(denied)
      const scan = toLatestScan((await database.query(TREND_SQL, [workspaceId, projectId, 1])).rows)
      if (!scan) return reply.code(404).send({ success: false, message: 'No completed scan for this project yet.' })
      return { success: true, projectId, scan }
    }
  )

  /**
   * Read access for the CI-friendly scan endpoints. `Authorization: Bearer atm_...` uses a workspace API token
   * (401 invalid/revoked/expired, 403 other workspace or missing scans:read); a token reads at workspace level
   * (owner-equivalent visibility within its own workspace only). Any other header keeps session auth.
   */
  async function resolveScanReader(authorization: string | undefined, workspaceId: string, reply: FastifyReply): Promise<ScanReader | null> {
    const apiToken = bearerApiToken(authorization)
    if (apiToken) {
      const verified = await verifyWorkspaceApiToken(database.query, apiToken, workspaceId, 'scans:read')
      if (!verified.ok) {
        await reply.code(verified.status).send({ success: false, message: verified.message })
        return null
      }
      return { kind: 'token', userId: '', role: 'owner' }
    }
    const userId = await authenticatedUserId(authorization, database)
    if (!userId) {
      await unauthenticated(reply)
      return null
    }
    return { kind: 'session', userId }
  }

  /** Workspace membership + project-in-workspace + hasProjectAccess; returns the 404 body or null when allowed. */
  async function checkProjectReadAccess(workspaceId: string, projectId: string, reader: ScanReader) {
    const { userId } = reader
    const membership = reader.kind === 'token' ? { role: reader.role } : await loadWorkspaceMembership(database, workspaceId, userId)
    if (!membership) return { success: false, message: 'Workspace not found.' }
    const project = await database.query(
      `SELECT p.access_restricted,
              EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $3) AS is_listed
       FROM projects p WHERE p.workspace_id = $1 AND p.id = $2`,
      [workspaceId, projectId, userId]
    )
    const row = project.rows[0]
    if (!row || !hasProjectAccess(membership.role, row.access_restricted, row.is_listed)) {
      return { success: false, message: 'Project not found.' }
    }
    return null
  }

  /** Compare two succeeded scans (?base=&head=), or the two latest succeeded scans when both are omitted. */
  app.get<{ Params: { workspaceId: string; projectId: string }; Querystring: { base?: string; head?: string } }>(
    '/api/workspaces/:workspaceId/projects/:projectId/scans/compare',
    async (request, reply) => {
      const { workspaceId, projectId } = request.params
      const reader = await resolveScanReader(request.headers.authorization, workspaceId, reply)
      if (!reader) return reply
      const { userId } = reader
      const useLatest = request.query.base === undefined && request.query.head === undefined
      let baseId = typeof request.query.base === 'string' ? request.query.base.trim() : ''
      let headId = typeof request.query.head === 'string' ? request.query.head.trim() : ''
      const ids = useLatest ? [workspaceId, projectId] : [workspaceId, projectId, baseId, headId]
      if (!ids.every(value => UUID_RE.test(value))) {
        return reply.code(400).send({
          success: false,
          message: 'workspaceId, projectId, base and head must be scan UUIDs (?base=<scanId>&head=<scanId>).'
        })
      }
      const membership = reader.kind === 'token' ? { role: reader.role } : await loadWorkspaceMembership(database, workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      // Same Pro/Team gate as GET .../scans/:scanId/diff.
      const diffFeature = await checkFeature(database.query, workspaceId, 'archDiff')
      if (!diffFeature.ok) return reply.code(403).send(diffFeature.error)

      const project = await database.query(
        `SELECT p.access_restricted,
                EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $3) AS is_listed
         FROM projects p WHERE p.workspace_id = $1 AND p.id = $2`,
        [workspaceId, projectId, userId]
      )
      const projectRow = project.rows[0]
      if (!projectRow || !hasProjectAccess(membership.role, projectRow.access_restricted, projectRow.is_listed)) {
        return reply.code(404).send({ success: false, message: 'Project not found.' })
      }

      if (useLatest) {
        const latest = await database.query(
          `SELECT id FROM workspace_scans
           WHERE workspace_id = $1 AND project_id = $2 AND status = 'succeeded'
           ORDER BY created_at DESC, id DESC LIMIT 2`,
          [workspaceId, projectId]
        )
        if (latest.rows.length < 2) {
          return reply.code(409).send({
            success: false,
            code: 'INSUFFICIENT_SCANS',
            message: 'At least two succeeded scans are required to compare this project.'
          })
        }
        headId = String(latest.rows[0]!.id)
        baseId = String(latest.rows[1]!.id)
      }

      const scans = await database.query(
        `SELECT id, created_at, graph_json, report_json FROM workspace_scans
         WHERE workspace_id = $1 AND project_id = $2 AND id = ANY($3::text[])
           AND status = 'succeeded' AND graph_json IS NOT NULL`,
        [workspaceId, projectId, [baseId, headId]]
      )
      const base = scans.rows.find(row => row.id === baseId)
      const head = scans.rows.find(row => row.id === headId)
      if (!base || !head || !isGraphLike(base.graph_json) || !isGraphLike(head.graph_json)) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      const metrics = await database.query(SCAN_HEALTH_METRICS_SQL, [workspaceId, projectId, [baseId, headId]])
      const baseScan = driftScan(baseId, base, metrics.rows.find(row => row.id === baseId))
      const headScan = driftScan(headId, head, metrics.rows.find(row => row.id === headId))
      return {
        success: true,
        projectId,
        base: baseScan,
        head: headScan,
        ...compareScanDrift(baseScan, headScan, base, head),
        compare: compareScans(
          { graph: base.graph_json, report: base.report_json ?? null },
          { graph: head.graph_json, report: head.report_json ?? null }
        )
      }
    }
  )

  app.post<{ Params: { workspaceId: string; scanId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/ask',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const body = readRecord(request.body)
      const question = typeof body?.question === 'string' ? body.question.trim() : ''
      if (!body || !('question' in body) || typeof body.question !== 'string' || question.length === 0) {
        return reply.code(400).send({ success: false, message: 'A question is required.' })
      }
      if (question.length > GRAPH_QA_MAX_QUESTION_LENGTH) {
        return reply.code(400).send({
          success: false,
          message: `Question must be ${GRAPH_QA_MAX_QUESTION_LENGTH} characters or fewer.`
        })
      }

      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (scan.status === 'queued' || scan.status === 'running') {
        return reply.code(409).send({
          success: false,
          message: 'Graph is not ready yet.',
          status: scan.status
        })
      }
      if (scan.status === 'failed' || scan.graph_json == null || !isGraphLike(scan.graph_json)) {
        return reply.code(404).send({ success: false, message: 'Graph is not available for this scan.' })
      }

      const qa = answerGraphQuestion(scan.graph_json, question)
      return {
        success: true,
        intent: qa.intent,
        answer: qa.answer,
        ...(qa.code ? { code: qa.code } : {}),
        ...(qa.params ? { params: qa.params } : {}),
        citations: qa.citations,
        suggestions: qa.suggestions
      }
    }
  )

  app.get<{ Params: { workspaceId: string; scanId: string }; Querystring: { format?: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/export',
    async (request, reply) => {
      const { workspaceId, scanId } = request.params
      const reader = await resolveScanReader(request.headers.authorization, workspaceId, reply)
      if (!reader) return reply
      const { userId } = reader
      if (!UUID_RE.test(workspaceId) || !UUID_RE.test(scanId)) {
        return reply.code(400).send({ success: false, message: 'workspaceId and scanId must be UUIDs.' })
      }
      const format = request.query.format
      if (format !== 'csv' && format !== 'sarif') {
        return reply.code(400).send({ success: false, message: 'format must be csv or sarif.' })
      }
      const membership = reader.kind === 'token' ? { role: reader.role } : await loadWorkspaceMembership(database, workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      // Available on every plan; same scan scoping and project access as GET .../report.
      const scan = await loadAccessibleScan(database.query, workspaceId, scanId, userId, membership.role)
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (scan.status === 'queued' || scan.status === 'running') {
        return reply.code(409).send({ success: false, message: 'Report is not ready yet.', status: scan.status })
      }
      if (scan.status === 'failed' || scan.report_json == null) {
        return reply.code(404).send({ success: false, message: 'Report is not available for this scan.' })
      }
      void reply.header('x-content-type-options', 'nosniff')
      if (format === 'csv') {
        return reply
          .header('content-type', 'text/csv; charset=utf-8')
          .header('content-disposition', `attachment; filename="atlasmith-findings-${scanId}.csv"`)
          .send(findingsToCsv(scan.report_json))
      }
      return reply
        .header('content-type', 'application/sarif+json; charset=utf-8')
        .header('content-disposition', `attachment; filename="atlasmith-findings-${scanId}.sarif.json"`)
        .send(JSON.stringify(findingsToSarif(scan.report_json), null, 2))
    }
  )

  app.get<{ Params: { workspaceId: string; scanId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/report',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (scan.status === 'queued' || scan.status === 'running') {
        return reply.code(409).send({
          success: false,
          message: 'Report is not ready yet.',
          status: scan.status
        })
      }
      if (scan.status === 'failed' || scan.report_json == null) {
        return reply.code(404).send({ success: false, message: 'Report is not available for this scan.' })
      }

      return { success: true, report: scan.report_json }
    }
  )

  app.get<{ Params: { workspaceId: string; scanId: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/receipt',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }
      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      const receiptFeature = await checkFeature(database.query, request.params.workspaceId, 'receipts')
      if (!receiptFeature.ok) return reply.code(403).send(receiptFeature.error)
      if (scan.status === 'queued' || scan.status === 'running') {
        return reply.code(409).send({
          success: false,
          message: 'Receipt is not ready yet.',
          status: scan.status
        })
      }
      if (scan.status === 'failed' || scan.receipt_json == null) {
        return reply.code(404).send({ success: false, message: 'Receipt is not available for this scan.' })
      }

      return { success: true, receipt: scan.receipt_json }
    }
  )

  app.get<{ Params: { workspaceId: string; scanId: string }; Querystring: { path?: string; paths?: string } }>(
    '/api/workspaces/:workspaceId/scans/:scanId/file-meta',
    async (request, reply) => {
      const userId = await authenticatedUserId(request.headers.authorization, database)
      if (!userId) return unauthenticated(reply)
      const membership = await loadWorkspaceMembership(database, request.params.workspaceId, userId)
      if (!membership) {
        return reply.code(404).send({ success: false, message: 'Workspace not found.' })
      }

      const singlePath = typeof request.query.path === 'string' ? request.query.path.trim() : ''
      const batchRaw = typeof request.query.paths === 'string' ? request.query.paths.trim() : ''
      const requestedPaths =
        batchRaw.length > 0
          ? batchRaw
              .split(',')
              .map(part => part.trim())
              .filter(part => part.length > 0)
          : singlePath.length > 0
            ? [singlePath]
            : []

      if (requestedPaths.length === 0) {
        return reply.code(400).send({
          success: false,
          message: 'Provide path=<repo-relative path> or paths=<comma-separated paths>.'
        })
      }

      const scan = await loadAccessibleScan(
        database.query,
        request.params.workspaceId,
        request.params.scanId,
        userId,
        membership.role
      )
      if (!scan) {
        return reply.code(404).send({ success: false, message: 'Scan not found.' })
      }
      if (scan.status === 'queued' || scan.status === 'running') {
        return reply.code(409).send({
          success: false,
          message: 'File metadata is not ready yet.',
          status: scan.status
        })
      }
      if (scan.status === 'failed') {
        return reply.code(404).send({ success: false, message: 'File metadata is not available for this scan.' })
      }

      const summaries = await loadScanFileMeta(database.query, request.params.scanId, requestedPaths)
      return {
        success: true,
        files: requestedPaths.map(path => ({
          path,
          summary: summaries.get(path) ?? null
        }))
      }
    }
  )
}

async function createUploadScan(
  request: MultipartScanRequest,
  reply: FastifyReply,
  database: WorkspaceDatabase,
  workspaceId: string,
  userId: string,
  role: string,
  limits: ReturnType<typeof limitsFromEnv>,
  worker: { query: WorkspaceDatabase['query'] }
) {
  let source = ''
  let projectIdRaw: unknown
  let uploadBuffer: Buffer | undefined

  for await (const part of request.parts()) {
    if (part.type === 'file') {
      uploadBuffer = await writeUploadBufferFromPart(part, limits)
      continue
    }
    if (part.type === 'field' && part.fieldname === 'source') {
      source = String(part.value)
    }
    if (part.type === 'field' && part.fieldname === 'project_id') {
      projectIdRaw = String(part.value)
    }
  }

  if (source !== 'upload' || !uploadBuffer) {
    return reply.code(400).send({
      success: false,
      message: 'Multipart scans require source=upload and a single archive file field.'
    })
  }

  const projectIdResult = readOptionalProjectId(projectIdRaw)
  if (!projectIdResult.ok) {
    return reply.code(400).send({ success: false, message: projectIdResult.message })
  }

  const id = randomUUID()
  const inserted = await insertScanWithOptionalProject(
    database,
    workspaceId,
    userId,
    role,
    projectIdResult.projectId,
    {},
    async (query, projectId) => {
      const inserted = await query(
        `INSERT INTO workspace_scans (
           id, workspace_id, requested_by, source, upload_payload, project_id, status
         ) VALUES ($1, $2, $3, 'upload', $4, $5, 'queued')
         RETURNING ${SCAN_COLUMNS}`,
        [id, workspaceId, userId, encodeUploadPayload(uploadBuffer!), projectId]
      )
      // The job is recorded in the same transaction as the scan, so a crash cannot lose it.
      await enqueueScanJob(query, id)
      return inserted
    }
  )
  if ('planError' in inserted) return reply.code(403).send(inserted.planError)
  if (inserted.denied) {
    if (inserted.forbidden) {
      return reply.code(403).send({ success: false, code: 'FORBIDDEN', message: 'Project editor access is required to start scans.' })
    }
    return reply.code(404).send(inserted.notFound ? PROJECT_NOT_FOUND : { success: false, message: 'Project not found.' })
  }
  enqueueWorkspaceScan(id, worker)
  return reply.code(202).send({ success: true, scan: serializeScan(inserted.row as never) })
}

async function writeUploadBufferFromPart(
  part: MultipartFile,
  limits: ReturnType<typeof limitsFromEnv>
): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of part.file) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buffer.length
    if (total > limits.maxRepoBytes) {
      throw new Error('Upload exceeds the configured size limit.')
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}
