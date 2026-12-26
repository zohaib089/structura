import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listProjectScans, type Scan } from '../../src/api/scans'
import { listProjects } from '../../src/services/workspaces'

function sampleScan(overrides: Partial<Scan> = {}): Scan {
  return {
    id: 'scan-a', workspaceId: 'ws-1', requestedBy: 'user-1', source: 'git', url: null, branch: 'main',
    status: 'succeeded', step: null, errorMessage: null, createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:01:00.000Z', startedAt: null, finishedAt: null, projectId: 'proj-a', ...overrides
  }
}

describe('listProjects parses server-aggregated scan stats', () => {
  beforeEach(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'scan-session',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user: { id: 'user-1' }
      })
    )
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('keeps scanCount, latestScanId and latestScanAt, and tolerates older responses without them', async () => {
    const base = { description: '', created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' }
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        projects: [
          { id: 'p1', name: 'One', ...base, scanCount: 4, latestScanId: 'scan-4', latestScanAt: '2026-12-20T10:00:00.000Z' },
          { id: 'p2', name: 'Two', ...base, scanCount: 0, latestScanId: null, latestScanAt: null },
          { id: 'p3', name: 'Three', ...base },
          { id: 'p4', name: 'Four', ...base, scanCount: -1, latestScanId: 7, latestScanAt: 'not-a-date' }
        ]
      })
    } as Response)
    const projects = await listProjects('ws-1')
    expect(projects[0]).toMatchObject({ scanCount: 4, latestScanId: 'scan-4', latestScanAt: '2026-12-20T10:00:00.000Z' })
    expect(projects[1]).toMatchObject({ scanCount: 0, latestScanId: null, latestScanAt: null })
    expect(projects[2]).not.toHaveProperty('scanCount')
    expect(projects[2]).not.toHaveProperty('latestScanId')
    expect(projects[3]).not.toHaveProperty('scanCount')
    expect(projects[3]).not.toHaveProperty('latestScanId')
    expect(projects[3]).not.toHaveProperty('latestScanAt')
  })
})


describe('listProjectScans API client', () => {
  beforeEach(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'scan-session',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user: { id: 'user-1' }
      })
    )
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  function respond(body: unknown, status = 200) {
    vi.mocked(fetch).mockResolvedValue({ ok: status < 400, status, json: async () => body } as Response)
  }

  it('requests the project-scoped endpoint without a limit by default', async () => {
    respond({ success: true, projectId: 'proj a', scans: [sampleScan()] })
    const scans = await listProjectScans('ws 1', 'proj a')
    expect(scans.map(s => s.id)).toEqual(['scan-a'])
    expect(scans[0]?.projectId).toBe('proj-a')
    expect(fetch).toHaveBeenCalledWith(
      '/api/workspaces/ws%201/projects/proj%20a/scans',
      expect.objectContaining({ headers: { Authorization: 'Bearer scan-session' } })
    )
  })

  it('passes limit as a query parameter and returns an empty list for a project with no scans', async () => {
    respond({ success: true, projectId: 'proj-b', scans: [] })
    await expect(listProjectScans('ws-1', 'proj-b', 100)).resolves.toEqual([])
    expect(fetch).toHaveBeenCalledWith('/api/workspaces/ws-1/projects/proj-b/scans?limit=100', expect.anything())
  })

  it('rejects out-of-range limits before calling the API', async () => {
    for (const bad of [0, 101, 1.5]) {
      await expect(listProjectScans('ws-1', 'proj-a', bad)).rejects.toThrow('limit must be an integer from 1 to 100.')
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  it('surfaces API errors and invalid payloads', async () => {
    respond({ success: false, message: 'Workspace not found.' }, 404)
    await expect(listProjectScans('ws-1', 'proj-a')).rejects.toThrow('Workspace not found.')
    respond({ success: true, projectId: 'proj-a' })
    await expect(listProjectScans('ws-1', 'proj-a')).rejects.toThrow('The scan response was invalid.')
  })
})

