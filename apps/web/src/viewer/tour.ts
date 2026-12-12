import type { GraphIndex } from './overview'
import type { TourMessages, TourPlural } from './tour-messages'

/**
 * Story-mode guided tour, built only from graph.json facts (no model, no network).
 * Deterministic: the same graph and options always give the same tour.
 */

export type TourMode = 'entry' | 'hubs' | 'none'
export type TourKind = 'start' | 'hubStart' | 'hub' | 'connector' | 'leaf' | 'link' | 'risk' | 'wrap'

export interface TourFacts {
  name: string
  path: string
  /** Last folder name of the file, or null for files at the repository root. */
  folder: string | null
  /** Folder that holds most of the files this one uses (null when there is no clear one). */
  usesFolder: string | null
  out: number
  in: number
  /** Steps from the first stop (0 for the first stop). */
  depth: number
  findings: number
  hotspot: number
}

export interface TourStep {
  kind: TourKind
  /** Graph node to centre on. Null for the closing step. */
  nodeId: string | null
  facts: TourFacts
  /** Only on the closing step. */
  shown?: number
  total?: number
}

export interface Tour {
  mode: TourMode
  entryId: string | null
  /** Why this entry was chosen: an engine reason, a file name rule, or the graph shape. */
  entryReason: string | null
  steps: TourStep[]
}

export interface TourOptions {
  /** Weighted finding count per repo-relative path (optional; hotspots come from the graph). */
  findings?: ReadonlyMap<string, number>
  /** Most steps including the closing one. Default 9. */
  maxSteps?: number
}

const REASON_RANK: Record<string, number> = {
  'package-bin': 0,
  'package-main': 1,
  'package-exports': 2,
  'package-script': 3,
  'conventional-name': 4
}
const NAME_RANK: Record<string, number> = { main: 0, app: 1, server: 2, cli: 3, index: 4, __main__: 0, program: 0, application: 1 }
const CONVENTIONAL = /^(main|app|server|cli|index|__main__|program|application)\.[a-z0-9]+$/i
const PER_LAYER = 3

interface FileLinks {
  out: string[]
  in: string[]
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function folderOf(path: string): string | null {
  const parts = path.split('/')
  return parts.length > 1 ? (parts[parts.length - 2] ?? null) : null
}

/** File-to-file import links only, de-duplicated, sorted (deterministic). */
function fileLinks(index: GraphIndex): Map<string, FileLinks> {
  const links = new Map<string, FileLinks>()
  const files: string[] = []
  for (const node of index.document.nodes) {
    if (node.kind !== 'file') continue
    files.push(node.id)
    links.set(node.id, { out: [], in: [] })
  }
  for (const id of files) {
    const outSet = new Set<string>()
    for (const link of index.outgoing.get(id) ?? []) {
      if (link.unresolved || link.other === id || !links.has(link.other)) continue
      outSet.add(link.other)
    }
    const entry = links.get(id)!
    entry.out = [...outSet].sort(compare)
  }
  for (const id of files) {
    for (const target of links.get(id)!.out) links.get(target)!.in.push(id)
  }
  for (const entry of links.values()) entry.in.sort(compare)
  return links
}

function reach(start: string, links: Map<string, FileLinks>, both: boolean): Map<string, number> {
  const depth = new Map<string, number>([[start, 0]])
  const queue = [start]
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]!
    const entry = links.get(current)!
    const next = both ? [...entry.out, ...entry.in] : entry.out
    for (const other of next) {
      if (depth.has(other)) continue
      depth.set(other, depth.get(current)! + 1)
      queue.push(other)
    }
  }
  return depth
}

