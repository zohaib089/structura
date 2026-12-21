import assert from 'node:assert/strict'
import test from 'node:test'
import { csvCell, findingsToCsv, findingsToSarif, neutralizeFormula, SARIF_SCHEMA } from './report-export.js'

const f = (over: Record<string, unknown>) => ({ id: 'x', section: 'violations', severity: 'low', file: 'a.ts', message: 'm', provenance: 'EXTRACTED', ...over })
const REPORT = {
  findings: [
    f({ id: '3', severity: 'info', file: 'z.ts', rule: 'r-info', message: 'plain' }),
    f({ id: '2', severity: 'medium', file: 'b.ts', line: 7, rule: 'no-cycle', message: 'say "hi", ok\nnext' }),
    f({ id: '1', severity: 'critical', file: 'a.ts', line: 3, rule: 'secret', message: '=HYPERLINK("x")' }),
    f({ id: '4', severity: 'high', file: '', rule: 'secret', message: 'no file' })
  ]
}

test('neutralizeFormula prefixes formula triggers, including after leading spaces', () => {
  for (const v of ['=1', '+1', '-1', '@x', '\tx', '\rx', '  =1']) assert.equal(neutralizeFormula(v), `'${v}`)
  for (const v of ['a=1', 'x-1', '']) assert.equal(neutralizeFormula(v), v)
  assert.equal(csvCell('-2,3'), `"'-2,3"`)
  assert.equal(csvCell('\rx'), `"'\rx"`)
})

test('findingsToCsv is RFC-4180, deterministic and neutralized', () => {
  const csv = findingsToCsv(REPORT)
  assert.equal(csv, findingsToCsv({ findings: [...REPORT.findings].reverse() }))
  assert.equal(csv, [
    'section,severity,rule,title,file,line,message',
    `violations,critical,secret,secret,a.ts,3,"'=HYPERLINK(""x"")"`,
    'violations,high,secret,secret,,,no file',
    'violations,medium,no-cycle,no-cycle,b.ts,7,"say ""hi"", ok\nnext"',
    'violations,info,r-info,r-info,z.ts,,plain',
    ''
  ].join('\r\n'))
  assert.equal(findingsToCsv(null), 'section,severity,rule,title,file,line,message\r\n')
})

test('findingsToSarif emits SARIF 2.1.0 with sorted deduped rules, levels and locations', () => {
  const sarif = findingsToSarif(REPORT) as any
  assert.equal(sarif.$schema, SARIF_SCHEMA)
  assert.equal(sarif.version, '2.1.0')
  const run = sarif.runs[0]
  assert.equal(run.tool.driver.name, 'Atlasmith')
  assert.deepEqual(run.tool.driver.rules.map((r: { id: string }) => r.id), ['no-cycle', 'r-info', 'secret'])
  assert.deepEqual(run.results.map((r: { level: string }) => r.level), ['error', 'error', 'warning', 'note'])
  assert.deepEqual(run.results[0].locations, [{ physicalLocation: { artifactLocation: { uri: 'a.ts' }, region: { startLine: 3 } } }])
  assert.equal(run.results[1].locations, undefined)
  assert.deepEqual(run.results[3].locations, [{ physicalLocation: { artifactLocation: { uri: 'z.ts' } } }])
  assert.deepEqual(findingsToSarif(REPORT), findingsToSarif({ findings: [...REPORT.findings].reverse() }))
})
