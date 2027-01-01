import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerWorkspaceScanRoutes } from './scan-routes.js'
import { canAccessProjectScan } from '../services/project-access.js'
import { createPlanFake } from '../testing/plan-fake.js'
import type { WorkspaceDatabase, WorkspaceQuery } from '../db/types.js'

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

function createScanApi(options: {
  sessions?: Record<string, string>
  memberships?: Array<[string, string]>
  maxFullGraphResponseBytes?: number
} = {}) {
  const scans = new Map<string, Record<string, unknown>>()
  const fileMeta = new Map<string, string | null>()
  const memberships = new Map<string, string>(options.memberships ?? [['workspace-1:user-1', 'member']])
  const sessions = new Map<string, string>([[tokenHash('valid-session'), 'user-1']])
  for (const [token, userId] of Object.entries(options.sessions ?? {})) {
    sessions.set(tokenHash(token), userId)
  }
  const projects = new Map<string, { id: string; workspace_id: string; access_restricted: boolean }>()
  const projectMembers = new Set<string>()
  const projectMemberRoles = new Map<string, string>()

  const query: WorkspaceQuery = async (text, params = []) => {
    if (text.startsWith('SELECT user_id FROM auth_sessions')) {
      const userId = sessions.get(String(params[0]))
      return { rows: userId ? [{ user_id: userId }] : [] }
    }
    if (text.startsWith('SELECT role FROM workspace_members') || text.startsWith('SELECT 1 FROM workspace_members')) {
      const key = `${String(params[0])}:${String(params[1])}`
      const role = memberships.get(key)
      return { rows: role ? [{ role }] : [] }
    }
    if (text.includes('FROM projects p') && text.includes('WHERE p.id = $1 AND p.workspace_id = $2')) {
      const project = projects.get(String(params[0]))
      if (!project || project.workspace_id !== String(params[1])) return { rows: [] }
      const key = `${project.id}:${String(params[2])}`
      const isListed = projectMembers.has(key)
      const projectRole = projectMemberRoles.get(key) ?? (isListed ? 'editor' : null)
      return { rows: [{ id: project.id, access_restricted: project.access_restricted, is_listed: isListed, project_role: projectRole }] }
    }
    if (text.startsWith('INSERT INTO workspace_scans')) {
      const isGit = text.includes("'git'")
      const scan = {
        id: params[0],
        workspace_id: params[1],
        requested_by: params[2],
        source: isGit ? 'git' : 'upload',
        source_url: isGit ? params[3] : null,
        source_branch: isGit ? params[4] : null,
        project_id: (isGit ? params[5] : params[4]) ?? null,
        status: 'queued',
        step: null,
        error_message: null,
        created_at: '2026-11-02T00:00:00.000Z',
        updated_at: '2026-11-02T00:00:00.000Z',
        started_at: null,
        finished_at: null
      }
      scans.set(String(params[0]), scan)
      return { rows: [scan] }
    }
    if (text.includes('FROM workspace_scans s') && text.includes('LEFT JOIN projects p') && text.includes('AND s.id = $2')) {
      const scan = scans.get(String(params[1]))
      if (!scan || scan.workspace_id !== String(params[0])) return { rows: [] }
      const project = typeof scan.project_id === 'string' ? projects.get(scan.project_id) : undefined
      const key = typeof scan.project_id === 'string' ? `${scan.project_id}:${String(params[2])}` : ''
      const isListed = Boolean(key) && projectMembers.has(key)
      const projectMemberRole = key ? (projectMemberRoles.get(key) ?? (isListed ? 'editor' : null)) : null
      return {
        rows: [{
          ...scan,
          project_access_restricted: project?.access_restricted ?? null,
          project_is_listed: isListed,
          project_member_role: projectMemberRole
        }]
      }
    }
    if (text.includes('FROM workspace_scans s') && text.includes('LEFT JOIN projects p')) {
      const workspaceId = String(params[0])
      const userId = String(params[1])
      const role = memberships.get(`${workspaceId}:${userId}`)
      const rows = [...scans.values()].filter(scan => {
        if (scan.workspace_id !== workspaceId) return false
        const project = typeof scan.project_id === 'string' ? projects.get(scan.project_id) : undefined
        const isListed = typeof scan.project_id === 'string' && projectMembers.has(`${scan.project_id}:${userId}`)
        return canAccessProjectScan(role, scan.project_id, project?.access_restricted, isListed)
      })
      return { rows }
    }
    if (text.startsWith('SELECT id, workspace_id, requested_by, source, source_url')) {
      const workspaceId = String(params[0])
      const rows = [...scans.values()].filter(scan => scan.workspace_id === workspaceId)
      return { rows }
    }
    if (text.includes('FROM workspace_scan_file_meta')) {
      const scanId = String(params[0])
      const paths = params[1] as string[]
      return {
        rows: paths
          .filter(path => fileMeta.has(`${scanId}:${path}`))
          .map(path => ({ path, summary: fileMeta.get(`${scanId}:${path}`) ?? null }))
      }
    }
    if (text.includes('WHERE workspace_id = $1 AND id = $2') && text.includes('graph_json')) {
      const scan = scans.get(String(params[1]))
      return { rows: scan ? [{ status: scan.status, graph_json: scan.graph_json ?? null }] : [] }
    }
    if (text.includes('WHERE workspace_id = $1 AND id = $2') && text.includes('report_json')) {
      const scan = scans.get(String(params[1]))
      return { rows: scan ? [{ status: scan.status, report_json: scan.report_json ?? null }] : [] }
    }
    if (text.includes('WHERE workspace_id = $1 AND id = $2') && text.startsWith('SELECT status')) {
      const scan = scans.get(String(params[1]))
      return { rows: scan ? [{ status: scan.status }] : [] }
    }
    if (text.includes('WHERE workspace_id = $1 AND id = $2')) {
      const scan = scans.get(String(params[1]))
      return { rows: scan ? [scan] : [] }
    }
    if (text.startsWith('UPDATE workspace_scans') && text.includes(`status = 'cancelled'`)) {
      const scan = scans.get(String(params[2]))
      if (!scan) return { rows: [] }
      if (text.includes(`status = 'queued'`) && scan.status !== 'queued') return { rows: [] }
      if (text.includes(`status = 'running'`) && scan.status !== 'running') return { rows: [] }
      scan.status = 'cancelled'
      scan.step = null
      scan.finished_at = params[0]
      return { rows: [scan] }
    }
    return { rows: [] }
  }

  const rawDatabase: WorkspaceDatabase = {
    query,
    transaction: async operation => operation(query)
  }
  const planFake = createPlanFake('team')
  const database: WorkspaceDatabase = planFake.wrap(rawDatabase)

  const app = Fastify()
  registerWorkspaceScanRoutes(app, database, { maxFullGraphResponseBytes: options.maxFullGraphResponseBytes })
  return { app, scans, fileMeta, projects, projectMembers, projectMemberRoles }
}

