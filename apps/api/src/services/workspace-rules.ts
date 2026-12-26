import { ArchitectureConfigError, loadArchitectureFromYaml } from '@atlasmith/engine'

export const RULES_YAML_MAX_BYTES = 64 * 1024

export type RulesYamlCheck =
  | { ok: true; rulesYaml: string; byteLength: number }
  | { ok: false; code: 'INVALID_RULES_YAML' | 'RULES_YAML_TOO_LARGE'; message: string }

/** Validates `{ rulesYaml }` size, YAML syntax and the engine's architecture config schema. */
export function checkRulesYaml(body: unknown): RulesYamlCheck {
  const invalid = (message: string): RulesYamlCheck => ({ ok: false, code: 'INVALID_RULES_YAML', message })
  if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid('Body must be a JSON object with rulesYaml.')
  const value = (body as Record<string, unknown>).rulesYaml
  if (typeof value !== 'string' || !value.trim()) return invalid('rulesYaml must be a non-empty string.')
  const byteLength = Buffer.byteLength(value, 'utf8')
  if (byteLength > RULES_YAML_MAX_BYTES) {
    return { ok: false, code: 'RULES_YAML_TOO_LARGE', message: `rulesYaml must be at most ${RULES_YAML_MAX_BYTES} bytes.` }
  }
  try {
    const resolved = loadArchitectureFromYaml(value, 'atlasmith.yml')
    if (!resolved) return invalid('rulesYaml must declare an architecture section with at least one module or layer.')
  } catch (error) {
    if (error instanceof ArchitectureConfigError) return invalid(error.message)
    throw error
  }
  return { ok: true, rulesYaml: value, byteLength }
}

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : typeof value === 'string' ? value : null)

export function toRulesResponse(row: Record<string, unknown> | undefined) {
  return {
    rulesYaml: row && typeof row.rules_yaml === 'string' ? row.rules_yaml : null,
    updatedAt: row ? iso(row.updated_at) : null,
    updatedBy: row && typeof row.updated_by === 'string' ? row.updated_by : null
  }
}
