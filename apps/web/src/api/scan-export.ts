/**
 * Authenticated download of a scan's findings as CSV or SARIF 2.1.0.
 * GET /api/workspaces/:workspaceId/scans/:scanId/export?format=csv|sarif
 */
import { getCurrentSession } from '../services/auth'

export type FindingsExportFormat = 'csv' | 'sarif'

export function scanExportUrl(workspaceId: string, scanId: string, format: FindingsExportFormat): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/scans/${encodeURIComponent(scanId)}/export?format=${format}`
}

export function fallbackExportFilename(scanId: string, format: FindingsExportFormat): string {
  return `atlasmith-findings-${scanId}.${format === 'csv' ? 'csv' : 'sarif.json'}`
}

/** Reads the filename from a Content-Disposition header (filename* first, then filename). */
export function filenameFromContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header)
  if (star?.[1]) {
    try {
      return clean(decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')))
    } catch {
      /* fall through to plain filename */
    }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]+)/i.exec(header)
  const value = plain ? (plain[2] ?? plain[1]) : null
  return value ? clean(value.trim()) : null
}

function clean(name: string): string | null {
  const base = name.split(/[\\/]/).pop()?.trim() ?? ''
  return base.length > 0 ? base : null
}

/** Fetches the export and saves it through a temporary object URL. Returns the saved filename. */
export async function downloadScanFindingsExport(
  workspaceId: string,
  scanId: string,
  format: FindingsExportFormat
): Promise<string> {
  const session = getCurrentSession()
  if (!session) throw new Error('Your session has expired. Please sign in again.')
  const response = await fetch(scanExportUrl(workspaceId, scanId, format), {
    headers: { Authorization: `Bearer ${session.token}` }
  })
  if (!response.ok) {
    let message: string | undefined
    try {
      const body: unknown = await response.json()
      if (body && typeof body === 'object' && typeof (body as { message?: unknown }).message === 'string') {
        message = (body as { message: string }).message
      }
    } catch {
      message = undefined
    }
    throw new Error(message ?? `Request failed with status ${response.status}.`)
  }
  const filename =
    filenameFromContentDisposition(response.headers.get('content-disposition')) ?? fallbackExportFilename(scanId, format)
  const blob = await response.blob()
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
  return filename
}
