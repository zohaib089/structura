import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CLI_BIN, PRODUCT_NAME } from '@atlasmith/engine'
import { SARIF_FILE, SARIF_SCHEMA, reportToSarif } from './export-sarif-command.js'
import { exitCodeFor, run } from './run.js'

const findings = [
  { id: 'f1', section: 'cycles', rule: 'cycle', severity: 'high', file: 'src/a.ts', line: 4, message: 'import cycle' },
  { id: 'f2', section: 'hygiene', rule: 'dead-file', severity: 'low', file: './src/z.ts', message: 'unused' },
  { id: 'f3', section: 'security', rule: 'secret', severity: 'critical', file: 'src\\b.ts', line: 1, message: 'secret' },
  { id: 'f4', section: 'hygiene', rule: 'dead-file', severity: 'info', file: 'src/y.ts', message: 'unused 2' },
  { id: 'f5', section: 'layers', rule: 'layer', severity: 'medium', file: 'src/c.ts', line: 9, message: 'layer breach' }
]
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'export-sarif-'))
  mkdirSync(join(root, 'scan')); mkdirSync(join(root, 'empty')); mkdirSync(join(root, 'none'))
  writeFileSync(join(root, 'scan', 'report.json'), JSON.stringify({ findings }))
  writeFileSync(join(root, 'empty', 'report.json'), JSON.stringify({ findings: [] }))
  writeFileSync(join(root, 'bad.json'), '{nope')
  return root
}
function io(cwd: string) {
  const out: string[] = []
  return { io: { cwd, stdout: (t: string) => out.push(t), stderr: () => {} }, out }
}
async function code(p: Promise<number>): Promise<number> { try { return await p } catch (e) { return exitCodeFor(e) } }
type Sarif = { $schema: string; version: string; runs: { tool: { driver: { name: string; rules: { id: string }[] } }; results: { ruleId: string; level: string; locations?: { physicalLocation: { artifactLocation: { uri: string }; region?: { startLine: number } } }[] }[] }[] }

test('default output name uses the CLI brand', () => { assert.equal(SARIF_FILE, CLI_BIN + '-findings.sarif.json') })

test('scan dir writes default SARIF with sorted rules, levels and locations', async () => {
  const root = setup(); const { io: i } = io(root)
  assert.equal(await run(['export-sarif', 'scan'], i), 0)
  const s = JSON.parse(readFileSync(join(root, 'scan', SARIF_FILE), 'utf8')) as Sarif
  assert.equal(s.$schema, SARIF_SCHEMA); assert.equal(s.version, '2.1.0')
  const r = s.runs[0]!
  assert.equal(r.tool.driver.name, PRODUCT_NAME)
  assert.deepEqual(r.tool.driver.rules.map(x => x.id), ['cycle', 'dead-file', 'layer', 'secret'])
  assert.deepEqual(r.results.map(x => [x.ruleId, x.level]), [['secret', 'error'], ['cycle', 'error'], ['layer', 'warning'], ['dead-file', 'note'], ['dead-file', 'note']])
  assert.deepEqual(r.results[0]!.locations![0]!.physicalLocation, { artifactLocation: { uri: 'src/b.ts' }, region: { startLine: 1 } })
  assert.deepEqual(r.results[3]!.locations![0]!.physicalLocation, { artifactLocation: { uri: 'src/z.ts' } })
})

test('direct report.json with --stdout and --out', async () => {
  const root = setup(); const a = io(root)
  assert.equal(await run(['export-sarif', 'scan/report.json', '--stdout'], a.io), 0)
  assert.equal((JSON.parse(a.out.join('')) as Sarif).runs[0]!.results.length, 5)
  assert.equal(await run(['export-sarif', 'scan/report.json', '--out', 'x.sarif.json'], io(root).io), 0)
  assert.equal(readFileSync(join(root, 'x.sarif.json'), 'utf8'), a.out.join(''))
})

test('output is independent of input finding order', () => {
  assert.deepEqual(reportToSarif({ findings }), reportToSarif({ findings: [...findings].reverse() }))
})

test('empty findings yield valid empty SARIF', async () => {
  const root = setup(); const a = io(root)
  assert.equal(await run(['export-sarif', 'empty', '--stdout'], a.io), 0)
  const s = JSON.parse(a.out.join('')) as Sarif
  assert.equal(s.version, '2.1.0'); assert.deepEqual(s.runs[0]!.tool.driver.rules, []); assert.deepEqual(s.runs[0]!.results, [])
})

test('errors exit 2', async () => {
  const root = setup(); const i = io(root).io
  for (const args of [['none'], ['bad.json'], ['missing'], [], ['scan', 'empty'], ['scan', '--bogus'], ['scan', '--stdout', '--out', 'x']]) {
    assert.equal(await code(run(['export-sarif', ...args], i)), 2, args.join(' '))
  }
})
