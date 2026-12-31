import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphTooLargeError, ModuleNotFoundError, getScanModuleGraph, getScanModuleSubgraph } from '../../src/api/scans'
import { formatModuleSubgraphCounts, modulePathFromNodeId, parseModuleSubgraphSummary, resolveBoundaryModule } from '../../src/services/module-graph'
import { scanMessages } from '../../src/services/scan-messages'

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
  it('requests module=adapters from the real API module overview response', async () => {
    const paths = ['adapters', '(root)']
    const overview = {
      level: 'module', depth: 1, totalNodes: 2, totalEdges: 1, moduleCount: 2, interModuleEdgeCount: 1,
      modules: paths.map(path => ({
        id: 'module:' + path, kind: 'module', name: path, path, fileCount: 1, symbolCount: 0, findingCount: 0, highestSeverity: null
      })),
      edges: [{ source: 'module:(root)', target: 'module:adapters', weight: 1, edgeCount: 1, kinds: { imports: 1 } }]
    }
    const fetchMock = stub(200, { success: true, graph: overview })
    const doc = await getScanModuleGraph('ws', 'scan', 1)
    expect(doc.nodes.map(n => n.id)).toEqual(['module:adapters', 'module:(root)'])
    expect(doc.edges[0]).toMatchObject({ source: 'module:(root)', target: 'module:adapters' })
    const selected = modulePathFromNodeId(doc.nodes[0]!.id)
    expect(selected).toBe('adapters')
    const neighbour = resolveBoundaryModule({ id: 'file:adapters/http.ts', kind: 'file', path: 'adapters/http.ts' }, 'analysis', 1)
    expect(neighbour).toBe('adapters')

    fetchMock.mockImplementation(async (...args: unknown[]) => {
      const url = new URL(String(args[0]), 'http://localhost')
      const module = url.searchParams.get('module')
      if (module === 'adapters') {
        return new Response(JSON.stringify({ success: true, graph, subgraph: { module, internalNodeCount: 1, boundaryNodeCount: 0, edgeCount: 0 } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ success: false, error: { code: 'MODULE_NOT_FOUND', message: 'Module not found.' } }), { status: 404, headers: { 'Content-Type': 'application/json' } })
    })
    const result = await getScanModuleSubgraph('ws', 'scan', selected!)
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).toBe('/api/workspaces/ws/scans/scan/graph?level=subgraph&module=adapters')
    expect(result.subgraph.module).toBe('adapters')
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

describe('cross-module boundary jump', () => {
  const f = (path: string) => ({ id: 'file:' + path, kind: 'file', path })
  it('resolves the neighbour module at depth 1/2/3', () => {
    const n = f('packages/engine/src/index.ts')
    expect(resolveBoundaryModule(n, 'apps/web', 1)).toBe('packages')
    expect(resolveBoundaryModule(n, 'apps/web', 2)).toBe('packages/engine')
    expect(resolveBoundaryModule(n, 'apps/web', 3)).toBe('packages/engine/src')
    expect(resolveBoundaryModule({ id: 'module:apps/api', kind: 'module' }, 'apps/web', 2)).toBe('apps/api')
  })
  it('returns null for internal, external and root nodes', () => {
    expect(resolveBoundaryModule(f('apps/web/src/main.ts'), 'apps/web', 2)).toBeNull()
    expect(resolveBoundaryModule(f('apps/web/src/main.ts'), 'apps/web/', 1)).toBeNull()
    expect(resolveBoundaryModule({ id: 'external:vue', kind: 'external' }, 'apps/web', 2)).toBeNull()
    expect(resolveBoundaryModule(f('README.md'), 'apps/web', 2)).toBeNull()
    expect(resolveBoundaryModule(null, 'apps/web', 2)).toBeNull()
  })
  it('formats singular and plural counts', () => {
    expect(formatModuleSubgraphCounts(scanMessages('en'), 1, 1)).toBe('1 file, 1 neighbor')
    expect(formatModuleSubgraphCounts(scanMessages('en'), 3, 2)).toBe('3 files, 2 neighbors')
    expect(formatModuleSubgraphCounts(scanMessages('fr' as never), 1, 2, 'fr')).toBe('1 fichier, 2 voisins')
    expect(formatModuleSubgraphCounts(scanMessages('ur' as never), 1, 3, 'ur')).toBe('1 فائل، 3 پڑوسی')
  })
})
