import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { run } from './run.js'

const here = dirname(fileURLToPath(import.meta.url))
const fixtureDir = join(here, '../../engine/schema-fixtures')
const graphFile = 'v1.0.0.graph.json'

async function captureImpact(argv: string[]) {
  let stdout = ''
  let stderr = ''
  const code = await run(['impact', ...argv], {
    cwd: fixtureDir,
    stdout: text => { stdout += text },
    stderr: text => { stderr += text }
  })
  return { code, stdout, stderr }
}

test('impact requires a target argument', async () => {
  const { code, stderr } = await captureImpact([`--graph`, graphFile])
  assert.equal(code, 2)
  assert.match(stderr, /usage:/)
})

test('impact prints json upstream on canary file', async () => {
  const { code, stdout } = await captureImpact(['src/app.ts', '--graph', graphFile, '--json'])
  assert.equal(code, 0)
  const result = JSON.parse(stdout) as { upstream: { nodes: string[] }[]; downstream: unknown[] }
  assert.equal(result.upstream.length, 1)
  assert.equal(result.upstream[0]?.nodes.at(-1), 'ext:npm:left-pad')
  assert.deepEqual(result.downstream, [])
})

test('impact exits 2 for unknown target', async () => {
  const { code, stderr } = await captureImpact(['missing.ts', '--graph', graphFile])
  assert.equal(code, 2)
  assert.match(stderr, /unknown impact target/)
})

test('impact human-readable stdout uses real newlines without literal \\u{a}', async () => {
  const { code, stdout } = await captureImpact(['src/app.ts', '--graph', graphFile])
  assert.equal(code, 0)
  assert.equal(stdout.includes('\\u{a}'), false, 'impact stdout must not contain literal \\u{a}')
  const lines = stdout.trimEnd().split('\n')
  assert.ok(lines.length >= 6, `expected multi-line impact stdout, got ${lines.length} line(s)`)
  assert.equal(lines[0], 'target: file:src/app.ts (src/app.ts)')
  assert.match(lines[1] ?? '', /^depth limit: \d+$/)
  assert.ok(lines.includes('upstream (depends on):'))
  assert.ok(lines.includes('downstream (used by):'))
})

test('impact escapes ANSI, control chars, bidi overrides, and embedded newlines in untrusted node labels', async () => {
  const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const dir = mkdtempSync(join(tmpdir(), 'cli-impact-esc-'))
  const graphPath = join(dir, 'graph.json')
  const raw = JSON.parse(readFileSync(join(fixtureDir, graphFile), 'utf8')) as {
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
    const { code, stdout } = await captureImpact(['src/app.ts', '--graph', graphPath])
    assert.equal(code, 0)
    const lines = stdout.trimEnd().split('\n')
    assert.equal(lines[0], 'target: file:src/app.ts (src/app.ts)')
    assert.ok(lines.includes('upstream (depends on):'))
    assert.ok(lines.some(line => line.includes(`src/app.ts -> ${expectedEscaped}`)))
    assert.equal(lines.includes('spoofed'), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