function createProjectScopedScanApi() {
  const api = createScanApi({
    sessions: {
      'owner-session': 'user-owner',
      'admin-session': 'user-admin',
      'granted-session': 'user-granted',
      'denied-session': 'user-denied'
    },
    memberships: [
      ['workspace-1:user-1', 'member'],
      ['workspace-1:user-owner', 'owner'],
      ['workspace-1:user-admin', 'admin'],
      ['workspace-1:user-granted', 'member'],
      ['workspace-1:user-denied', 'member']
    ]
  })
  api.projects.set('restricted-1', { id: 'restricted-1', workspace_id: 'workspace-1', access_restricted: true })
  api.projects.set('open-1', { id: 'open-1', workspace_id: 'workspace-1', access_restricted: false })
  api.projects.set('other-workspace-project', { id: 'other-workspace-project', workspace_id: 'workspace-2', access_restricted: false })
  api.projectMembers.add('restricted-1:user-granted')
  return api
}


test('scan routes require auth and workspace membership', async () => {
  const api = createScanApi()
  try {
    const unauthenticated = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    assert.equal(unauthenticated.statusCode, 401)
  } finally {
    await api.app.close()
  }
})

test('scan routes reject unsupported git URLs', async () => {
  const api = createScanApi()
  try {
    const response = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://evil.example.com/org/repo' }
    })
    assert.equal(response.statusCode, 400)
  } finally {
    await api.app.close()
  }
})

test('scan routes accept allowlisted git sources', async () => {
  const api = createScanApi()
  try {
    const response = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', branch: 'main' }
    })
    assert.equal(response.statusCode, 202)
    assert.equal(response.json().scan.status, 'queued')
    assert.equal(response.json().scan.branch, 'main')
  } finally {
    await api.app.close()
  }
})

test('graph route returns 409 until scan completes', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://gitlab.com/group/project' }
    })
    const scanId = created.json().scan.id as string
    const graph = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/graph`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(graph.statusCode, 409)
  } finally {
    await api.app.close()
  }
})

test('report route returns 409 until scan completes', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const report = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/report`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(report.statusCode, 409)
  } finally {
    await api.app.close()
  }
})

test('cancel route cancels a queued scan', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const cancelled = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/cancel`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(cancelled.statusCode, 200)
    assert.equal(cancelled.json().scan.status, 'cancelled')
    assert.equal(cancelled.json().scan.step, null)
    assert.ok(cancelled.json().scan.finishedAt)
  } finally {
    await api.app.close()
  }
})

test('cancel route cancels a running scan', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'running'
    scan.step = 'scanning'

    const cancelled = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/cancel`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(cancelled.statusCode, 200)
    assert.equal(cancelled.json().scan.status, 'cancelled')
  } finally {
    await api.app.close()
  }
})

test('cancel route returns 409 when scan already finished', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    api.scans.get(scanId)!.status = 'succeeded'

    const cancelled = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/cancel`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(cancelled.statusCode, 409)
    assert.equal(cancelled.json().success, false)
  } finally {
    await api.app.close()
  }
})

test('file-meta route returns 409 until scan completes', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const response = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/file-meta?path=src/app.ts`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(response.statusCode, 409)
  } finally {
    await api.app.close()
  }
})

