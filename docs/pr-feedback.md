# Atlasmith pull request feedback

Atlasmith can comment on pull requests in your own GitHub repository with what changed in the architecture: new rule breaks, new circular links, new hotspots, and what got better. It runs in your own GitHub Actions. Nothing is hosted by Atlasmith and no source code leaves the runner.

## Setup

Add this workflow file as `.github/workflows/atlasmith-pr-feedback.yml`:

```yaml
on: pull_request
permissions: { contents: read, pull-requests: write }
jobs:
  feedback:
    runs-on: ubuntu-latest
    steps:
      - uses: zohaib089/structura@<ref>
        with:
          fail-on-rule-breaks: "false"
```

Pin `<ref>` to a commit SHA. The action checks out the repository with full history, builds the Atlasmith CLI from the pinned action ref (the CLI is not published to npm, so this takes a little longer than an `npx` install), compares the pull request base and head commits, writes the comment to the job summary, and creates or updates one comment marked `<!-- atlasmith-pr-feedback -->`.

## Command

```sh
atlasmith ci --base <ref|dir|graph.json> [--head <ref|dir|graph.json>] [--out <file>] [--fail-on-rule-breaks]
```

`--head` defaults to the current directory. A directory is scanned in place, a file is read as `graph.json`, and anything else is treated as a git ref that is exported read-only and scanned. The Markdown goes to stdout, or to `--out`. `--fail-on-rule-breaks` exits 4 when the head has rule breaks from `atlasmith.yml` that the base does not. A hotspot is a file whose hotspot score is 80 or more.

## Action inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `fail-on-rule-breaks` | `false` | Fail the job when the head adds new `atlasmith.yml` rule breaks compared with the base. The comment is rendered first. |
| `github-token` | `${{ github.token }}` | Token used to post the sticky comment. |
| `working-directory` | `.` | Directory to run the comparison from. |
| `base` | pull request base commit | Base ref, directory, or `graph.json`. |
| `head` | pull request head commit | Head ref, directory, or `graph.json`. |
| `post-comment` | `true` | Post or update the sticky comment. |

Required permissions: `contents: read` and `pull-requests: write`.

## Fork pull requests

Use the `pull_request` trigger. Do not use `pull_request_target`: it gives workflows a write token while running in the base branch context, and checking out pull request code there is unsafe.

Pull requests from forks and from Dependabot get a read-only `GITHUB_TOKEN`, so the action skips posting the comment instead of failing. The same text is in the job summary. The comparison itself still runs, and `fail-on-rule-breaks` still applies.

## Relation to the PR architecture check

This repository's own pull requests are checked by `.github/workflows/pr-check.yml`, which uses `.github/actions/atlasmith-check` and a different comment (`<!-- atlasmith-pr-check -->`) focused on rule breaks and affected files. That workflow is unchanged. The feedback action is the smaller option for other repositories and adds circular links, hotspots, resolved items, and the quality score change.
