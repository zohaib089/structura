import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getScanDiff, parseScanDiff, ScanDiffError } from '../../src/api/scan-diff'

const diff = {
  base: { schemaVersion: '1', files: 7, dependencies: 6, architecture: true },
  head: { schemaVersion: '1', files: 8, dependencies: 8, architecture: true },
  edges: {
    added: [
      { from: 'src/core/helper.ts', to: 'src/core/service.ts', type: 'imports', target: 'file' },
      { from: 'src/core/service.ts', to: 'npm:vue', type: 'imports', target: 'external' },
      { from: 'src/ui/page.ts', to: 'src/data/store.ts', type: 'reexports', target: 'file' }
    ],
    removed: [{ from: 'src/core/b.ts', to: 'src/core/a.ts', type: 'imports', target: 'file' }]
  },
  cycles: { introduced: [['src/core/helper.ts', 'src/core/service.ts']], resolved: [] },
  violations: {
    introduced: [{ from: 'ui', to: 'data', edgeKind: 'imports', file: 'src/ui/page.ts', rule: 'allow-list', line: 2 }],
    fixed: []
  },
  summary: {
    edgesAdded: 3,
    edgesRemoved: 1,
    cyclesIntroduced: 1,
    cyclesResolved: 0,
    violationsIntroduced: 1,
    violationsFixed: 0,
    modulesChanged: 2
  }
}

function respond(status: number, body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

describe('scan diff API client', () => {
  beforeEach(() => {
    localStorage.setItem(
      'structura-auth-session-v2',
      JSON.stringify({
        token: 'diff-session',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        user: { id: 'user-1', fullName: 'T', email: 't@example.test', company: 'E', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('asks for the head scan with the base scan and an edge cap, and parses the result', async () => {
    const fetchMock = respond(200, {
      success: true,
      projectId: 'default',
      base: { scanId: 'scan-old', createdAt: '2026-12-01T00:00:00.000Z' },
      head: { scanId: 'scan-new', createdAt: '2026-12-02T00:00:00.000Z' },
      diff
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await getScanDiff('workspace 1', 'scan-new', 'scan-old')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/workspaces/workspace%201/scans/scan-new/diff?base=scan-old&maxEdges=500')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer diff-session')
    expect(result.projectId).toBe('default')
    expect(result.diff.summary.edgesAdded).toBe(3)
    expect(result.diff.edges.added[1]).toEqual({ from: 'src/core/service.ts', to: 'npm:vue', type: 'imports', target: 'external' })
    expect(result.diff.violations.introduced[0]?.line).toBe(2)
  })

  it.each([
    [400, 'differentProject'],
    [404, 'notFound'],
    [409, 'running'],
    [500, 'other']
  ])('turns HTTP %i into the "%s" failure with the API message', async (status, kind) => {
    vi.stubGlobal('fetch', respond(status, { success: false, message: 'Nope.' }))
    const error = await getScanDiff('w', 'a', 'b').catch((cause: unknown) => cause)
    expect(error).toBeInstanceOf(ScanDiffError)
    expect((error as ScanDiffError).kind).toBe(kind)
    expect((error as ScanDiffError).status).toBe(status)
    expect((error as ScanDiffError).message).toBe('Nope.')
  })

  it('rejects a response that is not JSON or has the wrong shape', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    await expect(getScanDiff('w', 'a', 'b')).rejects.toBeInstanceOf(ScanDiffError)
    vi.stubGlobal('fetch', respond(200, { success: true, projectId: 'p', base: { scanId: 'a', createdAt: 'x' }, head: { scanId: 'b', createdAt: 'y' }, diff: { edges: {} } }))
    await expect(getScanDiff('w', 'a', 'b')).rejects.toThrow('invalid')
    expect(() => parseScanDiff({ ...diff, summary: { ...diff.summary, edgesAdded: -1 } })).toThrow()
  })

  it('needs a session', async () => {
    localStorage.clear()
    await expect(getScanDiff('w', 'a', 'b')).rejects.toThrow('session')
  })
})
