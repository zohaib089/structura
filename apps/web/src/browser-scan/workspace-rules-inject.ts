import type { ScanInputFile } from './input'
import type { ScanRulesSource } from './protocol'

const REPO_CONFIG_FILES = new Set(['atlasmith.yml', '.atlasmith.yml'])

/**
 * Checks whether the scanned repository already ships a root `atlasmith.yml` (or `.atlasmith.yml`).
 * When absent and saved workspace rules YAML is provided, injects a synthetic `atlasmith.yml`
 * so local browser scans enforce the workspace's saved architecture rules too.
 */
export function resolveBrowserScanFilesWithRules(
  files: readonly ScanInputFile[],
  workspaceRulesYaml?: string | null,
  savedRulesSource: 'project' | 'workspace' = 'workspace'
): { files: ScanInputFile[]; rulesSource: ScanRulesSource } {
  const hasRepoRules = files.some(file => REPO_CONFIG_FILES.has(file.path))
  if (hasRepoRules) {
    return { files: [...files], rulesSource: 'repo' }
  }
  const trimmed = workspaceRulesYaml?.trim()
  if (!trimmed) {
    return { files: [...files], rulesSource: 'none' }
  }
  const bytes = new TextEncoder().encode(workspaceRulesYaml as string)
  const synthetic: ScanInputFile = {
    path: 'atlasmith.yml',
    size: bytes.byteLength,
    source: bytes
  }
  return {
    files: [...files, synthetic],
    rulesSource: savedRulesSource
  }
}
