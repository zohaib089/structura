import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import { registerBrowserScanRoutes } from './browser-scan-routes.js'
import { registerPlanRoutes } from './plan-routes.js'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { registerWorkspaceRoutes } from './workspace-routes.js'
import { monthlyServerScanLimit, PLAN_CONFIG, utcMonth } from '../config/plans.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

const GRAPH = readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')
const WS = 'workspace-1'
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const auth = (token = 'owner-session') => ({ authorization: `Bearer ${token}` })

interface ScanRow extends Record<string, unknown> { id: string; workspace_id: string; source: string }

/** In-memory database that models plans, seats, monthly usage and saved browser scans. */
function createApi(options: { plan?: string; members?: string[]; now?: Date } = {}) {
  const workspaces = new Map([[WS, { plan: options.plan ?? 'free' }]])
  const members = new Map<string, string>([['workspace-1:user-owner', 'owner']])
  for (const userId of options.members ?? []) members.set(`${WS}:${userId}`, 'member')
  const sessions = new Map([
    [hash('owner-session'), 'user-owner'],
    [hash('outsider-session'), 'user-outsider']
  ])
  const scans = new Map<string, ScanRow>()
  const usage = new Map<string, number>()
  const now = options.now ?? new Date()

  const query: WorkspaceQuery = async (text, params = []) => {
    const sql = text.replace(/\s+/g, ' ').trim()
    if (sql.startsWith('SELECT user_id FROM auth_sessions')) {
      const userId = sessions.get(String(params[0]))
      return { rows: userId ? [{ user_id: userId }] : [] }
    }
    if (sql.startsWith('SELECT role FROM workspace_members')) {
      const role = members.get(`${String(params[0])}:${String(params[1])}`)
      return { rows: role ? [{ role }] : [] }
    }
    if (/^SELECT plan FROM workspaces WHERE id = \$1( FOR UPDATE)?$/.test(sql)) {
      const workspace = workspaces.get(String(params[0]))
      return { rows: workspace ? [{ plan: workspace.plan }] : [] }
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS seats FROM workspace_members')) {
      return { rows: [{ seats: [...members.keys()].filter(key => key.startsWith(`${String(params[0])}:`)).length }] }
    }
    if (sql.startsWith('SELECT server_scans FROM workspace_server_scan_usage')) {
      return { rows: [{ server_scans: usage.get(`${String(params[0])}:${String(params[1])}`) ?? 0 }] }
    }
    if (sql.startsWith('INSERT INTO workspace_server_scan_usage')) {
      const key = `${String(params[0])}:${String(params[1])}`
      usage.set(key, (usage.get(key) ?? 0) + 1)
      return { rows: [] }
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS saved FROM workspace_scans')) {
      return { rows: [{ saved: [...scans.values()].filter(s => s.workspace_id === params[0] && s.source === 'browser').length }] }
    }
    if (sql.startsWith('INSERT INTO workspace_scans')) {
      const source = sql.includes("'browser'") ? 'browser' : 'git'
      const row: ScanRow = {
        id: String(params[0]), workspace_id: String(params[1]), requested_by: params[2], source,
        source_url: null, source_branch: null, project_id: null, status: source === 'browser' ? 'succeeded' : 'queued',
        step: null, error_message: null, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', started_at: null, finished_at: null,
        receipt_json: { format: 1 }
      }
      if (source === 'browser') row.project_id = params[3]
      scans.set(row.id, row)
      return { rows: [row] }
    }
    if (sql.includes('FROM workspace_scans s')) {
      const scan = scans.get(String(params[1]))
      return { rows: scan && scan.workspace_id === params[0] ? [{ ...scan, project_access_restricted: null, project_is_listed: false }] : [] }
    }
    if (sql.includes('INSERT INTO workspace_audit_events') || sql.startsWith('INSERT INTO workspace_scan_jobs')) return { rows: [] }
    return { rows: [] }
  }
  const database: WorkspaceDatabase = { query, transaction: operation => operation(query) }
  const app = Fastify({ logger: false })
  void app.register(multipart, { limits: { files: 1 } })
  registerWorkspaceRoutes(app, database)
  registerWorkspaceScanRoutes(app, database)
  registerBrowserScanRoutes(app, database)
  registerPlanRoutes(app, database, () => now)
  const setUsed = (month: string, count: number) => usage.set(`${WS}:${month}`, count)
  const used = (month: string) => usage.get(`${WS}:${month}`) ?? 0
  return { app, scans, usage, setUsed, used, now }
}

