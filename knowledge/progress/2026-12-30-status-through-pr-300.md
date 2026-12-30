# Status: main through PR #300

**Date:** 2026-12-30 (Lisbon)  
**Product name:** Atlasmith (the GitHub repo is still [zohaib089/structura](https://github.com/zohaib089/structura))  
**`main` tip:** `a528823` (merge of [#300](https://github.com/zohaib089/structura/pull/300))

This note follows [`2026-12-29-status-through-pr-294.md`](./2026-12-29-status-through-pr-294.md). It covers the 6 PRs merged after that note, including [#295](https://github.com/zohaib089/structura/pull/295), which landed the earlier knowledge refresh.

## What landed on main

| PR | Merged (UTC) | What it did |
| --- | --- | --- |
| [#295](https://github.com/zohaib089/structura/pull/295) | 2026-12-29 14:44 | Refreshed `knowledge/` through #294 and added the Dec 29 status note. |
| [#296](https://github.com/zohaib089/structura/pull/296) | 2026-12-29 14:52 | Matched the VS Code graph animation to the web app by providing `EDGE_SIGNALS_KEY`, and made reopening after an edit refresh the existing graph quietly with an "Updating…" indicator. |
| [#297](https://github.com/zohaib089/structura/pull/297) | 2026-12-29 17:15 | Added optional sign-in with GitHub, together with `GET /api/auth/config`, `GET /api/auth/me` and migration `032_user_identities`. |
| [#298](https://github.com/zohaib089/structura/pull/298) | 2026-12-29 22:52 | Added optional sign-in with Google and GitLab on a shared OAuth provider layer. |
| [#299](https://github.com/zohaib089/structura/pull/299) | 2026-12-29 23:26 | Added a "Connected accounts" card to Settings so signed-in users can link and unlink GitHub, Google and GitLab. |
| [#300](https://github.com/zohaib089/structura/pull/300) | 2026-12-30 04:15 | Added graph highlighting that distinguishes incoming and outgoing links on hover or when a node is pinned. |

## Sign-in providers and connected accounts

Each provider is off until both its client ID and client secret are set. While it is off, its routes return 404 and its sign-in button is hidden. The implementation is in `apps/api/src/routes/oauth-routes.ts` and `apps/api/src/services/oauth-providers.ts`.

| Provider | Environment variables | Routes |
| --- | --- | --- |
| GitHub (#297) | `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`; optional `GITHUB_OAUTH_REDIRECT_URI` | `GET /api/auth/github/start`, `GET /api/auth/github/callback` |
| Google (#298) | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`; optional `GOOGLE_OAUTH_REDIRECT_URI` | `GET /api/auth/google/start`, `GET /api/auth/google/callback` |
| GitLab (#298) | `GITLAB_OAUTH_CLIENT_ID`, `GITLAB_OAUTH_CLIENT_SECRET`; optional `GITLAB_OAUTH_REDIRECT_URI` and `GITLAB_OAUTH_BASE_URL` | `GET /api/auth/gitlab/start`, `GET /api/auth/gitlab/callback` |

- The default callback URL is `FRONTEND_URL` plus `/api/auth/<provider>/callback`. `GITLAB_OAUTH_BASE_URL` defaults to `https://gitlab.com` and must be an https origin.
- Sign-in accepts only verified provider emails. The callback signs in an already linked user, links an existing user by email, or creates a new user. It uses the same sessions as email-code login and passes the session token to the dashboard in the URL fragment. Provider tokens are not stored.
- `GET /api/auth/config` returns `githubLogin`, `googleLogin` and `gitlabLogin`. `GET /api/auth/me` returns the signed-in user. Both routes were added in #297; #298 extended the config response.
- `GET /api/auth/identities` returns the user's linked identities and `canUnlink`, without tokens or provider user IDs.
- `GET /api/auth/<provider>/link/start` requires a signed-in user and returns an `authorizeUrl`. Linking uses the same callback as sign-in, and links the provider to the current user.
- `DELETE /api/auth/identities/:provider` unlinks a provider in a transaction. It returns `409 LAST_SIGN_IN_METHOD` if no verified email or other linked provider would remain.

Migrations, in `apps/api/src/db/migrations.ts`:

- `032_user_identities` (#297): adds `user_identities` and `user_auth_events`.
- `033_google_gitlab_auth_events` (#298): allows Google and GitLab sign-in events.
- `034_connected_accounts` (#299): adds `provider_login` and `provider_email` to `user_identities`, and the `auth.identity_unlinked` event.

## Graph link direction

- On hover, outgoing links (Uses) are amber and solid, incoming links (Used by) are blue and dashed, and other links are dimmed.
- Clicking a node, or pressing Enter or Space on it, pins the highlight. Esc, clicking empty canvas, clicking the node again or the × button clears it.
- The legend shows full-graph counts and, when the current view hides some links, how many are "not shown here".
- In Dependency Matrix, clicking a header highlights that file's row and column.

## Open items

- None of these PR descriptions lists open items.
