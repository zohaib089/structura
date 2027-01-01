import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { GitRefError, exportGitRef, limitsFromEnv } from '@atlasmith/source-ingest'
import {
  CLI_BIN,
  CONFIG_FILE,
  PRODUCT_NAME,
  PRODUCT_SLUG,
  diffGraphs,
  findImpactedTests,
  parseGitNameStatus,
  readGraph,
  buildFixPlans,
  scanRepository,
  type ArchitectureFinding,
  type Graph,
  type GraphDiffFinding,
  type ImpactedTestsResult
} from '@atlasmith/engine'
import { readGitBaseChanges } from '@atlasmith/scan-analysis'
import { impactedTestsFromChanges } from './tests-for-command.js'
import { code, explainFinding } from './pr-comment.js'
import { EXIT, UsageError, type RunIo } from './cli-io.js'

/** Hidden marker that identifies the one sticky pull request feedback comment. */
export const PR_FEEDBACK_MARKER = `<!-- ${PRODUCT_SLUG}-pr-feedback -->`

/** GitHub rejects comment bodies over 65,536 characters; stay well below. */
const MAX_CHARS = 60_000
const MAX_LISTED = 20
/** A file is a hotspot when its hotspot score reaches this value (same threshold as the quality score). */
export const HOTSPOT_THRESHOLD = 80

export interface HotspotChange {
  path: string
  base: number | null
  head: number | null
}

export interface PrFeedback {
  newRuleBreaks: GraphDiffFinding[]
  resolvedRuleBreaks: GraphDiffFinding[]
  newCycles: string[][]
  resolvedCycles: string[][]
  newHotspots: HotspotChange[]
  resolvedHotspots: HotspotChange[]
  quality: { base: number; head: number; delta: number; baseGrade: string; headGrade: string } | null
  rulesDeclared: { base: boolean; head: boolean }
  headConfig: string
  /** First step of the fix plan for each new issue, keyed by module pair, sorted cycle members, or hotspot path. */
  suggestedFixes: { ruleBreaks: Record<string, string>; cycles: Record<string, string>; hotspots: Record<string, string> }
  impactedTests?: ImpactedTestsResult
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function hotspotScores(graph: Graph): Map<string, number> {
  const out = new Map<string, number>()
  for (const node of graph.nodes) {
    if (node.kind === 'file' && node.hotspot && node.hotspot.score >= HOTSPOT_THRESHOLD) out.set(node.path, node.hotspot.score)
  }
  return out
}

function allScores(graph: Graph): Map<string, number> {
  const out = new Map<string, number>()
  for (const node of graph.nodes) if (node.kind === 'file') out.set(node.path, node.hotspot?.score ?? 0)
  return out
}

/** Pure comparison of a base and a head graph for the pull request feedback comment. */
export function buildPrFeedback(base: Graph, head: Graph): PrFeedback {
  const diff = diffGraphs(base, head)
  const baseHot = hotspotScores(base)
  const headHot = hotspotScores(head)
  const baseAll = allScores(base)
  const headAll = allScores(head)
  const change = (path: string): HotspotChange => ({
    path,
    base: baseAll.get(path) ?? null,
    head: headAll.get(path) ?? null
  })
  const bq = base.quality?.project
  const hq = head.quality?.project
  return {
    newRuleBreaks: diff.violations.introduced,
    resolvedRuleBreaks: diff.violations.fixed,
    newCycles: diff.cycles.introduced,
    resolvedCycles: diff.cycles.resolved,
    newHotspots: [...headHot.keys()].filter(path => !baseHot.has(path)).sort(cmp).map(change),
    resolvedHotspots: [...baseHot.keys()].filter(path => !headHot.has(path)).sort(cmp).map(change),
    quality: bq && hq
      ? { base: bq.score, head: hq.score, delta: hq.score - bq.score, baseGrade: bq.grade, headGrade: hq.grade }
      : null,
    rulesDeclared: { base: base.architecture !== undefined, head: head.architecture !== undefined },
    headConfig: head.architecture?.config ?? CONFIG_FILE,
    suggestedFixes: suggestedFixes(head)
  }
}

function cycleKey(paths: readonly string[]): string {
  return [...paths].sort(cmp).join('\u0000')
}

function suggestedFixes(head: Graph): PrFeedback['suggestedFixes'] {
  const out: PrFeedback['suggestedFixes'] = { ruleBreaks: {}, cycles: {}, hotspots: {} }
  for (const plan of buildFixPlans(head)) {
    const step = plan.steps[0]
    if (step === undefined) continue
    if (plan.kind === 'rule-break') out.ruleBreaks[plan.id.slice('rule-break:'.length)] = step
    else if (plan.kind === 'cycle') out.cycles[cycleKey(plan.id.slice('cycle:'.length).split('|'))] = step
    else out.hotspots[plan.id.slice('hotspot:'.length)] = step
  }
  return out
}

function suggestedLine(text: string | undefined): string[] {
  return text === undefined ? [] : [`  - Suggested fix: ${text.replace(/`/g, "'")}`]
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`
}

