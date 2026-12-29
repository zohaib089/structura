import assert from 'node:assert/strict'
import test from 'node:test'
import { csvSafeCell, exportHealth, formatFromPath, healthToCsv, healthToJson, EXPORT_COPY } from './health-export.js'
import type { LocalHealthSummary } from './health-summary.js'
import { createVsCodeMock, Uri } from './test-support/vscode-mock.js'

function health(overrides: Partial<LocalHealthSummary> = {}): LocalHealthSummary {
  return {
    root: '/repo/demo',
    scannedAt: '2026-12-28T12:00:00.000Z',
    files: 12,
    edges: 20,
    ruleBreaks: 1,
    cycles: 1,
    score: 92,
    qualityScore: 88,
    ruleBreakItems: [{ file: 'src/a.ts', line: 3, rule: 'deny-list', from: 'ui', to: 'data' }],
    cycleItems: [['src/a.ts', 'src/b.ts']],
    ...overrides
  }
}

test('CSV cells neutralize leading formula characters', () => {
  for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
    const cell = csvSafeCell(lead + 'SUM(A1)')
    assert.ok(cell.replace(/^"/, '').startsWith("'" + lead), JSON.stringify(cell))
  }
  assert.equal(csvSafeCell('src/a.ts'), 'src/a.ts')
  assert.equal(csvSafeCell(''), '')
})

test('CSV cells follow RFC 4180 quoting', () => {
  assert.equal(csvSafeCell('a,b'), '"a,b"')
  assert.equal(csvSafeCell('say "hi"'), '"say ""hi"""')
  assert.equal(csvSafeCell('line\nbreak'), '"line\nbreak"')
  assert.equal(csvSafeCell(' padded '), '" padded "')
  assert.equal(csvSafeCell('=a,b'), '"\'=a,b"')
})

test('CSV export lists summary, rule breaks and cycles with CRLF rows', () => {
  const csv = healthToCsv(health({ ruleBreakItems: [{ file: '=cmd|calc', line: 3, rule: 'deny-list', from: 'ui', to: 'data' }] }))
  const lines = csv.trimEnd().split('\r\n')
  assert.equal(lines[0], 'section,project,item,file,line,rule,from,to,value')
  assert.ok(lines.some((line) => line === 'summary,demo,score,,,, ,,92'.replace(', ,', ',,')))
  assert.ok(lines.some((line) => line.includes("'=cmd|calc")))
  assert.ok(lines.some((line) => line.startsWith('cycle,demo,1,src/a.ts,,cycle,,,src/a.ts -> src/b.ts -> src/a.ts')))
  assert.ok(csv.endsWith('\r\n'))
})

test('JSON export is formatted with summary, findings, cycles and metrics', () => {
  const parsed = JSON.parse(healthToJson(health()))
  assert.equal(parsed.product, 'Atlasmith')
  assert.equal(parsed.project, 'demo')
  assert.deepEqual(parsed.summary, { score: 92, files: 12, links: 20, ruleBreaks: 1, cycles: 1, qualityScore: 88 })
  assert.equal(parsed.ruleBreaks.length, 1)
  assert.deepEqual(parsed.cycles, [{ index: 1, files: ['src/a.ts', 'src/b.ts'] }])
  assert.ok(healthToJson(health()).includes('\n  "summary"'))
})

test('format is inferred from the saved file extension', () => {
  assert.equal(formatFromPath('/x/health.CSV'), 'csv')
  assert.equal(formatFromPath('/x/health.json'), 'json')
  assert.equal(formatFromPath('/x/health.txt'), null)
})

function setup(latest: LocalHealthSummary | null) {
  const vs = createVsCodeMock({ folders: [{ uri: Uri.file('/repo/demo'), name: 'demo', index: 0 }] })
  let current = latest
  let scans = 0
  const deps = {
    latest: () => current,
    scan: async () => {
      scans += 1
      current = health()
    }
  }
  return { vs, api: vs as unknown as typeof import('vscode'), deps, scans: () => scans }
}

test('saves CSV through the save dialog', async () => {
  const h = setup(health())
  h.vs._answerQuickPick({ label: 'CSV', format: 'csv' })
  h.vs._answerSaveDialog(Uri.file('/repo/demo/health.csv'))
  assert.equal(await exportHealth(h.api, h.deps), 'saved')
  assert.equal(h.vs._writtenFiles.length, 1)
  assert.match(h.vs._writtenFiles[0]!.text, /^section,project/)
  assert.match(h.vs._messages.at(-1)!.message, /saved project health to health\.csv/)
})

test('saves JSON and follows a typed .json extension', async () => {
  const h = setup(health())
  h.vs._answerQuickPick({ label: 'JSON', format: 'json' })
  h.vs._answerSaveDialog(Uri.file('/repo/demo/health.json'))
  assert.equal(await exportHealth(h.api, h.deps), 'saved')
  assert.equal(JSON.parse(h.vs._writtenFiles[0]!.text).summary.score, 92)
})

test('cancelling the format pick or the save dialog writes nothing', async () => {
  const pick = setup(health())
  assert.equal(await exportHealth(pick.api, pick.deps), 'cancelled')
  assert.equal(pick.vs._writtenFiles.length, 0)

  const save = setup(health())
  save.vs._answerQuickPick({ label: 'CSV', format: 'csv' })
  assert.equal(await exportHealth(save.api, save.deps), 'cancelled')
  assert.equal(save.vs._writtenFiles.length, 0)
  assert.equal(save.vs._saveDialogCalls.length, 1)
})

test('no scan yet explains and offers to scan', async () => {
  const declined = setup(null)
  assert.equal(await exportHealth(declined.api, declined.deps), 'no-scan')
  assert.equal(declined.vs._messages[0]!.message, EXPORT_COPY.noScan)
  assert.deepEqual(declined.vs._messages[0]!.items, [EXPORT_COPY.scanNow])
  assert.equal(declined.scans(), 0)

  const accepted = setup(null)
  accepted.vs._setConsentChoice(EXPORT_COPY.scanNow)
  accepted.vs._answerQuickPick({ label: 'JSON', format: 'json' })
  accepted.vs._answerSaveDialog(Uri.file('/repo/demo/health.json'))
  assert.equal(await exportHealth(accepted.api, accepted.deps), 'saved')
  assert.equal(accepted.scans(), 1)
})