/** Pick the file the tour starts from. Returns null when no file clearly starts the app. */
export function detectTourEntry(index: GraphIndex): { id: string; reason: string } | null {
  const links = fileLinks(index)
  const files = index.document.nodes.filter((node) => node.kind === 'file' && 'path' in node)
  const reachSize = new Map<string, number>()
  const size = (id: string) => {
    let value = reachSize.get(id)
    if (value === undefined) {
      value = reach(id, links, false).size
      reachSize.set(id, value)
    }
    return value
  }
  const linked = (id: string) => (links.get(id)?.out.length ?? 0) > 0

  const isNoise = (path: string) => /(^|\/)(fixtures?|tests?|__tests__|e2e|mocks?|__mocks__|examples?)(\/|$)/i.test(path)
  const pathOf = (node: (typeof files)[number]) => ('path' in node ? node.path : '')
  const rank = (a: string, b: string) => compare(a, b)

  // 1) The scan marked it as an entry (package bin / main / exports, or a conventional name). Build scripts come last.
  const marked = files
    .filter((node) => node.kind === 'file' && node.entryCandidate && linked(node.id) && !isNoise(pathOf(node)))
    .map((node) => ({ node, reason: node.kind === 'file' ? (node.entryCandidate?.reason ?? '') : '' }))
  const strong = marked.filter((item) => item.reason !== 'package-script')
  if (strong.length > 0) {
    strong.sort(
      (a, b) =>
        size(b.node.id) - size(a.node.id) ||
        (REASON_RANK[a.reason] ?? 9) - (REASON_RANK[b.reason] ?? 9) ||
        rank(pathOf(a.node), pathOf(b.node))
    )
    return { id: strong[0]!.node.id, reason: strong[0]!.reason }
  }

  // 2) A conventional file name (main, app, server, cli, index). One that nothing else uses wins, then the biggest reach.
  const named = files
    .filter((node) => CONVENTIONAL.test(pathOf(node).split('/').pop() ?? '') && linked(node.id) && !isNoise(pathOf(node)))
    .map((node) => {
      const path = pathOf(node)
      return { node, path, base: (path.split('/').pop() ?? '').split('.')[0]!.toLowerCase() }
    })
  if (named.length > 0) {
    named.sort(
      (a, b) =>
        (links.get(a.node.id)!.in.length === 0 ? 0 : 1) - (links.get(b.node.id)!.in.length === 0 ? 0 : 1) ||
        size(b.node.id) - size(a.node.id) ||
        (NAME_RANK[a.base] ?? 9) - (NAME_RANK[b.base] ?? 9) ||
        a.path.split('/').length - b.path.split('/').length ||
        rank(a.path, b.path)
    )
    return { id: named[0]!.node.id, reason: 'file-name' }
  }

  // 2b) Only build scripts were marked: still a real starting point.
  const scripts = marked.filter((item) => item.reason === 'package-script')
  if (scripts.length > 0) {
    scripts.sort((a, b) => size(b.node.id) - size(a.node.id) || rank(pathOf(a.node), pathOf(b.node)))
    return { id: scripts[0]!.node.id, reason: 'package-script' }
  }

  // 3) Shape of the graph: used by nobody, uses the most.
  let best: { id: string; score: number } | null = null
  for (const node of files) {
    const entry = links.get(node.id)!
    if (entry.in.length > 0 || entry.out.length < 2) continue
    const score = size(node.id)
    if (!best || score > best.score || (score === best.score && compare(node.id, best.id) < 0)) best = { id: node.id, score }
  }
  return best ? { id: best.id, reason: 'graph-shape' } : null
}

function mostCommon(values: (string | null)[]): { value: string; share: number } | null {
  const counts = new Map<string, number>()
  let total = 0
  for (const value of values) {
    total += 1
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  let top: [string, number] | null = null
  for (const entry of [...counts.entries()].sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))) {
    top = entry
    break
  }
  return top && total > 0 ? { value: top[0], share: top[1] / total } : null
}

