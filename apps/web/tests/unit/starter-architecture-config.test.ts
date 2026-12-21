import { describe, expect, it } from 'vitest'
import { loadArchitectureFromYaml } from '@atlasmith/engine'
import { generateStarterArchitectureYaml, inferStarterModules, starterModuleDir } from '../../src/services/starter-architecture-config'
import { scanMessages } from '../../src/services/scan-messages'
import { WEB_LOCALES } from '../../src/services/locale'
import type { GraphDocument } from '../../src/viewer/graph-types'

const file = (path: string) => ({ id: 'file:' + path, kind: 'file', path, label: path.split('/').pop(), language: 'typescript', lineCount: 1, parse: { status: 'parsed' } })
const imp = (a: string, b: string) => ({ source: 'file:' + a, target: b.startsWith('ext:') ? b : 'file:' + b, type: 'imports', provenance: 'EXTRACTED', specifier: 'x' })
const graph = (nodes: unknown[], edges: unknown[]) => ({ schemaVersion: '1.0.0', summary: { nodes: nodes.length, edges: edges.length, files: nodes.length }, nodes, edges } as unknown as GraphDocument)

const nodes = [
  file('apps/web/src/main.ts'), file('apps/api/src/server.ts'), file('packages/engine/src/index.ts'),
  file('packages/cli/src/bin.ts'), file('README.ts'), { id: 'ext:vue', kind: 'external', label: 'vue' }
]
const edges = [
  imp('apps/web/src/main.ts', 'packages/engine/src/index.ts'), imp('apps/api/src/server.ts', 'packages/engine/src/index.ts'),
  imp('packages/cli/src/bin.ts', 'packages/engine/src/index.ts'), imp('apps/web/src/main.ts', 'ext:vue'),
  imp('apps/web/src/main.ts', 'apps/web/src/main.ts')
]

describe('starter architecture config', () => {
  it('groups monorepo folders and lists observed cross-module imports', () => {
    expect(starterModuleDir('apps/web/src/a.ts')).toBe('apps/web')
    expect(starterModuleDir('src/a.ts')).toBe('src')
    expect(starterModuleDir('a.ts')).toBeNull()
    const mods = inferStarterModules(graph(nodes, edges))
    expect(mods.map(m => [m.name, m.dir, m.allow])).toEqual([
      ['api', 'apps/api', ['engine']], ['cli', 'packages/cli', ['engine']], ['engine', 'packages/engine', []], ['web', 'apps/web', ['engine']]
    ])
  })

  it('is valid for the engine loader and its globs match the module files', () => {
    const yaml = generateStarterArchitectureYaml(graph(nodes, edges)) as string
    const resolved = loadArchitectureFromYaml(yaml, 'atlasmith.yml')
    expect(resolved).toBeDefined()
    expect(resolved?.modules.map(m => m.name).sort()).toEqual(['api', 'cli', 'engine', 'web'])
    expect(yaml).toContain('defaultPolicy: deny-undeclared')
  })

  it('is deterministic across shuffled nodes and edges', () => {
    const a = generateStarterArchitectureYaml(graph(nodes, edges))
    const b = generateStarterArchitectureYaml(graph([...nodes].reverse(), [...edges].reverse()))
    expect(b).toBe(a)
  })

  it('handles empty, root-only and single-module graphs', () => {
    expect(generateStarterArchitectureYaml(graph([], []))).toBeNull()
    expect(generateStarterArchitectureYaml(graph([file('index.ts')], []))).toBeNull()
    const one = generateStarterArchitectureYaml(graph([file('src/a.ts'), file('src/b.ts')], [imp('src/a.ts', 'src/b.ts')])) as string
    expect(one).toContain('allow: []')
    expect(loadArchitectureFromYaml(one, 'atlasmith.yml')?.modules).toHaveLength(1)
  })

  it('disambiguates clashing names into schema-safe ids', () => {
    const mods = inferStarterModules(graph([file('apps/core/a.ts'), file('packages/core/b.ts'), file('9lib/c.ts')], []))
    expect(mods.map(m => m.name)).toEqual(['apps-core', 'm-9lib', 'packages-core'])
    for (const m of mods) expect(m.name).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  it('has starter config copy in every locale', () => {
    const en = scanMessages('en')
    for (const { tag: locale } of WEB_LOCALES) {
      const m = scanMessages(locale)
      for (const key of ['starterConfigButton', 'starterConfigTitle', 'starterConfigIntro', 'starterConfigCopy', 'starterConfigCopied', 'starterConfigDownload', 'starterConfigClose'] as const) {
        expect(m[key], locale + ':' + key).toBeTruthy()
        if (locale !== 'en') expect(m[key], locale + ':' + key).not.toBe(en[key])
      }
    }
  })
})
