import {
  EDGE_TYPES,
  ENTRY_REASONS,
  EXTENSION_KEY_PATTERN,
  FAIL_REASONS,
  GRAPH_SCHEMA_ID,
  IGNORE_RULE_PATTERN,
  INFERRED_REASONS,
  LANGUAGES,
  PARTIAL_REASONS,
  IMPORT_KINDS,
  PROVENANCES,
  SKIP_REASONS,
  STATE_KINDS,
  STATE_SCOPES,
  SYMBOL_KINDS,
  UNRESOLVED_REASONS,
  ARCHITECTURE_DRIFT_RULES,
  ARCHITECTURE_EDGE_KINDS,
  ARCHITECTURE_POLICIES
} from './types.js'

type Schema = Record<string, unknown>

const ref = (name: string): Schema => ({ $ref: `#/$defs/${name}` })
const count: Schema = { type: 'integer', minimum: 0 }
const labelStr = (): Schema => ({ type: 'string', minLength: 1, maxLength: 4096 })
const str = (extra: Schema = {}): Schema => ({ type: 'string', ...extra })
const closed = (properties: Record<string, Schema>, required: string[]): Schema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false
})
/** `c` | `cpp` | `csharp` | `dart` | `go` | `java` | `javascript` | `kotlin` | `lua` | `php` | `python` | `ruby` | `rust` | `scala` | `swift` | `typescript` | `vue` | null. Anything else is stored as null. */
const languageValue: Schema = { type: ['string', 'null'], enum: [...LANGUAGES, null] }
const withExt = (properties: Record<string, Schema>): Record<string, Schema> => ({ ...properties, extensions: ref('extensions') })

/**
 * Builds the JSON Schema (draft 2020-12) of graph.json v1. This is the single source of
 * truth: `schema/graph.v1.schema.json` is generated from it, `validateStrict` compiles it
 * with Ajv, and `readGraph` interprets the very same document in the viewer.
 * Keep to the keyword subset `schema-check.ts` implements.
 */
