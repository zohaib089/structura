import type { WorkspaceQuery } from '../db/types.js'
import { hasProjectAccess } from './project-access.js'
import { SCAN_FINDINGS_LATERAL, SCAN_SUMMARY_COLUMNS, toTrendPoint, type FindingCounts } from './scan-trend.js'

/**
 * Atlasmith opt-in weekly project health digest. Settings validation, a pure deterministic digest builder,
 * and SQL that aggregates scan summaries in Postgres (no graph_json/report_json blobs leave the database).
 */
export const DIGEST_WINDOW_DAYS = 7
const WINDOW_MS = DIGEST_WINDOW_DAYS * 24 * 60 * 60 * 1000
export const DEFAULT_DIGEST_SETTINGS = { enabled: false, dayOfWeek: 1, hourUtc: 9 } as const

export type DigestSettingsInput = { ok: true; enabled: boolean; dayOfWeek: number; hourUtc: number } | { ok: false; message: string }

export function parseDigestSettings(body: unknown): DigestSettingsInput {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return { ok: false, message: 'Body must be a JSON object.' }
  const { enabled, dayOfWeek, hourUtc } = body as Record<string, unknown>
  if (typeof enabled !== 'boolean') return { ok: false, message: 'enabled must be a boolean.' }
  if (typeof dayOfWeek !== 'number' || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    return { ok: false, message: 'dayOfWeek must be an integer from 0 (Sunday) to 6 (Saturday).' }
  }
  if (typeof hourUtc !== 'number' || !Number.isInteger(hourUtc) || hourUtc < 0 || hourUtc > 23) {
    return { ok: false, message: 'hourUtc must be an integer from 0 to 23.' }
  }
  return { ok: true, enabled, dayOfWeek, hourUtc }
}

/**
 * Latest two succeeded scans (with graph_json) per project in the workspace, newest first (rn 1 = latest).
 * Ranking happens on ids only; summary counts are computed just for those rows.
 */
export const DIGEST_SCANS_SQL = `
  WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY created_at DESC, id DESC) AS rn
    FROM workspace_scans
    WHERE workspace_id = $1 AND project_id IS NOT NULL AND status = 'succeeded' AND graph_json IS NOT NULL
  )
  SELECT r.rn, s.project_id, s.id, s.created_at, s.source, s.source_branch,${SCAN_SUMMARY_COLUMNS}
  FROM ranked r
  JOIN workspace_scans s ON s.id = r.id${SCAN_FINDINGS_LATERAL}
  WHERE r.rn <= 2
  ORDER BY s.project_id, r.rn`

export type HealthDirection = 'improving' | 'stable' | 'regressing' | 'baseline'

export interface DigestScan {
  scanId: string
  createdAt: string | null
  fileCount: number
  edgeCount: number
  hasReport: boolean
  findingCounts: FindingCounts | null
  /** Drift = cycle findings (rule/section matching /cycle/i), same definition as scan-compare and scan-trend. */
  driftCount: number | null
}

export interface DigestDelta {
  fileCount: number
  edgeCount: number
  totalFindings: number | null
  critical: number | null
  high: number | null
  driftCount: number | null
  /** riskScore(latest) - riskScore(prior); null unless both scans have reports. */
  riskScore: number | null
}

export interface DigestProject {
  projectId: string
  projectName: string
  latestScanId: string | null
  latestScanAt: string | null
  priorScanId: string | null
  priorScanAt: string | null
  fileCount: number | null
  edgeCount: number | null
  hasReport: boolean
  findingCounts: FindingCounts | null
  driftCount: number | null
  delta: DigestDelta | null
  healthDirection: HealthDirection
}

export interface DigestSummary {
  projectCount: number
  scannedProjectCount: number
  totalFindings: number
  criticalCount: number
  highCount: number
  driftCount: number
  improvingCount: number
  regressingCount: number
  stableCount: number
  baselineCount: number
  headline: string
}

export interface Digest {
  generatedAt: string
  windowDays: number
  summary: DigestSummary
  projects: DigestProject[]
  text: string
  html: string
}

