import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerWorkspaceRoutes } from './workspace-routes.js'
import type {
  WorkspaceDatabase,
  WorkspaceQuery,
  WorkspaceTransaction
} from '../db/types.js'

function createWorkspaceApi(initialMemberships: Record<string, string> = {}) {
  const memberships = new Map(Object.entries(initialMemberships))
  const created: string[] = []

  const query: WorkspaceQuery = async (text, params = []) => {
    if (text.startsWith('SELECT user_id FROM auth_sessions')) {
      return { rows: [{ user_id: 'user-1' }] }
    }

    if (text.includes('SELECT w.id, w.name, wm.role, w.plan, w.billing_status, w.seat_limit')) {
      const row = (workspaceId: string, role: string) => ({
        id: workspaceId, name: `Name ${workspaceId}`, role, plan: 'pro', billing_status: 'active', seat_limit: 1,
        created_at: '2026-10-20T00:00:00.000Z', updated_at: '2026-10-20T00:00:00.000Z'
      })
      if (text.includes('wm.workspace_id = $1')) {
        const role = memberships.get(`${String(params[0])}:${String(params[1])}`)
        return { rows: role ? [row(String(params[0]), role)] : [] }
      }
      return {
        rows: [...memberships.entries()]
          .filter(([key]) => key.endsWith(`:${String(params[0])}`))
          .map(([key, role]) => row(key.split(':')[0]!, role))
      }
    }

    if (text.startsWith('SELECT role FROM workspace_members')) {
      const key = `${String(params[0])}:${String(params[1])}`
      const role = memberships.get(key)
      return { rows: role ? [{ role }] : [] }
    }

    if (text.startsWith('INSERT INTO projects')) {
      return {
        rows: [{
          id: params[0],
          name: params[2],
          description: params[3],
          created_at: '2026-10-20T00:00:00.000Z',
          updated_at: '2026-10-20T00:00:00.000Z'
        }]
      }
    }

    return { rows: [] }
  }

  const transaction: WorkspaceTransaction = async operation => operation(async (text, params = []) => {
    if (text.startsWith('INSERT INTO workspace_members')) {
      memberships.set(`${String(params[0])}:${String(params[1])}`, String(params[2]))
    }
    if (text.startsWith('INSERT INTO workspaces')) {
      created.push(String(params[0]))
      return {
        rows: [{
          id: params[0],
          name: params[1],
          created_at: '2026-10-20T00:00:00.000Z',
          updated_at: '2026-10-20T00:00:00.000Z'
        }]
      }
    }
    return { rows: [] }
  })

  const database: WorkspaceDatabase = { query, transaction }
  const app = Fastify()
  registerWorkspaceRoutes(app, database)

  return { app, memberships, created }
}

test('requires an active session for workspace APIs', async () => {
  const api = createWorkspaceApi()
  try {
    const response = await api.app.inject({ method: 'GET', url: '/api/workspaces' })
    assert.equal(response.statusCode, 401)
  } finally {
    await api.app.close()
  }
})

test('does not reveal a workspace to a user outside its membership', async () => {
  const api = createWorkspaceApi()
  try {
    const response = await api.app.inject({
      method: 'GET',
      url: '/api/workspaces/private-workspace/projects',
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().message, 'Workspace not found.')
  } finally {
    await api.app.close()
  }
})

test('allows workspace members to read but not create projects', async () => {
  const api = createWorkspaceApi({ 'workspace-1:user-1': 'member' })
  try {
    const list = await api.app.inject({
      method: 'GET',
      url: '/api/workspaces/workspace-1/projects',
      headers: { authorization: 'Bearer valid-session' }
    })
    assert.equal(list.statusCode, 200)
    assert.deepEqual(list.json().projects, [])

    const create = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/projects',
      headers: { authorization: 'Bearer valid-session' },
      payload: { name: 'New project' }
    })
    assert.equal(create.statusCode, 403)
  } finally {
    await api.app.close()
  }
})

test('allows workspace owners to create validated projects', async () => {
  const api = createWorkspaceApi({ 'workspace-1:user-1': 'owner' })
  try {
    const response = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces/workspace-1/projects',
      headers: { authorization: 'Bearer valid-session' },
      payload: { name: '  Source analyzer  ', description: 'Analyze repositories.' }
    })

    assert.equal(response.statusCode, 201)
    assert.equal(response.json().project.name, 'Source analyzer')
    assert.equal(response.json().project.description, 'Analyze repositories.')
  } finally {
    await api.app.close()
  }
})

test('creates a workspace and makes its creator the owner atomically', async () => {
  const api = createWorkspaceApi()
  try {
    const response = await api.app.inject({
      method: 'POST',
      url: '/api/workspaces',
      headers: { authorization: 'Bearer valid-session' },
      payload: { name: '  Platform Team  ' }
    })
    const result = response.json()

    assert.equal(response.statusCode, 201)
    assert.equal(result.workspace.name, 'Platform Team')
    assert.equal(result.workspace.role, 'owner')
    assert.equal(api.created.length, 1)
    assert.equal(api.memberships.get(`${result.workspace.id}:user-1`), 'owner')
  } finally {
    await api.app.close()
  }
})

test('GET /api/workspaces includes plan, billing_status and seat_limit', async () => {
  const api = createWorkspaceApi({ 'workspace-1:user-1': 'owner' })
  try {
    const response = await api.app.inject({ method: 'GET', url: '/api/workspaces', headers: { authorization: 'Bearer valid-session' } })
    assert.equal(response.statusCode, 200)
    const [workspace] = response.json().workspaces
    assert.equal(workspace.plan, 'pro')
    assert.equal(workspace.billing_status, 'active')
    assert.equal(workspace.seat_limit, 1)
  } finally {
    await api.app.close()
  }
})

test('GET /api/workspaces/:workspaceId: 200 for members, 404 for non-members, 401 without a session', async () => {
  const api = createWorkspaceApi({ 'workspace-1:user-1': 'member' })
  try {
    const ok = await api.app.inject({ method: 'GET', url: '/api/workspaces/workspace-1', headers: { authorization: 'Bearer valid-session' } })
    assert.equal(ok.statusCode, 200)
    assert.deepEqual(ok.json(), {
      success: true,
      workspace: {
        id: 'workspace-1', name: 'Name workspace-1', role: 'member', plan: 'pro', billing_status: 'active', seat_limit: 1,
        created_at: '2026-10-20T00:00:00.000Z', updated_at: '2026-10-20T00:00:00.000Z'
      }
    })
    const other = await api.app.inject({ method: 'GET', url: '/api/workspaces/workspace-2', headers: { authorization: 'Bearer valid-session' } })
    assert.equal(other.statusCode, 404)
    const anonymous = await api.app.inject({ method: 'GET', url: '/api/workspaces/workspace-1' })
    assert.equal(anonymous.statusCode, 401)
  } finally {
    await api.app.close()
  }
})
