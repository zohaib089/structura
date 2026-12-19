import type { WebLocale } from './locale'
import { storageKey } from '../../../../packages/brand/src/brand'

const LAST_WORKSPACE_KEY = 'last-workspace-id'

export type DashboardShellSection =
  | 'projects'
  | 'open-project'
  | 'project'
  | 'project-access'
  | 'project-graph'
  | 'scans'
  | 'scan-report'
  | 'scan-compare'
  | 'scan-graph'
  | 'workspace-scans'
  | 'settings'
  | 'members'
  | 'activity'

export function rememberLastWorkspaceId(workspaceId: string) {
  if (!workspaceId.trim()) return
  localStorage.setItem(storageKey(LAST_WORKSPACE_KEY), workspaceId)
}

export function readLastWorkspaceId(): string | null {
  return localStorage.getItem(storageKey(LAST_WORKSPACE_KEY))
}

export function workspaceRootPath(locale: WebLocale, workspaceId: string) {
  return `/${locale}/w/${encodeURIComponent(workspaceId)}`
}

export function openProjectPath(locale: WebLocale, workspaceId: string) {
  return `${workspaceRootPath(locale, workspaceId)}/new`
}

export function projectPath(locale: WebLocale, workspaceId: string, projectId: string) {
  return `${workspaceRootPath(locale, workspaceId)}/projects/${encodeURIComponent(projectId)}`
}

export function projectAccessPath(locale: WebLocale, workspaceId: string, projectId: string) {
  return `${projectPath(locale, workspaceId, projectId)}/access`
}

export function projectScansPath(locale: WebLocale, workspaceId: string, projectId: string) {
  return `${projectPath(locale, workspaceId, projectId)}/scans`
}

export function scanReportPath(
  locale: WebLocale,
  workspaceId: string,
  projectId: string,
  scanId: string,
  tab?: string
) {
  const base = `${projectPath(locale, workspaceId, projectId)}/scans/${encodeURIComponent(scanId)}`
  return tab ? `${base}/${encodeURIComponent(tab)}` : base
}

/** Compare a scan with an earlier one. Without `baseScanId` the view picks the previous scan of the project. */
export function scanComparePath(
  locale: WebLocale,
  workspaceId: string,
  projectId: string,
  scanId: string,
  baseScanId?: string
) {
  const path = `${scanReportPath(locale, workspaceId, projectId, scanId)}/compare`
  if (!baseScanId) return path
  return `${path}?${new URLSearchParams({ base: baseScanId }).toString()}`
}

export function scanGraphPath(
  locale: WebLocale,
  workspaceId: string,
  projectId: string,
  scanId: string,
  nodePath?: string
) {
  const path = scanReportPath(locale, workspaceId, projectId, scanId, 'graph')
  if (!nodePath?.trim()) return path
  const query = new URLSearchParams({ node: nodePath.replace(/^\/+/, '') })
  return `${path}?${query.toString()}`
}

/** Where to open a scan: browser scans have no server report, so they open straight on the graph. */
export function scanOpenPath(
  locale: WebLocale,
  workspaceId: string,
  projectId: string,
  scan: { id: string; source?: string | null }
) {
  return scan.source === 'browser'
    ? scanGraphPath(locale, workspaceId, projectId, scan.id)
    : scanReportPath(locale, workspaceId, projectId, scan.id)
}

export function projectGraphPath(locale: WebLocale, workspaceId: string, projectId: string, nodePath?: string) {
  const path = `${projectPath(locale, workspaceId, projectId)}/graph`
  if (!nodePath?.trim()) return path
  const query = new URLSearchParams({ node: nodePath.replace(/^\/+/, '') })
  return `${path}?${query.toString()}`
}

export function workspaceScansPath(locale: WebLocale, workspaceId: string) {
  return `${workspaceRootPath(locale, workspaceId)}/scans`
}

export function workspaceSettingsPath(locale: WebLocale, workspaceId: string) {
  return `${workspaceRootPath(locale, workspaceId)}/settings`
}

export function workspaceMembersPath(locale: WebLocale, workspaceId: string) {
  return `${workspaceRootPath(locale, workspaceId)}/members`
}

export function workspaceActivityPath(locale: WebLocale, workspaceId: string) {
  return `${workspaceRootPath(locale, workspaceId)}/activity`
}

export function resolveDashboardEntryPath(locale: WebLocale, workspaceIds: string[]): string {
  const remembered = readLastWorkspaceId()
  const workspaceId =
    (remembered && workspaceIds.includes(remembered) ? remembered : workspaceIds[0]) ?? ''
  if (!workspaceId) return workspaceRootPath(locale, 'pending')
  return workspaceRootPath(locale, workspaceId)
}
