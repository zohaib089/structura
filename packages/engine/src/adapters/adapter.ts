import type { ImportKind, InferredReason, Span, StateKind, StateScope, SymbolKind, UnresolvedReason } from '../graph/types.js'

/**
 * Language adapter contract. An adapter turns source text into language-neutral facts
 * (references, symbols, spans, syntax-problem counts). Adapters PARSE ONLY: they never execute,
 * import, `eval` or `require` the code under scan, and never spawn processes or touch the network.
 *
 * Positions follow the graph contract: 1-based line and column, columns counted in UTF-16 code units,
 * `end` exclusive, `\n` is the only line break and a leading BOM is not part of the text.
 */

export class AdapterLoadError extends Error {
  readonly adapterId: string
  readonly code: string

  constructor(adapterId: string, code: string, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'AdapterLoadError'
    this.adapterId = adapterId
    this.code = code
  }
}

/** Per-file caps an adapter must honour; they bound the work and the output (threat model T-19, T-25). */
export interface ExtractLimits {
  maxIdentifierLength: number
  maxSymbolsPerFile: number
  maxEdgesPerFile: number
}

export interface AdapterFileInput {
  /** Repo-relative POSIX path (graph path). */
  path: string
  /** Decoded text without a leading BOM. */
  content: string
  /** Language id from the walker (`typescript`, `javascript`). */
  language: string
  limits: ExtractLimits
  /** Per-file parse budget. The worker is terminated if cancellation does not return in time. */
  timeoutMs?: number
  /** Ceiling for the parser isolate's own heap plus external memory (not process RSS); exceeding it yields `memory-limit`. */
  memoryLimitBytes?: number
}

/** One import-like reference found in a file. */
export interface ExtractedReference {
  edgeType: 'imports' | 'reexports'
  /** `static` unless `import()` or `require()`. */
  importKind: ImportKind
  typeOnly: boolean
  /** Literal specifier as written, or `null` when it is computed at runtime (never stores source text). */
  specifier: string | null
  /** True when the literal specifier looked like a secret; `specifier` then is "[redacted]". */
  redacted: boolean
  span: Span
  /** Bound names (`import { a, b as c }` contributes `a` and `b`). Omitted when there are none. Not written to graph.json. */
  names?: string[]
  /** Local→imported bindings for the same clause. Not written to graph.json. */
  bindings?: ExtractedBinding[]
}

/** One imported binding. `imported` is `default` for a default import and `*` for a namespace import. */
export interface ExtractedBinding {
  local: string
  imported: string
}

export interface ExtractedSymbol {
  /** Dotted name within the file (`Class.method`). Duplicates are numbered by the graph builder. */
  qualifiedName: string
  label: string
  symbolKind: SymbolKind
  exported: boolean
  span: Span
  /** Qualified name of the enclosing class, namespace, or outer function, when not at file top level. */
  parent?: string
  /** Formal parameter count, written only on functions (and a default export that is a function). */
  paramCount?: number
  /** Present on state-bearing symbols only. */
  scope?: StateScope
  mutable?: boolean
  stateKind?: StateKind
  /** First sentence of a preceding doc comment or docstring, already sanitised. */
  docSummary?: string
}

/**
 * One call site. Either `intraFileCallee` (a qualified name in this file) or `importLocal`
 * (the local binding used at the call site) is set. Computed or dynamic callees are not
 * emitted here; they increment `AdapterParseResult.unresolvedCalls` only.
 */
export interface ExtractedCall {
  /** Qualified name of the calling function or method, or `null` for module-scope / top-level calls. */
  caller: string | null
  /** Intra-file callee qualified name, when it resolves inside this file. */
  intraFileCallee?: string
  /** Local binding name of an imported callee. */
  importLocal?: string
  span: Span
}

export interface SyntaxIssue {
  span: Span
}

export interface AdapterParseResult {
  references: ExtractedReference[]
  symbols: ExtractedSymbol[]
  /** Resolved-enough call facts (intra-file callee or import local). */
  calls: ExtractedCall[]
  /** Call sites that were not resolved and produced no fact and no graph node. */
  unresolvedCalls: number
  /** Sanitised first sentence of the file's leading doc comment, when present. */
  fileDocSummary?: string
  /** Number of ERROR/MISSING regions found by parser error recovery (0 = clean parse). */
  syntaxErrorCount: number
  /** Outermost ERROR/MISSING regions. Spans only: the source text is not stored. */
  syntaxErrors: SyntaxIssue[]
  /** Things dropped because of the caps; any non-zero value makes the file `partial`. */
  omitted: { longNames: number; symbols: number; edges: number }
  /** Number of specifiers replaced by "[redacted]". */
  redactions: number
}

/** Result of asking an adapter to parse one file. Fatal loader failures throw `AdapterLoadError` instead. */
export type AdapterParseOutcome =
  | { ok: true; result: AdapterParseResult }
  | { ok: false; reason: 'timeout' }
  | { ok: false; reason: 'memory-limit' }
  | { ok: false; reason: 'parser-error'; message: string }

/**
 * Where a specifier points. Shared by every language adapter (TypeScript/JavaScript now,
 * Python later). `provenance` is EXTRACTED for standard resolution and INFERRED when the
 * adapter had to guess. External `name` is the package root (`react`, `fs`, `os`).
 */
export type ResolveOutcome =
  | { kind: 'file'; path: string; provenance: 'EXTRACTED' }
  | { kind: 'file'; path: string; provenance: 'INFERRED'; reason: InferredReason; confidence: number }
  | { kind: 'external'; ecosystem: string; name: string }
  | { kind: 'unresolved'; reason: UnresolvedReason }

export interface ModuleResolver {
  resolve(specifier: string | null, fromPath: string): ResolveOutcome
}

export interface LanguageAdapter {
  readonly id: string
  /** Bump when output for the same input can change (invalidates cached extractions). */
  readonly version: string
  readonly languageIds: readonly string[]
  /** Loads grammars. A failure here aborts the scan; it is never reported as "0 files parsed". */
  load(): Promise<void>
  parse(input: AdapterFileInput): Promise<AdapterParseOutcome>
}
