// Compatibility exports for the shared OAuth sign-in implementation.
export {
  consumeGithubSession,
  fetchGithubLoginEnabled,
  githubLoginConfig,
  githubStartUrl,
  preloadGithubLoginConfig,
  takeGithubSessionFailure,
  waitForGithubSession
} from './oauth-auth'