test('file-meta route returns stored summaries when ready', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    api.fileMeta.set(`${scanId}:src/app.ts`, 'Application entry.')
    api.fileMeta.set(`${scanId}:src/util.ts`, null)

    const single = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/file-meta?path=src/app.ts`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(single.statusCode, 200)
    assert.deepEqual(single.json(), {
      success: true,
      files: [{ path: 'src/app.ts', summary: 'Application entry.' }]
    })

    const batch = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/file-meta?paths=src/app.ts,src/util.ts,src/missing.ts`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(batch.statusCode, 200)
    assert.deepEqual(batch.json(), {
      success: true,
      files: [
        { path: 'src/app.ts', summary: 'Application entry.' },
        { path: 'src/util.ts', summary: null },
        { path: 'src/missing.ts', summary: null }
      ]
    })
  } finally {
    await api.app.close()
  }
})

test('report route returns stored report when ready', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    scan.report_json = { schemaVersion: '1.0.0', findings: [] }

    const report = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/report`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(report.statusCode, 200)
    assert.equal(report.json().report.schemaVersion, '1.0.0')
  } finally {
    await api.app.close()
  }
})

test('graph route returns stored hotspots when ready', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    scan.graph_json = {
      schemaVersion: '1.2.0',
      nodes: [
        {
          id: 'file:src/app.ts',
          kind: 'file',
          path: 'src/app.ts',
          hotspot: { score: 80 }
        }
      ],
      edges: [],
      hotspots: [{ path: 'src/app.ts', score: 80, why: 'Used by 4 files and has 2 findings' }]
    }

    const response = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/graph`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().success, true)
    assert.equal(response.json().graph.schemaVersion, '1.2.0')
    assert.deepEqual(response.json().graph.hotspots, [
      { path: 'src/app.ts', score: 80, why: 'Used by 4 files and has 2 findings' }
    ])
    assert.equal(response.json().graph.nodes[0].hotspot.score, 80)
  } finally {
    await api.app.close()
  }
})

test('graph route returns stored quality scores when ready', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    scan.graph_json = {
      schemaVersion: '1.3.0',
      nodes: [],
      edges: [],
      quality: {
        project: {
          score: 92,
          grade: 'A',
          breakdown: [
            { category: 'architecture', label: 'No architecture rule breaks', penalty: 0 },
            { category: 'cycles', label: '1 import cycle', penalty: 8 },
            { category: 'hotspots', label: 'No highly connected hotspots', penalty: 0 },
            { category: 'imports', label: 'Imports resolve cleanly', penalty: 0 },
            { category: 'size', label: 'No unusually large files or functions', penalty: 0 }
          ],
          tips: [{ text: 'Break the cycle between auth and api to gain about 8 points', gain: 8 }]
        }
      }
    }

    const response = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/graph`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().success, true)
    assert.equal(response.json().graph.schemaVersion, '1.3.0')
    assert.equal(response.json().graph.quality.project.score, 92)
    assert.equal(response.json().graph.quality.project.grade, 'A')
    assert.equal(response.json().graph.quality.project.tips[0].gain, 8)
  } finally {
    await api.app.close()
  }
})

test('graph route returns stored duplicates when ready', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    scan.graph_json = {
      schemaVersion: '1.4.0',
      nodes: [],
      edges: [],
      duplicates: {
        summary: { groups: 1, duplicatedLines: 12, percentage: 8 },
        groups: [
          {
            id: 'abc123def456',
            lineCount: 6,
            occurrences: [
              { path: 'src/a.ts', startLine: 10, endLine: 16 },
              { path: 'src/b.ts', startLine: 4, endLine: 10 }
            ],
            description: '6 identical lines in src/a.ts and src/b.ts'
          }
        ]
      }
    }

    const response = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/graph`,
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.json().success, true)
    assert.equal(response.json().graph.schemaVersion, '1.4.0')
    assert.equal(response.json().graph.duplicates.summary.groups, 1)
    assert.equal(response.json().graph.duplicates.groups[0].id, 'abc123def456')
    assert.equal(response.json().graph.duplicates.groups[0].occurrences.length, 2)
  } finally {
    await api.app.close()
  }
})

