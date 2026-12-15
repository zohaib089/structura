import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GRAPH_STRING_MAX, JSON_MAX_ERRORS } from '../../src/viewer/caps'
import { readGraph } from '../../src/viewer/read-graph'
import { scanReportMessages } from '../../src/services/scan-report-messages'

function coverage(files: number, skipped = 0) {
  const discovered = files + skipped
  return {
    files: { discovered, parsed: files, partial: 0, failed: 0, skipped, ignored: 0 },
    byLanguage: [],
    skipped: [],
    ignored: [],
    unresolved: [],
    accounting: { discovered, accounted: discovered }
  }
}

function document(nodes: unknown[], edges: unknown[] = [], extra: Record<string, unknown> = {}) {
  const files = nodes.filter((node) => (node as { kind?: string }).kind === 'file').length
  return JSON.stringify({
    schemaVersion: '1.0.0',
    summary: { nodes: nodes.length, edges: edges.length, files },
    coverage: coverage(files),
    nodes,
    edges,
    ...extra
  })
}

const root = { id: 'dir:.', kind: 'directory', path: '.', label: '.' }
const file = {
  id: 'file:src/app.ts',
  kind: 'file',
  path: 'src/app.ts',
  label: 'app.ts',
  language: 'typescript',
  lineCount: 20,
  parse: { status: 'parsed' }
}

