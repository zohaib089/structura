import { parse as parseYaml } from 'yaml'
import { stateFromYaml } from './rules-builder'

export type RulesYamlValidationCode =
  | 'empty'
  | 'syntax'
  | 'mapping'
  | 'missing-architecture'
  | 'schema'
  | 'empty-layers'
  | 'duplicate-layer'
  | 'unknown-dependency'

export type RulesYamlValidationResult =
  | {
      valid: true
      layersCount: number
      hasCustomConstructs: boolean
    }
  | {
      valid: false
      code: RulesYamlValidationCode
      detail: string
    }

const MODULE_NAME_RE = /^[a-z][a-z0-9-]*$/
const VALID_POLICIES = new Set(['deny-undeclared', 'allow-undeclared'])
const ALLOWED_ARCH_KEYS = new Set(['defaultPolicy', 'modules', 'layers'])
const ALLOWED_MODULE_KEYS = new Set(['name', 'paths', 'allow', 'deny', 'policy'])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface ParsedModuleEntry {
  name: string
  paths: string[]
  allow: string[]
  deny: string[]
  policy?: string
}

function validateModuleEntry(
  entry: unknown,
  sectionKey: 'layers' | 'modules',
  index: number
): { ok: true; entry: ParsedModuleEntry } | { ok: false; detail: string } {
  const prefix = `/architecture/${sectionKey}/${index}`
  if (!isPlainObject(entry)) {
    return { ok: false, detail: `${prefix} must be an object` }
  }
  for (const key of Object.keys(entry)) {
    if (!ALLOWED_MODULE_KEYS.has(key)) {
      return { ok: false, detail: `${prefix} has unknown property "${key}"` }
    }
  }
  if (typeof entry.name !== 'string' || !MODULE_NAME_RE.test(entry.name)) {
    return { ok: false, detail: `${prefix}/name must be lowercase letters, digits, or hyphens (e.g. "ui", "api-core")` }
  }
  if (!Array.isArray(entry.paths) || entry.paths.length === 0) {
    return { ok: false, detail: `${prefix}/paths must be a non-empty list of glob strings` }
  }
  const paths: string[] = []
  for (let i = 0; i < entry.paths.length; i += 1) {
    const glob = entry.paths[i]
    if (typeof glob !== 'string' || glob.length < 1 || glob.length > 512) {
      return { ok: false, detail: `${prefix}/paths/${i} must be a non-empty string (max 512 chars)` }
    }
    paths.push(glob)
  }

  const validateDepList = (
    raw: unknown,
    field: 'allow' | 'deny'
  ): { ok: true; list: string[] } | { ok: false; detail: string } => {
    if (raw === undefined) return { ok: true, list: [] }
    if (!Array.isArray(raw)) {
      return { ok: false, detail: `${prefix}/${field} must be a list of layer names` }
    }
    const seen = new Set<string>()
    const list: string[] = []
    for (let i = 0; i < raw.length; i += 1) {
      const dep = raw[i]
      if (typeof dep !== 'string' || !MODULE_NAME_RE.test(dep)) {
        return { ok: false, detail: `${prefix}/${field}/${i} must be a valid layer name` }
      }
      if (seen.has(dep)) {
        return { ok: false, detail: `${prefix}/${field} contains duplicate layer "${dep}"` }
      }
      seen.add(dep)
      list.push(dep)
    }
    return { ok: true, list }
  }

  const allowRes = validateDepList(entry.allow, 'allow')
  if (!allowRes.ok) return allowRes
  const denyRes = validateDepList(entry.deny, 'deny')
  if (!denyRes.ok) return denyRes

  if (entry.policy !== undefined && (typeof entry.policy !== 'string' || !VALID_POLICIES.has(entry.policy))) {
    return { ok: false, detail: `${prefix}/policy must be "deny-undeclared" or "allow-undeclared"` }
  }

  return {
    ok: true,
    entry: {
      name: entry.name,
      paths,
      allow: allowRes.list,
      deny: denyRes.list,
      ...(typeof entry.policy === 'string' ? { policy: entry.policy } : {})
    }
  }
}

/**
 * Browser-safe validator for Atlasmith architecture YAML (`atlasmith.yml`).
 * Mirrors `@atlasmith/engine`'s `loadArchitectureFromYaml` / `resolveArchitectureConfig`
 * without importing any Node built-in modules.
 */
