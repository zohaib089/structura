import { getCurrentSession } from '../services/auth'
import type { ProjectScanCompare } from './scan-compare'
import type { Scan } from './scans'

export interface DriftScan {
  scanId: string
  createdAt: string | null
  ruleBreaks: number
  circularLinks: number
  hotspots: number
  qualityScore: number | null
  nodeCount: number
  edgeCount: number
}
export interface DriftRuleBreak { key: string; rule: string; source: string; target: string; message: string }
export interface DriftCycle { key: string; nodes: string[] }
export type DriftTrend = 'improved' | 'regressed' | 'unchanged'
export interface DriftDelta {
  ruleBreaks: number
  circularLinks: number
  hotspots: number
  qualityScore: number | null
  nodeCount: number
  edgeCount: number
}
export interface ScanDrift {
  success: true
  projectId: string
  base: DriftScan
  head: DriftScan
  delta: DriftDelta
  trend: DriftTrend
  newRuleBreaks: DriftRuleBreak[]
  resolvedRuleBreaks: DriftRuleBreak[]
  newCycles: DriftCycle[]
  resolvedCycles: DriftCycle[]
  compare?: ProjectScanCompare['compare']
}
export type ScanDriftResult =
  | { status: 'ok'; data: ScanDrift }
  | { status: 'insufficient'; code: 'INSUFFICIENT_SCANS'; message?: string }
  | { status: 'unavailable' }

type Rec = Record<string, unknown>
const rec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const nullableNum = (v: unknown): v is number | null => v === null || num(v)

function isScan(v: unknown): v is DriftScan {
  return rec(v) && typeof v.scanId === 'string' &&
    (v.createdAt === null || typeof v.createdAt === 'string') &&
    num(v.ruleBreaks) && num(v.circularLinks) && num(v.hotspots) && nullableNum(v.qualityScore)
}
function isRule(v: unknown): v is DriftRuleBreak {
  return rec(v) && ['key', 'rule', 'source', 'target', 'message'].every(k => typeof v[k] === 'string')
}
function isCycle(v: unknown): v is DriftCycle {
  return rec(v) && typeof v.key === 'string' && Array.isArray(v.nodes) && v.nodes.every(n => typeof n === 'string')
}

/** GET .../scans/compare. Omitting the pair compares the two latest succeeded scans. Never throws. */
export async function fetchScanDrift(
  workspaceId: string,
  projectId: string,
  options: { base?: string; head?: string; signal?: AbortSignal } = {}
): Promise<ScanDriftResult> {
  try {
    const session = getCurrentSession()
    if (!session) return { status: 'unavailable' }
    let query = ''
    if (options.base && options.head) {
      query = '?' + new URLSearchParams({ base: options.base, head: options.head }).toString()
    } else if (options.base || options.head) {
      return { status: 'unavailable' }
    }
    const response = await fetch(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/scans/compare${query}`,
      { headers: { Authorization: `Bearer ${session.token}` }, signal: options.signal }
    )
    const body: unknown = await response.json()
    if (!rec(body)) return { status: 'unavailable' }
    if (response.status === 409 && body.code === 'INSUFFICIENT_SCANS') {
      return {
        status: 'insufficient',
        code: 'INSUFFICIENT_SCANS',
        ...(typeof body.message === 'string' ? { message: body.message } : {})
      }
    }
    if (!response.ok || body.success !== true) return { status: 'unavailable' }
    const d = body.delta
    if (
      typeof body.projectId !== 'string' || !isScan(body.base) || !isScan(body.head) ||
      !rec(d) || !num(d.ruleBreaks) || !num(d.circularLinks) || !num(d.hotspots) || !nullableNum(d.qualityScore) ||
      (body.trend !== 'improved' && body.trend !== 'regressed' && body.trend !== 'unchanged') ||
      !Array.isArray(body.newRuleBreaks) || !body.newRuleBreaks.every(isRule) ||
      !Array.isArray(body.resolvedRuleBreaks) || !body.resolvedRuleBreaks.every(isRule) ||
      !Array.isArray(body.newCycles) || !body.newCycles.every(isCycle) ||
      !Array.isArray(body.resolvedCycles) || !body.resolvedCycles.every(isCycle)
    ) return { status: 'unavailable' }
    return { status: 'ok', data: body as unknown as ScanDrift }
  } catch {
    return { status: 'unavailable' }
  }
}

export type DriftSelection =
  | { kind: 'default' }
  | { kind: 'pair'; base: string; head: string }
  | { kind: 'insufficient' }
  | { kind: 'no-previous' }
  | { kind: 'hidden' }

/** Select the viewed scan and the succeeded scan immediately before it in the same project. */
export function selectDriftScans(scans: readonly Scan[], scanId: string | null, projectId: string): DriftSelection {
  const current = scanId ? scans.find(s => s.id === scanId) : undefined
  if (scanId && !current) return { kind: 'hidden' }
  if (current && current.status !== 'succeeded') return { kind: 'hidden' }
  const project = current?.projectId || (projectId !== 'default' ? projectId : null)
  const succeeded = scans
    .filter(s => s.status === 'succeeded' && (!project || s.projectId == null || s.projectId === project))
    .slice()
    .sort((a, b) => {
      const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt)
      if (diff) return diff
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
    })
  if (succeeded.length < 2) return { kind: 'insufficient' }
  const index = current ? succeeded.findIndex(s => s.id === current.id) : 0
  if (index === 0) return { kind: 'default' }
  const head = succeeded[index]
  const base = succeeded[index + 1]
  if (!head || !base) return { kind: 'no-previous' }
  return { kind: 'pair', base: base.id, head: head.id }
}
