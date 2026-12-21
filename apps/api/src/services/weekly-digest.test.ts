import assert from 'node:assert/strict'
import test from 'node:test'
import { buildDigest, buildProject, escapeHtml, parseDigestSettings, type DigestScan } from './weekly-digest.js'

const AT = new Date('2026-12-21T09:00:00.000Z')
const scan = (id: string, createdAt: string, counts: [number, number, number] | null, drift = 0, files = 10): DigestScan => ({
  scanId: id, createdAt, fileCount: files, edgeCount: files * 2, hasReport: counts !== null, driftCount: counts ? drift : null,
  findingCounts: counts ? { total: counts[0], critical: counts[1], high: counts[2], medium: 0, low: 0, info: counts[0] - counts[1] - counts[2] } : null
})
const P = { id: 'p1', name: 'Core' }

test('parseDigestSettings validates enabled, dayOfWeek 0..6 and hourUtc 0..23', () => {
  assert.deepEqual(parseDigestSettings({ enabled: true, dayOfWeek: 0, hourUtc: 23 }), { ok: true, enabled: true, dayOfWeek: 0, hourUtc: 23 })
  for (const bad of [null, [], 'x', { enabled: 'yes', dayOfWeek: 1, hourUtc: 9 }, { enabled: true, dayOfWeek: 7, hourUtc: 9 },
    { enabled: true, dayOfWeek: 1.5, hourUtc: 9 }, { enabled: true, dayOfWeek: 1, hourUtc: 24 }, { enabled: true, dayOfWeek: 1, hourUtc: -1 },
    { enabled: true, dayOfWeek: 1 }]) {
    assert.equal(parseDigestSettings(bad).ok, false, JSON.stringify(bad))
  }
})

test('buildProject: deterministic delta and improving / regressing / stable / baseline', () => {
  const latest = scan('b', '2026-12-20T00:00:00.000Z', [5, 0, 1], 1, 12)
  const improving = buildProject(P, latest, scan('a', '2026-12-15T00:00:00.000Z', [8, 1, 1], 1))
  assert.equal(improving.healthDirection, 'improving')
  assert.deepEqual(improving.delta, { fileCount: 2, edgeCount: 4, totalFindings: -3, critical: -1, high: 0, driftCount: 0, riskScore: -28 })
  assert.equal(buildProject(P, scan('b', '2026-12-20T00:00:00.000Z', [5, 1, 0]), scan('a', '2026-12-19T00:00:00.000Z', [5, 0, 0])).healthDirection, 'regressing')
  assert.equal(buildProject(P, latest, scan('a', '2026-12-19T00:00:00.000Z', [5, 0, 1], 1)).healthDirection, 'stable')
  const old = buildProject(P, latest, scan('a', '2026-12-01T00:00:00.000Z', [1, 0, 0]))
  assert.equal(old.healthDirection, 'baseline', 'prior outside 7 days is ignored')
  assert.equal(old.priorScanId, null)
  assert.equal(old.delta, null)
  const noReport = buildProject(P, scan('b', '2026-12-20T00:00:00.000Z', null), scan('a', '2026-12-19T00:00:00.000Z', [1, 0, 0]))
  assert.equal(noReport.healthDirection, 'baseline')
  assert.equal(noReport.delta?.totalFindings, null)
  assert.equal(noReport.delta?.fileCount, 0)
  assert.equal(buildProject(P, null, null).healthDirection, 'baseline')
})

test('buildDigest handles empty workspaces and unscanned projects', () => {
  const empty = buildDigest({ workspaceName: 'W', projects: [], scans: [], generatedAt: AT })
  assert.equal(empty.summary.projectCount, 0)
  assert.match(empty.summary.headline, /No projects yet/)
  assert.equal(empty.generatedAt, AT.toISOString())
  assert.equal(empty.windowDays, 7)
  const unscanned = buildDigest({ workspaceName: 'W', projects: [P], scans: [], generatedAt: AT })
  assert.equal(unscanned.summary.scannedProjectCount, 0)
  assert.match(unscanned.summary.headline, /none scanned yet/)
  assert.match(unscanned.text, /Core: no completed scan yet\./)
})

test('buildDigest escapes every dynamic string in html and is deterministic', () => {
  const evil = '<script>alert("x")</script> & \'q\''
  const input = {
    workspaceName: evil,
    projects: [{ id: 'p2', name: evil }, { id: 'p1', name: 'Alpha' }],
    scans: [{ rn: 1, project_id: 'p2', id: 's', created_at: '2026-12-20T00:00:00.000Z', file_count: 3, edge_count: 2, has_report: true,
      total: 2, critical: 1, high: 0, medium: 1, low: 0, info: 0, cycles: 1 }],
    generatedAt: AT
  }
  const d = buildDigest(input)
  assert.deepEqual(d, buildDigest(input))
  assert.ok(!d.html.includes('<script>'))
  assert.ok(d.html.includes(escapeHtml(evil)))
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;')
  assert.deepEqual(d.projects.map(p => p.projectName), [evil, 'Alpha'], 'code-point order by name')
  assert.equal(d.summary.criticalCount, 1)
  assert.equal(d.summary.driftCount, 1)
})
