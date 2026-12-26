/** Interactive architecture rules builder: presets, rule edits, and valid atlasmith.yml output. */

export type RuleAction = 'allow' | 'block'

export interface BuilderLayer {
  name: string
  paths: string[]
}

export interface BuilderRule {
  id: string
  from: string
  to: string
  action: RuleAction
}

export type PresetId = 'web-api' | 'clean' | 'monorepo'

export interface RulesPreset {
  id: PresetId
  layers: BuilderLayer[]
  rules: Array<Omit<BuilderRule, 'id'>>
}

export interface RulesBuilderState {
  /** Null when the state was hydrated from saved YAML that matches no starter preset. */
  presetId: PresetId | null
  layers: BuilderLayer[]
  rules: BuilderRule[]
}

export const RULES_CONFIG_FILE = 'atlasmith.yml'

const rule = (from: string, to: string, action: RuleAction): Omit<BuilderRule, 'id'> => ({ from, to, action })

export const RULES_PRESETS: readonly RulesPreset[] = [
  {
    id: 'web-api',
    layers: [
      { name: 'ui', paths: ['src/components/**', 'src/views/**', 'src/ui/**'] },
      { name: 'api', paths: ['src/api/**', 'src/server/**'] },
      { name: 'shared', paths: ['src/shared/**', 'src/utils/**'] },
      { name: 'db', paths: ['src/db/**'] }
    ],
    rules: [
      rule('ui', 'api', 'allow'),
      rule('ui', 'shared', 'allow'),
      rule('ui', 'db', 'block'),
      rule('api', 'db', 'allow'),
      rule('api', 'shared', 'allow'),
      rule('api', 'ui', 'block'),
      rule('db', 'shared', 'allow'),
      rule('shared', 'db', 'block')
    ]
  },
  {
    id: 'clean',
    layers: [
      { name: 'presentation', paths: ['src/presentation/**'] },
      { name: 'application', paths: ['src/application/**'] },
      { name: 'domain', paths: ['src/domain/**'] },
      { name: 'infrastructure', paths: ['src/infrastructure/**'] }
    ],
    rules: [
      rule('presentation', 'application', 'allow'),
      rule('presentation', 'domain', 'allow'),
      rule('presentation', 'infrastructure', 'block'),
      rule('application', 'domain', 'allow'),
      rule('application', 'presentation', 'block'),
      rule('application', 'infrastructure', 'block'),
      rule('domain', 'presentation', 'block'),
      rule('domain', 'application', 'block'),
      rule('domain', 'infrastructure', 'block'),
      rule('infrastructure', 'domain', 'allow'),
      rule('infrastructure', 'application', 'allow')
    ]
  },
  {
    id: 'monorepo',
    layers: [
      // The first matching layer wins, so the specific packages come before the catch-all packages layer.
      { name: 'core', paths: ['packages/core/**'] },
      { name: 'internal', paths: ['packages/internal/**', 'internal/**'] },
      { name: 'apps', paths: ['apps/**'] },
      { name: 'packages', paths: ['packages/**'] }
    ],
    rules: [
      rule('apps', 'packages', 'allow'),
      rule('apps', 'core', 'allow'),
      rule('apps', 'internal', 'block'),
      rule('packages', 'core', 'allow'),
      rule('packages', 'apps', 'block'),
      rule('core', 'apps', 'block'),
      rule('core', 'packages', 'block'),
      rule('internal', 'core', 'allow'),
      rule('internal', 'apps', 'block')
    ]
  }
]

export const DEFAULT_PRESET: PresetId = 'web-api'

export function ruleId(from: string, to: string): string {
  return from + '->' + to
}

export function presetById(id: PresetId): RulesPreset {
  return RULES_PRESETS.find(preset => preset.id === id) ?? (RULES_PRESETS[0] as RulesPreset)
}

export function stateFromPreset(id: PresetId): RulesBuilderState {
  const preset = presetById(id)
  return {
    presetId: preset.id,
    layers: preset.layers.map(layer => ({ name: layer.name, paths: [...layer.paths] })),
    rules: preset.rules.map(item => ({ ...item, id: ruleId(item.from, item.to) }))
  }
}