/** Weighted risk: critical 25, high 10, drift (cycles) 5, every finding 1. */
export function riskScore(counts: FindingCounts, drift: number): number {
  return counts.critical * 25 + counts.high * 10 + drift * 5 + counts.total
}

export function toDigestScan(row: Record<string, unknown>): DigestScan {
  const point = toTrendPoint(row)
  return {
    scanId: point.scanId,
    createdAt: point.createdAt,
    fileCount: point.fileCount,
    edgeCount: point.edgeCount,
    hasReport: point.hasReport,
    findingCounts: point.findingCounts,
    driftCount: point.cycleCount
  }
}

/**
 * Prior scan counts only when it is within 7 days before the latest scan. Direction: baseline without a prior
 * scan or without reports on both; otherwise the sign of the risk-score delta (lower = improving).
 */
export function buildProject(project: { id: string; name: string }, latest: DigestScan | null, prior: DigestScan | null): DigestProject {
  const latestMs = latest?.createdAt ? Date.parse(latest.createdAt) : Number.NaN
  const priorMs = prior?.createdAt ? Date.parse(prior.createdAt) : Number.NaN
  const usablePrior = latest && prior && Number.isFinite(latestMs) && Number.isFinite(priorMs) && latestMs - priorMs <= WINDOW_MS ? prior : null
  let delta: DigestDelta | null = null
  let direction: HealthDirection = 'baseline'
  if (latest && usablePrior) {
    const both = latest.findingCounts && usablePrior.findingCounts
    const diff = (a: number | null | undefined, b: number | null | undefined) => (both ? (a ?? 0) - (b ?? 0) : null)
    const risk = both
      ? riskScore(latest.findingCounts!, latest.driftCount ?? 0) - riskScore(usablePrior.findingCounts!, usablePrior.driftCount ?? 0)
      : null
    delta = {
      fileCount: latest.fileCount - usablePrior.fileCount,
      edgeCount: latest.edgeCount - usablePrior.edgeCount,
      totalFindings: diff(latest.findingCounts?.total, usablePrior.findingCounts?.total),
      critical: diff(latest.findingCounts?.critical, usablePrior.findingCounts?.critical),
      high: diff(latest.findingCounts?.high, usablePrior.findingCounts?.high),
      driftCount: diff(latest.driftCount, usablePrior.driftCount),
      riskScore: risk
    }
    if (risk !== null) direction = risk < 0 ? 'improving' : risk > 0 ? 'regressing' : 'stable'
  }
  return {
    projectId: project.id,
    projectName: project.name,
    latestScanId: latest?.scanId ?? null,
    latestScanAt: latest?.createdAt ?? null,
    priorScanId: usablePrior?.scanId ?? null,
    priorScanAt: usablePrior?.createdAt ?? null,
    fileCount: latest?.fileCount ?? null,
    edgeCount: latest?.edgeCount ?? null,
    hasReport: latest?.hasReport ?? false,
    findingCounts: latest?.findingCounts ?? null,
    driftCount: latest?.driftCount ?? null,
    delta,
    healthDirection: direction
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const signed = (n: number | null) => (n === null ? 'n/a' : n > 0 ? `+${n}` : String(n))

function headlineFor(s: Omit<DigestSummary, 'headline'>): string {
  if (s.projectCount === 0) return 'No projects yet. Create a project and run a scan to start your weekly Atlasmith digest.'
  if (s.scannedProjectCount === 0) return `${plural(s.projectCount, 'project')}, none scanned yet. Run a scan to start tracking health.`
  const parts = [`${plural(s.scannedProjectCount, 'scanned project')}`, `${plural(s.totalFindings, 'finding')}`]
  if (s.criticalCount > 0) parts.push(`${s.criticalCount} critical`)
  return `${parts.join(', ')}: ${s.improvingCount} improving, ${s.regressingCount} regressing, ${s.stableCount} stable, ${s.baselineCount} baseline.`
}

function projectLine(p: DigestProject): string {
  if (!p.latestScanId) return `${p.projectName}: no completed scan yet.`
  const findings = p.findingCounts
    ? `${plural(p.findingCounts.total, 'finding')} (${p.findingCounts.critical} critical, ${p.findingCounts.high} high), ${plural(p.driftCount ?? 0, 'cycle')}`
    : 'no report'
  const change = p.delta ? `; vs prior scan: findings ${signed(p.delta.totalFindings)}, files ${signed(p.delta.fileCount)}` : ''
  return `${p.projectName}: ${p.healthDirection}. ${plural(p.fileCount ?? 0, 'file')}, ${findings}${change}.`
}

/** Deterministic digest. Projects are sorted by name then id; all dynamic strings are HTML-escaped in `html`. */
export function buildDigest(input: {
  workspaceName: string
  projects: Array<{ id: string; name: string }>
  scans: Array<Record<string, unknown>>
  generatedAt: Date
}): Digest {
  const byProject = new Map<string, { latest: DigestScan | null; prior: DigestScan | null }>()
  for (const row of input.scans) {
    const id = String(row.project_id)
    const entry = byProject.get(id) ?? { latest: null, prior: null }
    if (Number(row.rn) === 1) entry.latest = toDigestScan(row)
    else if (Number(row.rn) === 2) entry.prior = toDigestScan(row)
    byProject.set(id, entry)
  }
  const projects = [...input.projects]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(p => buildProject(p, byProject.get(p.id)?.latest ?? null, byProject.get(p.id)?.prior ?? null))
  const scanned = projects.filter(p => p.latestScanId)
  const count = (d: HealthDirection) => scanned.filter(p => p.healthDirection === d).length
  const base = {
    projectCount: projects.length,
    scannedProjectCount: scanned.length,
    totalFindings: scanned.reduce((n, p) => n + (p.findingCounts?.total ?? 0), 0),
    criticalCount: scanned.reduce((n, p) => n + (p.findingCounts?.critical ?? 0), 0),
    highCount: scanned.reduce((n, p) => n + (p.findingCounts?.high ?? 0), 0),
    driftCount: scanned.reduce((n, p) => n + (p.driftCount ?? 0), 0),
    improvingCount: count('improving'),
    regressingCount: count('regressing'),
    stableCount: count('stable'),
    baselineCount: count('baseline')
  }
  const summary: DigestSummary = { ...base, headline: headlineFor(base) }
  const title = `Atlasmith weekly health digest: ${input.workspaceName}`
  const lines = projects.map(projectLine)
  const text = [title, '', summary.headline, ...(lines.length ? ['', ...lines.map(l => `- ${l}`)] : [])].join('\n') + '\n'
  const html = [
    `<h1>${escapeHtml(title)}</h1>`,
    `<p>${escapeHtml(summary.headline)}</p>`,
    ...(lines.length ? [`<ul>${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`] : [])
  ].join('\n')
  return { generatedAt: input.generatedAt.toISOString(), windowDays: DIGEST_WINDOW_DAYS, summary, projects, text, html }
}

/**
 * Loads and builds the digest for one workspace as seen by `viewer` (role + user id): projects are filtered
 * through hasProjectAccess, so restricted projects are hidden from unlisted members. Owners see everything.
 */
export async function loadWorkspaceDigest(
  query: WorkspaceQuery,
  workspaceId: string,
  workspaceName: string,
  viewer: { role: string; userId: string | null },
  generatedAt: Date
): Promise<Digest> {
  const projectRows = await query(
    `SELECT p.id, p.name, p.access_restricted,
            EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = p.id AND pm.user_id = $2) AS is_listed
     FROM projects p WHERE p.workspace_id = $1`,
    [workspaceId, viewer.userId ?? '']
  )
  const projects = projectRows.rows
    .filter(row => hasProjectAccess(viewer.role, row.access_restricted, row.is_listed))
    .map(row => ({ id: String(row.id), name: String(row.name ?? '') }))
  const visible = new Set(projects.map(p => p.id))
  const scans = (await query(DIGEST_SCANS_SQL, [workspaceId])).rows.filter(row => visible.has(String(row.project_id)))
  return buildDigest({ workspaceName, projects, scans, generatedAt })
}