const gitScan = (app: ReturnType<typeof Fastify>, token = 'owner-session') => app.inject({
  method: 'POST', url: `/api/workspaces/${WS}/scans`, headers: auth(token),
  payload: { source: 'git', url: 'https://github.com/org/repo' }
})

const uploadScan = (app: ReturnType<typeof Fastify>) => {
  const boundary = 'planboundary'
  const payload = [
    `--${boundary}`, 'Content-Disposition: form-data; name="source"', '', 'upload',
    `--${boundary}`, 'Content-Disposition: form-data; name="file"; filename="repo.zip"', 'Content-Type: application/zip', '', 'PK-not-a-real-zip',
    `--${boundary}--`, ''
  ].join('\r\n')
  return app.inject({
    method: 'POST', url: `/api/workspaces/${WS}/scans`,
    headers: { ...auth(), 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload
  })
}

const saveBrowser = (app: ReturnType<typeof Fastify>) => app.inject({
  method: 'POST', url: `/api/workspaces/${WS}/scans/browser`,
  headers: { ...auth(), 'content-type': 'application/json' }, payload: GRAPH
})

const getPlan = (app: ReturnType<typeof Fastify>, token?: string, workspace = WS) => app.inject({
  method: 'GET', url: `/api/workspaces/${workspace}/plan`, headers: token ? auth(token) : {}
})

test('plan config: tier numbers and flags', () => {
  assert.equal(PLAN_CONFIG.free.savedBrowserScans, 3)
  assert.equal(PLAN_CONFIG.free.serverScans, false)
  assert.equal(monthlyServerScanLimit('pro', 5), 100)
  assert.equal(monthlyServerScanLimit('team', 3), 750)
  assert.equal(monthlyServerScanLimit('free', 3), 0)
  assert.equal(utcMonth(new Date('2026-12-31T23:30:00-05:00')), '2027-01')
})

test('GET plan requires a session and membership', async () => {
  const api = createApi()
  try {
    assert.equal((await getPlan(api.app)).statusCode, 401)
    assert.equal((await getPlan(api.app, 'nope')).statusCode, 401)
    assert.equal((await getPlan(api.app, 'outsider-session')).statusCode, 404)
    assert.equal((await getPlan(api.app, 'owner-session', 'missing')).statusCode, 404)
  } finally {
    await api.app.close()
  }
})

test('GET plan returns plan, limits, usage and features for each tier', async () => {
  const now = new Date('2026-12-16T10:00:00Z')
  for (const plan of ['free', 'pro', 'team'] as const) {
    const api = createApi({ plan, members: ['user-b', 'user-c'], now })
    api.setUsed('2026-12', 7)
    api.setUsed('2026-11', 50)
    api.scans.set('b1', { id: 'b1', workspace_id: WS, source: 'browser' })
    api.scans.set('g1', { id: 'g1', workspace_id: WS, source: 'git' })
    try {
      const response = await getPlan(api.app, 'owner-session')
      assert.equal(response.statusCode, 200, response.body)
      const body = response.json()
      const seats = 3
      assert.equal(body.plan, plan)
      assert.equal(body.serverScansThisMonth, 7)
      assert.equal(body.savedBrowserScans, 1)
      assert.deepEqual(body.limits, {
        serverScans: plan !== 'free',
        monthlyServerScans: plan === 'team' ? 750 : plan === 'pro' ? 100 : 0,
        monthlyServerScansPerSeat: plan === 'team' ? 250 : null,
        savedBrowserScans: plan === 'free' ? 3 : null
      })
      assert.deepEqual(body.usage, { month: '2026-12', serverScans: 7, savedBrowserScans: 1, seats })
      assert.deepEqual(body.features, plan === 'team'
        ? { rbac: true, auditLog: true, prChecks: true, receipts: true }
        : { rbac: false, auditLog: false, prChecks: false, receipts: false })
    } finally {
      await api.app.close()
    }
  }
})

test('free: server-side git and upload scans need an upgrade', async () => {
  const api = createApi({ plan: 'free' })
  try {
    for (const response of [await gitScan(api.app), await uploadScan(api.app)]) {
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().code, 'PLAN_UPGRADE_REQUIRED')
      assert.equal(response.json().success, false)
      assert.equal(response.json().plan, 'free')
    }
    assert.equal(api.scans.size, 0)
    assert.equal(api.usage.size, 0)
  } finally {
    await api.app.close()
  }
})

