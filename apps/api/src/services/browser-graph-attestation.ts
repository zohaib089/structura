import { createHash, timingSafeEqual } from 'node:crypto'
import {
  GRAPH_SCHEMA_MAJOR,
  GRAPH_SCHEMA_MINOR,
  RECEIPT_FORMAT,
  canonicalJson,
  collectQualityInputs,
  computeReceiptHash,
  merkleRoot,
  parseReceipt,
  scoreOf,
  serializeGraph,
  type Graph,
  type ScanReceipt
} from '@atlasmith/engine'

type Rec = Record<string, unknown>
const rec = (value: unknown): Rec | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Rec : null
const has = (value: Rec | null, key: string): value is Rec =>
  value !== null && Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined

export type AttestationCode = 'INVALID_GRAPH_ATTESTATION' | 'GRAPH_INTEGRITY_MISMATCH'
export interface AttestationFailure {
  ok: false
  code: AttestationCode
  message: string
  details: { field: string; expected?: unknown; received?: unknown }
}

class Failure extends Error {
  constructor(readonly result: AttestationFailure) { super(result.message) }
}
function invalid(field: string, message: string): never {
  throw new Failure({ ok: false, code: 'INVALID_GRAPH_ATTESTATION', message, details: { field } })
}
const shown = (value: unknown): unknown =>
  typeof value === 'number' ? (Number.isFinite(value) ? value : String(value))
    : typeof value === 'string' ? value.slice(0, 128)
      : value === null ? null : Array.isArray(value) ? 'array' : typeof value
function mismatch(field: string, expected?: unknown, received?: unknown): never {
  const details: AttestationFailure['details'] = { field }
  if (expected !== undefined) details.expected = shown(expected)
  if (received !== undefined) details.received = shown(received)
  throw new Failure({ ok: false, code: 'GRAPH_INTEGRITY_MISMATCH', message: `${field} does not match the uploaded graph.`, details })
}
function equal(object: Rec | null, key: string, field: string, expected: unknown): void {
  if (has(object, key) && object[key] !== expected) mismatch(field, expected, object[key])
}
function oneOf(object: Rec | null, key: string, field: string, expected: number[]): void {
  if (has(object, key) && (typeof object[key] !== 'number' || !expected.includes(object[key] as number))) {
    mismatch(field, expected[0], object[key])
  }
}

export interface BrowserGraphExtras {
  report?: unknown
  receipt?: unknown
  graphSha256?: unknown
  inputHash?: unknown
  stats?: unknown
  summary?: unknown
  findings?: unknown
}

export interface BrowserGraphMetrics {
  nodeCount: number
  fileCount: number
  edgeCount: number
  ruleBreaks: number
  cycleCount: number
  hotspotCount: number
  qualityScore: number
}

export type AttestationResult =
  | { ok: true; graph: Rec; metrics: BrowserGraphMetrics; receipt: ScanReceipt | null }
  | AttestationFailure

const ARCH_RULE = /^(architecture|drift)([/:.-]|$)/i
const ruleOf = (finding: Rec): string => typeof finding.rule === 'string' ? finding.rule : ''
const isCycle = (finding: Rec): boolean =>
  /cycle/i.test(`${ruleOf(finding)} ${typeof finding.section === 'string' ? finding.section : ''}`)

