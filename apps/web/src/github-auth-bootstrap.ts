// Run before the router reads the initial URL.
import { consumeOAuthSession } from './services/oauth-auth'

consumeOAuthSession()
