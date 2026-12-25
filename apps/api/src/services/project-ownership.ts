import type { WorkspaceQuery } from '../db/types.js'

export const PROJECT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const PROJECT_NOT_FOUND = { success: false as const, code: 'PROJECT_NOT_FOUND' as const, message: 'Project not found.' }

/** True when the project exists inside this workspace (regardless of the caller's project access). */
export async function projectBelongsToWorkspace(query: WorkspaceQuery, workspaceId: string, projectId: string): Promise<boolean> {
  const result = await query('SELECT p.id FROM projects p WHERE p.id = $1 AND p.workspace_id = $2', [projectId, workspaceId])
  return result.rows.length > 0
}
