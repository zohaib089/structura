import { getCurrentSession } from '../services/auth'

/** Atlasmith weekly project health digest (API contract from PR #213). */
export interface DigestSettings {
  workspaceId: string
  enabled: boolean
  dayOfWeek: number
  hourUtc: number
  updatedBy: string | null
  updatedAt: string | null
}
export interface DigestSettingsInput {
  enabled: boolean
  dayOfWeek: number
  hourUtc: number
}

export const DIGEST_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
export type DigestSeverity = typeof DIGEST_SEVERITIES[number]
export type DigestFindingCounts = { total: number } & Record<DigestSeverity, number>
export type DigestHealthDirection = 'improving' | 'stable' | 'regressing' | 'baseline'

export interface DigestDelta {
  fileCount: number
  edgeCount: number
  totalFindings: number | null
  critical: number | null
  high: number | null
  driftCount: number | null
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
  findingCounts: DigestFindingCounts | null
  driftCount: number | null
  delta: DigestDelta | null
  healthDirection: DigestHealthDirection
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
}
/** JSON preview. The server's text/html renderings are deliberately not kept: the UI renders via Vue templates only. */
export interface DigestPreview {
  generatedAt: string | null
  windowDays: number
  summary: DigestSummary
  projects: DigestProject[]
}

export class DigestApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
    this.name = 'DigestApiError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const num = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const numOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const isInt = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max

export function parseDigestSettings(value: unknown, workspaceId = ''): DigestSettings {
  const row = isRecord(value) ? value : {}
  const day = num(row.dayOfWeek, 1)
  const hour = num(row.hourUtc, 9)
  return {
    workspaceId: str(row.workspaceId) ?? workspaceId,
    enabled: row.enabled === true,
    dayOfWeek: isInt(day, 0, 6) ? day : 1,
    hourUtc: isInt(hour, 0, 23) ? hour : 9,
    updatedBy: str(row.updatedBy),
    updatedAt: str(row.updatedAt)
  }
}

function parseCounts(value: unknown): DigestFindingCounts | null {
  if (!isRecord(value)) return null
  return {
    total: num(value.total),
    critical: num(value.critical),
    high: num(value.high),
    medium: num(value.medium),
    low: num(value.low),
    info: num(value.info)
  }
}
function parseDelta(value: unknown): DigestDelta | null {
  if (!isRecord(value)) return null
  return {
    fileCount: num(value.fileCount),
    edgeCount: num(value.edgeCount),
    totalFindings: numOrNull(value.totalFindings),
    critical: numOrNull(value.critical),
    high: numOrNull(value.high),
    driftCount: numOrNull(value.driftCount),
    riskScore: numOrNull(value.riskScore)
  }
}
const DIRECTIONS: readonly DigestHealthDirection[] = ['improving', 'stable', 'regressing', 'baseline']
function parseProject(value: unknown): DigestProject | null {
  if (!isRecord(value) || typeof value.projectId !== 'string') return null
  const direction = DIRECTIONS.find(d => d === value.healthDirection) ?? 'baseline'
  return {
    projectId: value.projectId,
    projectName: str(value.projectName) ?? '',
    latestScanId: str(value.latestScanId),
    latestScanAt: str(value.latestScanAt),
    priorScanId: str(value.priorScanId),
    priorScanAt: str(value.priorScanAt),
    fileCount: numOrNull(value.fileCount),
    edgeCount: numOrNull(value.edgeCount),
    hasReport: value.hasReport === true,
    findingCounts: parseCounts(value.findingCounts),
    driftCount: numOrNull(value.driftCount),
    delta: parseDelta(value.delta),
    healthDirection: direction
  }
}

export function parseDigestPreview(body: Record<string, unknown>): DigestPreview {
  const s = isRecord(body.summary) ? body.summary : {}
  const projects = Array.isArray(body.projects)
    ? body.projects.map(parseProject).filter((p): p is DigestProject => p !== null)
    : []
  return {
    generatedAt: str(body.generatedAt),
    windowDays: num(body.windowDays, 7),
    summary: {
      projectCount: num(s.projectCount, projects.length),
      scannedProjectCount: num(s.scannedProjectCount),
      totalFindings: num(s.totalFindings),
      criticalCount: num(s.criticalCount),
      highCount: num(s.highCount),
      driftCount: num(s.driftCount),
      improvingCount: num(s.improvingCount),
      regressingCount: num(s.regressingCount),
      stableCount: num(s.stableCount),
      baselineCount: num(s.baselineCount)
    },
    projects
  }
}

async function readBody(response: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await response.json()
    return isRecord(body) ? body : {}
  } catch {
    return {}
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const session = getCurrentSession()
  if (!session) throw new DigestApiError('Your session has expired. Please sign in again.', 401)
  const headers: Record<string, string> = { Authorization: `Bearer ${session.token}`, Accept: 'application/json' }
  if (init.body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(path, { ...init, headers })
  const body = await readBody(response)
  if (!response.ok || body.success !== true) {
    throw new DigestApiError(str(body.message) ?? `Request failed (${response.status}).`, response.status)
  }
  return body
}

const base = (workspaceId: string) => `/api/workspaces/${encodeURIComponent(workspaceId)}`

export async function getDigestSettings(workspaceId: string): Promise<DigestSettings> {
  const body = await request(`${base(workspaceId)}/digest-settings`)
  return parseDigestSettings(body.settings, workspaceId)
}

/** PUT { enabled, dayOfWeek 0..6, hourUtc 0..23 }: owners/admins only (403 otherwise). */
export async function updateDigestSettings(workspaceId: string, payload: DigestSettingsInput): Promise<DigestSettings> {
  if (typeof payload.enabled !== 'boolean' || !isInt(payload.dayOfWeek, 0, 6) || !isInt(payload.hourUtc, 0, 23)) {
    throw new DigestApiError('Invalid digest settings.', 400)
  }
  const body = await request(`${base(workspaceId)}/digest-settings`, {
    method: 'PUT',
    body: JSON.stringify({ enabled: payload.enabled, dayOfWeek: payload.dayOfWeek, hourUtc: payload.hourUtc })
  })
  return parseDigestSettings(body.settings, workspaceId)
}

/** The preview route always answers JSON (summary + projects); no format parameter is needed. */
export async function getDigestPreview(workspaceId: string): Promise<DigestPreview> {
  return parseDigestPreview(await request(`${base(workspaceId)}/digest/preview`))
}

export interface SendTestDigestResult {
  success: true
  sent: boolean
  deliveredTo: string | null
  mailerConfigured: boolean
  preview: DigestPreview | null
}

/** POST send-test: owners/admins only; recipient is always the caller. 429 surfaces as DigestApiError(status 429). */
export async function sendTestDigest(workspaceId: string): Promise<SendTestDigestResult> {
  const body = await request(`${base(workspaceId)}/digest/send-test`, { method: 'POST', body: '{}' })
  return {
    success: true,
    sent: body.sent === true,
    deliveredTo: str(body.deliveredTo),
    mailerConfigured: body.mailerConfigured === true,
    preview: isRecord(body.preview) ? parseDigestPreview(body.preview) : null
  }
}