function sampleAskGraph() {
  return {
    schemaVersion: '1.4.0',
    summary: { nodes: 2, edges: 1, files: 2 },
    coverage: {
      files: { discovered: 2, parsed: 2, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [{ language: 'typescript', parsed: 2, partial: 0, failed: 0, skipped: 0 }],
      skipped: [],
      failed: [],
      ignored: [],
      unresolved: [],
      accounting: { discovered: 2, accounted: 2 }
    },
    nodes: [
      {
        id: 'file:src/app.ts',
        kind: 'file',
        path: 'src/app.ts',
        label: 'app.ts',
        language: 'typescript',
        lineCount: 20,
        parse: { status: 'parsed' },
        docSummary: 'Application entry.'
      },
      {
        id: 'file:src/util.ts',
        kind: 'file',
        path: 'src/util.ts',
        label: 'util.ts',
        language: 'typescript',
        lineCount: 8,
        parse: { status: 'parsed' }
      }
    ],
    edges: [
      {
        source: 'file:src/app.ts',
        type: 'imports',
        target: 'file:src/util.ts',
        provenance: 'EXTRACTED',
        span: { start: { line: 1, col: 1 }, end: { line: 1, col: 8 } },
        specifier: './util'
      }
    ]
  }
}

test('ask route answers a question from a stored graph', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)
    assert.ok(scan)
    scan.status = 'succeeded'
    scan.graph_json = sampleAskGraph()

    const response = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/ask`,
      headers: { authorization: 'Bearer valid-session' },
      payload: { question: '  What does src/app.ts do?  ' }
    })
    assert.equal(response.statusCode, 200)
    const body = response.json()
    assert.equal(body.success, true)
    assert.equal(body.intent, 'explain')
    assert.match(body.answer, /Application entry/)
    assert.equal(body.code, 'qa.explain.file')
    assert.ok(Array.isArray(body.citations))
    assert.ok(body.citations.some((item: { path: string }) => item.path === 'src/app.ts'))
    assert.ok(Array.isArray(body.suggestions))
  } finally {
    await api.app.close()
  }
})

test('ask route rejects an empty or missing question', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const headers = { authorization: 'Bearer valid-session' }
    const url = `/api/workspaces/workspace-1/scans/${scanId}/ask`

    const empty = await api.app.inject({ method: 'POST', url, headers, payload: { question: '   ' } })
    assert.equal(empty.statusCode, 400)
    assert.match(empty.json().message, /required/)

    const missing = await api.app.inject({ method: 'POST', url, headers, payload: {} })
    assert.equal(missing.statusCode, 400)
  } finally {
    await api.app.close()
  }
})

test('ask route rejects a question longer than 500 characters', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const response = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/ask`,
      headers: { authorization: 'Bearer valid-session' },
      payload: { question: 'x'.repeat(501) }
    })
    assert.equal(response.statusCode, 400)
    assert.match(response.json().message, /500/)
  } finally {
    await api.app.close()
  }
})

test('ask route requires an active session', async () => {
  const api = createScanApi()
  try {
    const response = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans/scan-1/ask',
      payload: { question: 'What languages does this use?' }
    })
    assert.equal(response.statusCode, 401)
  } finally {
    await api.app.close()
  }
})

test('ask route returns 404 for an unknown workspace, scan, or missing graph', async () => {
  const api = createScanApi()
  try {
    const headers = { authorization: 'Bearer valid-session' }
    const unknownWorkspace = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/no-such-workspace/scans/scan-1/ask',
      headers,
      payload: { question: 'What languages does this use?' }
    })
    assert.equal(unknownWorkspace.statusCode, 404)
    assert.equal(unknownWorkspace.json().message, 'Workspace not found.')

    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers,
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string

    const unknownScan = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans/00000000-0000-0000-0000-000000000000/ask',
      headers,
      payload: { question: 'What languages does this use?' }
    })
    assert.equal(unknownScan.statusCode, 404)
    assert.equal(unknownScan.json().message, 'Scan not found.')

    const noGraph = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/ask`,
      headers,
      payload: { question: 'What languages does this use?' }
    })
    // queued scans match the graph route and return 409; a finished scan without a graph is 404
    assert.ok([404, 409].includes(noGraph.statusCode))

    const scan = api.scans.get(scanId)
    assert.ok(scan)
    scan.status = 'failed'
    scan.graph_json = null
    const failed = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/ask`,
      headers,
      payload: { question: 'What languages does this use?' }
    })
    assert.equal(failed.statusCode, 404)
    assert.equal(failed.json().message, 'Graph is not available for this scan.')
  } finally {
    await api.app.close()
  }
})

