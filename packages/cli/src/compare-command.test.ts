import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CLI_BIN, PRODUCT_NAME } from '@atlasmith/engine'
import { COMPARE_NEW_FINDINGS_EXIT, runCompare } from './compare-command.js'
import { exitCodeFor } from './run.js'

const graph = (files: string[], edges: [string, string][]) => ({
  nodes: files.map(p => ({ id: 'f:' + p, kind: 'file', path: p })),
  edges: edges.map(([a, b]) => ({ source: 'f:' + a, target: 'f:' + b, type: 'imports' }))
})
const baseGraph = graph(['a.ts', 'b.ts', 'c.ts'], [['a.ts', 'b.ts'], ['b.ts', 'c.ts']])
const headGraph = graph(['a.ts', 'b.ts', 'd.ts'], [['a.ts', 'b.ts'], ['a.ts', 'd.ts']])
const baseReport = { score: 80, grade: 'B', findings: [
  { section: 'cycles', rule: 'cycle', severity: 'high', files: ['b.ts', 'c.ts'], message: 'x', line: 3 },
  { section: 'hygiene', rule: 'dead-file', severity: 'low', file: 'c.ts' }
] }
const headReport = { score: 70, grade: 'C', findings: [
  { section: 'hygiene', rule: 'dead-file', severity: 'low', file: 'c.ts', line: 9 },
  { section: 'cycles', rule: 'cycle', severity: 'critical', files: ['a.ts', 'd.ts'] }
] }

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'compare-'))
  const put = (p: string, v: unknown) => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), typeof v === 'string' ? v : JSON.stringify(v)) }
  put('base/graph.json', baseGraph); put('base/report.json', baseReport)
  put('head/graph.json', headGraph); put('head/report.json', headReport)
  put('g1.json', baseGraph); put('g2.json', headGraph); put('bad.json', '{nope'); put('notgraph.json', { foo: 1 })
  return root
}
function io(cwd: string) {
  const out: string[] = []
  return { io: { cwd, stdout: (t: string) => out.push(t), stderr: () => {} }, out }
}
async function code(p: Promise<number>): Promise<number> { try { return await p } catch (e) { return exitCodeFor(e) } }

test('compare dir vs dir --format json: deterministic graph and report deltas', async () => {
  const root = setup()
  try {
    const t = io(root)
    assert.equal(await runCompare(['base', 'head', '--format', 'json'], t.io), 0)
    const r = JSON.parse(t.out.join(''))
    assert.deepEqual(r.graph.files, { base: 3, head: 3, delta: 0 })
    assert.deepEqual(r.graph.addedFiles, ['d.ts'])
    assert.deepEqual(r.graph.removedFiles, ['c.ts'])
    assert.deepEqual(r.graph.addedEdges, [{ from: 'a.ts', to: 'd.ts', kind: 'imports' }])
    assert.deepEqual(r.graph.removedEdges, [{ from: 'b.ts', to: 'c.ts', kind: 'imports' }])
    assert.equal(r.report.newFindings.length, 1)
    assert.deepEqual(r.report.newFindings[0].files, ['a.ts', 'd.ts'])
    assert.equal(r.report.resolvedFindings.length, 1)
    assert.equal(r.report.resolvedFindings[0].severity, 'high')
    assert.deepEqual(r.report.bySeverity.critical, { base: 0, head: 1, delta: 1 })
    assert.deepEqual(r.report.bySeverity.high, { base: 1, head: 0, delta: -1 })
    assert.deepEqual(r.report.cycles, { base: 1, head: 1, delta: 0 })
    assert.deepEqual(r.report.score, { base: 80, head: 70, delta: -10 })
    assert.deepEqual(r.report.grade, { base: 'B', head: 'C' })
    const again = io(root)
    await runCompare(['base', 'head', '--format', 'json'], again.io)
    assert.equal(again.out.join(''), t.out.join(''))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('compare markdown is the default and PR-comment ready', async () => {
  const root = setup()
  try {
    const t = io(root)
    assert.equal(await runCompare(['base', 'head'], t.io), 0)
    const md = t.out.join('')
    assert.ok(md.startsWith('## ' + PRODUCT_NAME + ' scan compare'))
    assert.ok(md.includes('| Files | 3 | 3 | 0 |'))
    assert.ok(md.includes('### New findings (1)'))
    assert.ok(md.includes('### Resolved findings (1)'))
    assert.ok(md.includes(CLI_BIN + ' compare'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('compare file vs file is graph-only and notes missing reports', async () => {
  const root = setup()
  try {
    const j = io(root)
    assert.equal(await runCompare(['g1.json', 'g2.json', '--format', 'json'], j.io), 0)
    const r = JSON.parse(j.out.join(''))
    assert.deepEqual(r.graph.addedFiles, ['d.ts'])
    assert.equal(r.report.newFindings, null)
    assert.equal(r.report.base, false)
    const m = io(root)
    await runCompare(['g1.json', 'g2.json'], m.io)
    assert.ok(m.out.join('').includes('Report comparison unavailable'))
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('--fail-on-new-findings exits 1 on new findings, 0 without, 2 without reports', async () => {
  const root = setup()
  try {
    assert.equal(await runCompare(['base', 'head', '--fail-on-new-findings'], io(root).io), COMPARE_NEW_FINDINGS_EXIT)
    assert.equal(await runCompare(['head', 'head', '--fail-on-new-findings'], io(root).io), 0)
    assert.equal(await code(runCompare(['g1.json', 'g2.json', '--fail-on-new-findings'], io(root).io)), 2)
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('compare reports usage errors for bad args and paths', async () => {
  const root = setup()
  try {
    for (const args of [['base'], ['missing', 'head'], ['bad.json', 'g2.json'], ['notgraph.json', 'g2.json'], ['base', 'head', '--format', 'xml']]) {
      assert.equal(await code(runCompare(args, io(root).io)), 2, args.join(' '))
    }
  } finally { rmSync(root, { recursive: true, force: true }) }
})
