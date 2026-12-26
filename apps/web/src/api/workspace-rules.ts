import { getCurrentSession } from '../services/auth'

/** Saved workspace architecture rules as returned by GET/PUT /api/workspaces/:workspaceId/rules. */
export interface WorkspaceRulesRecord {
  rulesYaml: string | null
  updatedAt: string | null
  updatedBy: string | null
}

export type WorkspaceRulesErrorCode =
  | 'INVALID_RULES_YAML'
  | 'RULES_YAML_TOO_LARGE'
  | 'FORBIDDEN'
  | 'SIGNED_OUT'
  | 'NOT_FOUND'
  | 'NETWORK'
  | 'UNKNOWN'

/** Structured rules API failure that keeps the HTTP status, server code and server message. */
export class WorkspaceRulesApiError extends Error {
  readonly status: number
  readonly code: WorkspaceRulesErrorCode
  readonly serverCode: string | null
  readonly serverMessage: string | null

  constructor(
    message: string,
    status: number,
    code: WorkspaceRulesErrorCode,
    serverCode: string | null = null,
    serverMessage: string | null = null
  ) {
    super(message)
    this.name = 'WorkspaceRulesApiError'
    this.status = status
    this.code = code
    this.serverCode = serverCode
    this.serverMessage = serverMessage
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function classify(status: number, serverCode: string | null): WorkspaceRulesErrorCode {
  if (serverCode === 'INVALID_RULES_YAML') return 'INVALID_RULES_YAML'
  if (serverCode === 'RULES_YAML_TOO_LARGE') return 'RULES_YAML_TOO_LARGE'
  if (status === 401) return 'SIGNED_OUT'
  if (status === 403) return 'FORBIDDEN'
  if (status === 404) return 'NOT_FOUND'
  if (status === 413) return 'RULES_YAML_TOO_LARGE'
  if (status === 400) return 'INVALID_RULES_YAML'
  return 'UNKNOWN'
}

async function rulesRequest(workspaceId: string, method: 'GET' | 'PUT' | 'DELETE', body?: unknown, projectId?: string): Promise<unknown> {
  const session = getCurrentSession()
  if (!session) throw new WorkspaceRulesApiError('Authentication required.', 401, 'SIGNED_OUT')
  const headers: Record<string, string> = { Authorization: `Bearer ${session.token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let response: Response
  try {
    const scope = projectId === undefined ? '' : `/projects/${encodeURIComponent(projectId)}`
    response = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}${scope}/rules`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
  } catch {
    throw new WorkspaceRulesApiError('The rules request could not reach the server.', 0, 'NETWORK')
  }
  const payload = await readJson(response)
  if (!response.ok || (isRecord(payload) && payload.success === false)) {
    const serverCode = isRecord(payload) && typeof payload.code === 'string' ? payload.code : null
    const serverMessage = isRecord(payload) && typeof payload.message === 'string' ? payload.message : null
    throw new WorkspaceRulesApiError(
      serverMessage ?? `Rules request failed with status ${response.status}.`,
      response.status,
      classify(response.status, serverCode),
      serverCode,
      serverMessage
    )
  }
  return payload
}

function parseRecord(payload: unknown): WorkspaceRulesRecord {
  if (!isRecord(payload)) return { rulesYaml: null, updatedAt: null, updatedBy: null }
  return {
    rulesYaml: typeof payload.rulesYaml === 'string' ? payload.rulesYaml : null,
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : null,
    updatedBy: typeof payload.updatedBy === 'string' ? payload.updatedBy : null
  }
}

/** GET /api/workspaces/:workspaceId/rules — any workspace member. */
export async function getWorkspaceRules(workspaceId: string): Promise<WorkspaceRulesRecord> {
  return parseRecord(await rulesRequest(workspaceId, 'GET'))
}

/** PUT /api/workspaces/:workspaceId/rules with `{ rulesYaml }` — owners and admins only. */
export async function saveWorkspaceRules(workspaceId: string, rulesYaml: string): Promise<WorkspaceRulesRecord> {
  return parseRecord(await rulesRequest(workspaceId, 'PUT', { rulesYaml }))
}

/** DELETE /api/workspaces/:workspaceId/rules — owners and admins only; idempotent. */
export async function clearWorkspaceRules(workspaceId: string): Promise<void> {
  await rulesRequest(workspaceId, 'DELETE')
}

export interface ProjectRulesRecord {
  success: true
  source: 'project' | 'workspace' | 'none'
  rulesYaml: string | null
  updatedAt: string | null
  hasProjectOverride: boolean
}

function parseProjectRules(payload: unknown): ProjectRulesRecord {
  if (
    !isRecord(payload) ||
    payload.success !== true ||
    (payload.source !== 'project' && payload.source !== 'workspace' && payload.source !== 'none') ||
    !(typeof payload.rulesYaml === 'string' || payload.rulesYaml === null) ||
    !(typeof payload.updatedAt === 'string' || payload.updatedAt === null) ||
    typeof payload.hasProjectOverride !== 'boolean'
  ) {
    throw new WorkspaceRulesApiError('The project rules response was invalid.', 200, 'UNKNOWN')
  }
  return {
    success: true,
    source: payload.source,
    rulesYaml: payload.rulesYaml,
    updatedAt: payload.updatedAt,
    hasProjectOverride: payload.hasProjectOverride
  }
}

/** GET resolved project rules: project override, then workspace rules, then none. */
export async function getProjectRules(workspaceId: string, projectId: string): Promise<ProjectRulesRecord> {
  return parseProjectRules(await rulesRequest(workspaceId, 'GET', undefined, projectId))
}

/** PUT { rulesYaml } — owners and admins only. */
export async function saveProjectRules(workspaceId: string, projectId: string, rulesYaml: string): Promise<ProjectRulesRecord> {
  return parseProjectRules(await rulesRequest(workspaceId, 'PUT', { rulesYaml }, projectId))
}

/** DELETE clears the project override and returns the resolved fallback. */
export async function clearProjectRules(workspaceId: string, projectId: string): Promise<ProjectRulesRecord> {
  return parseProjectRules(await rulesRequest(workspaceId, 'DELETE', undefined, projectId))
}