/** Iterative Tarjan count of file-level import/reexport cycles, linear in nodes and edges. */
function countCycles(nodes: Rec[], edges: Rec[]): number {
  const index = new Map<string, number>()
  for (const node of nodes) if (node.kind === 'file') index.set(node.id as string, index.size)
  const size = index.size
  const adjacency: number[][] = Array.from({ length: size }, () => [])
  const selfLoops = new Uint8Array(size)
  for (const edge of edges) {
    if (edge.type !== 'imports' && edge.type !== 'reexports') continue
    const from = index.get(edge.source as string)
    const to = index.get(edge.target as string)
    if (from === undefined || to === undefined) continue
    adjacency[from]!.push(to)
    if (from === to) selfLoops[from] = 1
  }
  const seen = new Int32Array(size).fill(-1)
  const low = new Int32Array(size)
  const active = new Uint8Array(size)
  const stack: number[] = []
  let counter = 0
  let cycles = 0
  for (let start = 0; start < size; start++) {
    if (seen[start] !== -1) continue
    const frames: Array<{ node: number; next: number }> = [{ node: start, next: 0 }]
    seen[start] = low[start] = counter++
    stack.push(start)
    active[start] = 1
    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!
      const node = frame.node
      const neighbours = adjacency[node]!
      if (frame.next < neighbours.length) {
        const next = neighbours[frame.next++]!
        if (seen[next] === -1) {
          seen[next] = low[next] = counter++
          stack.push(next)
          active[next] = 1
          frames.push({ node: next, next: 0 })
        } else if (active[next]) {
          low[node] = Math.min(low[node]!, seen[next]!)
        }
        continue
      }
      frames.pop()
      const parent = frames[frames.length - 1]
      if (parent) low[parent.node] = Math.min(low[parent.node]!, low[node]!)
      if (low[node] === seen[node]) {
        let members = 0
        let loop = false
        let member: number
        do {
          member = stack.pop()!
          active[member] = 0
          members++
          if (selfLoops[member]) loop = true
        } while (member !== node)
        if (members > 1 || loop) cycles++
      }
    }
  }
  return cycles
}

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
function sameHash(expected: string, received: unknown): boolean {
  if (typeof received !== 'string' || !/^[0-9a-fA-F]{64}$/.test(received)) return false
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(received, 'hex'))
}

function checkScore(object: Rec | null, key: string, field: string): number | undefined {
  if (!has(object, key)) return undefined
  const value = object[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    mismatch(field, 'number from 0 to 100', value)
  }
  return value
}

function objectList(value: unknown, field: string): Rec[] {
  if (!Array.isArray(value)) return invalid(field, `${field} must be an array.`)
  for (let i = 0; i < value.length; i++) {
    if (!rec(value[i])) invalid(`${field}/${i}`, `${field} must contain only objects.`)
  }
  return value as Rec[]
}

export interface AttestationOptions {
  /** Exact uploaded graph text, when available. */
  rawGraph?: string
  /** Original parsed graph before server-side stripping of extensions and documentation summaries. */
  originalGraph?: unknown
}

/**
 * Verifies an untrusted browser graph. Hashes and receipts bind the upload to the bytes the client sent;
 * they do not prove who produced an unsigned graph.
 */