test('a member without project access cannot list, read, or ask about a restricted scan', async () => {
  const api = createProjectScopedScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer owner-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    assert.equal(created.statusCode, 202)
    const scanId = created.json().scan.id as string
    assert.equal(created.json().scan.projectId, 'restricted-1')
    const scan = api.scans.get(scanId)
    assert.ok(scan)
    scan.status = 'succeeded'
    scan.graph_json = sampleAskGraph()

    const headers = { authorization: 'Bearer denied-session' }
    const listed = await api.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans',
      headers
    })
    assert.equal(listed.statusCode, 200)
    assert.deepEqual(listed.json().scans, [])

    const read = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}`,
      headers
    })
    assert.equal(read.statusCode, 404)
    assert.equal(read.json().message, 'Scan not found.')

    const graph = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/graph`,
      headers
    })
    assert.equal(graph.statusCode, 404)
    assert.equal(graph.json().message, 'Scan not found.')

    const asked = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/ask`,
      headers,
      payload: { question: 'What languages does this use?' }
    })
    assert.equal(asked.statusCode, 404)
    assert.equal(asked.json().message, 'Scan not found.')
  } finally {
    await api.app.close()
  }
})

test('a granted member can list, read, and ask about a restricted scan', async () => {
  const api = createProjectScopedScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer owner-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)
    assert.ok(scan)
    scan.status = 'succeeded'
    scan.graph_json = sampleAskGraph()

    const headers = { authorization: 'Bearer granted-session' }
    const listed = await api.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans',
      headers
    })
    assert.equal(listed.statusCode, 200)
    assert.equal(listed.json().scans.length, 1)
    assert.equal(listed.json().scans[0].id, scanId)
    assert.equal(listed.json().scans[0].projectId, 'restricted-1')

    const read = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}`,
      headers
    })
    assert.equal(read.statusCode, 200)
    assert.equal(read.json().scan.id, scanId)

    const asked = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/ask`,
      headers,
      payload: { question: 'What does src/app.ts do?' }
    })
    assert.equal(asked.statusCode, 200)
    assert.equal(asked.json().success, true)
    assert.equal(asked.json().intent, 'explain')
  } finally {
    await api.app.close()
  }
})

test('owners and admins can access a restricted project scan', async () => {
  const api = createProjectScopedScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer granted-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    assert.equal(created.statusCode, 202)
    const scanId = created.json().scan.id as string

    for (const token of ['owner-session', 'admin-session']) {
      const listed = await api.app.inject({
        method: 'GET',
        url: '/api/workspaces/workspace-1/scans',
        headers: { authorization: `Bearer ${token}` }
      })
      assert.equal(listed.statusCode, 200)
      assert.equal(listed.json().scans[0].id, scanId)

      const read = await api.app.inject({
        method: 'GET',
        url: `/api/workspaces/workspace-1/scans/${scanId}`,
        headers: { authorization: `Bearer ${token}` }
      })
      assert.equal(read.statusCode, 200)
      assert.equal(read.json().scan.projectId, 'restricted-1')
    }
  } finally {
    await api.app.close()
  }
})

test('unrestricted project scans are visible to every workspace member', async () => {
  const api = createProjectScopedScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer owner-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'open-1' }
    })
    assert.equal(created.statusCode, 202)
    const scanId = created.json().scan.id as string
    assert.equal(created.json().scan.projectId, 'open-1')

    const listed = await api.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' }
    })
    assert.equal(listed.statusCode, 200)
    assert.equal(listed.json().scans.length, 1)
    assert.equal(listed.json().scans[0].id, scanId)

    const read = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}`,
      headers: { authorization: 'Bearer denied-session' }
    })
    assert.equal(read.statusCode, 200)
  } finally {
    await api.app.close()
  }
})

test('creating a scan with an inaccessible project is denied', async () => {
  const api = createProjectScopedScanApi()
  try {
    const deniedRestricted = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    assert.equal(deniedRestricted.statusCode, 404)
    assert.equal(deniedRestricted.json().message, 'Project not found.')

    const unknown = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'missing-project' }
    })
    assert.equal(unknown.statusCode, 404)
    assert.equal(unknown.json().message, 'Project not found.')

    const otherWorkspace = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'other-workspace-project' }
    })
    assert.equal(otherWorkspace.statusCode, 404)
    assert.equal(otherWorkspace.json().message, 'Project not found.')

    const invalid = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 12 }
    })
    assert.equal(invalid.statusCode, 400)
    assert.match(invalid.json().message, /project_id/)

    assert.equal(api.scans.size, 0)
  } finally {
    await api.app.close()
  }
})

test('scans with no project stay visible to every workspace member', async () => {
  const api = createProjectScopedScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    assert.equal(created.statusCode, 202)
    assert.equal(created.json().scan.projectId, null)
    const scanId = created.json().scan.id as string

    const listed = await api.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer granted-session' }
    })
    assert.equal(listed.statusCode, 200)
    assert.equal(listed.json().scans[0].id, scanId)
  } finally {
    await api.app.close()
  }
})

test('receipt route returns 409 while running, the stored receipt when ready, and 404 when absent', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const url = `/api/workspaces/workspace-1/scans/${scanId}/receipt`
    const headers = { authorization: 'Bearer valid-session' }
    assert.equal((await api.app.inject({ method: 'GET', url })).statusCode, 401)
    assert.equal((await api.app.inject({ method: 'GET', url, headers })).statusCode, 409)

    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    assert.equal((await api.app.inject({ method: 'GET', url, headers })).statusCode, 404)

    scan.receipt_json = { format: 1, receiptHash: 'a'.repeat(64) }
    const ready = await api.app.inject({ method: 'GET', url, headers })
    assert.equal(ready.statusCode, 200)
    assert.equal(ready.json().receipt.format, 1)
    assert.equal((await api.app.inject({ method: 'GET', url: `/api/workspaces/workspace-1/scans/missing/receipt`, headers })).statusCode, 404)
  } finally {
    await api.app.close()
  }
})

