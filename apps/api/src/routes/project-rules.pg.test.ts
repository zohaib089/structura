import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import pg from 'pg'
import { applyMigrations } from '../db/migrations.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'
import { registerProjectRulesRoutes } from './project-rules-routes.js'
import { registerWorkspaceRulesRoutes } from './workspace-rules-routes.js'
import { registerApiTokenRoutes } from './api-token-routes.js'

/** Atlasmith project-level architecture rules overrides, on real PostgreSQL. */
const url = process.env.PG_SCAN_QUEUE_TEST_URL
const suite = url ? test : test.skip
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const W1: string = randomUUID(), W2: string = randomUUID(), P1: string = randomUUID(), PR: string = randomUUID(), P2: string = randomUUID()

async function seeded() {
  const admin = new pg.Client({ connectionString: url })
  await admin.connect()
  const name = `project_rules_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const target = new URL(url!)
  target.pathname = `/${name}`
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
  for (const id of ['u1', 'u2', 'u3', 'u4']) {
    await pool.query(`INSERT INTO users (id, full_name, email, company, password, verified) VALUES ($1, $1, $2, 'C', 'x', true)`, [id, `${id}@example.test`])
    await pool.query(`INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, NOW() + INTERVAL '1 day')`, [hash(`s-${id}`), id])
  }
  await pool.query(`INSERT INTO workspaces (id, name, created_by) VALUES ($1, 'W1', 'u1'), ($2, 'W2', 'u4')`, [W1, W2])
  await pool.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, 'u1', 'owner'), ($1, 'u2', 'admin'), ($1, 'u3', 'member'), ($2, 'u4', 'owner')`, [W1, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by) VALUES ($1, $2, 'P1', 'u1'), ($3, $4, 'P2', 'u4')`, [P1, W1, P2, W2])
  await pool.query(`INSERT INTO projects (id, workspace_id, name, created_by, access_restricted) VALUES ($1, $2, 'Hidden', 'u1', true)`, [PR, W1])
  const app = Fastify({ logger: false })
  registerProjectRulesRoutes(app, db)
  registerWorkspaceRulesRoutes(app, db)
  registerApiTokenRoutes(app, db)
  const auth = (value: string | null) => (value ? { authorization: `Bearer ${value}` } : {})
  return {
    pool,
    app,
    call: (user: string | null, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
      app.inject({ method, url, headers: auth(user && `s-${user}`), ...(payload !== undefined ? { payload: payload as object } : {}) }),
    close: async () => {
      await app.close()
      await pool.end()
      const cleanup = new pg.Client({ connectionString: url })
      await cleanup.connect()
      await cleanup.query(`DROP DATABASE IF EXISTS ${name}`)
      await cleanup.end()
    }
  }
}

const WS_RULES = 'layers:\n  - name: web\n    paths:\n      - apps/web/**\n'
const PROJECT_RULES = 'architecture:\n  modules:\n    - name: api\n      paths: ["apps/api/**"]\n'

suite('project rules: resolution, CRUD, RBAC, validation, audit and cascade', async () => {
  const h = await seeded()
  try {
    const path = (project = P1, ws = W1) => `/api/workspaces/${ws}/projects/${project}/rules`
    const none = { success: true, source: 'none', rulesYaml: null, updatedAt: null, hasProjectOverride: false }
    assert.deepEqual((await h.call('u3', 'GET', path())).json(), none)

    assert.equal((await h.call(null, 'GET', path())).statusCode, 401)
    assert.equal((await h.call(null, 'PUT', path(), { rulesYaml: PROJECT_RULES })).statusCode, 401)
    const badId = await h.call('u1', 'GET', path('nope'))
    assert.equal(badId.statusCode, 400)
    assert.equal(badId.json().code, 'INVALID_ID')
    assert.equal((await h.call('u1', 'GET', path(P1, 'nope'))).statusCode, 400)
    assert.equal((await h.call('u4', 'GET', path())).statusCode, 404)
    for (const method of ['GET', 'PUT', 'DELETE'] as const) {
      for (const project of [P2, randomUUID()]) {
        const res = await h.call('u1', method, path(project), method === 'PUT' ? { rulesYaml: PROJECT_RULES } : undefined)
        assert.equal(res.statusCode, 404, `${method}: ${res.body}`)
        assert.equal(res.json().code, 'PROJECT_NOT_FOUND')
      }
    }

    await h.pool.query(`INSERT INTO workspace_architecture_rules (workspace_id, rules_yaml, updated_by) VALUES ($1, $2, 'u1')`, [W1, WS_RULES])
    const inherited = (await h.call('u3', 'GET', path())).json()
    assert.deepEqual([inherited.source, inherited.rulesYaml, inherited.hasProjectOverride], ['workspace', WS_RULES, false])
    assert.equal(typeof inherited.updatedAt, 'string')

    for (const res of [await h.call('u3', 'PUT', path(), { rulesYaml: PROJECT_RULES }), await h.call('u3', 'DELETE', path())]) {
      assert.equal(res.statusCode, 403)
      assert.equal(res.json().code, 'FORBIDDEN')
    }
    assert.equal((await h.call('u3', 'GET', path(PR))).statusCode, 404)
    await h.pool.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, 'u3')`, [PR])
    assert.equal((await h.call('u3', 'GET', path(PR))).statusCode, 200)
    assert.equal((await h.call('u1', 'GET', path(PR))).statusCode, 200)

    const saved = await h.call('u1', 'PUT', path(), { rulesYaml: PROJECT_RULES })
    assert.equal(saved.statusCode, 200, saved.body)
    assert.deepEqual([saved.json().source, saved.json().rulesYaml, saved.json().hasProjectOverride], ['project', PROJECT_RULES, true])
    assert.deepEqual((await h.call('u3', 'GET', path())).json(), saved.json())
    const updated = await h.call('u2', 'PUT', path(), { rulesYaml: PROJECT_RULES + '# admin\n' })
    assert.equal(updated.statusCode, 200, updated.body)
    assert.equal((await h.pool.query('SELECT updated_by FROM project_architecture_rules WHERE project_id = $1', [P1])).rows[0].updated_by, 'u2')

    for (const bad of [{}, { rulesYaml: '' }, { rulesYaml: 'architecture: [' }, { rulesYaml: 'foo: bar\n' }, { rulesYaml: 'architecture:\n  modules: []\n' }]) {
      const res = await h.call('u1', 'PUT', path(), bad)
      assert.equal(res.statusCode, 400, JSON.stringify(bad) + res.body)
      assert.equal(res.json().code, 'INVALID_RULES_YAML')
    }
    const big = await h.call('u1', 'PUT', path(), { rulesYaml: `${PROJECT_RULES}# ${'x'.repeat(70 * 1024)}\n` })
    assert.equal(big.statusCode, 413)
    assert.equal(big.json().code, 'RULES_YAML_TOO_LARGE')

    const cleared = await h.call('u2', 'DELETE', path())
    assert.equal(cleared.statusCode, 200, cleared.body)
    assert.deepEqual(cleared.json(), inherited)
    assert.deepEqual((await h.call('u1', 'GET', path())).json(), inherited)
    assert.equal((await h.call('u1', 'DELETE', path())).statusCode, 200)

    const audit = (await h.pool.query(
      `SELECT action, target_type, target_id, details FROM audit_events WHERE workspace_id = $1 AND action LIKE 'project.rules.%' ORDER BY created_at, id`, [W1]
    )).rows
    assert.deepEqual(audit.map(r => r.action), ['project.rules.updated', 'project.rules.updated', 'project.rules.cleared'])
    assert.deepEqual(audit[0].details, { projectId: P1, byteLength: Buffer.byteLength(PROJECT_RULES) })
    assert.deepEqual([audit[0].target_type, audit[0].target_id], ['project', P1])

    assert.equal((await h.call('u1', 'PUT', path(), { rulesYaml: PROJECT_RULES })).statusCode, 200)
    await h.pool.query('DELETE FROM projects WHERE id = $1', [P1])
    assert.equal((await h.pool.query('SELECT 1 FROM project_architecture_rules WHERE project_id = $1', [P1])).rowCount, 0)
  } finally {
    await h.close()
  }
})