export function attestBrowserGraph(input: unknown, extras: BrowserGraphExtras = {}, options: AttestationOptions = {}): AttestationResult {
  try {
    const graph = rec(input)
    if (!graph) return invalid('/', 'graph must be an object.')

    if (Object.prototype.hasOwnProperty.call(graph, 'schemaVersion')) {
      const version = graph.schemaVersion
      const match = typeof version === 'string' ? /^(\d+)\.(\d+)\.(\d+)$/.exec(version) : null
      if (!match || Number(match[1]) !== GRAPH_SCHEMA_MAJOR || Number(match[2]) > GRAPH_SCHEMA_MINOR) {
        invalid('/schemaVersion', 'graph.schemaVersion is invalid or unsupported.')
      }
    }

    const nodes = objectList(graph.nodes, '/nodes')
    const edges = objectList(graph.edges, '/edges')
    const ids = new Set<string>()
    nodes.forEach((node, i) => {
      if (typeof node.id !== 'string' || node.id.length === 0) invalid(`/nodes/${i}/id`, 'Every node must have a non-empty string id.')
      if (ids.has(node.id)) invalid(`/nodes/${i}/id`, 'Node ids must be unique.')
      ids.add(node.id)
    })
    edges.forEach((edge, i) => {
      if (typeof edge.source !== 'string' || !ids.has(edge.source)) invalid(`/edges/${i}/source`, 'Edge references an unknown source node.')
      if (typeof edge.target !== 'string' || !ids.has(edge.target)) invalid(`/edges/${i}/target`, 'Edge references an unknown target node.')
    })

    const optionalObject = (object: Rec, key: string, field: string): Rec | null => {
      if (!has(object, key)) return null
      return rec(object[key]) ?? invalid(field, `${field} must be an object.`)
    }

    const report = extras.report !== undefined ? rec(extras.report) ?? invalid('/report', 'report must be an object.')
      : optionalObject(graph, 'report', '/report')
    const reportFindings = report && has(report, 'findings') ? objectList(report.findings, '/report/findings') : null
    const extraFindings = extras.findings !== undefined ? objectList(extras.findings, '/findings')
      : has(graph, 'findings') ? objectList(graph.findings, '/findings') : null

    const files = nodes.filter(node => node.kind === 'file')
    const nodeCount = nodes.length
    const fileCount = files.length
    const edgeCount = edges.length
    const cycleCount = countCycles(nodes, edges)

    const architecture = optionalObject(graph, 'architecture', '/architecture')
    const archSummary = architecture ? optionalObject(architecture, 'summary', '/architecture/summary') : null
    const archFindings = architecture && has(architecture, 'findings')
      ? objectList(architecture.findings, '/architecture/findings') : null
    const reportRules = reportFindings?.filter(f => ARCH_RULE.test(ruleOf(f))).length ?? 0
    const extraRules = extraFindings?.filter(f => ARCH_RULE.test(ruleOf(f))).length ?? 0

    let ruleBreaks = 0
    if (archFindings) ruleBreaks = archFindings.length
    else if (architecture && has(archSummary, 'violations')) {
      const value = archSummary.violations
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        invalid('/architecture/summary/violations', 'architecture.summary.violations must be a non-negative integer.')
      }
      // The engine and older clients may omit the findings list; keep the declared count only then.
      ruleBreaks = value
    } else {
      ruleBreaks = reportRules || extraRules
    }
    equal(archSummary, 'violations', '/architecture/summary/violations', ruleBreaks)
    if (architecture && Array.isArray(architecture.unassigned)) {
      equal(archSummary, 'unassignedFiles', '/architecture/summary/unassignedFiles', architecture.unassigned.length)
    }

    const graphHotspots = has(graph, 'hotspots') ? objectList(graph.hotspots, '/hotspots') : null
    const hotspotScore = (value: unknown): number => typeof value === 'number' ? value : 0
    const nodeHotspots = files.filter(file => hotspotScore(rec(file.hotspot)?.score) >= 80).length
    const highGraphHotspots = graphHotspots?.filter(h => hotspotScore(h.score) >= 80).length ?? 0
    const hotspotCount = graphHotspots ? highGraphHotspots : nodeHotspots
    const allowedHotspots = [...new Set([
      hotspotCount,
      nodeHotspots,
      ...(graphHotspots ? [graphHotspots.length, highGraphHotspots] : [])
    ])]

    const checkCounts = (object: Rec | null, prefix: string, names: boolean): void => {
      if (!object) return
      equal(object, 'nodeCount', `${prefix}/nodeCount`, nodeCount)
      equal(object, 'fileCount', `${prefix}/fileCount`, fileCount)
      equal(object, 'edgeCount', `${prefix}/edgeCount`, edgeCount)
      if (names) {
        equal(object, 'nodes', `${prefix}/nodes`, nodeCount)
        equal(object, 'files', `${prefix}/files`, fileCount)
        if (has(object, 'edges')) {
          if (Array.isArray(object.edges)) {
            if (object.edges.length !== edgeCount) mismatch(`${prefix}/edges`, edgeCount, object.edges.length)
          } else equal(object, 'edges', `${prefix}/edges`, edgeCount)
        }
      }
      for (const key of ['ruleBreaks', 'violations']) equal(object, key, `${prefix}/${key}`, ruleBreaks)
      for (const key of ['cycleCount', 'circularLinks', 'cycles']) {
        if ((key === 'cycles') && Array.isArray(object[key])) continue
        equal(object, key, `${prefix}/${key}`, cycleCount)
      }
      oneOf(object, 'hotspotCount', `${prefix}/hotspotCount`, allowedHotspots)
    }

    const graphSummary = optionalObject(graph, 'summary', '/summary')
    checkCounts(graphSummary, '/summary', true)
    const entry = graphSummary ? optionalObject(graphSummary, 'entryCandidates', '/summary/entryCandidates') : null
    if (entry) {
      const withCandidates = files.filter(f => Array.isArray(f.entryCandidates) && f.entryCandidates.length > 0)
      equal(entry, 'files', '/summary/entryCandidates/files', withCandidates.length)
      equal(entry, 'candidates', '/summary/entryCandidates/candidates',
        withCandidates.reduce((n, f) => n + (f.entryCandidates as unknown[]).length, 0))
    }
    checkCounts(optionalObject(graph, 'stats', '/stats'), '/stats', true)

    const summaries: Array<[Rec | null, string]> = [
      [graphSummary, '/summary'],
      [rec(graph.stats), '/stats']
    ]
    for (const key of ['stats', 'summary'] as const) {
      if (extras[key] !== undefined) {
        const value = rec(extras[key]) ?? invalid(`/${key}`, `${key} must be an object.`)
        checkCounts(value, `/${key}`, true)
        summaries.push([value, `/${key}`])
      }
    }

    if (report) {
      checkCounts(report, '/report', false)
      for (const key of ['stats', 'summary']) {
        const value = optionalObject(report, key, `/report/${key}`)
        checkCounts(value, `/report/${key}`, true)
        summaries.push([value, `/report/${key}`])
      }
    }

    const checkFindings = (findings: Rec[] | null, prefix: string): void => {
      if (!findings) return
      const rules = findings.filter(f => ARCH_RULE.test(ruleOf(f))).length
      // Browser reports generated from a graph contain no architecture findings; compare when the report lists them.
      if (rules > 0 && rules !== ruleBreaks) mismatch(`${prefix}/findings`, ruleBreaks, rules)
      const cycles = findings.filter(isCycle).length
      if (cycles > 0 && cycleCount === 0) mismatch(`${prefix}/findings`, cycleCount, cycles)
    }
    checkFindings(reportFindings, '/report')
    checkFindings(extraFindings, '')

    if (report && has(report, 'history') && report.history !== null) {
      const history = rec(report.history) ?? invalid('/report/history', 'report.history must be an object or null.')
      if (has(history, 'hotspots')) objectList(history.hotspots, '/report/history/hotspots')
    }

    const quality = optionalObject(graph, 'quality', '/quality')
    const project = quality ? optionalObject(quality, 'project', '/quality/project') : null
    const graphScore = checkScore(project, 'score', '/quality/project/score')
    if (quality && has(quality, 'folders')) {
      objectList(quality.folders, '/quality/folders').forEach((folder, i) => {
        checkScore(folder, 'score', `/quality/folders/${i}/score`)
      })
    }
    if (project && has(project, 'breakdown')) {
      const breakdown = objectList(project.breakdown, '/quality/project/breakdown')
      breakdown.forEach((item, i) => {
        const params = rec(item.params)
        if (!params) return
        if (item.category === 'cycles') {
          equal(params, 'count', `/quality/project/breakdown/${i}/params/count`, cycleCount)
        }
        if (item.category === 'hotspots' && has(params, 'count')) {
          oneOf(params, 'count', `/quality/project/breakdown/${i}/params/count`, [...new Set([nodeHotspots, highGraphHotspots])])
        }
        if (item.category === 'architecture' && archFindings) {
          // Architecture counts in older graphs are optional; only compare when both numeric totals exist.
          if (typeof params.high === 'number' && typeof params.medium === 'number') {
            const total = params.high + params.medium
            if (total !== archFindings.length) {
              mismatch(`/quality/project/breakdown/${i}/params`, archFindings.length, total)
            }
          }
        }
      })
    }

    const reportScore = report ? checkScore(report, 'qualityScore', '/report/qualityScore') : undefined
    const nestedReportScore = report && has(report, 'quality')
      ? checkScore(rec(rec(report.quality)?.project), 'score', '/report/quality/project/score')
      : undefined

    let computedScore: number | undefined
    const engineScore = (): number => {
      if (computedScore === undefined) {
        computedScore = scoreOf(collectQualityInputs(graph as unknown as Graph))
      }
      return computedScore
    }
    const authoritativeScore = graphScore ?? reportScore ?? nestedReportScore
    const expectedScore = (): number => authoritativeScore ?? engineScore()

    if (reportScore !== undefined && graphScore !== undefined && reportScore !== graphScore) {
      mismatch('/report/qualityScore', graphScore, reportScore)
    }
    if (nestedReportScore !== undefined && authoritativeScore !== undefined && nestedReportScore !== authoritativeScore) {
      mismatch('/report/quality/project/score', authoritativeScore, nestedReportScore)
    }
    for (const [object, prefix] of summaries) {
      if (!object || !has(object, 'qualityScore')) continue
      const score = checkScore(object, 'qualityScore', `${prefix}/qualityScore`)
      const expected = expectedScore()
      if (score !== expected) mismatch(`${prefix}/qualityScore`, expected, score)
    }
    const qualityScore = expectedScore()

    const original = rec(options.originalGraph) ?? graph
    const receiptInput = extras.receipt !== undefined ? extras.receipt : graph.receipt
    const graphHashInput = extras.graphSha256 !== undefined ? extras.graphSha256 : graph.graphSha256
    const inputHash = extras.inputHash !== undefined ? extras.inputHash : graph.inputHash

    let candidates: string[] | undefined
    const representations = (): string[] => {
      if (candidates) return candidates
      const base = { ...original }
      for (const key of ['receipt', 'graphSha256', 'inputHash']) delete base[key]
      candidates = []
      if (options.rawGraph !== undefined) candidates.push(options.rawGraph)
      if (rec(base.summary) && Array.isArray(base.nodes) && Array.isArray(base.edges)) {
        try { candidates.push(serializeGraph(base as unknown as Graph)) } catch { /* minimal graphs have no engine serialization */ }
      }
      candidates.push(canonicalJson(base))
      return candidates
    }

    if (graphHashInput !== undefined) {
      const matched = representations().some(text => sameHash(sha(text), graphHashInput))
      if (!matched) mismatch('/graphSha256')
    }

    let receipt: ScanReceipt | null = null
    if (receiptInput !== undefined) {
      const value = rec(receiptInput)
      if (!value) return invalid('/receipt', 'receipt must be an object.')
      try {
        receipt = parseReceipt(JSON.stringify(value))
      } catch {
        return invalid('/receipt', 'receipt is not a valid scan receipt.')
      }
      const allowed = new Set(['format', 'engine', 'schemaVersion', 'createdAt', 'config', 'inputs', 'outputs', 'receiptHash', 'signature'])
      if (Object.keys(value).some(key => !allowed.has(key))) invalid('/receipt', 'receipt contains unknown fields.')
      const verified = receipt
      try {
        if (verified.format !== RECEIPT_FORMAT || !sameHash(computeReceiptHash(verified), verified.receiptHash)) {
          mismatch('/receipt/receiptHash')
        }
        const inputFiles = verified.inputs.files
        if (inputFiles.some(file => !rec(file))) invalid('/receipt/inputs/files', 'receipt input files are invalid.')
        if (verified.inputs.fileCount !== inputFiles.length || verified.inputs.merkleRoot !== merkleRoot(inputFiles)) {
          mismatch('/receipt/inputs')
        }
      } catch (error) {
        if (error instanceof Failure) throw error
        invalid('/receipt', 'receipt is not a valid scan receipt.')
      }
      if (graph.schemaVersion !== undefined && verified.schemaVersion !== graph.schemaVersion) {
        mismatch('/receipt/schemaVersion', graph.schemaVersion, verified.schemaVersion)
      }
      const outputs = verified.outputs.filter(output => rec(output) && (output.name === 'graph.json' || (typeof output.name === 'string' && output.name.endsWith('/graph.json'))))
      if (outputs.length !== 1) mismatch('/receipt/outputs')
      const output = outputs[0]!
      const matched = representations().some(text =>
        sameHash(sha(text), output.sha256) && (output.bytes === undefined || output.bytes === Buffer.byteLength(text, 'utf8')))
      if (!matched) mismatch('/receipt/outputs/graph.json')
    }

    if (inputHash !== undefined) {
      if (!receipt) return invalid('/inputHash', 'inputHash requires a receipt to verify against.')
      if (!sameHash(receipt.inputs.merkleRoot, inputHash)) mismatch('/inputHash')
    }

    const metrics: BrowserGraphMetrics = { nodeCount, fileCount, edgeCount, ruleBreaks, cycleCount, hotspotCount, qualityScore }
    const canonical: Rec = {
      ...graph,
      summary: { ...(graphSummary ?? {}), nodes: nodeCount, files: fileCount, edges: edgeCount }
    }
    if (architecture && archFindings) {
      canonical.architecture = {
        ...architecture,
        summary: {
          ...(archSummary ?? { unassignedFiles: Array.isArray(architecture.unassigned) ? architecture.unassigned.length : 0 }),
          violations: archFindings.length
        }
      }
    }
    return { ok: true, graph: canonical, metrics, receipt }
  } catch (error) {
    if (error instanceof Failure) return error.result
    throw error
  }
}