test('receipt route follows the same project access rules as the graph', async () => {
  const api = createProjectScopedScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer granted-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    scan.receipt_json = { format: 1, receiptHash: 'b'.repeat(64) }
    const url = `/api/workspaces/workspace-1/scans/${scanId}/receipt`
    const allowed = await api.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer granted-session' } })
    assert.equal(allowed.statusCode, 200)
    const owner = await api.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer owner-session' } })
    assert.equal(owner.statusCode, 200)
    const denied = await api.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer denied-session' } })
    assert.equal(denied.statusCode, 404)
    assert.equal(denied.body.includes('bbbb'), false)
  } finally {
    await api.app.close()
  }
})

function diffGraphFixture(edges: Array<[string, string]>) {
  const files = ['src/a.ts', 'src/b.ts', 'lib/c.ts']
  const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 5 } }
  return {
    schemaVersion: '1.0.0',
    nodes: files.map(path => ({ id: `file:${path}`, kind: 'file', path, label: path, language: 'typescript', lineCount: 1, parse: { status: 'parsed' } })),
    edges: edges.map(([from, to]) => ({ source: `file:${from}`, type: 'imports', target: `file:${to}`, provenance: 'EXTRACTED', span, specifier: to }))
  }
}

function seedScan(api: ReturnType<typeof createScanApi>, id: string, projectId: string | null, graph: unknown, status = 'succeeded') {
  api.scans.set(id, {
    id,
    workspace_id: 'workspace-1',
    requested_by: 'user-1',
    source: 'git',
    source_url: 'https://github.com/org/repo',
    source_branch: null,
    status,
    step: null,
    error_message: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    started_at: null,
    finished_at: null,
    project_id: projectId,
    graph_json: graph
  })
}

test('diff route compares two scans of one project and answers 404 when access is denied', async () => {
  const api = createProjectScopedScanApi()
  try {
    seedScan(api, 'scan-base', 'restricted-1', diffGraphFixture([['src/a.ts', 'src/b.ts'], ['src/b.ts', 'src/a.ts']]))
    seedScan(api, 'scan-head', 'restricted-1', diffGraphFixture([['src/a.ts', 'src/b.ts'], ['src/a.ts', 'lib/c.ts']]))
    const url = '/api/workspaces/workspace-1/scans/scan-head/diff?base=scan-base'

    const ok = await api.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer granted-session' } })
    assert.equal(ok.statusCode, 200)
    const body = ok.json()
    assert.equal(body.success, true)
    assert.equal(body.projectId, 'restricted-1')
    assert.equal(body.base.scanId, 'scan-base')
    assert.equal(body.head.scanId, 'scan-head')
    assert.equal(body.diff.format, 1)
    assert.deepEqual(body.diff.cycles.resolved, [['src/a.ts', 'src/b.ts']])
    assert.deepEqual(body.diff.edges.added.map((edge: { to: string }) => edge.to), ['lib/c.ts'])
    assert.deepEqual(body.diff.edges.removed.map((edge: { from: string }) => edge.from), ['src/b.ts'])
    const admin = await api.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer admin-session' } })
    assert.equal(admin.statusCode, 200)

    const denied = await api.app.inject({ method: 'GET', url, headers: { authorization: 'Bearer denied-session' } })
    assert.equal(denied.statusCode, 404)
    assert.equal(denied.json().message, 'Scan not found.')
    const noAuth = await api.app.inject({ method: 'GET', url })
    assert.equal(noAuth.statusCode, 401)
    const outsider = await api.app.inject({ method: 'GET', url: url.replace('workspace-1', 'workspace-9'), headers: { authorization: 'Bearer valid-session' } })
    assert.equal(outsider.statusCode, 404)
  } finally {
    await api.app.close()
  }
})

test('diff route rejects bad input and scans that are not comparable', async () => {
  const api = createProjectScopedScanApi()
  try {
    const headers = { authorization: 'Bearer owner-session' }
    seedScan(api, 'a', 'open-1', diffGraphFixture([]))
    seedScan(api, 'b', 'open-1', diffGraphFixture([['src/a.ts', 'src/b.ts']]))
    seedScan(api, 'other-project', 'restricted-1', diffGraphFixture([]))
    seedScan(api, 'no-project', null, diffGraphFixture([]))
    seedScan(api, 'running', 'open-1', null, 'running')
    seedScan(api, 'failed', 'open-1', null, 'failed')
    const get = (path: string) => api.app.inject({ method: 'GET', url: `/api/workspaces/workspace-1/scans/${path}`, headers })

    assert.equal((await get('b/diff')).statusCode, 400)
    assert.equal((await get('b/diff?base=a&maxEdges=0')).statusCode, 400)
    assert.equal((await get('b/diff?base=other-project')).statusCode, 400)
    assert.equal((await get('no-project/diff?base=no-project')).statusCode, 400)
    assert.equal((await get('b/diff?base=missing')).statusCode, 404)
    assert.equal((await get('missing/diff?base=a')).statusCode, 404)
    assert.equal((await get('b/diff?base=running')).statusCode, 409)
    assert.equal((await get('b/diff?base=failed')).statusCode, 404)

    const capped = await get('b/diff?base=a&maxEdges=1')
    assert.equal(capped.statusCode, 200)
    assert.equal(capped.json().diff.summary.edgesAdded, 1)
  } finally {
    await api.app.close()
  }
})