function capped<T>(items: readonly T[], render: (item: T) => string[]): string[] {
  const lines = items.slice(0, MAX_LISTED).flatMap(render)
  if (items.length > MAX_LISTED) lines.push(`- ...and ${items.length - MAX_LISTED} more`)
  return lines
}

function signed(value: number): string {
  return value > 0 ? `+${value}` : String(value)
}

function scoreText(value: number | null): string {
  return value === null ? 'not present' : String(value)
}

function cycleText(cycle: readonly string[]): string {
  return cycle.map(path => code(path)).join(' ↔ ')
}

function asFinding(item: GraphDiffFinding): ArchitectureFinding {
  return item as unknown as ArchitectureFinding
}

export function renderPrFeedback(feedback: PrFeedback): string {
  const lines: string[] = [PR_FEEDBACK_MARKER, `## ${PRODUCT_NAME} pull request feedback`, '']
  const worse = feedback.newRuleBreaks.length + feedback.newCycles.length + feedback.newHotspots.length
  const better = feedback.resolvedRuleBreaks.length + feedback.resolvedCycles.length + feedback.resolvedHotspots.length
  const q = feedback.quality

  if (worse === 0 && better === 0) {
    lines.push('**No architecture change.** This pull request adds no new rule breaks, circular links, or hotspots, and resolves none.')
  } else if (worse === 0) {
    lines.push(`**Architecture improved.** This pull request resolves ${plural(better, 'existing issue')} and adds none.`)
  } else {
    lines.push(`**${plural(worse, 'new architecture issue')} in this pull request.**${better > 0 ? ` It also resolves ${plural(better, 'existing issue')}.` : ''}`)
  }
  if (!feedback.rulesDeclared.head) {
    lines.push('', `No architecture rules are declared on the head (${code(CONFIG_FILE)} is missing), so rule breaks cannot be checked there.`)
  } else if (!feedback.rulesDeclared.base) {
    lines.push('', `No architecture rules are declared on the base, so every rule break on the head counts as new.`)
  }

  lines.push('', '### New rule breaks', '')
  if (feedback.newRuleBreaks.length === 0) lines.push('None.')
  else lines.push(...capped(feedback.newRuleBreaks, item => {
    const explanation = explainFinding(asFinding(item), feedback.headConfig)
    return [`- ${explanation.summary}`, `  - Why it matters: ${explanation.why}`, `  - How to fix: ${explanation.fix}`, ...suggestedLine(feedback.suggestedFixes.ruleBreaks[`${item.from}->${item.to}`])]
  }))

  lines.push('', '### New circular links', '')
  if (feedback.newCycles.length === 0) lines.push('None.')
  else lines.push(...capped(feedback.newCycles, cycle => [`- ${cycleText(cycle)}`, ...suggestedLine(feedback.suggestedFixes.cycles[cycleKey(cycle)])]))

  lines.push('', '### New hotspots', '')
  if (feedback.newHotspots.length === 0) lines.push(`None. A hotspot is a file with a hotspot score of ${HOTSPOT_THRESHOLD} or more.`)
  else lines.push(...capped(feedback.newHotspots, item => [
    `- ${code(item.path)} hotspot score ${scoreText(item.base)} → ${scoreText(item.head)}. Many files depend on it or it depends on many, so changes here ripple widely.`,
    ...suggestedLine(feedback.suggestedFixes.hotspots[item.path])
  ]))

  lines.push('', '### What got better', '')
  const improved: string[] = []
  improved.push(...capped(feedback.resolvedRuleBreaks, item => [`- Resolved rule break: module ${code(item.from)} → module ${code(item.to)} (${code(item.rule)}) in ${code(item.file)}`]))
  improved.push(...capped(feedback.resolvedCycles, cycle => [`- Resolved circular link: ${cycleText(cycle)}`]))
  improved.push(...capped(feedback.resolvedHotspots, item => [`- No longer a hotspot: ${code(item.path)} (score ${scoreText(item.base)} → ${scoreText(item.head)})`]))
  if (improved.length === 0) lines.push('Nothing was resolved.')
  else lines.push(...improved)
  if (feedback.impactedTests) {
    const impacted = feedback.impactedTests
    if (impacted.total === 0) {
      lines.push('', '**Impacted tests (0)**')
    } else {
      lines.push('', '<details><summary>Impacted tests (' + String(impacted.total) + ')</summary>', '')
      const listed = impacted.tests.slice(0, MAX_LISTED)
      for (const item of listed) lines.push('- ' + code(item.test) + ' (distance ' + String(item.distance) + ')')
      if (impacted.total > listed.length) lines.push('- ...and ' + String(impacted.total - listed.length) + ' more')
      lines.push('', '</details>')
    }
  }

  if (q) {
    const word = q.delta > 0 ? 'improved' : q.delta < 0 ? 'dropped' : 'unchanged'
    lines.push('', `Quality score: ${q.base} (${q.baseGrade}) → ${q.head} (${q.headGrade}), ${word}${q.delta === 0 ? '' : ` by ${Math.abs(q.delta)}`} (${signed(q.delta)}).`)
  }

  lines.push('', '---', `<sub>Compared locally on the CI runner with ${code(`${CLI_BIN} ci`)}. No source code was uploaded anywhere. This comment updates on every push.</sub>`)
  let body = `${lines.join('\n')}\n`
  if (body.length > MAX_CHARS) body = `${body.slice(0, MAX_CHARS - 80)}\n\n_(Comment truncated.)_\n`
  return body
}

