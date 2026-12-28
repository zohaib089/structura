/**
 * Authenticated downloads of workspace health and project health history.
 * GET /api/workspaces/:workspaceId/health/export?format=csv|json
 * GET /api/workspaces/:workspaceId/projects/:projectId/health/export?format=csv|json&limit=1..30
 */
import { getCurrentSession } from '../services/auth'
import { filenameFromContentDisposition } from './scan-export'

export type HealthExportFormat = 'csv' | 'json'

export const PROJECT_HEALTH_EXPORT_DEFAULT_LIMIT = 30

export function workspaceHealthExportUrl(workspaceId: string, format: HealthExportFormat): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/health/export?format=${format}`
}

/** Clamps the limit to the route contract (integer 1..30, default 30). */
export function normalizeHealthExportLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return PROJECT_HEALTH_EXPORT_DEFAULT_LIMIT
  return Math.min(30, Math.max(1, Math.trunc(limit)))
}

export function projectHealthExportUrl(
  workspaceId: string,
  projectId: string,
  format: HealthExportFormat,
  limit?: number
): string {
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/projects/${encodeURIComponent(projectId)}/health/export?format=${format}`
  return limit === undefined ? base : `${base}&limit=${normalizeHealthExportLimit(limit)}`
}

export function fallbackWorkspaceHealthFilename(format: HealthExportFormat): string {
  return `atlasmith-workspace-health.${format}`
}

export function fallbackProjectHealthFilename(format: HealthExportFormat): string {
  return `atlasmith-project-health-history.${format}`
}

export class HealthExportError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'HealthExportError'
    this.status = status
  }
}

async function serverMessage(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json()
    if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') {
      return (body as { message: string }).message
    }
  } catch {
    /* non-JSON error body */
  }
  return undefined
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.rel = 'noopener'
    link.style.display = 'none'
    document.body.appendChild(link)
    link.click()
    link.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

async function download(url: string, fallback: string): Promise<string> {
  const session = getCurrentSession()
  if (!session) throw new HealthExportError('Your session has expired. Please sign in again.', 401)
  let response: Response
  try {
    response = await fetch(url, { method: 'GET', headers: { Authorization: `Bearer ${session.token}` } })
  } catch {
    throw new HealthExportError('Network error.', 0)
  }
  if (!response.ok) {
    throw new HealthExportError((await serverMessage(response)) ?? `Request failed with status ${response.status}.`, response.status)
  }
  const filename = filenameFromContentDisposition(response.headers.get('content-disposition')) ?? fallback
  saveBlob(await response.blob(), filename)
  return filename
}

/** Downloads the workspace health export. Resolves with the saved filename. */
export function downloadWorkspaceHealthExport(workspaceId: string, format: HealthExportFormat): Promise<string> {
  return download(workspaceHealthExportUrl(workspaceId, format), fallbackWorkspaceHealthFilename(format))
}

/** Downloads the project health history export (limit 1..30). Resolves with the saved filename. */
export function downloadProjectHealthExport(
  workspaceId: string,
  projectId: string,
  format: HealthExportFormat,
  limit?: number
): Promise<string> {
  return download(projectHealthExportUrl(workspaceId, projectId, format, limit), fallbackProjectHealthFilename(format))
}
