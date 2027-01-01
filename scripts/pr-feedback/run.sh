#!/usr/bin/env bash
# Build the Atlasmith CLI from this action's own checkout and render the PR feedback comment.
set -euo pipefail

tooling="${ATLASMITH_ACTION_PATH:?}"
work="${RUNNER_TEMP:-/tmp}/atlasmith-pr-feedback"
mkdir -p "$work"

echo "Building the Atlasmith CLI from $tooling"
(cd "$tooling" && npm ci --ignore-scripts --no-audit --no-fund && npm run build)

root="${GITHUB_WORKSPACE:-.}/${ATLASMITH_WORKING_DIRECTORY:-.}"
cd "$root"

base="${INPUT_BASE:-}"
head="${INPUT_HEAD:-}"
[[ -n "$base" ]] || base="${PR_BASE_SHA:-}"
[[ -n "$head" ]] || head="${PR_HEAD_SHA:-}"
if [[ -z "$base" || -z "$head" ]]; then
  echo "::error::No base or head given, and this is not a pull request event. Set the base and head inputs."
  exit 2
fi

# Make sure both commits are present locally (a shallow checkout may lack the base).
for sha in "$base" "$head"; do
  if [[ "$sha" =~ ^[0-9a-f]{40}$ ]] && ! git cat-file -e "$sha^{commit}" 2>/dev/null; then
    git fetch --no-tags --quiet origin "$sha" || git fetch --no-tags --quiet --unshallow origin || true
  fi
done

args=(ci --base "$base" --head "$head" --out "$work/comment.md")
case "$(printf '%s' "${ATLASMITH_FAIL_ON_RULE_BREAKS:-false}" | tr '[:upper:]' '[:lower:]')" in
  true|yes|1) args+=(--fail-on-rule-breaks) ;;
esac

set +e
node "$tooling/packages/cli/dist/bin.js" "${args[@]}"
code=$?
set -e
if [[ "$code" -ne 0 && "$code" -ne 4 ]]; then
  echo "::error::atlasmith ci failed with exit code $code"
  exit "$code"
fi

cat "$work/comment.md"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  cat "$work/comment.md" >> "$GITHUB_STEP_SUMMARY"
fi
echo "comment_file=$work/comment.md" >> "$GITHUB_OUTPUT"
if [[ "$code" -eq 4 ]]; then
  echo "failed=true" >> "$GITHUB_OUTPUT"
else
  echo "failed=false" >> "$GITHUB_OUTPUT"
fi