export type AddRuleResult = 'added' | 'updated' | 'invalid'

/** Adds a rule; a rule for the same source and target pair is replaced instead of duplicated. */
export function addRule(
  state: RulesBuilderState,
  from: string,
  to: string,
  action: RuleAction
): { state: RulesBuilderState; result: AddRuleResult } {
  const names = new Set(state.layers.map(layer => layer.name))
  if (!names.has(from) || !names.has(to) || from === to) return { state, result: 'invalid' }
  const id = ruleId(from, to)
  const existing = state.rules.find(item => item.id === id)
  if (existing) {
    return {
      state: { ...state, rules: state.rules.map(item => (item.id === id ? { ...item, action } : item)) },
      result: 'updated'
    }
  }
  return { state: { ...state, rules: [...state.rules, { id, from, to, action }] }, result: 'added' }
}

export function toggleRule(state: RulesBuilderState, id: string): RulesBuilderState {
  return {
    ...state,
    rules: state.rules.map(item =>
      item.id === id ? { ...item, action: item.action === 'allow' ? 'block' : 'allow' } : item
    )
  }
}

export function removeRule(state: RulesBuilderState, id: string): RulesBuilderState {
  return { ...state, rules: state.rules.filter(item => item.id !== id) }
}

const quote = (value: string) => JSON.stringify(value)
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Emits atlasmith.yml matching the engine's declared-architecture schema:
 * `architecture.layers[]` with `name`, `paths`, optional `allow` / `deny`, and
 * `defaultPolicy: deny-undeclared` so any cross-layer import that is not explicitly allowed is reported.
 * A layer with no allowed targets gets `allow: []` (it may only import itself).
 */
export function generateAtlasmithYaml(state: RulesBuilderState): string {
  const names = new Set(state.layers.map(layer => layer.name))
  const lines = [
    '# Atlasmith architecture rules. Commit this file as atlasmith.yml at the repository root.',
    'architecture:',
    '  defaultPolicy: deny-undeclared',
    '  layers:'
  ]
  for (const layer of state.layers) {
    const own = state.rules.filter(item => item.from === layer.name && names.has(item.to) && item.to !== layer.name)
    const allow = [...new Set(own.filter(item => item.action === 'allow').map(item => item.to))].sort(cmp)
    const deny = [...new Set(own.filter(item => item.action === 'block').map(item => item.to))]
      .filter(name => !allow.includes(name))
      .sort(cmp)
    lines.push(`    - name: ${layer.name}`, '      paths:')
    for (const path of layer.paths) lines.push(`        - ${quote(path)}`)
    if (allow.length) lines.push('      allow:', ...allow.map(name => `        - ${name}`))
    else lines.push('      allow: []')
    if (deny.length) lines.push('      deny:', ...deny.map(name => `        - ${name}`))
  }
  return lines.join('\n') + '\n'
}

export type SummaryPart = { kind: 'text'; value: string } | { kind: 'from' | 'to'; value: string }

/** Splits a "{from} ... {to}" template so layer names can be isolated as LTR in RTL locales. */
export function splitSummaryTemplate(template: string, from: string, to: string): SummaryPart[] {
  const parts: SummaryPart[] = []
  const re = /\{(from|to)\}/g
  let last = 0
  for (let match = re.exec(template); match; match = re.exec(template)) {
    if (match.index > last) parts.push({ kind: 'text', value: template.slice(last, match.index) })
    const kind = match[1] as 'from' | 'to'
    parts.push({ kind, value: kind === 'from' ? from : to })
    last = match.index + match[0].length
  }
  if (last < template.length) parts.push({ kind: 'text', value: template.slice(last) })
  return parts
}

function matchingPreset(state: Omit<RulesBuilderState, 'presetId'>): PresetId | null {
  const yaml = generateAtlasmithYaml({ ...state, presetId: null })
  for (const preset of RULES_PRESETS) {
    if (generateAtlasmithYaml(stateFromPreset(preset.id)) === yaml) return preset.id
  }
  return null
}

