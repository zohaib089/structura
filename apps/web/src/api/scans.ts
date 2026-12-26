import { getCurrentSession } from '../services/auth'
import type { GraphDocument } from '../viewer/graph-types'
import { readGraph } from '../viewer/read-graph'
import { moduleRollupToGraph, parseModuleRollup, parseModuleSubgraphSummary, type ModuleSubgraphSummary } from '../services/module-graph'

export type ScanStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
export type ScanStep = 'fetching' | 'scanning' | 'analysing' | 'saving'
export type ScanSource = 'git' | 'upload' | 'browser'

const SCAN_STEPS: ScanStep[] = ['fetching', 'scanning', 'analysing', 'saving']

/** Scan job as returned by the workspace scans API (PR #16 contract). */
export interface Scan {
  id: string
  workspaceId: string
  requestedBy: string
  source: ScanSource
  url: string | null
  branch: string | null
  status: ScanStatus
  step: ScanStep | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
  /** The project the scan belongs to, when the API says so. */
  projectId?: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function isNullableTimestamp(value: unknown): value is string | null {
  return value === null || isTimestamp(value)
}

function isScanStep(value: unknown): value is ScanStep | null {
  return value === null || (typeof value === 'string' && SCAN_STEPS.includes(value as ScanStep))
}

function parseScan(value: unknown): Scan {
  if (
    !isRecord(value) ||
    !isNonEmptyString(value.id) ||
    value.id.trim() !== value.id ||
    !isNonEmptyString(value.workspaceId) ||
    !isNonEmptyString(value.requestedBy) ||
    (value.source !== 'git' && value.source !== 'upload' && value.source !== 'browser') ||
    (value.url !== null && typeof value.url !== 'string') ||
    (value.branch !== null && typeof value.branch !== 'string') ||
    (value.status !== 'queued' &&
      value.status !== 'running' &&
      value.status !== 'succeeded' &&
      value.status !== 'failed' &&
      value.status !== 'cancelled') ||
    !isScanStep(value.step) ||
    (value.errorMessage !== null && typeof value.errorMessage !== 'string') ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.updatedAt) ||
    !isNullableTimestamp(value.startedAt) ||
    !isNullableTimestamp(value.finishedAt)
  ) {
    throw new Error('The scan response was invalid.')
  }
  return {
    id: value.id,
    workspaceId: value.workspaceId,
    requestedBy: value.requestedBy,
    source: value.source,
    url: value.url,
    branch: value.branch,
    status: value.status,
    step: value.step,
    errorMessage: value.errorMessage,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    startedAt: value.startedAt,
    finishedAt: value.finishedAt,
    ...(typeof value.projectId === 'string' || value.projectId === null ? { projectId: value.projectId } : {})
  }
}

async function readJsonResponse(response: Response): Promise<Record<string, unknown>> {
  let result: unknown
  try {
    result = await response.json()
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      throw new Error(`The API returned invalid JSON (HTTP ${response.status}).`)
    }
    throw cause
  }
  if (!isRecord(result)) {
    throw new Error(`The API response was invalid (HTTP ${response.status}).`)
  }
  return result
}

function apiFailureMessage(result: Record<string, unknown>, status: number): string {
  const message = typeof result.message === 'string' ? result.message : null
  return message ?? `Request failed with status ${status}.`
}