export function validateRulesYaml(text: string): RulesYamlValidationResult {
  if (!text.trim()) {
    return { valid: false, code: 'empty', detail: 'atlasmith.yml is empty' }
  }

  let document: unknown
  try {
    document = parseYaml(text, { prettyErrors: false })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { valid: false, code: 'syntax', detail: message }
  }

  if (document === null || document === undefined) {
    return { valid: false, code: 'empty', detail: 'atlasmith.yml is empty' }
  }
  if (!isPlainObject(document)) {
    return { valid: false, code: 'mapping', detail: 'architecture config must be a YAML mapping' }
  }

  const topKeys = Object.keys(document)
  const hasTopLevelArch = document.architecture !== undefined
  const hasTopLevelLayersOrModules = document.layers !== undefined || document.modules !== undefined

  if (!hasTopLevelArch && !hasTopLevelLayersOrModules) {
    return { valid: false, code: 'missing-architecture', detail: 'missing "architecture" section' }
  }

  let section: unknown
  let usedShorthandTopLevel = false
  if (hasTopLevelArch) {
    section = document.architecture
  } else {
    usedShorthandTopLevel = true
    section = {
      ...(document.layers !== undefined ? { layers: document.layers } : {}),
      ...(document.modules !== undefined ? { modules: document.modules } : {}),
      ...(document.defaultPolicy !== undefined ? { defaultPolicy: document.defaultPolicy } : {})
    }
  }

  if (!isPlainObject(section)) {
    return { valid: false, code: 'schema', detail: '/architecture must be a YAML mapping' }
  }

  for (const key of Object.keys(section)) {
    if (!ALLOWED_ARCH_KEYS.has(key)) {
      return { valid: false, code: 'schema', detail: `/architecture has unknown property "${key}"` }
    }
  }

  if (
    section.defaultPolicy !== undefined &&
    (typeof section.defaultPolicy !== 'string' || !VALID_POLICIES.has(section.defaultPolicy))
  ) {
    return {
      valid: false,
      code: 'schema',
      detail: '/architecture/defaultPolicy must be "deny-undeclared" or "allow-undeclared"'
    }
  }

  if (section.layers !== undefined && !Array.isArray(section.layers)) {
    return { valid: false, code: 'schema', detail: '/architecture/layers must be a list' }
  }
  if (section.modules !== undefined && !Array.isArray(section.modules)) {
    return { valid: false, code: 'schema', detail: '/architecture/modules must be a list' }
  }

  const parsedEntries: ParsedModuleEntry[] = []
  if (Array.isArray(section.layers)) {
    for (let i = 0; i < section.layers.length; i += 1) {
      const res = validateModuleEntry(section.layers[i], 'layers', i)
      if (!res.ok) return { valid: false, code: 'schema', detail: res.detail }
      parsedEntries.push(res.entry)
    }
  }
  if (Array.isArray(section.modules)) {
    for (let i = 0; i < section.modules.length; i += 1) {
      const res = validateModuleEntry(section.modules[i], 'modules', i)
      if (!res.ok) return { valid: false, code: 'schema', detail: res.detail }
      parsedEntries.push(res.entry)
    }
  }

  if (parsedEntries.length === 0) {
    return { valid: false, code: 'empty-layers', detail: 'architecture must declare at least one layer or module' }
  }

  const seenNames = new Set<string>()
  for (const entry of parsedEntries) {
    if (seenNames.has(entry.name)) {
      return { valid: false, code: 'duplicate-layer', detail: `duplicate layer name "${entry.name}"` }
    }
    seenNames.add(entry.name)
  }

  for (const entry of parsedEntries) {
    for (const dep of entry.allow) {
      if (!seenNames.has(dep)) {
        return {
          valid: false,
          code: 'unknown-dependency',
          detail: `/architecture/layers/${entry.name}/allow references unknown layer "${dep}"`
        }
      }
    }
    for (const dep of entry.deny) {
      if (!seenNames.has(dep)) {
        return {
          valid: false,
          code: 'unknown-dependency',
          detail: `/architecture/layers/${entry.name}/deny references unknown layer "${dep}"`
        }
      }
    }
  }

  // Detect constructs that cannot be losslessly round-tripped through the Visual builder.
  const hasExtraTopLevelKeys = hasTopLevelArch && topKeys.some(k => k !== 'architecture')
  const usesModulesKey = Array.isArray(section.modules) && section.modules.length > 0
  const hasNonDefaultPolicy = section.defaultPolicy === 'allow-undeclared'
  const hasPerLayerPolicy = parsedEntries.some(entry => entry.policy !== undefined)
  const hasSelfOrConflictingRules = parsedEntries.some(entry => {
    const allowSet = new Set(entry.allow)
    return (
      entry.allow.includes(entry.name) ||
      entry.deny.includes(entry.name) ||
      entry.deny.some(dep => allowSet.has(dep))
    )
  })
  const builderState = stateFromYaml(text)
  const hasCustomConstructs =
    usedShorthandTopLevel ||
    hasExtraTopLevelKeys ||
    usesModulesKey ||
    hasNonDefaultPolicy ||
    hasPerLayerPolicy ||
    hasSelfOrConflictingRules ||
    builderState === null

  return {
    valid: true,
    layersCount: parsedEntries.length,
    hasCustomConstructs
  }
}

/** True when the YAML is valid and can be edited in the Visual builder without losing custom options. */
export function canRepresentInVisualBuilder(text: string): boolean {
  const result = validateRulesYaml(text)
  return result.valid && !result.hasCustomConstructs
}