interface ParsedLayer {
  name: string
  paths: string[]
  allow: string[]
  deny: string[]
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))) {
    const inner = trimmed.slice(1, -1)
    if (trimmed.startsWith('"')) {
      try {
        return JSON.parse(trimmed) as string
      } catch {
        return inner
      }
    }
    return inner.replace(/''/g, "'")
  }
  return trimmed
}

function inlineList(value: string): string[] | null {
  const trimmed = value.trim()
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return null
  const inner = trimmed.slice(1, -1).trim()
  return inner ? inner.split(',').map(unquote).filter(Boolean) : []
}

/**
 * Small YAML reader for the `architecture.layers` shape used by atlasmith.yml (block and inline lists).
 * Kept dependency-free so the dashboard bundle never pulls in the engine's Node-only adapters.
 */
export function parseArchitectureLayers(yaml: string): ParsedLayer[] | null {
  const layers: ParsedLayer[] = []
  let inArchitecture = false
  let inLayers = false
  let current: ParsedLayer | null = null
  let listKey: 'paths' | 'allow' | 'deny' | null = null
  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, '').trimEnd()
    if (!line.trim() || line.trim().startsWith('#')) continue
    const indent = line.length - line.trimStart().length
    const text = line.trim()
    if (indent === 0) {
      inArchitecture = /^architecture\s*:/.test(text)
      inLayers = false
      current = null
      listKey = null
      continue
    }
    if (!inArchitecture) continue
    if (/^layers\s*:/.test(text)) {
      inLayers = true
      current = null
      listKey = null
      continue
    }
    if (!inLayers) continue
    if (text.startsWith('- ') || text === '-') {
      const item = text.slice(1).trim()
      const nameMatch = /^name\s*:\s*(.+)$/.exec(item)
      if (nameMatch) {
        current = { name: unquote(nameMatch[1] ?? ''), paths: [], allow: [], deny: [] }
        layers.push(current)
        listKey = null
        continue
      }
      if (current && listKey && item) {
        current[listKey].push(unquote(item))
        continue
      }
      return null
    }
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(text)
    if (!kv || !current) {
      if (indent <= 2) {
        inLayers = false
        continue
      }
      return null
    }
    const key = kv[1] ?? ''
    const value = kv[2] ?? ''
    if (key === 'name') {
      current.name = unquote(value)
      listKey = null
    } else if (key === 'paths' || key === 'allow' || key === 'deny') {
      const inline = inlineList(value)
      if (inline) {
        current[key] = inline
        listKey = null
      } else if (!value) {
        listKey = key
      } else {
        return null
      }
    } else {
      listKey = null
    }
  }
  if (layers.length === 0 || layers.some(layer => !layer.name)) return null
  return layers
}

/**
 * Rebuilds builder state from saved atlasmith.yml so the layer cards reflect the workspace rules.
 * Returns null when the YAML cannot be parsed into layers (the raw YAML is still shown in the preview).
 */
export function stateFromYaml(yaml: string): RulesBuilderState | null {
  const modules = parseArchitectureLayers(yaml)
  if (!modules || modules.length === 0) return null
  const layers: BuilderLayer[] = modules.map(mod => ({ name: mod.name, paths: [...mod.paths] }))
  const names = new Set(layers.map(layer => layer.name))
  const rules: BuilderRule[] = []
  const seen = new Set<string>()
  for (const mod of modules) {
    const allow = new Set(mod.allow)
    for (const to of mod.allow) {
      const id = ruleId(mod.name, to)
      if (!names.has(to) || to === mod.name || seen.has(id)) continue
      seen.add(id)
      rules.push({ id, from: mod.name, to, action: 'allow' })
    }
    for (const to of mod.deny) {
      const id = ruleId(mod.name, to)
      if (!names.has(to) || to === mod.name || allow.has(to) || seen.has(id)) continue
      seen.add(id)
      rules.push({ id, from: mod.name, to, action: 'block' })
    }
  }
  return { presetId: matchingPreset({ layers, rules }), layers, rules }
}