async function requestJson(
  path: string,
  method = 'GET',
  payload?: object
): Promise<Record<string, unknown>> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')

  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${session.token}`,
      ...(payload ? { 'Content-Type': 'application/json' } : {})
    },
    ...(payload ? { body: JSON.stringify(payload) } : {})
  })
  const result = await readJsonResponse(response)

  if (!response.ok || result.success !== true) {
    throw new Error(apiFailureMessage(result, response.status))
  }
  return result
}

function parseUniqueScans(records: unknown[]): Scan[] {
  const parsed = records.map(parseScan)
  const ids = new Set<string>()
  for (const scan of parsed) {
    if (ids.has(scan.id)) throw new Error('The scan response contained duplicate records.')
    ids.add(scan.id)
  }
  return parsed
}

function workspacePath(workspaceId: string): string {
  return `/workspaces/${encodeURIComponent(workspaceId)}/scans`
}

export async function listScans(workspaceId: string): Promise<Scan[]> {
  const result = await requestJson(workspacePath(workspaceId))
  if (!Array.isArray(result.scans)) throw new Error('The scan response was invalid.')
  return parseUniqueScans(result.scans)
}

/**
 * GET /api/workspaces/:workspaceId/projects/:projectId/scans?limit=N
 * Returns only the scans that belong to `projectId` (newest first). `limit` is an integer 1..100 (server default 25).
 */
export async function listProjectScans(workspaceId: string, projectId: string, limit?: number): Promise<Scan[]> {
  let query = ''
  if (limit !== undefined) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('limit must be an integer from 1 to 100.')
    }
    query = `?limit=${limit}`
  }
  const result = await requestJson(
    `/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/scans${query}`
  )
  if (!Array.isArray(result.scans)) throw new Error('The scan response was invalid.')
  return parseUniqueScans(result.scans)
}

export async function createGitScan(
  workspaceId: string,
  url: string,
  branch?: string,
  projectId?: string | null
): Promise<Scan> {
  const payload: { source: 'git'; url: string; branch?: string; project_id?: string } = { source: 'git', url }
  if (branch?.trim()) payload.branch = branch.trim()
  const scopedProjectId = projectId?.trim()
  if (scopedProjectId && scopedProjectId !== 'default') payload.project_id = scopedProjectId
  const result = await requestJson(workspacePath(workspaceId), 'POST', payload)
  return parseScan(result.scan)
}

export async function createUploadScan(
  workspaceId: string,
  archive: Blob,
  filename: string,
  projectId?: string | null
): Promise<Scan> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')

  const form = new FormData()
  form.append('source', 'upload')
  const scopedProjectId = projectId?.trim()
  if (scopedProjectId && scopedProjectId !== 'default') {
    form.append('project_id', scopedProjectId)
  }
  form.append('archive', archive, filename)

  const response = await fetch(`/api${workspacePath(workspaceId)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
    body: form
  })
  const result = await readJsonResponse(response)
  if (!response.ok || result.success !== true) {
    throw new Error(apiFailureMessage(result, response.status))
  }
  return parseScan(result.scan)
}

/** DELETE /api/workspaces/:workspaceId/scans/:scanId (owners and admins). Accepts 204 or { success: true }. */
export async function deleteScan(workspaceId: string, scanId: string): Promise<void> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')
  const response = await fetch(`/api${workspacePath(workspaceId)}/${encodeURIComponent(scanId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${session.token}` }
  })
  if (response.status === 204) return
  const result = await readJsonResponse(response)
  if (!response.ok || result.success !== true) throw new Error(apiFailureMessage(result, response.status))
}

export async function getScan(workspaceId: string, scanId: string): Promise<Scan> {
  const result = await requestJson(
    `${workspacePath(workspaceId)}/${encodeURIComponent(scanId)}`
  )
  return parseScan(result.scan)
}

