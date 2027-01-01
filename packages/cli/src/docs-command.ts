import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  CLI_BIN,
  PRODUCT_NAME,
  PRODUCT_SLUG,
  compareStrings,
  scanRepository,
  suggestModuleDir,
  violationRule,
  type FileNode,
  type Graph,
  type SymbolNode
} from '@atlasmith/engine'
import { EXIT, UsageError, type RunIo } from './cli-io.js'

/**
 * Living architecture docs: one Markdown page per module plus an overview, each stamped with a
 * sha256 of the canonical graph slice it describes, so `docs --check` can tell when a page is stale.
 * Reuses the modules of the declared architecture config, or the rules-suggest folder modules,
 * and the module grouping of `export-docs`.
 */

export const DEFAULT_DOCS_DIR = 'docs/architecture'
export const STAMP_PREFIX = `<!-- ${PRODUCT_SLUG}-docs-freshness sha256:`
const STAMP_RE = new RegExp(`<!-- ${PRODUCT_SLUG}-docs-freshness sha256:([0-9a-f]{64}) -->`)
const HOTSPOT_THRESHOLD = 80
const MAX_LISTED = 40
const UNASSIGNED = 'unassigned'
const ROOT_MODULE = '(root)'

export interface DocsPage {
  /** File name inside the docs dir, e.g. `index.md` or `modules/engine.md`. */
  file: string
  stamp: string
  content: string
}

export interface DocsModel {
  moduleSource: 'config' | 'folders'
  pages: DocsPage[]
}

const cmp = compareStrings
const toPosix = (p: string) => p.split('\\').join('/')

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Stable JSON: object keys sorted, so the stamp does not depend on insertion order. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => cmp(a, b))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

function code(value: string): string {
  const clean = value.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '')
  return `\`${clean.replace(/`/g, "'")}\``
}

function plain(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').replace(/</g, '&lt;').trim()
}

export function moduleSlug(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slug || 'module'
}

interface ModuleInfo {
  name: string
  files: FileNode[]
}

function fileOfSymbol(symbol: SymbolNode): string {
  return symbol.file.replace(/^file:/, '')
}

function groupModules(graph: Graph, excludeDir: string): { source: 'config' | 'folders'; modules: ModuleInfo[] } {
  const declared = graph.architecture !== undefined
  const groups = new Map<string, FileNode[]>()
  for (const node of graph.nodes) {
    if (node.kind !== 'file') continue
    // The generated docs describe the code; they are not part of it, so writing them never makes them stale.
    if (excludeDir && (node.path === excludeDir || node.path.startsWith(`${excludeDir}/`))) continue
    const name = declared ? (node.module ?? UNASSIGNED) : (suggestModuleDir(node.path) ?? ROOT_MODULE)
    const list = groups.get(name) ?? []
    list.push(node)
    groups.set(name, list)
  }
  const modules = [...groups.entries()]
    .sort(([a], [b]) => cmp(a, b))
    .map(([name, files]) => ({ name, files: files.sort((a, b) => cmp(a.path, b.path)) }))
  return { source: declared ? 'config' : 'folders', modules }
}

/** Common directory prefix of a module's files, used to find its README. */
function moduleDir(files: readonly FileNode[]): string {
  const dirs = files.map(f => f.path.split('/').slice(0, -1))
  if (dirs.length === 0) return ''
  let prefix = dirs[0] as string[]
  for (const d of dirs.slice(1)) {
    let i = 0
    while (i < prefix.length && i < d.length && prefix[i] === d[i]) i++
    prefix = prefix.slice(0, i)
  }
  return prefix.join('/')
}