test('free: saved browser scans are capped at 3 per workspace', async () => {
  const api = createApi({ plan: 'free' })
  try {
    for (let i = 0; i < 3; i++) assert.equal((await saveBrowser(api.app)).statusCode, 201)
    const fourth = await saveBrowser(api.app)
    assert.equal(fourth.statusCode, 403, fourth.body)
    assert.deepEqual(
      { code: fourth.json().code, plan: fourth.json().plan, limit: fourth.json().limit, used: fourth.json().used },
      { code: 'PLAN_LIMIT_REACHED', plan: 'free', limit: 3, used: 3 }
    )
    assert.equal(api.scans.size, 3)
  } finally {
    await api.app.close()
  }
})

test('pro and team: saved browser scans are unlimited', async () => {
  for (const plan of ['pro', 'team']) {
    const api = createApi({ plan })
    try {
      for (let i = 0; i < 5; i++) assert.equal((await saveBrowser(api.app)).statusCode, 201)
    } finally {
      await api.app.close()
    }
  }
})

test('pro: server scans are capped at 100 per UTC month and reset next month', async () => {
  const now = new Date()
  const api = createApi({ plan: 'pro', now })
  const month = utcMonth(now)
  try {
    api.setUsed(month, 99)
    assert.equal((await gitScan(api.app)).statusCode, 202)
    assert.equal(api.used(month), 100)
    for (const response of [await gitScan(api.app), await uploadScan(api.app)]) {
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().code, 'PLAN_LIMIT_REACHED')
      assert.equal(response.json().limit, 100)
      assert.equal(response.json().used, 100)
    }
    assert.equal(api.used(month), 100)
    // A previous month's usage does not count against this month.
    const next = createApi({ plan: 'pro' })
    try {
      next.setUsed('2000-01', 100)
      assert.equal((await gitScan(next.app)).statusCode, 202)
      assert.equal(next.used(month), 1)
    } finally {
      await next.app.close()
    }
  } finally {
    await api.app.close()
  }
})

test('team: server scans are pooled at 250 per member seat per month', async () => {
  const month = utcMonth()
  const api = createApi({ plan: 'team', members: ['user-b', 'user-c'] })
  try {
    api.setUsed(month, 749)
    assert.equal((await gitScan(api.app)).statusCode, 202)
    const over = await gitScan(api.app)
    assert.equal(over.statusCode, 403, over.body)
    assert.equal(over.json().code, 'PLAN_LIMIT_REACHED')
    assert.equal(over.json().limit, 750)
    assert.equal(over.json().used, 750)
  } finally {
    await api.app.close()
  }
  const single = createApi({ plan: 'team' })
  try {
    single.setUsed(month, 250)
    const over = await gitScan(single.app)
    assert.equal(over.statusCode, 403)
    assert.equal(over.json().limit, 250)
  } finally {
    await single.app.close()
  }
})

test('team-only features: audit log, project access, role changes and receipts', async () => {
  for (const plan of ['free', 'pro', 'team']) {
    const api = createApi({ plan })
    api.scans.set('scan-1', { id: 'scan-1', workspace_id: WS, source: 'git', status: 'succeeded', project_id: null, receipt_json: { format: 1 } })
    const calls = {
      auditLog: () => api.app.inject({ method: 'GET', url: `/api/workspaces/${WS}/audit`, headers: auth() }),
      rbac: () => api.app.inject({
        method: 'PUT', url: `/api/workspaces/${WS}/projects/project-1/access`, headers: auth(),
        payload: { restricted: true, member_ids: [] }
      }),
      role: () => api.app.inject({
        method: 'PATCH', url: `/api/workspaces/${WS}/members/member-1`, headers: auth(), payload: { role: 'admin' }
      }),
      receipts: () => api.app.inject({ method: 'GET', url: `/api/workspaces/${WS}/scans/scan-1/receipt`, headers: auth() })
    }
    try {
      for (const [name, call] of Object.entries(calls)) {
        const response = await call()
        if (plan === 'team') {
          assert.notEqual(response.json().code, 'PLAN_UPGRADE_REQUIRED', `${plan} ${name}: ${response.body}`)
        } else {
          assert.equal(response.statusCode, 403, `${plan} ${name}: ${response.body}`)
          assert.equal(response.json().code, 'PLAN_UPGRADE_REQUIRED', `${plan} ${name}`)
          assert.equal(response.json().feature, name === 'role' ? 'rbac' : name)
        }
      }
    } finally {
      await api.app.close()
    }
  }
})