export async function cancelScan(workspaceId: string, scanId: string): Promise<Scan> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')

  const response = await fetch(
    `/api${workspacePath(workspaceId)}/${encodeURIComponent(scanId)}/cancel`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}` }
    }
  )
  const result = await readJsonResponse(response)

  if (response.status === 409) {
    return getScan(workspaceId, scanId)
  }
  if (!response.ok || result.success !== true) {
    throw new Error(apiFailureMessage(result, response.status))
  }
  return parseScan(result.scan)
}

/** Thrown when the full scan graph is too large to fetch or render; callers fall back to the module overview. */
export class GraphTooLargeError extends Error {
  constructor(message = 'The full graph is too large.') {
    super(message)
    this.name = 'GraphTooLargeError'
  }
}

/** Thrown when ?level=subgraph names a module the scan does not contain (404 MODULE_NOT_FOUND). */
export class ModuleNotFoundError extends Error {
  constructor(message = 'Module not found.') {
    super(message)
    this.name = 'ModuleNotFoundError'
  }
}

/** Full graph (default) or module rollup (level 'module', optional depth 1-3) for a stored scan. */
export async function getScanGraph(
  workspaceId: string,
  scanId: string,
  options: { level?: 'full' | 'module'; depth?: number } = {}
): Promise<GraphDocument> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')

  const query = new URLSearchParams()
  if (options.level === 'module') {
    query.set('level', 'module')
    if (options.depth !== undefined) query.set('depth', String(options.depth))
  }
  const qs = query.toString()
  const response = await fetch(
    `/api${workspacePath(workspaceId)}/${encodeURIComponent(scanId)}/graph${qs ? '?' + qs : ''}`,
    {
      headers: { Authorization: `Bearer ${session.token}` }
    }
  )
  if (response.status === 413) throw new GraphTooLargeError()
  const result = await readJsonResponse(response)

  if (result.code === 'GRAPH_TOO_LARGE') throw new GraphTooLargeError(apiFailureMessage(result, response.status))
  if (!response.ok || result.success !== true) {
    throw new Error(apiFailureMessage(result, response.status))
  }
  if (options.level === 'module') {
    const rollup = parseModuleRollup(result.graph)
    if (!rollup) throw new Error('The module overview response was invalid.')
    return moduleRollupToGraph(rollup)
  }
  if (!isRecord(result.graph)) throw new Error('The scan graph response was invalid.')
  const parsed = readGraph(JSON.stringify(result.graph))
  if (!parsed.ok) {
    if (parsed.error.code === 'too-large') throw new GraphTooLargeError()
    throw new Error('The scan graph failed validation.')
  }
  return parsed.graph
}

/** Module rollup of a stored scan as a viewer GraphDocument. */
export function getScanModuleGraph(workspaceId: string, scanId: string, depth?: number): Promise<GraphDocument> {
  return getScanGraph(workspaceId, scanId, { level: 'module', depth })
}

export interface ScanModuleSubgraph {
  graph: GraphDocument
  subgraph: ModuleSubgraphSummary
}

/** One module's files plus boundary neighbours (?level=subgraph&module=<path>). */
export async function getScanModuleSubgraph(workspaceId: string, scanId: string, module: string): Promise<ScanModuleSubgraph> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')
  const query = new URLSearchParams({ level: 'subgraph', module })
  const response = await fetch(
    `/api${workspacePath(workspaceId)}/${encodeURIComponent(scanId)}/graph?${query.toString()}`,
    { headers: { Authorization: `Bearer ${session.token}` } }
  )
  const result = await readJsonResponse(response)
  const error = isRecord(result.error) ? result.error : null
  const code = typeof result.code === 'string' ? result.code : typeof error?.code === 'string' ? error.code : ''
  if (response.status === 413 || code === 'GRAPH_TOO_LARGE') throw new GraphTooLargeError()
  if (code === 'MODULE_NOT_FOUND') throw new ModuleNotFoundError()
  if (!response.ok || result.success !== true) throw new Error(apiFailureMessage(result, response.status))
  if (!isRecord(result.graph)) throw new Error('The module subgraph response was invalid.')
  const parsed = readGraph(JSON.stringify(result.graph))
  if (!parsed.ok) {
    if (parsed.error.code === 'too-large') throw new GraphTooLargeError()
    throw new Error('The module subgraph failed validation.')
  }
  const subgraph = parseModuleSubgraphSummary(result.subgraph, module)
  if (!subgraph) throw new Error('The module subgraph response was invalid.')
  return { graph: parsed.graph, subgraph }
}
