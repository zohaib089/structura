import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CLI_BIN, buildFixPlans, formatFixPlans, scanRepository, type FixPlan, type Graph } from '@atlasmith/engine'
import { EXIT, UsageError, type RunIo } from './cli-io.js'

const USAGE = `usage: ${CLI_BIN} fix [dir] [--rule <id>|--cycle] [--diff|--apply] [--json]`

export interface FixPatch {
  planId: string
  file: string
  line: number
  barrel: string
  diff: string
  /** Full new file content, used only by --apply. */
  after: string
}

const posix = (p: string) => p.split('\\').join('/')

function relativeSpecifier(fromFile: string, target: string): string {
  let rel = posix(relative(dirname(fromFile), target)).replace(/\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/, '')
  if (!rel.startsWith('.')) rel = `./${rel}`
  return rel
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function unifiedDiff(file: string, before: string, after: string): string {
  const a = before.split('\n')
  const b = after.split('\n')
  // Line-by-line replacement diff with 2 lines of context around each changed line.
  const changed: number[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) changed.push(i)
  const out = [`--- a/${file}`, `+++ b/${file}`]
  let i = 0
  while (i < changed.length) {
    let j = i
    while (j + 1 < changed.length && (changed[j + 1] as number) - (changed[j] as number) <= 5) j++
    const start = Math.max(0, (changed[i] as number) - 2)
    const end = Math.min(Math.max(a.length, b.length) - 1, (changed[j] as number) + 2)
    const aCount = Math.min(end, a.length - 1) - start + 1
    const bCount = Math.min(end, b.length - 1) - start + 1
    out.push(`@@ -${start + 1},${aCount} +${start + 1},${bCount} @@`)
    for (let k = start; k <= end; k++) {
      if (a[k] === b[k]) {
        if (a[k] !== undefined) out.push(` ${a[k]}`)
      } else {
        if (a[k] !== undefined) out.push(`-${a[k]}`)
        if (b[k] !== undefined) out.push(`+${b[k]}`)
      }
    }
    i = j + 1
  }
  return `${out.join('\n')}\n`
}

/**
 * Mechanical patch for a rule break: when an allowed barrel re-exports the imported file,
 * rewrite the import specifier to that barrel. Only simple `... from '<spec>'` lines are rewritten.
 */
export function buildFixPatches(root: string, graph: Graph, plans: readonly FixPlan[]): FixPatch[] {
  const patches: FixPatch[] = []
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  const fileOfNode = (id: string): string | undefined => {
    const n = nodes.get(id)
    if (!n) return undefined
    if (n.kind === 'file') return n.path
    if (n.kind === 'symbol') return n.file.replace(/^file:/, '')
    return undefined
  }
  for (const plan of plans) {
    if (plan.kind !== 'rule-break' || !plan.reexportCandidates?.length) continue
    for (const loc of plan.locations) {
      const edge = graph.edges.find(e =>
        (e.type === 'imports' || e.type === 'reexports') && 'span' in e && e.span.start.line === loc.line &&
        fileOfNode(e.source) === loc.file && 'specifier' in e)
      if (!edge || !('specifier' in edge)) continue
      const target = fileOfNode(edge.target)
      if (!target) continue
      const barrel = plan.reexportCandidates.find(c =>
        graph.edges.some(e => e.type === 'reexports' && fileOfNode(e.source) === c.barrel && fileOfNode(e.target) === target))
      if (!barrel || barrel.barrel === loc.file) continue
      const abs = join(root, loc.file)
      if (!existsSync(abs)) continue
      const before = patches.find(p => p.file === loc.file)?.after ?? readFileSync(abs, 'utf8')
      const lines = before.split('\n')
      const idx = loc.line - 1
      const line = lines[idx]
      if (line === undefined) continue
      const spec = (edge as { specifier: string }).specifier
      const re = new RegExp(`(\\bfrom\\s*|\\bimport\\s*\\(\\s*|\\brequire\\s*\\(\\s*)(['"])${escapeRe(spec)}\\2`)
      if (!re.test(line)) continue
      const next = relativeSpecifier(loc.file, barrel.barrel)
      lines[idx] = line.replace(re, (_m, lead: string, q: string) => `${lead}${q}${next}${q}`)
      const after = lines.join('\n')
      const original = readFileSync(abs, 'utf8')
      const existing = patches.findIndex(p => p.file === loc.file)
      const patch: FixPatch = { planId: plan.id, file: loc.file, line: loc.line, barrel: barrel.barrel, diff: '', after }
      if (existing >= 0) patches[existing] = patch
      else patches.push(patch)
      patch.diff = unifiedDiff(loc.file, original, after)
    }
  }
  return patches.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
}

export async function runFix(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        rule: { type: 'string' },
        cycle: { type: 'boolean', default: false },
        diff: { type: 'boolean', default: false },
        apply: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false }
      }
    })
  } catch (error) {
    throw new UsageError(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
  }
  if (parsed.positionals.length > 1) throw new UsageError(USAGE)
  if (parsed.values.rule !== undefined && parsed.values.cycle) throw new UsageError(`--rule and --cycle cannot be combined\n${USAGE}`)
  if (parsed.values.diff && parsed.values.apply) throw new UsageError(`--diff and --apply cannot be combined\n${USAGE}`)
  const root = resolve(io.cwd, parsed.positionals[0] ?? '.')
  const scratch = mkdtempSync(join(tmpdir(), `${CLI_BIN}-fix-`))
  let graph: Graph
  try {
    graph = (await scanRepository(root, { outDir: scratch, metaPath: null, receiptPath: null, noCache: true })).graph
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  let plans = buildFixPlans(graph)
  if (parsed.values.cycle) plans = plans.filter(p => p.kind === 'cycle')
  if (parsed.values.rule !== undefined) {
    const want = parsed.values.rule
    plans = plans.filter(p => p.id === want || p.id === `rule-break:${want}` || (p.kind === 'rule-break' && p.id.endsWith(`->${want}`)))
    if (plans.length === 0) throw new UsageError(`no rule break matches "${want}"`)
  }
  const patches = parsed.values.diff || parsed.values.apply ? buildFixPatches(root, graph, plans) : []
  if (parsed.values.apply) {
    for (const patch of patches) writeFileSync(join(root, patch.file), patch.after)
  }
  if (parsed.values.json) {
    io.stdout(`${JSON.stringify({ plans, patches: patches.map(({ after: _after, ...rest }) => rest), applied: parsed.values.apply ? patches.map(p => p.file) : [] })}\n`)
    return EXIT.ok
  }
  if (parsed.values.diff) {
    io.stdout(patches.length > 0 ? patches.map(p => p.diff).join('') : 'no mechanical patches\n')
    return EXIT.ok
  }
  let text = formatFixPlans(plans)
  if (parsed.values.apply) {
    text += patches.length > 0 ? `applied: ${patches.map(p => p.file).join(', ')}\n` : 'applied: nothing (no mechanical patches)\n'
  } else if (patches.length === 0 && plans.some(p => p.kind === 'rule-break')) {
    // plans only
  }
  io.stdout(text)
  return EXIT.ok
}