suite('workspace and project rules accept scoped API tokens', async () => {
  const h = await seeded()
  try {
    const wsRules = `/api/workspaces/${W1}/rules`
    const projectRules = (project = P1) => `/api/workspaces/${W1}/projects/${project}/rules`
    const tokensUrl = (ws = W1) => `/api/workspaces/${ws}/api-tokens`
    const bearer = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown) =>
      h.app.inject({ method, url: path, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) })
    const create = async (scopes?: string[], ws = W1) => {
      const res = await bearer(ws === W1 ? 's-u2' : 's-u4', 'POST', tokensUrl(ws), { label: 'CI', ...(scopes ? { scopes } : {}) })
      assert.equal(res.statusCode, 201, res.body)
      return res.json().apiToken as { id: string; token: string; scopes: string[] }
    }

    const reader = await create(['rules:read'])
    const writer = await create(['rules:write'])
    const scans = await create(['scans:read', 'scans:write'])
    const defaults = await create()
    const foreign = await create(['rules:read', 'rules:write'], W2)
    assert.deepEqual(reader.scopes, ['rules:read'])
    assert.deepEqual(writer.scopes, ['rules:write'])
    assert.deepEqual(defaults.scopes, ['scans:read'])
    assert.match(reader.token, /^atm_/)
    for (const scopes of [['rules:admin'], ['rules:read', 'unknown'], [], 'rules:read']) {
      const res = await bearer('s-u1', 'POST', tokensUrl(), { label: 'Bad', scopes })
      assert.equal(res.statusCode, 400, res.body)
    }

    // Write scope does not imply read scope, matching scans scopes.
    for (const path of [wsRules, projectRules()]) {
      for (const t of [writer, scans, defaults]) {
        const res = await bearer(t.token, 'GET', path)
        assert.equal(res.statusCode, 403, res.body)
        assert.deepEqual(res.json(), { success: false, message: 'API token is missing the rules:read scope.' })
      }
      for (const t of [reader, scans]) {
        for (const method of ['PUT', 'DELETE'] as const) {
          const res = await bearer(t.token, method, path, method === 'PUT' ? { rulesYaml: WS_RULES } : undefined)
          assert.equal(res.statusCode, 403, res.body)
          assert.deepEqual(res.json(), { success: false, message: 'API token is missing the rules:write scope.' })
        }
      }
      for (const method of ['GET', 'PUT', 'DELETE'] as const) {
        const res = await bearer(foreign.token, method, path, method === 'PUT' ? { rulesYaml: WS_RULES } : undefined)
        assert.equal(res.statusCode, 403, res.body)
        assert.deepEqual(res.json(), { success: false, message: 'API token does not belong to this workspace.' })
      }
      const invalid = await bearer(`atm_${'a'.repeat(43)}`, 'GET', path)
      assert.equal(invalid.statusCode, 401)
      assert.deepEqual(invalid.json(), { success: false, message: 'API token is invalid, revoked or expired.' })
    }

    for (const project of [P2, randomUUID()]) {
      for (const method of ['GET', 'PUT', 'DELETE'] as const) {
        const res = await bearer(method === 'GET' ? reader.token : writer.token, method, projectRules(project),
          method === 'PUT' ? { rulesYaml: PROJECT_RULES } : undefined)
        assert.equal(res.statusCode, 404, res.body)
        assert.equal(res.json().code, 'PROJECT_NOT_FOUND')
      }
    }

    for (const path of [wsRules, projectRules()]) {
      for (const rulesYaml of ['', 'architecture: [', 'foo: bar\n']) {
        const res = await bearer(writer.token, 'PUT', path, { rulesYaml })
        assert.equal(res.statusCode, 400, res.body)
        assert.equal(res.json().code, 'INVALID_RULES_YAML')
      }
      const big = await bearer(writer.token, 'PUT', path, { rulesYaml: `${WS_RULES}# ${'x'.repeat(70 * 1024)}\n` })
      assert.equal(big.statusCode, path === wsRules ? 400 : 413, big.body)
      assert.equal(big.json().code, 'RULES_YAML_TOO_LARGE')
    }

    const savedWs = await bearer(writer.token, 'PUT', wsRules, { rulesYaml: WS_RULES })
    assert.equal(savedWs.statusCode, 200, savedWs.body)
    assert.equal(savedWs.json().updatedBy, 'u2')
    const readWs = await bearer(reader.token, 'GET', wsRules)
    assert.equal(readWs.statusCode, 200, readWs.body)
    assert.deepEqual(readWs.json(), savedWs.json())

    const inherited = await bearer(reader.token, 'GET', projectRules())
    assert.deepEqual([inherited.json().source, inherited.json().rulesYaml], ['workspace', WS_RULES])
    const savedProject = await bearer(writer.token, 'PUT', projectRules(), { rulesYaml: PROJECT_RULES })
    assert.equal(savedProject.statusCode, 200, savedProject.body)
    const readProject = await bearer(reader.token, 'GET', projectRules())
    assert.equal(readProject.statusCode, 200, readProject.body)
    assert.deepEqual(readProject.json(), savedProject.json())
    assert.equal(readProject.json().source, 'project')
    assert.equal((await h.pool.query('SELECT updated_by FROM project_architecture_rules WHERE project_id = $1', [P1])).rows[0].updated_by, 'u2')

    // Workspace tokens can access restricted projects in their own workspace.
    assert.equal((await bearer(reader.token, 'GET', projectRules(PR))).statusCode, 200)

    const clearedProject = await bearer(writer.token, 'DELETE', projectRules())
    assert.equal(clearedProject.statusCode, 200, clearedProject.body)
    assert.deepEqual([clearedProject.json().source, clearedProject.json().hasProjectOverride], ['workspace', false])
    const clearedWs = await bearer(writer.token, 'DELETE', wsRules)
    assert.equal(clearedWs.statusCode, 200, clearedWs.body)
    assert.deepEqual(clearedWs.json(), { success: true })
    assert.equal((await bearer(reader.token, 'GET', projectRules())).json().source, 'none')

    const audit = async () => (await h.pool.query(
      `SELECT action, actor_user_id, details FROM audit_events
       WHERE workspace_id = $1 AND action IN ('rules.updated', 'rules.cleared', 'project.rules.updated', 'project.rules.cleared')
       ORDER BY created_at, id`, [W1]
    )).rows
    const events = await audit()
    assert.deepEqual(events, [
      { action: 'rules.updated', actor_user_id: 'u2', details: { byteLength: Buffer.byteLength(WS_RULES), apiTokenId: writer.id } },
      { action: 'project.rules.updated', actor_user_id: 'u2', details: { projectId: P1, byteLength: Buffer.byteLength(PROJECT_RULES), apiTokenId: writer.id } },
      { action: 'project.rules.cleared', actor_user_id: 'u2', details: { projectId: P1, apiTokenId: writer.id } },
      { action: 'rules.cleared', actor_user_id: 'u2', details: { apiTokenId: writer.id } }
    ])
    const allAudit = JSON.stringify((await h.pool.query('SELECT * FROM audit_events')).rows)
    for (const t of [reader, writer, scans, defaults, foreign]) assert.ok(!allAudit.includes(t.token))

    // A deleted creator leaves the token usable, with a null actor.
    await h.pool.query('DELETE FROM users WHERE id = $1', ['u2'])
    for (const path of [wsRules, projectRules()]) {
      const res = await bearer(writer.token, 'PUT', path, { rulesYaml: PROJECT_RULES })
      assert.equal(res.statusCode, 200, res.body)
    }
    assert.equal((await h.pool.query('SELECT updated_by FROM workspace_architecture_rules WHERE workspace_id = $1', [W1])).rows[0].updated_by, null)
    assert.equal((await h.pool.query('SELECT updated_by FROM project_architecture_rules WHERE project_id = $1', [P1])).rows[0].updated_by, null)
    assert.equal((await audit()).filter(e => e.actor_user_id === null).length, 6)

    for (const t of [reader, writer]) {
      assert.equal((await bearer('s-u1', 'DELETE', `${tokensUrl()}/${t.id}`)).statusCode, 200)
      for (const path of [wsRules, projectRules()]) {
        for (const method of ['GET', 'PUT', 'DELETE'] as const) {
          const res = await bearer(t.token, method, path, method === 'PUT' ? { rulesYaml: WS_RULES } : undefined)
          assert.equal(res.statusCode, 401, res.body)
          assert.deepEqual(res.json(), { success: false, message: 'API token is invalid, revoked or expired.' })
        }
      }
    }
  } finally {
    await h.close()
  }
})