describe('readGraph', () => {
  it('accepts the committed sample and a higher minor with an unknown kind', () => {
    const sample = readGraph(readFileSync(resolve('fixtures/sample-graph.json'), 'utf8'))
    expect(sample.ok).toBe(true)
    const raw = JSON.parse(document(
      [{ id: 'dir:.', kind: 'directory', path: '.', label: '.', extra: true }, { id: 'pkg:1', kind: 'package', label: 'pkg' }],
      [{ source: 'dir:.', type: 'contains', target: 'pkg:1', provenance: 'EXTRACTED' }]
    )) as { schemaVersion: string; nodes: { extra?: boolean }[] }
    raw.schemaVersion = '1.4.0'
    const result = readGraph(JSON.stringify(raw))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.graph.nodes[0]).not.toHaveProperty('extra')
      expect(result.graph.nodes.some((node) => node.kind === 'package')).toBe(true)
    }
  })

  it('refuses an unsupported major before reporting node errors', () => {
    const result = readGraph(document([{ id: 'nope' }], [], { schemaVersion: '2.0.0' }).replace('"1.0.0"', '"2.0.0"'))
    expect(result).toEqual({ ok: false, error: { code: 'unsupported-version', found: '2.0.0', supportedMajor: 1 } })
  })

  it('treats a missing or non-semver schemaVersion as a version error', () => {
    expect(readGraph('{"nodes":[]}').ok && false).toBe(false)
    const missing = readGraph('{"nodes":[]}')
    expect(missing.ok).toBe(false)
    if (!missing.ok) expect(missing.error).toMatchObject({ code: 'unsupported-version', found: null })
    const numeric = readGraph('{"schemaVersion":1}')
    expect(numeric.ok).toBe(false)
    if (!numeric.ok && numeric.error.code === 'unsupported-version') expect(numeric.error.found).toBe('1')
  })

  it('rejects hostile keys, depth, and duplicate keys before the version check', () => {
    const proto = readGraph('{"__proto__":1,"schemaVersion":"9.0.0"}')
    expect(proto.ok).toBe(false)
    if (!proto.ok) expect(proto.error.code).toBe('invalid-graph')
    const escaped = readGraph('{"\\u005f_proto__":1}')
    expect(escaped.ok).toBe(false)
    if (!escaped.ok) expect(escaped.error.code).toBe('invalid-graph')
    let nested = '0'
    for (let depth = 0; depth < 65; depth += 1) nested = `{"a":${nested}}`
    const deep = readGraph(nested)
    expect(deep.ok).toBe(false)
    if (!deep.ok) expect(deep.error.code).toBe('invalid-graph')
    const duplicate = readGraph('{"schemaVersion":"1.0.0","schemaVersion":"2.0.0"}')
    expect(duplicate.ok).toBe(false)
    if (!duplicate.ok) expect(duplicate.error.code).toBe('invalid-graph')
  })

  it('fails the whole load for span, provenance, cycle, and count errors', () => {
    const containsSpan = readGraph(document([root, file], [{
      source: 'dir:.', type: 'contains', target: 'file:src/app.ts', provenance: 'EXTRACTED', span: { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
    }]))
    expect(containsSpan.ok).toBe(false)
    const missingSpan = readGraph(document([root, file], [{
      source: 'file:src/app.ts', type: 'imports', target: 'dir:.', provenance: 'EXTRACTED', specifier: './app'
    }]))
    expect(missingSpan.ok).toBe(false)
    const inferred = readGraph(document([root, file], [{
      source: 'file:src/app.ts', type: 'imports', target: 'dir:.', provenance: 'INFERRED', specifier: './app',
      span: { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
    }]))
    expect(inferred.ok).toBe(false)
    const extractedConfidence = readGraph(document([root, file], [{
      source: 'file:src/app.ts', type: 'imports', target: 'dir:.', provenance: 'EXTRACTED', specifier: './app',
      confidence: 0.2, span: { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
    }]))
    expect(extractedConfidence.ok).toBe(false)
    const zeroCol = readGraph(document([root, file], [{
      source: 'file:src/app.ts', type: 'imports', target: 'dir:.', provenance: 'EXTRACTED', specifier: './app',
      span: { start: { line: 1, col: 0 }, end: { line: 1, col: 1 } }
    }]))
    expect(zeroCol.ok).toBe(false)
    const negativeZero = readGraph(document([root, file], [{
      source: 'file:src/app.ts', type: 'imports', target: 'dir:.', provenance: 'EXTRACTED', specifier: './app',
      span: { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
    }]).replace('"col":1', '"col":-0'))
    expect(negativeZero.ok).toBe(false)
    const cycle = readGraph(document(
      [root, { id: 'dir:a', kind: 'directory', path: 'a', label: 'a' }],
      [
        { source: 'dir:.', type: 'contains', target: 'dir:a', provenance: 'EXTRACTED' },
        { source: 'dir:a', type: 'contains', target: 'dir:.', provenance: 'EXTRACTED' }
      ]
    ))
    expect(cycle.ok).toBe(false)
    const self = readGraph(document([root], [{ source: 'dir:.', type: 'contains', target: 'dir:.', provenance: 'EXTRACTED' }]))
    expect(self.ok).toBe(false)
    const dangling = readGraph(document([root], [{ source: 'dir:.', type: 'contains', target: 'dir:missing', provenance: 'EXTRACTED' }]))
    expect(dangling.ok).toBe(false)
    const raw = JSON.parse(document([root])) as { summary: { nodes: number } }
    raw.summary.nodes = 9
    expect(readGraph(JSON.stringify(raw)).ok).toBe(false)
  })

  it('keeps an empty graph and rejects an over-long label and invalid JSON', () => {
    const empty = readGraph(document([]))
    expect(empty.ok).toBe(true)
    const long = { ...file, label: 'a'.repeat(GRAPH_STRING_MAX + 1) }
    expect(readGraph(document([root, long], [{ source: 'dir:.', type: 'contains', target: file.id, provenance: 'EXTRACTED' }])).ok).toBe(false)
    const broken = readGraph('{')
    expect(broken.ok).toBe(false)
    if (!broken.ok) expect(broken.error.code).toBe('invalid-json')
  })

  it('caps schema paths at 20 and accepts exponent integers after JSON.parse', () => {
    const nodes = [root]
    const edges = []
    for (let index = 0; index < 25; index += 1) {
      nodes.push({ id: `dir:../b${index}`, kind: 'directory', path: `../b${index}`, label: 'bad' })
      edges.push({ source: 'dir:.', type: 'contains', target: `dir:../b${index}`, provenance: 'EXTRACTED' })
    }
    const result = readGraph(document(nodes, edges))
    expect(result.ok).toBe(false)
    if (!result.ok && result.error.code === 'invalid-graph') expect(result.error.paths).toHaveLength(JSON_MAX_ERRORS)
    const exponent = document([root, { ...file, lineCount: 200 }], [{
      source: file.id,
      type: 'imports',
      target: root.id,
      provenance: 'EXTRACTED',
      specifier: './root',
      span: { start: { line: 1, col: 1 }, end: { line: 150, col: 2 } }
    }]).replace('"line":1', '"line":1e2')
    const accepted = readGraph(exponent)
    expect(accepted.ok).toBe(true)
  })

  it('defaults import fields and drops metadata that belongs outside the graph', () => {
    const span = { start: { line: 1, col: 1 }, end: { line: 1, col: 2 } }
    const omitted = readGraph(document([root, file], [{
      source: file.id, type: 'reexports', target: root.id, provenance: 'EXTRACTED', specifier: './root', span
    }]))
    expect(omitted.ok).toBe(true)
    if (omitted.ok) {
      const edge = omitted.graph.edges[0]
      expect(edge).toMatchObject({ type: 'reexports', importKind: 'static', typeOnly: false })
    }

    const explicit = readGraph(document([root, file], [{
      source: file.id, type: 'imports', target: root.id, provenance: 'EXTRACTED', specifier: './root',
      importKind: 'dynamic', typeOnly: true, span
    }]))
    expect(explicit.ok).toBe(true)
    if (explicit.ok) expect(explicit.graph.edges[0]).toMatchObject({ importKind: 'dynamic', typeOnly: true })

    const badKind = readGraph(document([root, file], [{
      source: file.id, type: 'imports', target: root.id, provenance: 'EXTRACTED', specifier: './root',
      importKind: 'eval', span
    }]))
    expect(badKind.ok).toBe(false)

    const badFlag = readGraph(document([root, file], [{
      source: file.id, type: 'imports', target: root.id, provenance: 'EXTRACTED', specifier: './root',
      typeOnly: 'false', span
    }]))
    expect(badFlag.ok).toBe(false)
    const writtenStatic = readGraph(document([root, file], [{
      source: file.id, type: 'imports', target: root.id, provenance: 'EXTRACTED', specifier: './root',
      importKind: 'static', span
    }]))
    expect(writtenStatic.ok).toBe(false)
    const writtenFalse = readGraph(document([root, file], [{
      source: file.id, type: 'imports', target: root.id, provenance: 'EXTRACTED', specifier: './root',
      typeOnly: false, span
    }]))
    expect(writtenFalse.ok).toBe(false)

    const stripped = JSON.parse(document([root, file], [{
      source: 'dir:.', type: 'contains', target: file.id, provenance: 'EXTRACTED', importKind: 'static', typeOnly: true
    }])) as { toolVersion?: string; generatedAt?: string; brand?: string; edges: { importKind?: string }[] }
    stripped.toolVersion = '9.9.9'
    stripped.generatedAt = '2026-01-01T00:00:00Z'
    stripped.brand = 'Atlasmith'
    const result = readGraph(JSON.stringify(stripped))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.graph).not.toHaveProperty('toolVersion')
      expect(result.graph).not.toHaveProperty('generatedAt')
      expect(result.graph).not.toHaveProperty('brand')
      expect(result.graph.edges[0]).not.toHaveProperty('importKind')
      expect(result.graph.edges[0]).not.toHaveProperty('typeOnly')
    }
  })

  it('loads the engine canary and keeps entryCandidate', () => {
    const result = readGraph(readFileSync(resolve('fixtures/v1.0.0.graph.json'), 'utf8'))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const fileNode = result.graph.nodes.find((node) => node.id === 'file:src/app.ts')
    expect(fileNode).toMatchObject({
      kind: 'file',
      language: 'typescript',
      lineCount: 2,
      entryCandidate: { reason: 'conventional-name', provenance: 'INFERRED' }
    })
    const imported = result.graph.edges.find((edge) => edge.type === 'imports')
    expect(imported).toMatchObject({
      specifier: 'left-pad',
      importKind: 'static',
      typeOnly: false,
      provenance: 'EXTRACTED'
    })
    expect(result.graph.summary).toEqual({ nodes: 5, edges: 4, files: 1 })
  })

  it('reads an engine-written INFERRED architecture finding (workspace package import)', () => {
    const result = readGraph(readFileSync(resolve('fixtures/graph-inferred-finding.json'), 'utf8'))
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.graph.architecture?.findings).toEqual([
        { from: 'tool', to: 'core', edgeKind: 'imports', file: 'packages/tool/src/index.ts', line: 1, rule: 'deny-list', provenance: 'INFERRED' }
      ])
    }
    const bad = readGraph(readFileSync(resolve('fixtures/graph-inferred-finding.json'), 'utf8').replace('"provenance": "INFERRED"\n', '"provenance": "GUESSED"\n'))
    expect(bad.ok).toBe(false)
  })

  it('reads a 1.2.0 graph with per-file hotspot scores and the top-N list', () => {
    const result = readGraph(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.2.0.graph.json'), 'utf8'))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.schemaVersion).toBe('1.2.0')
    expect(result.graph.hotspots?.length).toBeGreaterThan(0)
    expect(result.graph.hotspots?.[0]).toEqual(expect.objectContaining({
      path: expect.any(String),
      score: expect.any(Number),
      why: expect.any(String)
    }))
    const scored = result.graph.nodes.find((node) => node.kind === 'file' && 'hotspot' in node && node.hotspot)
    expect(scored).toMatchObject({ kind: 'file', hotspot: { score: expect.any(Number) } })
  })

  it('reads a 1.1.0 graph and leaves hotspot fields off', () => {
    const result = readGraph(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.1.0.graph.json'), 'utf8'))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph).not.toHaveProperty('hotspots')
    expect(result.graph.nodes.filter((node) => node.kind === 'file').every((node) => !('hotspot' in node))).toBe(true)
  })

  it('refuses a hotspot score outside 0–100', () => {
    const raw = JSON.parse(document(
      [root, { ...file, hotspot: { score: 101 } }],
      [{ source: 'dir:.', type: 'contains', target: 'file:src/app.ts', provenance: 'EXTRACTED' }],
      { schemaVersion: '1.2.0' }
    )) as { schemaVersion: string }
    raw.schemaVersion = '1.2.0'
    const result = readGraph(JSON.stringify(raw))
    expect(result.ok).toBe(false)
  })

  it('reads a 1.3.0 graph with project and folder quality scores', () => {
    const result = readGraph(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.3.0.graph.json'), 'utf8'))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.schemaVersion).toBe('1.3.0')
    expect(result.graph.quality?.project).toEqual(expect.objectContaining({
      score: expect.any(Number),
      grade: expect.stringMatching(/^[ABCDF]$/),
      breakdown: expect.arrayContaining([
        expect.objectContaining({ category: 'architecture', label: expect.any(String), penalty: expect.any(Number) })
      ]),
      tips: expect.any(Array)
    }))
    expect(result.graph.quality?.project.breakdown).toHaveLength(5)
    expect(result.graph.quality?.folders?.length).toBeGreaterThan(0)
    expect(result.graph.quality?.folders?.[0]).toEqual(expect.objectContaining({
      path: expect.any(String),
      score: expect.any(Number),
      grade: expect.stringMatching(/^[ABCDF]$/)
    }))
  })

  it('reads a 1.1.0 and 1.2.0 graph and leaves quality off', () => {
    for (const file of ['v1.1.0.graph.json', 'v1.2.0.graph.json'] as const) {
      const result = readGraph(readFileSync(resolve(`../../packages/engine/schema-fixtures/${file}`), 'utf8'))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.graph).not.toHaveProperty('quality')
    }
  })

  it('refuses a quality score outside 0–100 or an unknown grade', () => {
    const raw = JSON.parse(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.3.0.graph.json'), 'utf8')) as {
      quality: { project: { score: number; grade: string } }
    }
    raw.quality.project.score = 101
    expect(readGraph(JSON.stringify(raw)).ok).toBe(false)
    raw.quality.project.score = 80
    raw.quality.project.grade = 'E'
    expect(readGraph(JSON.stringify(raw)).ok).toBe(false)
  })

  it('reads a 1.4.0 graph with duplicate groups', () => {
    const raw = JSON.parse(document(
      [root, file],
      [{ source: 'dir:.', type: 'contains', target: 'file:src/app.ts', provenance: 'EXTRACTED' }],
      {
        schemaVersion: '1.4.0',
        duplicates: {
          summary: { groups: 1, duplicatedLines: 14, percentage: 8 },
          groups: [
            {
              id: 'a1b2c3d4e5f6',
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
    )) as { schemaVersion: string }
    raw.schemaVersion = '1.4.0'
    const result = readGraph(JSON.stringify(raw))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.schemaVersion).toBe('1.4.0')
    expect(result.graph.duplicates).toEqual({
      summary: { groups: 1, duplicatedLines: 14, percentage: 8 },
      groups: [
        {
          id: 'a1b2c3d4e5f6',
          lineCount: 6,
          occurrences: [
            { path: 'src/a.ts', startLine: 10, endLine: 16 },
            { path: 'src/b.ts', startLine: 4, endLine: 10 }
          ],
          description: '6 identical lines in src/a.ts and src/b.ts'
        }
      ]
    })
  })

  it('reads a 1.1–1.3 graph and leaves duplicates off', () => {
    for (const file of ['v1.1.0.graph.json', 'v1.2.0.graph.json', 'v1.3.0.graph.json'] as const) {
      const result = readGraph(readFileSync(resolve(`../../packages/engine/schema-fixtures/${file}`), 'utf8'))
      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.graph).not.toHaveProperty('duplicates')
    }
  })

  it('omits an empty duplicates.groups list the same way the engine omits the field', () => {
    const raw = JSON.parse(document(
      [root, file],
      [{ source: 'dir:.', type: 'contains', target: 'file:src/app.ts', provenance: 'EXTRACTED' }],
      {
        schemaVersion: '1.4.0',
        duplicates: { summary: { groups: 0, duplicatedLines: 0, percentage: 0 }, groups: [] }
      }
    )) as { schemaVersion: string }
    raw.schemaVersion = '1.4.0'
    const result = readGraph(JSON.stringify(raw))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph).not.toHaveProperty('duplicates')
  })

  it('refuses a malformed or invalid duplicates payload', () => {
    const base = JSON.parse(document(
      [root, file],
      [{ source: 'dir:.', type: 'contains', target: 'file:src/app.ts', provenance: 'EXTRACTED' }],
      { schemaVersion: '1.4.0' }
    )) as {
      schemaVersion: string
      duplicates?: unknown
    }
    base.schemaVersion = '1.4.0'
    const validGroup = {
      id: 'a1b2c3d4e5f6',
      lineCount: 6,
      occurrences: [
        { path: 'src/a.ts', startLine: 10, endLine: 16 },
        { path: 'src/b.ts', startLine: 4, endLine: 10 }
      ],
      description: '6 identical lines in src/a.ts and src/b.ts'
    }
    const valid = { summary: { groups: 1, duplicatedLines: 14, percentage: 8 }, groups: [validGroup] }

    base.duplicates = 'nope'
    expect(readGraph(JSON.stringify(base)).ok).toBe(false)

    base.duplicates = { summary: { groups: 1, duplicatedLines: 14, percentage: 101 }, groups: [validGroup] }
    expect(readGraph(JSON.stringify(base)).ok).toBe(false)

    base.duplicates = { ...valid, groups: [{ ...validGroup, occurrences: [{ path: 'src/a.ts', startLine: 16, endLine: 10 }, { path: 'src/b.ts', startLine: 4, endLine: 10 }] }] }
    expect(readGraph(JSON.stringify(base)).ok).toBe(false)

    base.duplicates = { ...valid, groups: [{ ...validGroup, occurrences: [{ path: 'src/a.ts', startLine: 10, endLine: 16 }] }] }
    expect(readGraph(JSON.stringify(base)).ok).toBe(false)

    base.duplicates = { ...valid, groups: [{ ...validGroup, lineCount: 0 }] }
    expect(readGraph(JSON.stringify(base)).ok).toBe(false)

    base.duplicates = { summary: { groups: 1, duplicatedLines: 14 }, groups: [validGroup] }
    expect(readGraph(JSON.stringify(base)).ok).toBe(false)
  })

  it('report FindingsTable tooltip explains INFERRED provenance', () => {
    const messages = scanReportMessages('en')
    expect(messages.provenanceTooltip('INFERRED')).toBe('Inferred: our best guess from patterns, not read directly')
    expect(messages.provenanceTooltip('EXTRACTED')).toBe('Read directly from your code')
  })

  it('accepts graph.json 1.7.0 message code and params, and still reads 1.4.0 graphs without them', () => {
    const older = readGraph(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.4.0.graph.json'), 'utf8'))
    expect(older.ok).toBe(true)
    if (older.ok) {
      expect(older.graph.hotspots?.[0]).not.toHaveProperty('code')
    }

    const raw = JSON.parse(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.4.0.graph.json'), 'utf8')) as {
      schemaVersion: string
      hotspots: Array<Record<string, unknown>>
      quality: { project: { breakdown: Array<Record<string, unknown>>; tips: Array<Record<string, unknown>> } }
      duplicates?: Record<string, unknown>
    }
    raw.schemaVersion = '1.7.0'
    raw.hotspots[0] = {
      ...raw.hotspots[0],
      code: 'hotspot.why',
      params: { fanIn: 1, impact: 1, size: 1, sizeKind: 'functions' }
    }
    raw.quality.project.breakdown[0] = {
      ...raw.quality.project.breakdown[0],
      code: 'quality.architecture',
      params: { high: 0, medium: 0 }
    }
    raw.quality.project.tips = [
      { text: 'Break the remaining import cycles to gain about 8 points', gain: 8, code: 'quality.tip.cycles', params: { gain: 8 } }
    ]
    raw.duplicates = {
      summary: { groups: 1, duplicatedLines: 6, percentage: 4 },
      groups: [
        {
          id: 'a1b2c3d4e5f6',
          lineCount: 6,
          occurrences: [
            { path: 'src/a.ts', startLine: 10, endLine: 16 },
            { path: 'src/b.ts', startLine: 4, endLine: 10 }
          ],
          description: '6 identical lines in src/a.ts and src/b.ts',
          code: 'duplicate.pair',
          params: { lineCount: 6, path: 'src/a.ts', otherPath: 'src/b.ts' }
        }
      ]
    }
    const result = readGraph(JSON.stringify(raw))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.graph.schemaVersion).toBe('1.7.0')
    expect(result.graph.hotspots?.[0]).toMatchObject({
      code: 'hotspot.why',
      params: { fanIn: 1, impact: 1, size: 1, sizeKind: 'functions' }
    })
    expect(result.graph.quality?.project.breakdown[0]).toMatchObject({
      code: 'quality.architecture',
      params: { high: 0, medium: 0 }
    })
    expect(result.graph.quality?.project.tips[0]).toMatchObject({ code: 'quality.tip.cycles', params: { gain: 8 } })
    expect(result.graph.duplicates?.groups[0]).toMatchObject({
      code: 'duplicate.pair',
      params: { lineCount: 6, path: 'src/a.ts', otherPath: 'src/b.ts' }
    })
  })

  it('refuses a 1.7.0 message code or params with the wrong shape', () => {
    const raw = JSON.parse(readFileSync(resolve('../../packages/engine/schema-fixtures/v1.4.0.graph.json'), 'utf8')) as {
      schemaVersion: string
      hotspots: Array<Record<string, unknown>>
    }
    raw.schemaVersion = '1.7.0'
    raw.hotspots[0] = { ...raw.hotspots[0], code: 'Not-a-code' }
    expect(readGraph(JSON.stringify(raw)).ok).toBe(false)
    raw.hotspots[0] = { ...raw.hotspots[0], code: 'hotspot.why', params: { '1fanIn': 1 } }
    expect(readGraph(JSON.stringify(raw)).ok).toBe(false)
    raw.hotspots[0] = { ...raw.hotspots[0], code: 'hotspot.why', params: {} }
    expect(readGraph(JSON.stringify(raw)).ok).toBe(false)
  })
})

describe('self-edges', () => {
  const fileA = { id: 'file:pkg/__init__.py', kind: 'file', path: 'pkg/__init__.py', label: '__init__.py', language: 'python', lineCount: 20, parse: { status: 'parsed' } }
  const contains = { source: 'dir:.', type: 'contains', target: 'file:pkg/__init__.py', provenance: 'EXTRACTED' }
  it('accepts a file that imports itself', () => {
    const result = readGraph(document([root, fileA], [contains, {
      source: 'file:pkg/__init__.py', type: 'imports', target: 'file:pkg/__init__.py', provenance: 'EXTRACTED', specifier: 'pkg',
      span: { start: { line: 2, col: 1 }, end: { line: 2, col: 10 } }
    }]))
    expect(result.ok).toBe(true)
  })
  it('still rejects other self-edges, such as a folder containing itself', () => {
    expect(readGraph(document([root], [{ source: 'dir:.', type: 'contains', target: 'dir:.', provenance: 'EXTRACTED' }])).ok).toBe(false)
  })
})
