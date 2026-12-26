import { lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONFIG_FILE, loadArchitectureFromYaml } from '@atlasmith/engine'
import type { WorkspaceQuery } from '../db/types.js'

export interface WorkspaceRulesScanConfig {
  /** Absolute path to pass as scanRepository `configPath`, when workspace rules apply. */
  configPath?: string
  /** Removes the temporary config directory. Always safe to call. */
  cleanup: () => Promise<void>
}

export type RulesWarningLogger = (entry: { event: string; workspaceId: string; scanId: string }) => void

const noop = async () => undefined

async function isRegularFile(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isFile()
  } catch {
    return false
  }
}

/**
 * Workspace rules fallback for server scans. The repo's own root `atlasmith.yml` (regular file) wins.
 * Otherwise valid saved workspace rules are written (mode 0600) into a per-scan temp directory under
 * `<root>/.cache/`, which the engine ignores by default and which is inside the root because the engine
 * refuses config paths outside the scan root. Invalid stored rules are skipped with a warning.
 */
export async function prepareWorkspaceRulesConfig(
  query: WorkspaceQuery,
  workspaceId: string,
  scanId: string,
  rootDir: string,
  warn: RulesWarningLogger = entry => console.warn(JSON.stringify(entry)),
  projectId: string | null = null
): Promise<WorkspaceRulesScanConfig> {
  try {
    if (await isRegularFile(join(rootDir, CONFIG_FILE))) return { cleanup: noop }
    // The engine only auto-detects atlasmith.yml, so point it at a root .atlasmith.yml explicitly.
    const hidden = join(rootDir, `.${CONFIG_FILE}`)
    if (await isRegularFile(hidden)) return { configPath: hidden, cleanup: noop }
    let projectRow: Record<string, unknown> | undefined
    if (projectId) {
      projectRow = (await query(
        'SELECT rules_yaml FROM project_architecture_rules WHERE project_id = $1 AND workspace_id = $2',
        [projectId, workspaceId]
      )).rows[0]
    }
    const row = projectRow ?? (await query('SELECT rules_yaml FROM workspace_architecture_rules WHERE workspace_id = $1', [workspaceId])).rows[0]
    const yaml = row?.rules_yaml
    if (typeof yaml !== 'string' || !yaml.trim()) return { cleanup: noop }
    try {
      if (!loadArchitectureFromYaml(yaml, CONFIG_FILE)) throw new Error('no architecture section')
    } catch {
      warn({ event: projectRow ? 'project_rules.invalid' : 'workspace_rules.invalid', workspaceId, scanId })
      return { cleanup: noop }
    }
    const cacheDir = join(rootDir, '.cache')
    await mkdir(cacheDir, { recursive: true, mode: 0o700 })
    if (!(await lstat(cacheDir)).isDirectory()) return { cleanup: noop }
    const dir = await mkdtemp(join(cacheDir, 'atlasmith-workspace-rules-'))
    const cleanup = () => rm(dir, { recursive: true, force: true }).catch(() => undefined)
    const configPath = join(dir, CONFIG_FILE)
    await writeFile(configPath, yaml, { mode: 0o600, flag: 'wx' })
    return { configPath, cleanup }
  } catch {
    warn({ event: 'workspace_rules.unavailable', workspaceId, scanId })
    return { cleanup: noop }
  }
}
