import type { FastifyInstance } from 'fastify'
import type { WorkspaceDatabase } from '../db/types.js'
import type { OAuthFetch } from '../services/oauth-providers.js'
import { registerOAuthRoutes, type OAuthOptions } from './oauth-routes.js'

export { safeReturnPath } from './oauth-routes.js'
export type GitHubFetch = OAuthFetch
export type GitHubOAuthOptions = OAuthOptions

/** Compatibility entry point for the generic OAuth sign-in routes. */
export function registerGitHubOAuthRoutes(app: FastifyInstance, database: WorkspaceDatabase, options: GitHubOAuthOptions = {}): void {
  registerOAuthRoutes(app, database, options)
}
