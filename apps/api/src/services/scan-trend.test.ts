import assert from 'node:assert/strict'
import test from 'node:test'
import { parseTrendLimit, toTrendPoints } from './scan-trend.js'

test('parseTrendLimit defaults to 20 and accepts only integers 1..50', () => {
  assert.equal(parseTrendLimit(undefined), 20)
  assert.equal(parseTrendLimit('1'), 1)
  assert.equal(parseTrendLimit('50'), 50)
  for (const bad of ['0', '-1', '51', 'abc', '1.5', '', ' 5', '1e1', ['5']]) assert.equal(parseTrendLimit(bad), null, String(bad))
})

test('toTrendPoints reverses newest-first rows and nulls report counts without a report', () => {
  const points = toTrendPoints([
    { id: 'b', created_at: new Date('2026-12-02T00:00:00Z'), source: 'browser', file_count: '3', edge_count: 4, has_report: true,
      total: '3', critical: '0', high: '1', medium: '1', low: '1', info: '0', cycles: '1' },
    { id: 'a', created_at: new Date('2026-12-01T00:00:00Z'), source: 'git', file_count: 2, edge_count: 1, has_report: false,
      total: '0', critical: '0', high: '0', medium: '0', low: '0', info: '0', cycles: '0' }
  ])
  assert.deepEqual(points.map(p => p.scanId), ['a', 'b'])
  assert.deepEqual(points[0], {
    scanId: 'a', createdAt: '2026-12-01T00:00:00.000Z', source: 'git', fileCount: 2, edgeCount: 1,
    hasReport: false, cycleCount: null, findingCounts: null
  })
  assert.equal(points[1].cycleCount, 1)
  assert.deepEqual(points[1].findingCounts, { total: 3, critical: 0, high: 1, medium: 1, low: 1, info: 0 })
})

test('toLatestScan maps source_branch to branch, commitSha to null, and returns null without rows', async () => {
  const { toLatestScan } = await import('./scan-trend.js')
  assert.equal(toLatestScan([]), null)
  const scan = toLatestScan([{ id: 's', created_at: '2026-12-21T00:00:00.000Z', source: 'git', source_branch: 'main', file_count: 2, edge_count: 3, has_report: false }])
  assert.deepEqual(scan, {
    scanId: 's', createdAt: '2026-12-21T00:00:00.000Z', source: 'git', fileCount: 2, edgeCount: 3,
    hasReport: false, cycleCount: null, findingCounts: null, branch: 'main', commitSha: null
  })
  assert.equal(toLatestScan([{ id: 's', source_branch: '' }])?.branch, null)
})
