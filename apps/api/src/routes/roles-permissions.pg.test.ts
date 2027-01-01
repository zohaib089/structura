import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerWorkspaceRoutes } from './workspace-routes.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { registerProjectRulesRoutes } from './project-rules-routes.js'
import { registerBrowserScanRoutes } from './browser-scan-routes.js'

/** Complete roles & permissions integration suite on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

const VALID_GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')

async function createHarness() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const dbName = `roles_perm_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${dbName}`)
  await admin.end()

  const target = new URL(url!)
  target.pathname = `/${dbName}`
  const pool = new pg.Pool({ connectionString: target.toString(), max: 4 })
  const wrap = (run: (text: string, params?: unknown[]) => Promise<pg.QueryResult>): WorkspaceQuery =>
    async (text, params = []) => {
      const result = await run(text, params)
      return { rows: result.rows, rowCount: result.rowCount }
    }
  const query = wrap((text, params) => pool.query(text, params as unknown[]))
  const transaction: WorkspaceDatabase['transaction'] = async operation => {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await operation(wrap((text, params) => client.query(text, params as unknown[])))
      await client.query('COMMIT')
      return result
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }
  const db: WorkspaceDatabase = { query, transaction }
  await applyMigrations(query, transaction)

  const wsId = randomUUID()
  const pRestricted = randomUUID()
  const pOpen = randomUUID()
  const sRestricted = randomUUID()
  const sQueued = randomUUID()

  for (const [id, name] of [
    ['u-owner', 'Owner User'],
    ['u-admin', 'Admin User'],
    ['u-editor', 'Editor Member'],
    ['u-viewer', 'Viewer Member'],
    ['u-outsider', 'Ungranted Member']
  ]) {
    await pool.query(
      `INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, $2, $3, 'Acme', 'x', true)`,
      [id, name, `${id}@example.test`]
    )
    await pool.query(
      `INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`,
      [hash(`tok-${id}`), id]
    )
  }

  // Team plan so RBAC (per-project access updates) and server scans are enabled.
  await pool.query(
    `INSERT INTO workspaces (id, name, created_by, plan) VALUES ($1, 'Atlas Team', 'u-owner', 'team')`,
    [wsId]
  )
  await pool.query(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES
       ($1, 'u-owner', 'owner'),
       ($1, 'u-admin', 'admin'),
       ($1, 'u-editor', 'member'),
       ($1, 'u-viewer', 'member'),
       ($1, 'u-outsider', 'member')`,
    [wsId]
  )
  await pool.query(
    `INSERT INTO projects (id, workspace_id, name, description, created_by, access_restricted) VALUES
       ($1, $3, 'Core API', 'Restricted project', 'u-owner', true),
       ($2, $3, 'Public Docs', 'Unrestricted project', 'u-owner', false)`,
    [pRestricted, pOpen, wsId]
  )
  await pool.query(
    `INSERT INTO workspace_scans (id, workspace_id, requested_by, source, project_id, status, graph_json, source_url) VALUES
       ($1, $3, 'u-owner', 'browser', $4, 'succeeded', $5::jsonb, NULL),
       ($2, $3, 'u-owner', 'git', $4, 'queued', NULL, 'https://github.com/zohaib089/structura.git')`,
    [sRestricted, sQueued, wsId, pRestricted, VALID_GRAPH]
  )

  const app = Fastify({ logger: false })
  registerWorkspaceRoutes(app, db)
  registerWorkspaceScanRoutes(app, db)
  registerProjectRulesRoutes(app, db)
  registerBrowserScanRoutes(app, db)
  await app.ready()

  const call = (
    userId: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    payload?: string | Record<string, unknown>,
    headers?: Record<string, string>
  ) =>
    app.inject({
      method,
      url: path,
      headers: { authorization: `Bearer tok-${userId}`, ...headers },
      ...(payload !== undefined ? { payload } : {})
    })

  return {
    pool,
    wsId,
    pRestricted,
    pOpen,
    sRestricted,
    sQueued,
    call,
    async close() {
      await app.close()
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
      await cleanup.end()
    }
  }
}

suite('per-project roles (viewer/editor) and ownership transfer on real PostgreSQL', async () => {
  const h = await createHarness()
  try {
    const base = `/api/workspaces/${h.wsId}`
    const accessUrl = `${base}/projects/${h.pRestricted}/access`

    // 1. Grant u-editor as editor and u-viewer as viewer via PUT /access; leave u-outsider ungranted.
    const putGrants = await h.call('u-admin', 'PUT', accessUrl, {
      restricted: true,
      grants: [
        { user_id: 'u-editor', role: 'editor' },
        { user_id: 'u-viewer', role: 'viewer' }
      ]
    })
    assert.equal(putGrants.statusCode, 200, putGrants.body)
    assert.equal(putGrants.json().access.restricted, true)
    assert.deepEqual(
      putGrants.json().access.members.map((m: { id: string; project_role: string }) => [m.id, m.project_role]),
      [['u-editor', 'editor'], ['u-viewer', 'viewer']]
    )

    // GET /access reflects persisted roles.
    const getGrants = await h.call('u-owner', 'GET', accessUrl)
    assert.equal(getGrants.statusCode, 200)
    assert.deepEqual(
      getGrants.json().access.members.map((m: { id: string; project_role: string }) => [m.id, m.project_role]),
      [['u-editor', 'editor'], ['u-viewer', 'viewer']]
    )

    // 2. Ungranted member cannot list, read project, read scans, open graph, or rescan restricted project.
    const outsiderProjects = await h.call('u-outsider', 'GET', `${base}/projects`)
    assert.equal(outsiderProjects.statusCode, 200)
    assert.deepEqual(outsiderProjects.json().projects.map((p: { id: string }) => p.id), [h.pOpen])

    assert.equal((await h.call('u-outsider', 'GET', `${base}/projects/${h.pRestricted}`)).statusCode, 404)
    assert.equal((await h.call('u-outsider', 'GET', `${base}/scans/${h.sRestricted}`)).statusCode, 404)
    assert.equal((await h.call('u-outsider', 'GET', `${base}/scans/${h.sRestricted}/graph`)).statusCode, 404)
    const outsiderScans = await h.call('u-outsider', 'GET', `${base}/scans`)
    assert.equal(outsiderScans.statusCode, 200)
    assert.equal(outsiderScans.json().scans.length, 0)

    // 3. Viewer can read project, list it, read scans & graph & rules, but CANNOT rescan, cancel, delete, or edit settings.
    const viewerProjects = await h.call('u-viewer', 'GET', `${base}/projects`)
    assert.equal(viewerProjects.statusCode, 200)
    assert.equal(viewerProjects.json().projects.length, 2)
    assert.equal((await h.call('u-viewer', 'GET', `${base}/projects/${h.pRestricted}`)).statusCode, 200)
    assert.equal((await h.call('u-viewer', 'GET', `${base}/scans/${h.sRestricted}`)).statusCode, 200)
    assert.equal((await h.call('u-viewer', 'GET', `${base}/scans/${h.sRestricted}/graph`)).statusCode, 200)
    assert.equal((await h.call('u-viewer', 'GET', `${base}/projects/${h.pRestricted}/rules`)).statusCode, 200)

    // Viewer rescan (git + browser) -> 403
    const viewerGitScan = await h.call('u-viewer', 'POST', `${base}/scans`, {
      source: 'git',
      url: 'https://github.com/zohaib089/structura.git',
      project_id: h.pRestricted
    })
    assert.equal(viewerGitScan.statusCode, 403, viewerGitScan.body)

    const viewerBrowserScan = await h.call(
      'u-viewer',
      'POST',
      `${base}/scans/browser?project_id=${h.pRestricted}`,
      VALID_GRAPH,
      { 'content-type': 'application/json' }
    )
    assert.equal(viewerBrowserScan.statusCode, 403, viewerBrowserScan.body)

    // Viewer cancel scan -> 403
    const viewerCancel = await h.call('u-viewer', 'POST', `${base}/scans/${h.sQueued}/cancel`)
    assert.equal(viewerCancel.statusCode, 403, viewerCancel.body)

    // Viewer edit rules -> 403
    const viewerRules = await h.call('u-viewer', 'PUT', `${base}/projects/${h.pRestricted}/rules`, {
      rulesYaml: 'architecture:\n  modules:\n    - name: api\n      paths: ["apps/api/**"]\n'
    })
    assert.equal(viewerRules.statusCode, 403, viewerRules.body)

    // Viewer delete project & delete scan & change access -> 403
    assert.equal((await h.call('u-viewer', 'DELETE', `${base}/projects/${h.pRestricted}`)).statusCode, 403)
    assert.equal((await h.call('u-viewer', 'DELETE', `${base}/scans/${h.sRestricted}`)).statusCode, 403)
    assert.equal((await h.call('u-viewer', 'PUT', accessUrl, { restricted: false, grants: [] })).statusCode, 403)

    // 4. Editor CAN rescan (browser + git), cancel scan, and edit project rules; still cannot delete project or change access.
    const editorBrowserScan = await h.call(
      'u-editor',
      'POST',
      `${base}/scans/browser?project_id=${h.pRestricted}`,
      VALID_GRAPH,
      { 'content-type': 'application/json' }
    )
    assert.equal(editorBrowserScan.statusCode, 201, editorBrowserScan.body)

    const editorRules = await h.call('u-editor', 'PUT', `${base}/projects/${h.pRestricted}/rules`, {
      rulesYaml: 'architecture:\n  modules:\n    - name: api\n      paths: ["apps/api/**"]\n'
    })
    assert.equal(editorRules.statusCode, 200, editorRules.body)

    const editorCancel = await h.call('u-editor', 'POST', `${base}/scans/${h.sQueued}/cancel`)
    assert.equal(editorCancel.statusCode, 200, editorCancel.body)

    assert.equal((await h.call('u-editor', 'DELETE', `${base}/projects/${h.pRestricted}`)).statusCode, 403)
    assert.equal((await h.call('u-editor', 'PUT', accessUrl, { restricted: false, grants: [] })).statusCode, 403)

    // 5. Admins and owner see everything regardless of grants.
    for (const u of ['u-owner', 'u-admin']) {
      const list = await h.call(u, 'GET', `${base}/projects`)
      assert.equal(list.statusCode, 200)
      assert.equal(list.json().projects.length, 2)
      assert.equal((await h.call(u, 'GET', `${base}/projects/${h.pRestricted}`)).statusCode, 200)
      assert.equal((await h.call(u, 'GET', `${base}/scans/${h.sRestricted}/graph`)).statusCode, 200)
    }

    // 6. Ownership transfer: owner-only, target must be an existing admin, old owner becomes admin, audit-logged.
    const transferUrl = `${base}/transfer-ownership`
    assert.equal((await h.call('u-admin', 'POST', transferUrl, { memberId: 'u-editor' })).statusCode, 403)
    assert.equal((await h.call('u-editor', 'POST', transferUrl, { memberId: 'u-admin' })).statusCode, 403)

    // Reject transfer to a non-admin member.
    const toMember = await h.call('u-owner', 'POST', transferUrl, { memberId: 'u-editor', stayAsAdmin: true })
    assert.equal(toMember.statusCode, 400)
    assert.equal(toMember.json().message, 'Ownership can only be transferred to an existing admin.')

    // Succeed when transferring to an existing admin; old owner becomes admin.
    const toAdmin = await h.call('u-owner', 'POST', transferUrl, { memberId: 'u-admin', stayAsAdmin: true })
    assert.equal(toAdmin.statusCode, 200, toAdmin.body)
    assert.equal(toAdmin.json().member.id, 'u-admin')
    assert.equal(toAdmin.json().member.role, 'owner')

    const rolesAfter = await h.pool.query(
      `SELECT user_id, role FROM workspace_members WHERE workspace_id = $1 AND user_id IN ('u-owner', 'u-admin') ORDER BY user_id`,
      [h.wsId]
    )
    assert.deepEqual(rolesAfter.rows, [
      { user_id: 'u-admin', role: 'owner' },
      { user_id: 'u-owner', role: 'admin' }
    ])

    const audit = await h.pool.query(
      `SELECT action, actor_user_id, target_id FROM audit_events WHERE workspace_id = $1 AND action IN ('ownership.transferred', 'project.access_changed') ORDER BY created_at`,
      [h.wsId]
    )
    assert.equal(audit.rows.some(r => r.action === 'project.access_changed'), true)
    assert.equal(audit.rows.some(r => r.action === 'ownership.transferred' && r.actor_user_id === 'u-owner' && r.target_id === 'u-admin'), true)
  } finally {
    await h.close()
  }
})
