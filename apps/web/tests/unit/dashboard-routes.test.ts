import { describe, expect, it } from 'vitest'
import {
  openProjectPath,
  projectAccessPath,
  projectGraphPath,
  projectScansPath,
  readLastWorkspaceId,
  rememberLastWorkspaceId,
  resolveDashboardEntryPath,
  scanGraphPath,
  scanOpenPath,
  scanReportPath,
  workspaceActivityPath,
  workspaceMembersPath,
  workspaceRootPath,
  workspaceSettingsPath
} from '../../src/services/dashboard-routes'

describe('dashboard routes', () => {
  it('builds localized workspace paths', () => {
    expect(workspaceRootPath('en', 'ws-1')).toBe('/en/w/ws-1')
    expect(workspaceMembersPath('en', 'ws-1')).toBe('/en/w/ws-1/members')
    expect(workspaceActivityPath('en', 'ws-1')).toBe('/en/w/ws-1/activity')
    expect(workspaceSettingsPath('pt', 'ws-1')).toBe('/pt/w/ws-1/settings')
    expect(openProjectPath('pt', 'ws-1')).toBe('/pt/w/ws-1/new')
    expect(projectAccessPath('en', 'ws-1', 'proj-1')).toBe('/en/w/ws-1/projects/proj-1/access')
    expect(projectScansPath('en', 'ws-1', 'proj-1')).toBe('/en/w/ws-1/projects/proj-1/scans')
    expect(scanReportPath('en', 'ws-1', 'proj-1', 'scan-9', 'violations')).toBe(
      '/en/w/ws-1/projects/proj-1/scans/scan-9/violations'
    )
    expect(scanGraphPath('en', 'ws-1', 'proj-1', 'scan-9')).toBe(
      '/en/w/ws-1/projects/proj-1/scans/scan-9/graph'
    )
    expect(scanGraphPath('en', 'ws-1', 'proj-1', 'scan-9', 'src/app.ts')).toBe(
      '/en/w/ws-1/projects/proj-1/scans/scan-9/graph?node=src%2Fapp.ts'
    )
    expect(projectGraphPath('en', 'ws-1', 'proj-1')).toBe('/en/w/ws-1/projects/proj-1/graph')
    expect(projectGraphPath('en', 'ws-1', 'proj-1', 'src/main.ts')).toBe(
      '/en/w/ws-1/projects/proj-1/graph?node=src%2Fmain.ts'
    )
  })

  it('remembers and resolves the last workspace for dashboard entry', () => {
    localStorage.clear()
    rememberLastWorkspaceId('ws-remembered')
    expect(readLastWorkspaceId()).toBe('ws-remembered')
    expect(resolveDashboardEntryPath('en', ['ws-other', 'ws-remembered'])).toBe('/en/w/ws-remembered')
    expect(resolveDashboardEntryPath('en', ['ws-only'])).toBe('/en/w/ws-only')
    expect(resolveDashboardEntryPath('en', [])).toBe('/en/w/pending')
  })

  it('opens scans (including browser scans) on the report and falls back to the graph when no report', () => {
    expect(scanOpenPath('en', 'ws-1', 'default', { id: 'scan-b', source: 'browser' })).toBe(
      '/en/w/ws-1/projects/default/scans/scan-b'
    )
    expect(scanOpenPath('en', 'ws-1', 'default', { id: 'scan-b', source: 'browser', hasReport: true })).toBe(
      '/en/w/ws-1/projects/default/scans/scan-b'
    )
    expect(scanOpenPath('ur', 'ws-1', 'default', { id: 'scan-l', source: 'browser', hasReport: false })).toBe(
      '/ur/w/ws-1/projects/default/scans/scan-l/graph'
    )
    expect(scanOpenPath('pt', 'ws-1', 'p-1', { id: 'scan-g', source: 'git' })).toBe('/pt/w/ws-1/projects/p-1/scans/scan-g')
    expect(scanOpenPath('en', 'ws-1', 'default', { id: 'scan-u' })).toBe('/en/w/ws-1/projects/default/scans/scan-u')
  })
})