function readmeParagraph(root: string, dir: string): { path: string; text: string } | undefined {
  for (const name of ['README.md', 'readme.md', 'README.MD']) {
    const rel = dir ? `${dir}/${name}` : name
    const abs = join(root, rel)
    if (!existsSync(abs) || !statSync(abs).isFile()) continue
    const lines = readFileSync(abs, 'utf8').split(/\r?\n/)
    const para: string[] = []
    for (const raw of lines) {
      const line = raw.trim()
      if (line.startsWith('#') && para.length === 0) continue
      if (line === '') {
        if (para.length > 0) break
        continue
      }
      if (/^(```|<!--|\[!\[|!\[|<|\||---|===)/.test(line) || /^\[[^\]]+\]:/.test(line)) {
        if (para.length > 0) break
        continue
      }
      para.push(line.replace(/^>\s?/, ''))
    }
    const text = plain(para.join(' ')).slice(0, 400)
    if (text) return { path: rel, text }
  }
  return undefined
}

interface Dep {
  from: string
  to: string
  fromFile: string
  toFile: string
  type: string
}

export function buildLivingDocs(root: string, graph: Graph, docsDir = resolve(root, DEFAULT_DOCS_DIR)): DocsModel {
  const relDocs = toPosix(relative(root, docsDir))
  const excludeDir = relDocs && !relDocs.startsWith('..') ? relDocs : ''
  const { source, modules } = groupModules(graph, excludeDir)
  const moduleOfFile = new Map<string, string>()
  const pathOfId = new Map<string, string>()
  for (const m of modules) for (const f of m.files) {
    moduleOfFile.set(f.path, m.name)
    pathOfId.set(f.id, f.path)
  }
  const symbols = new Map<string, SymbolNode>()
  for (const n of graph.nodes) if (n.kind === 'symbol') symbols.set(n.id, n)
  const filePathOf = (id: string): string | undefined => pathOfId.get(id) ?? (symbols.has(id) ? fileOfSymbol(symbols.get(id) as SymbolNode) : undefined)

  const deps: Dep[] = []
  for (const e of graph.edges) {
    if (e.type !== 'imports' && e.type !== 'reexports') continue
    const fromFile = filePathOf(e.source)
    const toFile = filePathOf(e.target)
    if (!fromFile || !toFile || fromFile === toFile) continue
    const from = moduleOfFile.get(fromFile)
    const to = moduleOfFile.get(toFile)
    if (from === undefined || to === undefined) continue
    deps.push({ from, to, fromFile, toFile, type: e.type })
  }
  deps.sort((a, b) => cmp(a.fromFile, b.fromFile) || cmp(a.toFile, b.toFile) || cmp(a.type, b.type))

  const arch = graph.architecture
  const config = arch ? { configPath: arch.config, defaultPolicy: arch.defaultPolicy, modules: arch.modules } : undefined
  const declaredNames = arch ? arch.modules.map(m => m.name).sort(cmp) : []

  const slugs = new Map<string, string>()
  const used = new Set<string>()
  for (const m of modules) {
    let slug = moduleSlug(m.name)
    let n = 2
    while (used.has(slug)) slug = `${moduleSlug(m.name)}-${n++}`
    used.add(slug)
    slugs.set(m.name, slug)
  }
  const link = (name: string) => slugs.has(name) ? `modules/${slugs.get(name)}.md` : undefined

  const pages: DocsPage[] = []
  const overview: Array<{ name: string; files: number; stamp: string }> = []

  for (const m of modules) {
    const paths = new Set(m.files.map(f => f.path))
    const own = deps.filter(d => d.from === m.name || d.to === m.name)
    const outgoing = new Map<string, number>()
    const incoming = new Map<string, number>()
    for (const d of own) {
      if (d.from === m.name && d.to !== m.name) outgoing.set(d.to, (outgoing.get(d.to) ?? 0) + 1)
      if (d.to === m.name && d.from !== m.name) incoming.set(d.from, (incoming.get(d.from) ?? 0) + 1)
    }
    // Public entry points: files of this module imported or re-exported from another module.
    const externalImporters = new Map<string, Set<string>>()
    for (const d of own) {
      if (d.to !== m.name || d.from === m.name) continue
      const set = externalImporters.get(d.toFile) ?? new Set<string>()
      set.add(d.fromFile)
      externalImporters.set(d.toFile, set)
    }
    const entryFiles = m.files.filter(f => externalImporters.has(f.path) || f.entryCandidate !== undefined)
    const exportsByFile = new Map<string, SymbolNode[]>()
    for (const s of symbols.values()) {
      if (!s.exported || s.parent !== undefined) continue
      const file = fileOfSymbol(s)
      if (!paths.has(file)) continue
      const list = exportsByFile.get(file) ?? []
      list.push(s)
      exportsByFile.set(file, list)
    }
    for (const list of exportsByFile.values()) list.sort((a, b) => a.span.start.line - b.span.start.line || cmp(a.label, b.label))
    const hotspots = m.files.filter(f => (f.hotspot?.score ?? 0) >= HOTSPOT_THRESHOLD)
      .sort((a, b) => (b.hotspot?.score ?? 0) - (a.hotspot?.score ?? 0) || cmp(a.path, b.path))
    const findings = (arch?.findings ?? []).filter(f => f.from === m.name)
      .sort((a, b) => cmp(a.file, b.file) || a.line - b.line || cmp(a.to, b.to))

    const decl = arch?.modules.find(d => d.name === m.name)
    let allowed: string[] | null = null
    if (config && decl) {
      allowed = declaredNames.filter(t => violationRule(decl, m.name, t, config) === undefined)
    } else if (config && m.name !== UNASSIGNED) {
      allowed = declaredNames.filter(t => violationRule(undefined, m.name, t, config) === undefined)
    }

    const dir = moduleDir(m.files)
    const readme = readmeParagraph(root, dir)
    const summaries = [...new Set(m.files.map(f => f.docSummary).filter((s): s is string => !!s))].sort(cmp).slice(0, 3)
    const purpose = readme
      ? { source: `readme:${readme.path}`, text: readme.text }
      : summaries.length > 0
        ? { source: 'file-summaries', text: summaries.map(plain).join(' ') }
        : { source: 'neutral', text: `Module ${m.name} groups ${m.files.length} file${m.files.length === 1 ? '' : 's'}${dir ? ` under ${dir}/` : ''}. No README or file summary describes it.` }

    const slice = {
      module: m.name,
      moduleSource: source,
      purpose,
      files: m.files.map(f => [f.path, f.hotspot?.score ?? 0, f.docSummary ?? null, f.entryCandidate ?? null]),
      entries: entryFiles.map(f => [f.path, [...(externalImporters.get(f.path) ?? [])].sort(cmp)]),
      exports: [...exportsByFile.entries()].sort(([a], [b]) => cmp(a, b)).map(([file, list]) => [file, list.map(s => [s.label, s.symbolKind])]),
      deps: own.map(d => [d.fromFile, d.toFile, d.type]),
      allowed,
      declared: decl ? { allow: decl.allow ?? null, deny: decl.deny ?? null, policy: decl.policy ?? null } : null,
      findings: findings.map(f => [f.file, f.line, f.to, f.rule])
    }
    const stamp = sha256(canonicalJson(slice))
    overview.push({ name: m.name, files: m.files.length, stamp })

    const lines: string[] = [
      `${STAMP_PREFIX}${stamp} -->`,
      `<!-- Generated by ${CLI_BIN} docs. Do not edit by hand; regenerate instead. -->`,
      `# Module ${plain(m.name)}`,
      '',
      `[Overview](../index.md)`,
      '',
      '## Purpose',
      '',
      purpose.source.startsWith('readme:') ? `${purpose.text} _(from ${code(purpose.source.slice(7))})_` : purpose.text,
      '',
      '## Public entry points and exports',
      ''
    ]
    if (entryFiles.length === 0) lines.push('No file in this module is imported from another module, and no entry-point candidate was detected.')
    for (const f of entryFiles.slice(0, MAX_LISTED)) {
      const importers = [...(externalImporters.get(f.path) ?? [])].sort(cmp)
      const why = importers.length > 0 ? `imported by ${importers.length} file${importers.length === 1 ? '' : 's'} outside the module` : 'entry-point candidate'
      lines.push(`- ${code(f.path)} (${why})`)
      const ex = exportsByFile.get(f.path) ?? []
      if (ex.length > 0) lines.push(`  - exports: ${ex.slice(0, 15).map(s => code(s.label)).join(', ')}${ex.length > 15 ? `, and ${ex.length - 15} more` : ''}`)
    }
    if (entryFiles.length > MAX_LISTED) lines.push(`- ...and ${entryFiles.length - MAX_LISTED} more`)
    const otherExports = [...exportsByFile.entries()].filter(([file]) => !entryFiles.some(f => f.path === file)).sort(([a], [b]) => cmp(a, b))
    const exportCount = [...exportsByFile.values()].reduce((n, l) => n + l.length, 0)
    lines.push('', `${exportCount} exported top-level symbol${exportCount === 1 ? '' : 's'} in ${exportsByFile.size} file${exportsByFile.size === 1 ? '' : 's'}${otherExports.length > 0 ? `; ${otherExports.length} of those files ${otherExports.length === 1 ? 'is' : 'are'} not ${otherExports.length === 1 ? 'an entry point' : 'entry points'}` : ''}.`)

    lines.push('', '## Allowed vs actual dependencies', '')
    if (!config) lines.push(`No architecture rules are declared, so there is no allowed list. Modules come from the folder structure.`)
    else if (allowed === null) lines.push('This module is not declared in the architecture rules.')
    else lines.push(`Allowed: ${allowed.length > 0 ? allowed.map(code).join(', ') : 'none'}${decl?.allow ? ` (allow list in ${code(arch?.config ?? '')})` : ''}.`)
    lines.push('')
    if (outgoing.size === 0) lines.push('Actual outgoing dependencies: none.')
    else {
      lines.push('Actual outgoing dependencies:')
      for (const [to, count] of [...outgoing.entries()].sort(([a], [b]) => cmp(a, b))) {
        const broken = findings.some(f => f.to === to)
        const notAllowed = allowed !== null && !allowed.includes(to)
        lines.push(`- ${code(to)} (${count} import${count === 1 ? '' : 's'})${broken || notAllowed ? ' — not allowed' : ''}`)
      }
    }
    if (incoming.size > 0) lines.push('', `Used by: ${[...incoming.keys()].sort(cmp).map(code).join(', ')}.`)
    if (findings.length > 0) {
      lines.push('', 'Rule breaks:')
      for (const f of findings.slice(0, MAX_LISTED)) lines.push(`- ${code(f.file)} line ${f.line}: depends on ${code(f.to)} (${f.rule})`)
    }

    lines.push('', '## Hotspots', '')
    if (hotspots.length === 0) lines.push(`None. A hotspot is a file with a hotspot score of ${HOTSPOT_THRESHOLD} or more.`)
    for (const f of hotspots.slice(0, MAX_LISTED)) lines.push(`- ${code(f.path)} (score ${f.hotspot?.score ?? 0})`)
    lines.push('')
    pages.push({ file: `modules/${slugs.get(m.name)}.md`, stamp, content: `${lines.join('\n')}\n` })
  }

  const crossEdges = new Map<string, number>()
  for (const d of deps) if (d.from !== d.to) crossEdges.set(`${d.from}\u0000${d.to}`, (crossEdges.get(`${d.from}\u0000${d.to}`) ?? 0) + 1)
  const indexSlice = {
    moduleSource: source,
    modules: overview,
    edges: [...crossEdges.entries()].sort(([a], [b]) => cmp(a, b)),
    findings: (arch?.findings ?? []).length,
    config: arch ? { path: arch.config, defaultPolicy: arch.defaultPolicy ?? null, modules: arch.modules } : null
  }
  const indexStamp = sha256(canonicalJson(indexSlice))
  const index: string[] = [
    `${STAMP_PREFIX}${indexStamp} -->`,
    `<!-- Generated by ${CLI_BIN} docs. Do not edit by hand; regenerate instead. -->`,
    `# ${PRODUCT_NAME} architecture overview`,
    '',
    `${modules.length} module${modules.length === 1 ? '' : 's'}, ${source === 'config' ? `from the declared rules in ${code(arch?.config ?? '')}` : 'from the top-level folders (no architecture rules declared)'}.`,
    '',
    '| Module | Files | Page |',
    '| --- | ---: | --- |'
  ]
  for (const o of overview) index.push(`| ${plain(o.name).replace(/\|/g, '\\|')} | ${o.files} | [modules/${slugs.get(o.name)}.md](${link(o.name)}) |`)
  index.push('', '## Dependencies between modules', '')
  if (crossEdges.size === 0) index.push('None.')
  for (const [key, count] of [...crossEdges.entries()].sort(([a], [b]) => cmp(a, b))) {
    const [from, to] = key.split('\u0000') as [string, string]
    index.push(`- ${code(from)} → ${code(to)} (${count})`)
  }
  if (arch) index.push('', `Architecture rule breaks: ${(arch.findings ?? []).length}.`)
  index.push('')
  pages.unshift({ file: 'index.md', stamp: indexStamp, content: `${index.join('\n')}\n` })
  return { moduleSource: source, pages }
}

export interface HandWrittenDrift {
  file: string
  line: number
  reference: string
  reason: 'missing-file' | 'missing-symbol'
}

const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|py|go|rs|java|kt|kts|rb|php|cs|swift|scala|dart|c|cc|cpp|h|hpp|lua|vue|json|ya?ml|toml|md)$/

function listMarkdown(dir: string, base = dir): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listMarkdown(abs, base))
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(toPosix(relative(base, abs)))
  }
  return out
}

