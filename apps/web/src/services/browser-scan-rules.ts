import { getWorkspaceRules } from '../api/workspace-rules'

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