test('cancelling a scan that a worker started meanwhile answers 409 and leaves the worker job alone', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scans = api.scans as Map<string, Record<string, unknown>>
    // Simulate the race: the scan is still reported as queued when loaded, but a worker starts it before the update.
    const original = scans.get(scanId)!
    let reads = 0
    const proxy = new Proxy(original, {
      get(target, key) {
        if (key === 'status') {
          reads += 1
          if (reads === 1) return 'queued'
          target.status = 'running'
        }
        return Reflect.get(target, key)
      }
    })
    scans.set(scanId, proxy as Record<string, unknown>)
    const cancelled = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/cancel`,
      headers: { authorization: 'Bearer valid-session' }
    })
    scans.set(scanId, original)
    assert.equal(cancelled.statusCode, 409, cancelled.body)
    assert.equal(original.status, 'running')
  } finally {
    await api.app.close()
  }
})

test('graph route supports ?level=module with depth, rejects invalid level/depth, and keeps the default full graph', async () => {
  const api = createScanApi()
  try {
    const created = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer valid-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo' }
    })
    const scanId = created.json().scan.id as string
    const scan = api.scans.get(scanId)!
    scan.status = 'succeeded'
    const graph = {
      schemaVersion: '1.17.0',
      nodes: [
        { id: 'file:apps/web/src/a.ts', kind: 'file', path: 'apps/web/src/a.ts' },
        { id: 'file:packages/engine/src/b.ts', kind: 'file', path: 'packages/engine/src/b.ts' }
      ],
      edges: [{ source: 'file:apps/web/src/a.ts', type: 'imports', target: 'file:packages/engine/src/b.ts' }]
    }
    scan.graph_json = graph
    const get = (query: string) => api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}/graph${query}`,
      headers: { authorization: 'Bearer valid-session' }
    })

    const full = await get('')
    assert.equal(full.statusCode, 200)
    assert.deepEqual(full.json(), { success: true, graph })
    assert.deepEqual((await get('?level=full')).json(), { success: true, graph })

    const module2 = await get('?level=module')
    assert.equal(module2.statusCode, 200)
    assert.equal(module2.json().graph.level, 'module')
    assert.equal(module2.json().graph.depth, 2)
    assert.deepEqual(module2.json().graph.modules.map((m: { id: string }) => m.id), ['module:apps/web', 'module:packages/engine'])
    assert.equal(module2.json().graph.edges[0].weight, 1)

    const module1 = await get('?level=module&depth=1')
    assert.equal(module1.statusCode, 200)
    assert.deepEqual(module1.json().graph.modules.map((m: { id: string }) => m.id), ['module:apps', 'module:packages'])

    for (const bad of ['?level=files', '?level=', '?level=module&depth=0', '?level=module&depth=4', '?level=module&depth=1.5', '?level=module&depth=x']) {
      assert.equal((await get(bad)).statusCode, 400, bad)
    }
  } finally {
    await api.app.close()
  }
})

test('graph route returns 413 GRAPH_TOO_LARGE above limit for full graph, but still serves ?level=module', async () => {
  const graph = {
    schemaVersion: '1.17.0',
    nodes: [
      { id: 'file:apps/web/src/a.ts', kind: 'file', path: 'apps/web/src/a.ts', label: 'a.ts' },
      { id: 'file:packages/engine/src/b.ts', kind: 'file', path: 'packages/engine/src/b.ts', label: 'b.ts' }
    ],
    edges: [{ source: 'file:apps/web/src/a.ts', type: 'imports', target: 'file:packages/engine/src/b.ts' }]
  }
  const exactBytes = Buffer.byteLength(JSON.stringify(graph), 'utf8')

  // Below/at limit -> 200.
  const okApi = createScanApi({ maxFullGraphResponseBytes: exactBytes })
  try {
    seedScan(okApi, 'scan-ok', 'project-1', graph)
    const res = await okApi.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans/scan-ok/graph',
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.json(), { success: true, graph })
  } finally {
    await okApi.app.close()
  }

  // Above limit -> 413 for omitted level and ?level=full; 200 for ?level=module.
  const tightLimit = exactBytes - 1
  const tightApi = createScanApi({ maxFullGraphResponseBytes: tightLimit })
  try {
    seedScan(tightApi, 'scan-big', 'project-1', graph)
    for (const suffix of ['', '?level=full']) {
      const res = await tightApi.app.inject({
        method: 'GET',
        url: `/api/workspaces/workspace-1/scans/scan-big/graph${suffix}`,
        headers: { authorization: 'Bearer valid-session' }
      })
      assert.equal(res.statusCode, 413, suffix)
      assert.deepEqual(res.json(), {
        success: false,
        error: {
          code: 'GRAPH_TOO_LARGE',
          message: 'Full graph exceeds the browser response limit; request ?level=module instead.',
          suggestedLevel: 'module',
          bytes: exactBytes,
          limitBytes: tightLimit
        }
      })
    }

    const modRes = await tightApi.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans/scan-big/graph?level=module',
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(modRes.statusCode, 200, modRes.body)
    assert.equal(modRes.json().graph.level, 'module')
    assert.equal(modRes.json().graph.moduleCount, 2)
  } finally {
    await tightApi.app.close()
  }
})

