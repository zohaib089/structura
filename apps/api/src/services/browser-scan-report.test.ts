import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { REPORT_SCHEMA_VERSION, validateScanReport } from '@atlasmith/scan-analysis'
import { BROWSER_SKIP_REASON, buildBrowserScanReport, generateBrowserScanReport } from './browser-scan-report.js'

const GRAPH = JSON.parse(readFileSync(join(process.cwd(), '../../packages/test-fixtures/esm-reexport/expected/graph.json'), 'utf8')) as unknown
const AT = new Date('2026-12-20T12:00:00.000Z')

test('buildBrowserScanReport is deterministic, valid report.json v1, graph-derived only', async () => {
  const a = await buildBrowserScanReport(GRAPH, AT)
  const b = await buildBrowserScanReport(GRAPH, AT)
  assert.deepEqual(a, b)
  validateScanReport(a)
  assert.equal(a.schemaVersion, REPORT_SCHEMA_VERSION)
  assert.equal(a.generatedAt, AT.toISOString())
  assert.equal(a.analysers['graph-heuristics']?.status, 'ran')
  for (const name of ['history', 'eslint', 'semgrep', 'gitleaks', 'npm-audit']) {
    assert.deepEqual(a.analysers[name as keyof typeof a.analysers], { status: 'skipped', reason: BROWSER_SKIP_REASON, durationMs: 0 })
  }
  assert.ok(a.findings.length > 0)
})

test('worker path (above threshold) matches the inline report under tsx', async () => {
  const inline = await buildBrowserScanReport(GRAPH, AT)
  const viaWorker = await generateBrowserScanReport(GRAPH, { generatedAt: AT, serializedBytes: 10, workerThresholdBytes: 1 })
  assert.deepEqual(viaWorker, inline)
})

test('failures and timeouts fall back to null with a fixed warning', async () => {
  const logs: string[] = []
  const failed = await generateBrowserScanReport(GRAPH, {
    generatedAt: AT, serializedBytes: 10, log: m => logs.push(m), __build: async () => { throw new Error('secret-token-xyz') }
  })
  assert.equal(failed, null)
  const hung = await generateBrowserScanReport(GRAPH, {
    generatedAt: AT, serializedBytes: 10, timeoutMs: 100, log: m => logs.push(m),
    __testWorkerScript: 'setInterval(() => {}, 1000)'
  })
  assert.equal(hung, null)
  assert.equal(logs.length, 2)
  assert.ok(logs.every(m => !m.includes('secret')))
})
