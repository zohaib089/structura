import { getCurrentSession } from './auth'
import { listWorkspaces, type Workspace } from './workspaces'

/** The server refuses browser-scan uploads above this size (DEFAULT_BROWSER_SCAN_UPLOAD_LIMITS.maxBodyBytes). */
export const BROWSER_SCAN_SAVE_MAX_BYTES = 32 * 1024 * 1024

export type SaveScanResult =
  | { ok: true; scanId: string | null; workspaceId: string }
  | { ok: false; reason: 'signed-out' | 'too-large' | 'too-many' | 'gone' | 'failed'; retryAfterSeconds?: number }

export function isSignedIn(): boolean {
  return getCurrentSession() !== null
}

export async function loadSaveWorkspaces(): Promise<{ ok: true; workspaces: Workspace[] } | { ok: false; signedOut: boolean }> {
  if (!getCurrentSession()) return { ok: false, signedOut: true }
  try {
    return { ok: true, workspaces: await listWorkspaces() }
  } catch (error) {
    const status = (error as { status?: number }).status
    return { ok: false, signedOut: status === 401 }
  }
}

/**
 * Posts the scanned graph.json bytes as they came from the scan worker to
 * POST /api/workspaces/:id/scans/browser. The body is the graph document itself.
 */
export async function saveBrowserScan(workspaceId: string, graphBytes: Uint8Array): Promise<SaveScanResult> {
  const session = getCurrentSession()
  if (!session) return { ok: false, reason: 'signed-out' }
  if (graphBytes.byteLength > BROWSER_SCAN_SAVE_MAX_BYTES) return { ok: false, reason: 'too-large' }
  let response: Response
  try {
    response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}/scans/browser`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
      body: graphBytes as BodyInit
    })
  } catch {
    return { ok: false, reason: 'failed' }
  }
  if (response.status === 201) {
    let scanId: string | null = null
    try {
      const body = (await response.json()) as { scan?: { id?: unknown } }
      if (typeof body.scan?.id === 'string') scanId = body.scan.id
    } catch {
      scanId = null
    }
    return { ok: true, scanId, workspaceId }
  }
  if (response.status === 401) return { ok: false, reason: 'signed-out' }
  if (response.status === 413) return { ok: false, reason: 'too-large' }
  if (response.status === 429) {
    const retry = Number(response.headers.get('retry-after'))
    return { ok: false, reason: 'too-many', ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}) }
  }
  if (response.status === 404) return { ok: false, reason: 'gone' }
  return { ok: false, reason: 'failed' }
}