const ENVELOPE_KEYS = new Set(['graph', 'report', 'receipt', 'graphSha256', 'inputHash', 'stats', 'summary', 'findings'])

/** Locates the raw value of each top-level property without re-serializing the document. */
function topLevelValues(text: string): Map<string, string> | null {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0
  const skip = () => { while (i < text.length && /\s/.test(text[i]!)) i++ }
  skip()
  if (text[i] !== '{') return null
  i++
  const values = new Map<string, string>()
  const readString = (): string => {
    const start = i
    i++
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue }
      if (text[i] === '"') { i++; return text.slice(start, i) }
      i++
    }
    throw new Error('unterminated string')
  }
  try {
    skip()
    if (text[i] === '}') return values
    while (i < text.length) {
      skip()
      if (text[i] !== '"') return null
      const key = JSON.parse(readString()) as string
      skip()
      if (text[i] !== ':') return null
      i++
      skip()
      const start = i
      let depth = 0
      while (i < text.length) {
        const c = text[i]!
        if (c === '"') { readString(); continue }
        if (c === '{' || c === '[') depth++
        else if (c === '}' || c === ']') {
          if (depth === 0) break
          depth--
        } else if (c === ',' && depth === 0) break
        i++
      }
      if (values.has(key) && ENVELOPE_KEYS.has(key)) return null
      values.set(key, text.slice(start, i).trim())
      if (text[i] === '}') return values
      if (text[i] !== ',') return null
      i++
    }
  } catch {
    return null
  }
  return null
}