export function buildTour(index: GraphIndex, options: TourOptions = {}): Tour {
  const none: Tour = { mode: 'none', entryId: null, entryReason: null, steps: [] }
  const links = fileLinks(index)
  if (links.size < 2) return none
  const maxSteps = Math.max(3, options.maxSteps ?? 9)

  let entry = detectTourEntry(index)
  let mode: TourMode = 'entry'
  if (!entry) {
    // No clear start: begin with the most connected file and walk both ways.
    let hub: { id: string; degree: number } | null = null
    for (const [id, link] of links) {
      const degree = link.in.length + link.out.length
      if (degree === 0) continue
      if (!hub || degree > hub.degree || (degree === hub.degree && compare(id, hub.id) < 0)) hub = { id, degree }
    }
    if (!hub) return none
    entry = { id: hub.id, reason: 'most-connected' }
    mode = 'hubs'
  }

  const depths = reach(entry.id, links, mode === 'hubs')
  if (depths.size < 2) return none

  const node = (id: string) => index.nodesById.get(id)
  const pathOf = (id: string) => {
    const n = node(id)
    return n && 'path' in n ? n.path : id
  }
  const labelOf = (id: string) => {
    const n = node(id)
    return n?.label || pathOf(id).split('/').pop() || id
  }
  const hotspotOf = (id: string) => {
    const n = node(id)
    const hot = n && 'hotspot' in n ? (n as { hotspot?: { score?: number } }).hotspot : undefined
    return hot?.score ?? 0
  }
  const findingsOf = (id: string) => options.findings?.get(pathOf(id)) ?? 0

  const factsFor = (id: string): TourFacts => {
    const link = links.get(id)!
    const path = pathOf(id)
    const common = mostCommon(link.out.map((target) => folderOf(pathOf(target))))
    return {
      name: labelOf(id),
      path,
      folder: folderOf(path),
      usesFolder: common && common.share >= 0.5 && link.out.length >= 2 ? common.value : null,
      out: link.out.length,
      in: link.in.length,
      depth: depths.get(id) ?? 0,
      findings: findingsOf(id),
      hotspot: hotspotOf(id)
    }
  }
  const importance = (id: string) => {
    const link = links.get(id)!
    return link.in.length * 2 + link.out.length + hotspotOf(id) / 20 + findingsOf(id) / 2
  }

  const others = [...depths.keys()].filter((id) => id !== entry!.id)

  // One "needs care" stop: the most at-risk file the walk reaches.
  const riskScore = (id: string) => findingsOf(id) * 10 + hotspotOf(id)
  let risk: string | null = null
  for (const id of others) {
    const risky = findingsOf(id) > 0 || hotspotOf(id) >= 40
    if (!risky) continue
    if (!risk || riskScore(id) > riskScore(risk) || (riskScore(id) === riskScore(risk) && compare(id, risk) < 0)) risk = id
  }

  // Walk outwards layer by layer; inside a layer the most important file first, spreading across folders.
  const wanted = Math.max(1, maxSteps - 2 - (risk ? 1 : 0))
  const layers = new Map<number, string[]>()
  for (const id of others) {
    if (id === risk) continue
    const d = depths.get(id)!
    const list = layers.get(d) ?? []
    list.push(id)
    layers.set(d, list)
  }
  const used = new Set<string>()
  const picks: string[] = []
  const folderSeen = new Set<string>()
  const ordered = [...layers.keys()].sort((a, b) => a - b)
  for (const d of ordered) {
    const sorted = layers.get(d)!.sort((a, b) => importance(b) - importance(a) || compare(a, b))
    let taken = 0
    while (taken < PER_LAYER && picks.length < wanted) {
      const open = sorted.filter((id) => !used.has(id))
      if (open.length === 0) break
      const next = open.find((id) => !folderSeen.has(folderOf(pathOf(id)) ?? '.')) ?? open[0]!
      used.add(next)
      folderSeen.add(folderOf(pathOf(next)) ?? '.')
      picks.push(next)
      taken += 1
    }
  }
  // Still room: fill from the layers in order.
  for (const d of ordered) {
    for (const id of layers.get(d)!) {
      if (picks.length >= wanted) break
      if (!used.has(id)) {
        used.add(id)
        picks.push(id)
      }
    }
  }
  if (picks.length === 0 && !risk) return none
  picks.sort((a, b) => depths.get(a)! - depths.get(b)! || importance(b) - importance(a) || compare(a, b))

  const kindOf = (id: string): TourKind => {
    const link = links.get(id)!
    if (link.in.length >= 2 && link.in.length >= link.out.length) return 'hub'
    if (link.out.length >= 2) return 'connector'
    return link.out.length === 0 ? 'leaf' : 'link'
  }

  const steps: TourStep[] = [
    { kind: mode === 'hubs' ? 'hubStart' : 'start', nodeId: entry.id, facts: factsFor(entry.id) },
    ...picks.map((id): TourStep => ({ kind: kindOf(id), nodeId: id, facts: factsFor(id) }))
  ]
  if (risk) steps.push({ kind: 'risk', nodeId: risk, facts: factsFor(risk) })
  steps.push({
    kind: 'wrap',
    nodeId: null,
    facts: factsFor(entry.id),
    shown: steps.length,
    total: links.size
  })
  return { mode, entryId: entry.id, entryReason: entry.reason, steps }
}

