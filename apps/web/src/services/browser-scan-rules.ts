import { getProjectRules, getWorkspaceRules } from '../api/workspace-rules'

/**
 * Fetches saved workspace architecture rules for local browser scans.
 * Degrades gracefully to `null` on 404, signed-out, or network failures so
 * offline/local scans still run uninterrupted.
 */
export async function fetchWorkspaceRulesForBrowserScan(workspaceId: string): Promise<string | null> {
  const trimmed = workspaceId.trim()
  if (!trimmed) return null
  try {
    const record = await getWorkspaceRules(trimmed)
    return record.rulesYaml && record.rulesYaml.trim().length > 0 ? record.rulesYaml : null
  } catch {
    return null
  }
}

export interface BrowserScanRules {
  rulesYaml: string | null
  source: 'project' | 'workspace' | 'none'
}

/** Fetches resolved rules for a project, or workspace rules when no project is selected. */
export async function fetchRulesForBrowserScan(workspaceId: string, projectId?: string | null): Promise<BrowserScanRules> {
  const project = projectId?.trim()
  if (!project || project === 'default') {
    const rulesYaml = await fetchWorkspaceRulesForBrowserScan(workspaceId)
    return { rulesYaml, source: rulesYaml ? 'workspace' : 'none' }
  }
  const workspace = workspaceId.trim()
  if (!workspace) return { rulesYaml: null, source: 'none' }
  try {
    const record = await getProjectRules(workspace, project)
    if (record.source !== 'none' && record.rulesYaml && record.rulesYaml.trim().length > 0) {
      return { rulesYaml: record.rulesYaml, source: record.source }
    }
  } catch {
    // Local scans remain available when saved rules cannot be fetched.
  }
  return { rulesYaml: null, source: 'none' }
}
