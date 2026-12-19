import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphTooLargeError, ModuleNotFoundError, getScanModuleSubgraph } from '../../src/api/scans'
import { modulePathFromNodeId, parseModuleSubgraphSummary } from '../../src/services/module-graph'

const graph = {
  schemaVersion: '1.0.0', summary: { nodes: 1, edges: 0, files: 1 },
  coverage: { files: { discovered: 1, parsed: 1, partial: 0, failed: 0, skipped: 0, ignored: 0 }, byLanguage: [], skipped: [], ignored: [], unresolved: [], accounting: { discovered: 1, accounted: 1 } },
  nodes: [{ id: 'file:apps/web/a.ts', kind: 'file', path: 'apps/web/a.ts', label: 'a.ts', language: 'typescript', lineCount: 3, parse: { status: 'parsed' } }],
  edges: []
}

function stub(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('module subgraph helpers', () => {
  it('parses the subgraph summary and clamps bad counts', () => {
    expect(parseModuleSubgraphSummary({ module: 'apps/web', internalNodeCount: 12, boundaryNodeCount: 3, edgeCount: 20 })).toEqual({ module: 'apps/web', internalNodeCount: 12, boundaryNodeCount: 3, edgeCount: 20 })
    expect(parseModuleSubgraphSummary({ internalNodeCount: -1, boundaryNodeCount: 'x' }, 'src')).toEqual({ module: 'src', internalNodeCount: 0, boundaryNodeCount: 0, edgeCount: 0 })
    expect(parseModuleSubgraphSummary(null)).toBeNull()
    expect(parseModuleSubgraphSummary({})).toBeNull()
  })
  it('maps module overview node ids to module paths', () => {
    expect(modulePathFromNodeId('module:apps/web')).toBe('apps/web')
    expect(modulePathFromNodeId('file:apps/web/a.ts')).toBeNull()
    expect(modulePathFromNodeId('module:')).toBeNull()
    expect(modulePathFromNodeId(null)).toBeNull()
  })
})

describe('getScanModuleSubgraph', () => {
  beforeEach(() => {
    localStorage.setItem('structura-auth-session-v2', JSON.stringify({
      token: 'scan-session', expiresAt: new Date(Date.now() + 60_000).toISOString(),
      user: { id: 'user-1', fullName: 'T', email: 't@example.test', company: 'X', accountType: 'individual', verified: true, createdAt: new Date().toISOString() }
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('requests ?level=subgraph&module=<path> and returns graph + summary', async () => {
    const fetchMock = stub(200, { success: true, graph, subgraph: { module: 'apps/web', internalNodeCount: 1, boundaryNodeCount: 2, edgeCount: 3 } })
    const result = await getScanModuleSubgraph('ws 1', 'scan-1', 'apps/web')
    const url = String((fetchMock.mock.calls[0] as unknown[])[0])
    expect(url).toBe('/api/workspaces/ws%201/scans/scan-1/graph?level=subgraph&module=apps%2Fweb')
    expect(result.subgraph).toEqual({ module: 'apps/web', internalNodeCount: 1, boundaryNodeCount: 2, edgeCount: 3 })
    expect(result.graph.nodes).toHaveLength(1)
  })
  it('throws ModuleNotFoundError on 404 MODULE_NOT_FOUND', async () => {
    stub(404, { success: false, error: { code: 'MODULE_NOT_FOUND', message: 'nope' } })
    await expect(getScanModuleSubgraph('w', 's', 'x')).rejects.toBeInstanceOf(ModuleNotFoundError)
  })
  it('throws GraphTooLargeError on 413 GRAPH_TOO_LARGE', async () => {
    stub(413, { success: false, error: { code: 'GRAPH_TOO_LARGE', message: 'big' } })
    await expect(getScanModuleSubgraph('w', 's', 'x')).rejects.toBeInstanceOf(GraphTooLargeError)
  })
  it('keeps a plain 404 (scan missing) as a generic error', async () => {
    stub(404, { success: false, message: 'Scan not found.' })
    const error = await getScanModuleSubgraph('w', 's', 'x').catch(e => e)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(ModuleNotFoundError)
  })
})
