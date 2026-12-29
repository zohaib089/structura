// Run before the router reads the initial URL.
import { consumeGithubSession } from './services/github-auth'

consumeGithubSession()