export function buildGraphJsonSchema(): Schema {
  const position = closed({ line: { type: 'integer', minimum: 1 }, col: { type: 'integer', minimum: 1 } }, ['line', 'col'])
  const edgeCommon = {
    source: str({ minLength: 1 }),
    target: str({ minLength: 1 })
  }

  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: GRAPH_SCHEMA_ID,
    title: 'graph.json v1',
    description: 'Deterministic, closed repository graph. Source-text-free except optional sanitised docSummary. Optional hotspots in 1.2.0; optional quality scores in 1.3.0; optional duplicates in 1.4.0; `go` is a recognised language in 1.5.0; `java` is a recognised language in 1.6.0; optional message `code` and `params` in 1.7.0; `rust` is a recognised language in 1.8.0; `csharp` is a recognised language in 1.9.0; `kotlin` is a recognised language in 1.10.0; `php` is a recognised language in 1.11.0; `c` and `cpp` are recognised languages in 1.12.0; `swift` is a recognised language in 1.13.0; `dart` is a recognised language in 1.14.0; `ruby` is a recognised language in 1.15.0; `scala` is a recognised language in 1.16.0; `lua` is a recognised language in 1.17.0. See docs/graph-json-v1.md and docs/message-codes.md.',
    type: 'object',
    properties: {
      schemaVersion: str({ pattern: '^1\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$' }),
      summary: closed({
        nodes: count,
        edges: count,
        files: count,
        entryCandidates: closed({ files: count, candidates: count }, ['files', 'candidates'])
      }, ['nodes', 'edges', 'files']),
      coverage: ref('coverage'),
      nodes: { type: 'array', items: ref('node') },
      edges: { type: 'array', items: ref('edge') },
      architecture: ref('architecture'),
      hotspots: { type: 'array', items: ref('hotspotEntry') },
      quality: ref('graphQuality'),
      duplicates: ref('graphDuplicates'),
      extensions: ref('extensions')
    },
    required: ['schemaVersion', 'summary', 'coverage', 'nodes', 'edges'],
    additionalProperties: false,
    $defs: {
      extensions: {
        type: 'object',
        propertyNames: { pattern: EXTENSION_KEY_PATTERN }
      },
      position,
      span: closed({ start: ref('position'), end: ref('position') }, ['start', 'end']),
      provenance: { type: 'string', enum: [...PROVENANCES] },
      node: {
        oneOf: [ref('directoryNode'), ref('fileNode'), ref('symbolNode'), ref('externalNode'), ref('unresolvedNode')]
      },
      directoryNode: closed(
        withExt({ id: str({ minLength: 1 }), kind: { const: 'directory' }, path: str({ minLength: 1 }), label: labelStr() }),
        ['id', 'kind', 'path', 'label']
      ),
      parseInfo: {
        oneOf: [
          closed({ status: { const: 'parsed' } }, ['status']),
          closed({ status: { const: 'partial' }, reason: { type: 'string', enum: [...PARTIAL_REASONS] } }, ['status', 'reason']),
          closed({ status: { const: 'skipped' }, reason: { type: 'string', enum: [...SKIP_REASONS] } }, ['status', 'reason']),
          closed({ status: { const: 'failed' }, reason: { type: 'string', enum: [...FAIL_REASONS] } }, ['status', 'reason'])
        ]
      },
      entryCandidate: closed({ reason: { type: 'string', enum: [...ENTRY_REASONS] }, provenance: ref('provenance') }, ['reason', 'provenance']),
      entryEvidence: closed({ source: str({ minLength: 1 }), pointer: str(), span: ref('span') }, ['source']),
      entryCandidateDetail: closed(
        { reason: { type: 'string', enum: [...ENTRY_REASONS] }, evidence: ref('entryEvidence'), confidence: { type: 'number', exclusiveMinimum: 0, maximum: 1 } },
        ['reason', 'evidence', 'confidence']
      ),
      fileNode: closed(
        withExt({
          id: str({ minLength: 1 }),
          kind: { const: 'file' },
          path: str({ minLength: 1 }),
          label: labelStr(),
          language: languageValue,
          lineCount: { type: ['integer', 'null'], minimum: 1 },
          parse: ref('parseInfo'),
          decoding: { const: 'lossy' },
          entryCandidate: ref('entryCandidate'),
          entryCandidates: { type: 'array', items: ref('entryCandidateDetail') },
          module: { type: 'string', pattern: '^[a-z][a-z0-9-]*$' },
          docSummary: str({ minLength: 1, maxLength: 160 }),
          hotspot: ref('fileHotspot')
        }),
        ['id', 'kind', 'path', 'label', 'language', 'lineCount', 'parse']
      ),
      symbolNode: closed(
        withExt({
          id: str({ minLength: 1 }),
          kind: { const: 'symbol' },
          file: str({ minLength: 1 }),
          label: labelStr(),
          symbolKind: { type: 'string', enum: [...SYMBOL_KINDS] },
          exported: { type: 'boolean' },
          span: ref('span'),
          parent: str({ minLength: 1 }),
          paramCount: { type: 'integer', minimum: 0 },
          scope: { type: 'string', enum: [...STATE_SCOPES] },
          mutable: { type: 'boolean' },
          stateKind: { type: 'string', enum: [...STATE_KINDS] },
          docSummary: str({ minLength: 1, maxLength: 160 })
        }),
        ['id', 'kind', 'file', 'label', 'symbolKind', 'exported', 'span']
      ),
      externalNode: closed(
        withExt({
          id: str({ minLength: 1 }),
          kind: { const: 'external' },
          ecosystem: str({ pattern: '^[a-z][a-z0-9-]*$' }),
          label: labelStr()
        }),
        ['id', 'kind', 'ecosystem', 'label']
      ),
      unresolvedNode: closed(
        withExt({
          id: str({ minLength: 1 }),
          kind: { const: 'unresolved' },
          label: labelStr(),
          reason: { type: 'string', enum: [...UNRESOLVED_REASONS] }
        }),
        ['id', 'kind', 'label', 'reason']
      ),
      edge: {
        // EXTRACTED edges (contains, imports, reexports) forbid confidence and reason.
        // INFERRED edges require both. oneOf below is what the CSP-safe reader enforces;
        // Ajv (validateStrict) also enforces this if/then.
        if: { type: 'object', properties: { provenance: { const: 'EXTRACTED' } }, required: ['provenance'] },
        then: {
          allOf: [
            { not: { type: 'object', properties: { confidence: true }, required: ['confidence'] } },
            { not: { type: 'object', properties: { reason: true }, required: ['reason'] } }
          ]
        },
        else: { type: 'object', required: ['confidence', 'reason'] },
        oneOf: [ref('containsEdge'), ref('extractedRefEdge'), ref('inferredRefEdge'), ref('extractedCallEdge'), ref('inferredCallEdge')]
      },
      containsEdge: closed(
        withExt({ ...edgeCommon, type: { const: 'contains' }, provenance: { const: 'EXTRACTED' } }),
        ['source', 'type', 'target', 'provenance']
      ),
      extractedRefEdge: closed(
        withExt({
          ...edgeCommon,
          type: { type: 'string', enum: EDGE_TYPES.filter(type => type === 'imports' || type === 'reexports') },
          provenance: { const: 'EXTRACTED' },
          span: ref('span'),
          specifier: str({
            description: 'Module specifier text. A non-literal import() or require() is still this EXTRACTED edge, with specifier "<non-literal>" and importKind "dynamic" or "require". It has no confidence and no reason.'
          }),
          importKind: { type: 'string', enum: IMPORT_KINDS.filter(kind => kind !== 'static') },
          typeOnly: { const: true }
        }),
        ['source', 'type', 'target', 'provenance', 'span', 'specifier']
      ),
      inferredRefEdge: closed(
        withExt({
          ...edgeCommon,
          type: { type: 'string', enum: EDGE_TYPES.filter(type => type === 'imports' || type === 'reexports') },
          provenance: { const: 'INFERRED' },
          confidence: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
          reason: { type: 'string', enum: [...INFERRED_REASONS] },
          span: ref('span'),
          specifier: str(),
          importKind: { type: 'string', enum: IMPORT_KINDS.filter(kind => kind !== 'static') },
          typeOnly: { const: true }
        }),
        ['source', 'type', 'target', 'provenance', 'confidence', 'reason', 'span', 'specifier']
      ),
      extractedCallEdge: closed(
        withExt({
          ...edgeCommon,
          type: { const: 'calls' },
          provenance: { const: 'EXTRACTED' },
          span: ref('span')
        }),
        ['source', 'type', 'target', 'provenance', 'span']
      ),
      inferredCallEdge: closed(
        withExt({
          ...edgeCommon,
          type: { const: 'calls' },
          provenance: { const: 'INFERRED' },
          confidence: { type: 'number', exclusiveMinimum: 0, maximum: 1 },
          reason: { type: 'string', enum: [...INFERRED_REASONS] },
          span: ref('span')
        }),
        ['source', 'type', 'target', 'provenance', 'confidence', 'reason', 'span']
      ),
      coverage: closed(
        {
          files: closed(
            { discovered: count, parsed: count, partial: count, failed: count, skipped: count, ignored: count },
            ['discovered', 'parsed', 'partial', 'failed', 'skipped', 'ignored']
          ),
          byLanguage: {
            type: 'array',
            items: closed(
              { language: languageValue, parsed: count, partial: count, failed: count, skipped: count },
              ['language', 'parsed', 'partial', 'failed', 'skipped']
            )
          },
          skipped: { type: 'array', items: reasonCount(SKIP_REASONS) },
          failed: { type: 'array', items: reasonCount(FAIL_REASONS) },
          ignored: { type: 'array', items: closed({ rule: str({ pattern: IGNORE_RULE_PATTERN }), count }, ['rule', 'count']) },
          unresolved: { type: 'array', items: reasonCount(UNRESOLVED_REASONS) },
          calls: closed({ resolved: count, unresolved: count }, ['resolved', 'unresolved']),
          accounting: closed({ discovered: count, accounted: count }, ['discovered', 'accounted'])
        },
        ['files', 'byLanguage', 'skipped', 'failed', 'ignored', 'unresolved', 'accounting']
      ),
      fileHotspot: closed({ score: { type: 'integer', minimum: 0, maximum: 100 } }, ['score']),
      messageParams: {
        type: 'object',
        minProperties: 1,
        propertyNames: { pattern: '^[A-Za-z][A-Za-z0-9]*$' },
        additionalProperties: {
          oneOf: [
            { type: 'string', minLength: 0, maxLength: 4096 },
            { type: 'integer' },
            { type: 'boolean' },
            { type: 'array', items: str({ minLength: 1, maxLength: 4096 }), maxItems: 64 }
          ]
        }
      },
      messageCode: str({ minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9]*(\\.[a-z][a-z0-9-]*)+$' }),
      hotspotEntry: closed(
        {
          path: str({ minLength: 1 }),
          score: { type: 'integer', minimum: 0, maximum: 100 },
          why: str({ minLength: 1, maxLength: 240 }),
          code: ref('messageCode'),
          params: ref('messageParams')
        },
        ['path', 'score', 'why']
      ),
      qualityGrade: { type: 'string', enum: ['A', 'B', 'C', 'D', 'F'] },
      qualityBreakdownItem: closed(
        {
          category: { type: 'string', enum: ['architecture', 'cycles', 'hotspots', 'imports', 'size'] },
          label: str({ minLength: 1, maxLength: 240 }),
          code: ref('messageCode'),
          params: ref('messageParams'),
          penalty: { type: 'integer', minimum: 0, maximum: 100 }
        },
        ['category', 'label', 'penalty']
      ),
      qualityTip: closed(
        {
          text: str({ minLength: 1, maxLength: 240 }),
          code: ref('messageCode'),
          params: ref('messageParams'),
          gain: { type: 'integer', minimum: 1, maximum: 100 }
        },
        ['text', 'gain']
      ),
      qualityScore: closed(
        {
          score: { type: 'integer', minimum: 0, maximum: 100 },
          grade: ref('qualityGrade'),
          breakdown: { type: 'array', items: ref('qualityBreakdownItem'), minItems: 5, maxItems: 5 },
          tips: { type: 'array', items: ref('qualityTip'), maxItems: 3 }
        },
        ['score', 'grade', 'breakdown', 'tips']
      ),
      folderQualityScore: closed(
        {
          path: str({ minLength: 1 }),
          score: { type: 'integer', minimum: 0, maximum: 100 },
          grade: ref('qualityGrade'),
          breakdown: { type: 'array', items: ref('qualityBreakdownItem'), minItems: 5, maxItems: 5 },
          tips: { type: 'array', items: ref('qualityTip'), maxItems: 3 }
        },
        ['path', 'score', 'grade', 'breakdown', 'tips']
      ),
      graphQuality: closed(
        {
          project: ref('qualityScore'),
          folders: { type: 'array', items: ref('folderQualityScore') }
        },
        ['project']
      ),
      duplicateOccurrence: closed(
        {
          path: str({ minLength: 1 }),
          startLine: { type: 'integer', minimum: 1 },
          endLine: { type: 'integer', minimum: 1 }
        },
        ['path', 'startLine', 'endLine']
      ),
      duplicateGroup: closed(
        {
          id: str({ minLength: 1, maxLength: 64, pattern: '^[a-f0-9]+$' }),
          lineCount: { type: 'integer', minimum: 1 },
          occurrences: { type: 'array', items: ref('duplicateOccurrence'), minItems: 2 },
          description: str({ minLength: 1, maxLength: 240 }),
          code: ref('messageCode'),
          params: ref('messageParams')
        },
        ['id', 'lineCount', 'occurrences', 'description']
      ),
      duplicatesSummary: closed(
        {
          groups: count,
          duplicatedLines: count,
          percentage: { type: 'integer', minimum: 0, maximum: 100 }
        },
        ['groups', 'duplicatedLines', 'percentage']
      ),
      graphDuplicates: closed(
        {
          summary: ref('duplicatesSummary'),
          groups: { type: 'array', items: ref('duplicateGroup'), maxItems: 20 }
        },
        ['summary', 'groups']
      ),
      architectureModule: closed(
        {
          name: { type: 'string', pattern: '^[a-z][a-z0-9-]*$' },
          paths: { type: 'array', items: str({ minLength: 1, maxLength: 512 }), minItems: 1 },
          allow: { type: 'array', items: { type: 'string', pattern: '^[a-z][a-z0-9-]*$' } },
          deny: { type: 'array', items: { type: 'string', pattern: '^[a-z][a-z0-9-]*$' } },
          policy: { type: 'string', enum: [...ARCHITECTURE_POLICIES] }
        },
        ['name', 'paths']
      ),
      architectureFinding: closed(
        {
          from: str({ minLength: 1 }),
          to: str({ minLength: 1 }),
          edgeKind: { type: 'string', enum: [...ARCHITECTURE_EDGE_KINDS] },
          file: str({ minLength: 1 }),
          line: { type: 'integer', minimum: 1 },
          rule: str({ minLength: 1 }),
          provenance: { type: 'string', enum: ['EXTRACTED', 'INFERRED'] }
        },
        ['from', 'to', 'edgeKind', 'file', 'line', 'rule', 'provenance']
      ),
      architecture: closed(
        {
          config: str({ minLength: 1 }),
          defaultPolicy: { type: 'string', enum: [...ARCHITECTURE_POLICIES] },
          modules: { type: 'array', items: ref('architectureModule'), minItems: 1 },
          unassigned: { type: 'array', items: str({ minLength: 1 }) },
          findings: { type: 'array', items: ref('architectureFinding') },
          summary: closed({ violations: count, unassignedFiles: count }, ['violations', 'unassignedFiles'])
        },
        ['config', 'modules', 'unassigned', 'summary']
      )
    }
  }

  function reasonCount(reasons: readonly string[]): Schema {
    return closed({ reason: { type: 'string', enum: [...reasons] }, count }, ['reason', 'count'])
  }
}
