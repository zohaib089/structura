#!/usr/bin/env node
/**
 * Public scale benchmark: shallow-fetch pinned real OSS repos into a cache outside the repo,
 * scan each with the built CLI cold (fresh cache dir) and warm (same cache dir), and record
 * files, LOC, nodes, edges, wall time, peak RSS and graph.json size.
 *
 *   npm run build && npm run bench [-- --only <name>] [-- --out <results.json>] [-- --cache <dir>]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cpus, platform, release, totalmem, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const cli = join(repoRoot, 'packages/cli/dist/bin.js')

/** Pinned commits, looked up with git ls-remote / the GitHub API. Never change without re-running. */
export const REPOS = [
  { name: 'zustand', size: 'small', language: 'TypeScript', repo: 'pmndrs/zustand', ref: 'v5.0.16', sha: '382d29c485e67018c06e75ec7235130d0968522c' },
  { name: 'express', size: 'medium', language: 'JavaScript', repo: 'expressjs/express', ref: 'HEAD@2027-01-01', sha: '2b40687138943154feb41dbf378b3c795db54c72' },
  { name: 'requests', size: 'medium', language: 'Python', repo: 'psf/requests', ref: 'HEAD@2027-01-01', sha: 'c184a0aa7339f34552864ca8adcd1b9b5191e9ea' },
  { name: 'gin', size: 'medium', language: 'Go', repo: 'gin-gonic/gin', ref: 'HEAD@2027-01-01', sha: '1e0a90bbf5ab102f80f1a133fbe9bd7c2f1c4295' }
]

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout.trim()
}

function ensureRepo(cache, entry) {
  const dir = join(cache, entry.name)
  if (existsSync(join(dir, '.git')) && git(dir, ['rev-parse', 'HEAD']) === entry.sha) return dir
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q'])
  git(dir, ['remote', 'add', 'origin', `https://github.com/${entry.repo}.git`])
  git(dir, ['fetch', '-q', '--depth', '1', 'origin', entry.sha])
  git(dir, ['checkout', '-q', 'FETCH_HEAD'])
  const head = git(dir, ['rev-parse', 'HEAD'])
  if (head !== entry.sha) throw new Error(`${entry.name}: expected ${entry.sha}, got ${head}`)
  return dir
}

/**
 * One CLI scan. Wall time and peak RSS come from scripts/scale-test/measure.py, which reports the
 * waited-for child's ru_maxrss (the same "Maximum resident set size" as `/usr/bin/time -v`).
 */
function scanOnce(root, outDir, cacheDir) {
  const r = spawnSync('python3', [
    join(repoRoot, 'scripts/scale-test/measure.py'), '--label', 'bench', '--',
    process.execPath, cli, 'scan', root, '--out', outDir, '--cache-dir', cacheDir
  ], { encoding: 'utf8' })
  const m = /exit=(\d+) wall_s=([\d.]+) .*max_rss_mib=(\d+)/.exec(r.stderr)
  if (!m) throw new Error(`scan did not report: ${r.stderr}`)
  if (m[1] !== '0') throw new Error(`scan of ${root} exited ${m[1]}`)
  return { wallMs: Number(m[2]) * 1000, peakRssMiB: Number(m[3]) }
}

function graphStats(outDir) {
  const path = join(outDir, 'graph.json')
  const graph = JSON.parse(readFileSync(path, 'utf8'))
  const files = graph.nodes.filter(n => n.kind === 'file')
  return {
    files: graph.summary.files,
    loc: files.reduce((n, f) => n + (f.lineCount ?? 0), 0),
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    graphBytes: statSync(path).size
  }
}

function machine() {
  const list = cpus()
  return {
    cpu: list[0]?.model.trim() ?? 'unknown',
    cores: list.length,
    ramGiB: Math.round((totalmem() / 2 ** 30) * 100) / 100,
    os: `${platform()} ${release()}`,
    node: process.version,
    atlasmithCommit: git(repoRoot, ['rev-parse', 'HEAD'])
  }
}

async function main() {
  if (!existsSync(cli)) throw new Error('build first: npm run build')
  const only = arg('--only')
  const cache = resolve(arg('--cache') ?? join(repoRoot, '..', '.scale-bench-cache'))
  const out = resolve(arg('--out') ?? join(repoRoot, 'benchmarks/results.json'))
  mkdirSync(cache, { recursive: true })
  const selected = REPOS.filter(r => !only || r.name === only)
  if (selected.length === 0) throw new Error(`unknown repo ${only}; known: ${REPOS.map(r => r.name).join(', ')}`)
  const results = []
  for (const entry of selected) {
    const dir = ensureRepo(cache, entry)
    const work = mkdtempSync(join(tmpdir(), 'atlasmith-bench-'))
    try {
      const scanCache = join(work, 'cache')
      const cold = scanOnce(dir, join(work, 'cold'), scanCache)
      const coldStats = graphStats(join(work, 'cold'))
      const warm = scanOnce(dir, join(work, 'warm'), scanCache)
      const warmStats = graphStats(join(work, 'warm'))
      results.push({
        name: entry.name,
        size: entry.size,
        language: entry.language,
        repo: entry.repo,
        ref: entry.ref,
        sha: entry.sha,
        ...coldStats,
        cold: { wallMs: Math.round(cold.wallMs), peakRssMiB: cold.peakRssMiB },
        warm: { wallMs: Math.round(warm.wallMs), peakRssMiB: warm.peakRssMiB },
        warmGraphBytes: warmStats.graphBytes
      })
      console.log(`${entry.name}: ${coldStats.files} files, cold ${Math.round(cold.wallMs)} ms, warm ${Math.round(warm.wallMs)} ms`)
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  mkdirSync(dirname(out), { recursive: true })
  const previous = only && existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')).results ?? [] : []
  const merged = only ? [...previous.filter(p => !results.some(r => r.name === p.name)), ...results].sort((a, b) => REPOS.findIndex(r => r.name === a.name) - REPOS.findIndex(r => r.name === b.name)) : results
  writeFileSync(out, `${JSON.stringify({ generatedAt: new Date().toISOString(), machine: machine(), results: merged }, null, 2)}\n`)
  console.log(`wrote ${out}`)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
