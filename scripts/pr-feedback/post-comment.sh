#!/usr/bin/env bash
# Create or update the sticky Atlasmith PR feedback comment. Only posts text; never runs repository code.
set -euo pipefail

body="${COMMENT_FILE:-}"
if [[ -z "$body" || ! -f "$body" ]]; then
  echo "No comment to post."
  exit 0
fi
if [[ -z "${PR_NUMBER:-}" ]]; then
  echo "Not a pull request event; skipping sticky comment. The same text is in the job summary."
  exit 0
fi
if [[ "${SKIP_COMMENT:-}" == "true" ]]; then
  echo "Skipping sticky comment (fork pull request or Dependabot: read-only token). The same text is in the job summary."
  exit 0
fi
if [[ -z "${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]]; then
  echo "No token available; skipping sticky comment. The same text is in the job summary."
  exit 0
fi

marker='<!-- atlasmith-pr-feedback -->'
if [[ "$(head -n 1 "$body")" != "$marker" ]]; then
  echo "::error::rendered comment does not start with the marker; refusing to post"
  exit 1
fi
if [[ "$(wc -c < "$body")" -gt 65000 ]]; then
  echo "::error::rendered comment is over the GitHub size limit"
  exit 1
fi

if ! ids="$(gh api --paginate "repos/$REPO/issues/$PR_NUMBER/comments" \
  --jq ".[] | select(.user.login == \"github-actions[bot]\" and (.body | startswith(\"$marker\"))) | .id")"; then
  echo "::warning::Could not list pull request comments (the token may be read-only). Skipping sticky comment. The same text is in the job summary."
  exit 0
fi
id="${ids%%$'\n'*}"
if [[ -n "$id" ]]; then
  gh api --method PATCH "repos/$REPO/issues/comments/$id" -F "body=@$body" > /dev/null \
    && echo "Updated comment $id" \
    || echo "::warning::Could not update the sticky comment. The same text is in the job summary."
else
  gh api --method POST "repos/$REPO/issues/$PR_NUMBER/comments" -F "body=@$body" > /dev/null \
    && echo "Created a new comment" \
    || echo "::warning::Could not create the sticky comment. The same text is in the job summary."
fi
exit 0