async function scanDirectory(dir: string): Promise<Graph> {
  const out = mkdtempSync(join(tmpdir(), 'pr-feedback-out-'))
  try {
    const output = await scanRepository(dir, { outDir: out, metaPath: null, noCache: true })
    return readGraph(output.graphJson).graph
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

/** Same resolution as `diff`: a graph.json file, a directory scanned in place, or a git ref exported read-only. */
async function loadGraphInput(spec: string, flag: string, cwd: string): Promise<Graph> {
  const path = resolve(cwd, spec)
  if (existsSync(path)) {
    if (statSync(path).isDirectory()) return scanDirectory(path)
    try {
      return readGraph(readFileSync(path, 'utf8')).graph
    } catch (error) {
      if (error instanceof Error && /ENOENT|EACCES/.test(error.message)) throw new UsageError(`cannot read ${flag}: ${spec}`)
      throw error
    }
  }
  let exported
  try {
    exported = await exportGitRef(cwd, spec, limitsFromEnv())
  } catch (error) {
    if (error instanceof GitRefError) throw new UsageError(`${flag} is not a graph.json, a directory, or a git ref in ${cwd}: ${spec}`)
    throw error
  }
  try {
    return await scanDirectory(exported.directory)
  } finally {
    await exported.cleanup()
  }
}

/** Fallback for graph/directory inputs: files whose graph metadata, symbols or dependencies differ. */
function changedFilesBetweenGraphs(base: Graph, head: Graph): string[] {
  const signatures = (graph: Graph): Map<string, string[]> => {
    const out = new Map<string, string[]>()
    const owner = new Map<string, string>()
    for (const node of graph.nodes) {
      if (node.kind === 'file') {
        owner.set(node.id, node.path)
        out.set(node.path, [JSON.stringify([node.language, node.lineCount, node.parse])])
      }
    }
    for (const node of graph.nodes) {
      if (node.kind !== 'symbol') continue
      const file = owner.get(node.file)
      if (file !== undefined) {
        owner.set(node.id, file)
        out.get(file)?.push(JSON.stringify(node))
      }
    }
    for (const edge of graph.edges) {
      if (edge.type !== 'imports' && edge.type !== 'reexports') continue
      const source = owner.get(edge.source)
      const target = owner.get(edge.target) ?? edge.target
      if (source !== undefined) out.get(source)?.push(JSON.stringify([edge.type, target]))
      const targetFile = owner.get(edge.target)
      if (targetFile !== undefined && targetFile !== source) out.get(targetFile)?.push('in:' + JSON.stringify([edge.type, source ?? edge.source]))
    }
    for (const list of out.values()) list.sort(cmp)
    return out
  }
  const a = signatures(base)
  const b = signatures(head)
  const changed: string[] = []
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    if (JSON.stringify(a.get(path)) !== JSON.stringify(b.get(path))) changed.push(path)
  }
  return changed.sort(cmp)
}

const USAGE = `usage: ${CLI_BIN} ci --base <ref|dir|graph.json> [--head <ref|dir|graph.json>] [--out <file>] [--fail-on-rule-breaks]`

export async function runCi(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: false,
      strict: true,
      options: {
        base: { type: 'string' },
        head: { type: 'string' },
        out: { type: 'string' },
        'fail-on-rule-breaks': { type: 'boolean', default: false }
      }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'invalid option'
    throw new UsageError(message)
  }
  if (parsed.values.base === undefined) throw new UsageError(USAGE)
  const base = await loadGraphInput(parsed.values.base, '--base', io.cwd)
  const head = await loadGraphInput(parsed.values.head ?? '.', '--head', io.cwd)
  const feedback = buildPrFeedback(base, head)
  const baseSpec = parsed.values.base
  const headSpec = parsed.values.head ?? '.'
  const baseIsGit = !existsSync(resolve(io.cwd, baseSpec))
  const headIsGit = !existsSync(resolve(io.cwd, headSpec))
  let fromGit = false
  if (baseIsGit && (headIsGit || parsed.values.head === undefined)) {
    try {
      const raw = await readGitBaseChanges(io.cwd, baseSpec, headIsGit ? headSpec : undefined)
      feedback.impactedTests = impactedTestsFromChanges(head, parseGitNameStatus(raw), { limit: MAX_LISTED })
      fromGit = true
    } catch {
      // The comment is still useful without git metadata; fall back to comparing the two graphs.
    }
  }
  if (!fromGit) feedback.impactedTests = findImpactedTests(head, changedFilesBetweenGraphs(base, head), { limit: MAX_LISTED })
  const body = renderPrFeedback(feedback)
  if (parsed.values.out !== undefined) {
    try {
      writeFileSync(resolve(io.cwd, parsed.values.out), body)
    } catch (error) {
      io.stderr(`${CLI_BIN} ci: cannot write --out ${parsed.values.out}: ${error instanceof Error ? error.message : String(error)}\n`)
      return EXIT.runtime
    }
  } else {
    io.stdout(body)
  }
  if (parsed.values['fail-on-rule-breaks'] && feedback.newRuleBreaks.length > 0) {
    io.stderr(`${CLI_BIN} ci: failing on ${plural(feedback.newRuleBreaks.length, 'new architecture rule break')}\n`)
    return EXIT.strict
  }
  return EXIT.ok
}