export type BrowserEnvelope =
  | { kind: 'none' }
  | { kind: 'envelope'; graphText: string; extras: BrowserGraphExtras }
  | { kind: 'invalid'; failure: AttestationFailure }

/** Optional envelope carrying a graph together with a receipt, report or client summary. Raw graphs stay unchanged. */
export function readBrowserEnvelope(text: string): BrowserEnvelope {
  const values = topLevelValues(text)
  if (!values || !values.has('graph') || values.has('nodes') || values.has('schemaVersion')) return { kind: 'none' }
  try {
    let document: unknown
    try {
      document = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text, (key, value: unknown) => {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('forbidden key')
        return value
      })
    } catch {
      return invalid('/', 'The uploaded envelope is not valid JSON or contains a forbidden key.')
    }
    const stack: Array<{ value: unknown; depth: number }> = [{ value: document, depth: 0 }]
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current.value === null || typeof current.value !== 'object') continue
      if (current.depth > 65) invalid('/', 'The uploaded envelope is nested too deeply.')
      const children = Array.isArray(current.value) ? current.value : Object.values(current.value as Rec)
      for (const child of children) {
        if (child !== null && typeof child === 'object') stack.push({ value: child, depth: current.depth + 1 })
      }
    }
    const body = document as Rec
    for (const key of Object.keys(body)) {
      if (!ENVELOPE_KEYS.has(key)) invalid(`/${key.slice(0, 80)}`, 'The uploaded envelope contains an unknown field.')
    }
    if (!rec(body.graph)) invalid('/graph', 'graph must be an object.')
    const { graph: _graph, ...extras } = body
    void _graph
    return { kind: 'envelope', graphText: values.get('graph')!, extras: extras as BrowserGraphExtras }
  } catch (error) {
    if (error instanceof Failure) return { kind: 'invalid', failure: error.result }
    throw error
  }
}

export function parseUploadedJson(text: string): unknown {
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  } catch {
    return undefined
  }
}
