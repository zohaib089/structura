import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { CANARY_GRAPH_PATH } from '@atlasmith/engine'
import { EXIT, run } from './run.js'

const here = dirname(fileURLToPath(import.meta.url))
const canary = join(here, '../../engine/schema-fixtures/v1.0.0.graph.json')

function capture(): { stdout: string; stderr: string; io: { stdout: (text: string) => void; stderr: (text: string) => void; cwd: string } } {
  const chunks = { stdout: '', stderr: '' }
  return {
    get stdout() { return chunks.stdout },
    get stderr() { return chunks.stderr },
    io: {
      stdout: text => { chunks.stdout += text },
      stderr: text => { chunks.stderr += text },
      cwd: process.cwd()
    }
  }
}

test('query lists nodes and supports json output', async () => {
  const cap = capture()
  assert.equal(await run(['query', canary, '--kind', 'file'], cap.io), EXIT.ok)
  assert.match(cap.stdout, /file:src\/app\.ts  file  app\.ts/)
  const json = capture()
  assert.equal(await run(['query', canary, '--type', 'imports', '--json'], json.io), EXIT.ok)
  const parsed = JSON.parse(json.stdout) as { mode: string; edges: unknown[] }
  assert.equal(parsed.mode, 'edges')
  assert.equal(parsed.edges.length, 1)
})

test('explain reports unknown ids with exit 2', async () => {
  const cap = capture()
  assert.equal(await run(['explain', canary, 'missing.ts'], cap.io), EXIT.usage)
  assert.match(cap.stderr, /unknown node/)
})

test('explain json includes grouped edges', async () => {
  const cap = capture()
  assert.equal(await run(['explain', canary, 'src/app.ts', '--json'], cap.io), EXIT.ok)
  const parsed = JSON.parse(cap.stdout) as { kind: string; outbound: Record<string, unknown[]> }
  assert.equal(parsed.kind, 'file')
  assert.equal(parsed.outbound.imports?.length, 1)
})

test('query exits 2 for invalid graph path usage', async () => {
  const cap = capture()
  assert.equal(await run(['query', canary], cap.io), EXIT.ok)
  assert.equal(await run(['query'], cap.io), EXIT.usage)
  assert.equal(await run(['query', '/no/such/graph.json'], cap.io), EXIT.usage)
})

test('canary path matches engine fixture', () => {
  assert.equal(readFileSync(canary, 'utf8'), readFileSync(CANARY_GRAPH_PATH, 'utf8'))
})

test('query and explain human-readable stdout use real newlines without literal \\u{a}', async () => {
  const queryCap = capture()
  assert.equal(await run(['query', canary], queryCap.io), EXIT.ok)
  assert.equal(queryCap.stdout.includes('\\u{a}'), false, 'query stdout must not contain literal \\u{a}')
  const queryLines = queryCap.stdout.trimEnd().split('\n')
  assert.ok(queryLines.length >= 2, `expected multi-line query stdout, got ${queryLines.length} line(s)`)
  assert.ok(queryLines.some(line => line.includes('file:src/app.ts  file  app.ts')))

  const explainCap = capture()
  assert.equal(await run(['explain', canary, 'src/app.ts'], explainCap.io), EXIT.ok)
  assert.equal(explainCap.stdout.includes('\\u{a}'), false, 'explain stdout must not contain literal \\u{a}')
  const explainLines = explainCap.stdout.trimEnd().split('\n')
  assert.ok(explainLines.length >= 5, `expected multi-line explain stdout, got ${explainLines.length} line(s)`)
  assert.equal(explainLines[0], 'id: file:src/app.ts')
  assert.equal(explainLines[1], 'kind: file')
  assert.equal(explainLines[2], 'label: app.ts')
  assert.ok(explainLines.includes('outbound imports:'))
})

test('query and explain escape ANSI, control chars, bidi overrides, and embedded newlines in untrusted labels', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'cli-qe-esc-'))
  const graphPath = join(dir, 'graph.json')
  const raw = JSON.parse(readFileSync(canary, 'utf8')) as {
    nodes: Array<{ id: string; kind: string; label: string }>
    edges: Array<{ source: string; target: string }>
  }
  const extNode = raw.nodes.find(node => node.kind === 'external')
  assert.ok(extNode)
  const maliciousLabel = 'left\x1b[31m\r\x07\u202e\nspoofed'
  const oldId = extNode.id
  extNode.label = maliciousLabel
  extNode.id = `ext:npm:${maliciousLabel}`
  for (const edge of raw.edges) {
    if (edge.source === oldId) edge.source = extNode.id
    if (edge.target === oldId) edge.target = extNode.id
  }
  writeFileSync(graphPath, JSON.stringify(raw))
  const expectedEscaped = 'left\\u{1b}[31m\\u{d}\\u{7}\\u{202e}\\u{a}spoofed'
  try {
    const queryCap = capture()
    assert.equal(await run(['query', graphPath, '--kind', 'external'], queryCap.io), EXIT.ok)
    assert.deepEqual(queryCap.stdout.trimEnd().split('\n'), [
      `ext:npm:${expectedEscaped}  external  ${expectedEscaped}`
    ])

    const explainCap = capture()
    assert.equal(await run(['explain', graphPath, extNode.id], explainCap.io), EXIT.ok)
    const explainLines = explainCap.stdout.trimEnd().split('\n')
    assert.equal(explainLines[0], `id: ext:npm:${expectedEscaped}`)
    assert.equal(explainLines[1], 'kind: external')
    assert.equal(explainLines[2], `label: ${expectedEscaped}`)
    assert.equal(explainLines.includes('spoofed'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