/**
 * Conservative drift scan of hand-written Markdown (pages without a freshness stamp).
 * Only backticked references that clearly point into the repository are checked:
 * - `path/to/file.ext` (contains a slash and a known extension) must exist;
 * - `path/to/file.ext#Symbol` must name an exported or declared symbol in that file.
 * Bare words, globs, URLs and paths whose first segment is not a top-level entry are ignored.
 */
export function findHandWrittenDrift(root: string, docsDir: string, graph: Graph): HandWrittenDrift[] {
  const out: HandWrittenDrift[] = []
  if (!existsSync(docsDir)) return out
  const topLevel = new Set(readdirSync(root))
  const symbolsByFile = new Map<string, Set<string>>()
  const fileOf = new Map<string, string>()
  for (const n of graph.nodes) if (n.kind === 'file') fileOf.set(n.id, n.path)
  for (const n of graph.nodes) {
    if (n.kind !== 'symbol') continue
    const file = fileOf.get(n.file)
    if (!file) continue
    const set = symbolsByFile.get(file) ?? new Set<string>()
    set.add(n.label)
    symbolsByFile.set(file, set)
  }
  for (const rel of listMarkdown(docsDir)) {
    const text = readFileSync(join(docsDir, rel), 'utf8')
    if (STAMP_RE.test(text)) continue
    const docRel = toPosix(relative(root, docsDir))
    text.split(/\r?\n/).forEach((line, i) => {
      for (const match of line.matchAll(/`([^`\n]+)`/g)) {
        const ref = (match[1] as string).trim()
        if (/[\s*{}<>$|()]/.test(ref) || /^[a-z]+:\/\//i.test(ref) || ref.startsWith('/') || ref.startsWith('.')) continue
        const [pathPart, symbol] = ref.split('#') as [string, string | undefined]
        if (!pathPart.includes('/') || !SOURCE_EXT.test(pathPart)) continue
        if (ref.split('#').length > 2) continue
        const first = pathPart.split('/')[0] as string
        if (!topLevel.has(first)) continue
        const exists = existsSync(join(root, pathPart)) || existsSync(join(root, docRel, pathPart))
        if (!exists) {
          out.push({ file: `${docRel}/${rel}`, line: i + 1, reference: ref, reason: 'missing-file' })
          continue
        }
        if (symbol !== undefined && /^[A-Za-z_$][\w$]*$/.test(symbol)) {
          const known = symbolsByFile.get(pathPart)
          if (known && !known.has(symbol)) out.push({ file: `${docRel}/${rel}`, line: i + 1, reference: ref, reason: 'missing-symbol' })
        }
      }
    })
  }
  return out
}

export interface DocsStatus {
  docsDir: string
  generated: boolean
  moduleSource: 'config' | 'folders'
  pages: Array<{ file: string; status: 'fresh' | 'stale' | 'missing'; expected: string; found: string | null }>
  stale: number
  drift: HandWrittenDrift[]
  orphanPages: string[]
}

export function docsStatus(root: string, docsDir: string, graph: Graph): DocsStatus {
  const model = buildLivingDocs(root, graph, docsDir)
  const pages = model.pages.map(p => {
    const abs = join(docsDir, p.file)
    if (!existsSync(abs)) return { file: p.file, status: 'missing' as const, expected: p.stamp, found: null }
    const found = STAMP_RE.exec(readFileSync(abs, 'utf8'))?.[1] ?? null
    return { file: p.file, status: found === p.stamp ? 'fresh' as const : 'stale' as const, expected: p.stamp, found }
  })
  const expected = new Set(model.pages.map(p => p.file))
  const orphanPages: string[] = []
  if (existsSync(docsDir)) {
    for (const rel of listMarkdown(docsDir)) {
      if (expected.has(rel)) continue
      if (STAMP_RE.test(readFileSync(join(docsDir, rel), 'utf8'))) orphanPages.push(rel)
    }
  }
  const rel = toPosix(relative(root, docsDir))
  const generated = existsSync(join(docsDir, 'index.md')) && STAMP_RE.test(readFileSync(join(docsDir, 'index.md'), 'utf8'))
  return {
    docsDir: !rel ? '.' : rel.startsWith('..') ? toPosix(docsDir) : rel,
    generated,
    moduleSource: model.moduleSource,
    pages,
    stale: pages.filter(p => p.status !== 'fresh').length + orphanPages.length,
    drift: findHandWrittenDrift(root, docsDir, graph),
    orphanPages
  }
}

export async function scanForDocs(root: string): Promise<Graph> {
  const scratch = mkdtempSync(join(tmpdir(), `${CLI_BIN}-docs-`))
  try {
    return (await scanRepository(root, { outDir: scratch, metaPath: null, receiptPath: null, noCache: true })).graph
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const USAGE = `usage: ${CLI_BIN} docs [dir] [--out <docs-dir>] [--check] [--json]`

export async function runDocs(argv: readonly string[], io: RunIo): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: { out: { type: 'string' }, check: { type: 'boolean' }, json: { type: 'boolean' } }
    })
  } catch (error) {
    throw new UsageError(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`)
  }
  if (parsed.positionals.length > 1) throw new UsageError(USAGE)
  const root = resolve(io.cwd, parsed.positionals[0] ?? '.')
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new UsageError(`not a directory: ${parsed.positionals[0] ?? '.'}\n${USAGE}`)
  const docsDir = resolve(root, parsed.values.out ?? DEFAULT_DOCS_DIR)
  const graph = await scanForDocs(root)

  if (parsed.values.check) {
    const status = docsStatus(root, docsDir, graph)
    if (parsed.values.json) io.stdout(`${JSON.stringify(status, null, 2)}\n`)
    else {
      const lines = [`docs freshness: ${status.stale} stale, ${status.drift.length} drift (${status.docsDir})`]
      if (!status.generated) lines.push(`no generated docs found in ${status.docsDir}; run ${CLI_BIN} docs to generate them`)
      for (const p of status.pages) if (p.status !== 'fresh') lines.push(`stale: ${p.file} (${p.status})`)
      for (const o of status.orphanPages) lines.push(`stale: ${o} (no longer describes a module)`)
      for (const d of status.drift) lines.push(`drift: ${d.file}:${d.line} ${d.reference} (${d.reason === 'missing-file' ? 'file no longer exists' : 'symbol no longer exists'})`)
      io.stdout(`${lines.join('\n')}\n`)
    }
    return status.stale > 0 || status.drift.length > 0 ? EXIT.strict : EXIT.ok
  }

  const model = buildLivingDocs(root, graph, docsDir)
  for (const page of model.pages) {
    const abs = join(docsDir, page.file)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, page.content, 'utf8')
  }
  const rel = toPosix(relative(root, docsDir))
  const relDir = !rel ? '.' : rel.startsWith('..') ? toPosix(docsDir) : rel
  if (parsed.values.json) io.stdout(`${JSON.stringify({ docsDir: relDir, moduleSource: model.moduleSource, pages: model.pages.map(p => ({ file: p.file, stamp: p.stamp })) }, null, 2)}\n`)
  else io.stdout(`wrote ${model.pages.length} pages to ${relDir}\n`)
  return EXIT.ok
}
