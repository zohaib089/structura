import type { FastifyReply } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import { verifyWorkspaceApiToken } from '../services/workspace-api-tokens.js'

/** Caller of a rules endpoint. A token whose creator was deleted has a null userId. */
export interface RulesCaller {
  userId: string | null
  apiTokenId?: string
}

/** Workspace-level API token access: GET requires rules:read; PUT and DELETE require rules:write. */
export async function rulesTokenCaller(
  database: WorkspaceDatabase, apiToken: string, workspaceId: string, reply: FastifyReply, write: boolean
): Promise<RulesCaller | null> {
  const verified = await verifyWorkspaceApiToken(database.query, apiToken, workspaceId, write ? 'rules:write' : 'rules:read')
  if (!verified.ok) {
    await reply.code(verified.status).send({ success: false, message: verified.message })
    return null
  }
  return { userId: verified.createdBy, apiTokenId: verified.tokenId }
}

export function tokenAuditDetails(actor: RulesCaller): Record<string, unknown> {
  return actor.apiTokenId ? { apiTokenId: actor.apiTokenId } : {}
}