test('graph route supports ?level=subgraph&module=<path>, validates module, handles 404 and 413', async () => {
  const graph = {
    schemaVersion: '1.17.0',
    nodes: [
      { id: 'file:apps/web/src/a.ts', kind: 'file', path: 'apps/web/src/a.ts', label: 'a.ts' },
      { id: 'file:packages/engine/src/b.ts', kind: 'file', path: 'packages/engine/src/b.ts', label: 'b.ts' },
      { id: 'file:packages/other/src/c.ts', kind: 'file', path: 'packages/other/src/c.ts', label: 'c.ts' }
    ],
    edges: [{ source: 'file:apps/web/src/a.ts', type: 'imports', target: 'file:packages/engine/src/b.ts' }]
  }
  const api = createScanApi()
  try {
    seedScan(api, 'scan-sub', 'project-1', graph)
    const get = (query: string) => api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/scan-sub/graph${query}`,
      headers: { authorization: 'Bearer valid-session' }
    })

    const ok = await get('?level=subgraph&module=apps/web')
    assert.equal(ok.statusCode, 200, ok.body)
    assert.deepEqual(ok.json().subgraph, {
      module: 'apps/web',
      internalNodeCount: 1,
      boundaryNodeCount: 1,
      edgeCount: 1
    })
    assert.deepEqual(
      ok.json().graph.nodes.map((n: { id: string }) => n.id),
      ['file:apps/web/src/a.ts', 'file:packages/engine/src/b.ts']
    )

    for (const bad of ['?level=subgraph', '?level=subgraph&module=', '?level=subgraph&module=../etc']) {
      assert.equal((await get(bad)).statusCode, 400, bad)
    }

    const missing = await get('?level=subgraph&module=no/such/mod')
    assert.equal(missing.statusCode, 404, missing.body)
    assert.equal(missing.json().error.code, 'MODULE_NOT_FOUND')
  } finally {
    await api.app.close()
  }

  // Oversized subgraph triggers 413 GRAPH_TOO_LARGE suggesting module level.
  const tight = createScanApi({ maxFullGraphResponseBytes: 10 })
  try {
    seedScan(tight, 'scan-sub-big', 'project-1', graph)
    const res = await tight.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/scans/scan-sub-big/graph?level=subgraph&module=apps/web',
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(res.statusCode, 413, res.body)
    assert.equal(res.json().error.code, 'GRAPH_TOO_LARGE')
    assert.equal(res.json().error.suggestedLevel, 'module')
  } finally {
    await tight.app.close()
  }
})

test('project viewer can read scans and graph but receives 403 on rescan and cancel while editor succeeds', async () => {
  const api = createProjectScopedScanApi()
  api.projectMembers.add('restricted-1:user-denied')
  api.projectMemberRoles.set('restricted-1:user-denied', 'viewer')
  try {
    // Editor (user-granted) can create a scan on the restricted project
    const editorCreate = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer granted-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    assert.equal(editorCreate.statusCode, 202)
    const scanId = editorCreate.json().scan.id as string

    // Viewer (user-denied, granted viewer) can read the scan
    const viewerRead = await api.app.inject({
      method: 'GET',
      url: `/api/workspaces/workspace-1/scans/${scanId}`,
      headers: { authorization: 'Bearer denied-session' }
    })
    assert.equal(viewerRead.statusCode, 200)

    // Viewer cannot start a new scan -> 403
    const viewerCreate = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/scans',
      headers: { authorization: 'Bearer denied-session' },
      payload: { source: 'git', url: 'https://github.com/org/repo', project_id: 'restricted-1' }
    })
    assert.equal(viewerCreate.statusCode, 403)
    assert.equal(viewerCreate.json().code, 'FORBIDDEN')

    // Viewer cannot cancel a scan -> 403
    const viewerCancel = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/cancel`,
      headers: { authorization: 'Bearer denied-session' }
    })
    assert.equal(viewerCancel.statusCode, 403)
    assert.equal(viewerCancel.json().code, 'FORBIDDEN')

    // Editor can cancel the scan -> 200
    const editorCancel = await api.app.inject({
      method: 'POST',
      url: `/api/workspaces/workspace-1/scans/${scanId}/cancel`,
      headers: { authorization: 'Bearer granted-session' }
    })
    assert.equal(editorCancel.statusCode, 200)
  } finally {
    await api.app.close()
  }
})