export type TourSegment = { text: string; bdi: boolean }

function pick(text: TourPlural | string, n: number, locale: string): string {
  if (typeof text === 'string') return text
  let rule: string
  try {
    rule = new Intl.PluralRules(locale).select(n)
  } catch {
    rule = n === 1 ? 'one' : 'other'
  }
  return rule === 'one' ? text.one : text.other
}

/** Fill {name}/{folder} (shown in <bdi>) and plain {n}-style values. */
export function fillTourTemplate(template: string, values: Record<string, string | number>, bdiKeys: readonly string[] = ['name', 'folder']): TourSegment[] {
  const out: TourSegment[] = []
  const pattern = /\{([A-Za-z0-9]+)\}/g
  let last = 0
  for (const match of template.matchAll(pattern)) {
    if (match.index > last) out.push({ text: template.slice(last, match.index), bdi: false })
    const key = match[1]!
    const value = values[key]
    if (value === undefined) out.push({ text: match[0], bdi: false })
    else out.push({ text: String(value), bdi: bdiKeys.includes(key) })
    last = match.index + match[0].length
  }
  if (last < template.length) out.push({ text: template.slice(last), bdi: false })
  return out
}

const NO_SPACE = new Set(['ja', 'zh-Hans'])

/** Title and caption (one or two sentences) for a step, from i18n templates and graph facts. */
export function describeTourStep(step: TourStep, tour: TourMessages, locale: string, format: (n: number) => string = String): { title: string; caption: TourSegment[] } {
  const f = step.facts
  const c = tour.captions
  const sentences: TourSegment[][] = []
  const base = { name: f.name, folder: f.usesFolder ?? '' }
  const add = (template: string, extra: Record<string, string | number> = {}) => sentences.push(fillTourTemplate(template, { ...base, ...extra }))
  const depthSentence = () => (f.depth <= 1 ? add(c.direct) : add(c.depth, { n: format(f.depth) }))
  switch (step.kind) {
    case 'start':
      add(pick(c.start, f.out, locale), { n: format(f.out) })
      if (f.usesFolder) add(c.mostlyIn)
      break
    case 'hubStart':
      add(pick(c.hubStart, f.out + f.in, locale), { n: format(f.out + f.in) })
      break
    case 'hub':
      add(pick(c.hub, f.in, locale), { n: format(f.in) })
      depthSentence()
      break
    case 'connector':
      add(pick(c.connector, f.out, locale), { n: format(f.out) })
      depthSentence()
      break
    case 'leaf':
      add(c.leaf)
      depthSentence()
      break
    case 'link':
      add(c.link)
      depthSentence()
      break
    case 'risk':
      if (f.findings > 0) add(pick(c.riskFindings, Math.round(f.findings), locale), { n: format(Math.round(f.findings)) })
      else add(c.riskHotspot)
      depthSentence()
      break
    case 'wrap':
      add(c.wrap, { shown: format(step.shown ?? 0), total: format(step.total ?? 0) })
      break
  }
  const joiner: TourSegment = { text: NO_SPACE.has(locale) ? '' : ' ', bdi: false }
  const caption = sentences.flatMap((parts, i) => (i === 0 ? parts : [joiner, ...parts]))
  return { title: tour.titles[step.kind], caption }
}

export function tourCaptionText(segments: readonly TourSegment[]): string {
  return segments.map((s) => s.text).join('')
}
