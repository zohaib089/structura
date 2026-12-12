import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WEB_LOCALES } from '../../src/services/locale'
import { indexGraph } from '../../src/viewer/overview'
import { readGraph } from '../../src/viewer/read-graph'
import { buildTour, describeTourStep, detectTourEntry, fillTourTemplate, tourCaptionText } from '../../src/viewer/tour'
import { viewerMessages } from '../../src/viewer/messages'
import type { GraphDocument } from '../../src/viewer/graph-types'

type FileSpec = { path: string; entry?: string; hotspot?: number }

function graph(files: FileSpec[], imports: [string, string][]): ReturnType<typeof indexGraph> {
  const nodes = files.map((file) => ({
    id: 'file:' + file.path,
    kind: 'file',
    path: file.path,
    label: file.path.split('/').pop(),
    language: 'typescript',
    lineCount: 10,
    parse: { status: 'parsed' },
    ...(file.entry ? { entryCandidate: { reason: file.entry, provenance: 'EXTRACTED' } } : {}),
    ...(file.hotspot ? { hotspot: { score: file.hotspot } } : {})
  }))
  const edges = imports.map(([from, to]) => ({ source: 'file:' + from, target: 'file:' + to, type: 'imports', provenance: 'EXTRACTED' }))
  return indexGraph({ nodes, edges } as unknown as GraphDocument)
}

const names = (index: ReturnType<typeof graph>, ids: (string | null)[]) => ids.map((id) => (id ? index.nodesById.get(id)?.label : null))

/** main -> a, b, c (api folder); a -> util; b -> util; c -> util, d; util is shared. */
function appGraph() {
  return graph(
    [
      { path: 'src/main.ts', entry: 'conventional-name' },
      { path: 'src/api/a.ts' },
      { path: 'src/api/b.ts' },
      { path: 'src/api/c.ts' },
      { path: 'src/lib/util.ts' },
      { path: 'src/lib/d.ts', hotspot: 80 },
      { path: 'src/orphan.ts' }
    ],
    [
      ['src/main.ts', 'src/api/a.ts'],
      ['src/main.ts', 'src/api/b.ts'],
      ['src/main.ts', 'src/api/c.ts'],
      ['src/api/a.ts', 'src/lib/util.ts'],
      ['src/api/b.ts', 'src/lib/util.ts'],
      ['src/api/c.ts', 'src/lib/util.ts'],
      ['src/api/c.ts', 'src/lib/d.ts']
    ]
  )
}

describe('tour entry detection', () => {
  it('prefers a file the scan marked as an entry', () => {
    const index = appGraph()
    expect(detectTourEntry(index)).toEqual({ id: 'file:src/main.ts', reason: 'conventional-name' })
  })

  it('among marked entries picks the one that reaches the most files', () => {
    const index = graph(
      [
        { path: 'bin/small.ts', entry: 'package-bin' },
        { path: 'src/main.ts', entry: 'conventional-name' },
        { path: 'x/a.ts' },
        { path: 'x/b.ts' },
        { path: 'x/c.ts' }
      ],
      [
        ['bin/small.ts', 'x/a.ts'],
        ['src/main.ts', 'x/a.ts'],
        ['src/main.ts', 'x/b.ts'],
        ['x/b.ts', 'x/c.ts']
      ]
    )
    expect(detectTourEntry(index)?.id).toBe('file:src/main.ts')
  })

  it('ignores a marked entry that uses nothing and falls back to a conventional file name', () => {
    const index = graph(
      [{ path: 'dead/index.ts', entry: 'package-main' }, { path: 'app/app.ts' }, { path: 'app/x.ts' }],
      [['app/app.ts', 'app/x.ts']]
    )
    expect(detectTourEntry(index)).toEqual({ id: 'file:app/app.ts', reason: 'file-name' })
  })

  it('puts build scripts last: an unmarked main file beats a package-script entry', () => {
    const index = graph(
      [{ path: 'tools/build.ts', entry: 'package-script' }, { path: 'src/main.ts' }, { path: 'x/a.ts' }, { path: 'x/b.ts' }],
      [
        ['tools/build.ts', 'x/a.ts'],
        ['src/main.ts', 'x/a.ts'],
        ['src/main.ts', 'x/b.ts']
      ]
    )
    expect(detectTourEntry(index)).toEqual({ id: 'file:src/main.ts', reason: 'file-name' })
  })

  it('skips fixture and test folders when picking an entry', () => {
    const index = graph(
      [{ path: 'tests/fixtures/main.ts', entry: 'conventional-name' }, { path: 'src/index.ts' }, { path: 'x/a.ts' }, { path: 'x/b.ts' }, { path: 'x/c.ts' }],
      [
        ['tests/fixtures/main.ts', 'x/a.ts'],
        ['tests/fixtures/main.ts', 'x/b.ts'],
        ['tests/fixtures/main.ts', 'x/c.ts'],
        ['src/index.ts', 'x/a.ts']
      ]
    )
    expect(detectTourEntry(index)?.id).toBe('file:src/index.ts')
  })

  it('falls back to the file nobody uses that uses the most', () => {
    const index = graph(
      [{ path: 'a/alpha.ts' }, { path: 'a/b.ts' }, { path: 'a/c.ts' }, { path: 'a/d.ts' }],
      [
        ['a/alpha.ts', 'a/b.ts'],
        ['a/alpha.ts', 'a/c.ts'],
        ['a/b.ts', 'a/d.ts']
      ]
    )
    expect(detectTourEntry(index)).toEqual({ id: 'file:a/alpha.ts', reason: 'graph-shape' })
  })

  it('finds nothing clear when every file is used by another (a cycle)', () => {
    const index = graph(
      [{ path: 'a/x.ts' }, { path: 'a/y.ts' }],
      [
        ['a/x.ts', 'a/y.ts'],
        ['a/y.ts', 'a/x.ts']
      ]
    )
    expect(detectTourEntry(index)).toBeNull()
  })
})

describe('buildTour', () => {
  it('starts at the entry, walks outwards, and ends with a wrap-up', () => {
    const index = appGraph()
    const tour = buildTour(index)
    expect(tour.mode).toBe('entry')
    expect(tour.entryId).toBe('file:src/main.ts')
    const kinds = tour.steps.map((s) => s.kind)
    expect(kinds[0]).toBe('start')
    expect(kinds[kinds.length - 1]).toBe('wrap')
    expect(tour.steps[0]!.facts.out).toBe(3)
    // Never the orphan (not reachable), never the same file twice.
    const ids = tour.steps.map((s) => s.nodeId).filter(Boolean)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).not.toContain('file:src/orphan.ts')
    // The reached files come in outward order: depth never goes down (the risk stop aside).
    const depths = tour.steps.filter((s) => s.kind !== 'wrap' && s.kind !== 'risk').map((s) => s.facts.depth)
    expect([...depths].sort((a, b) => a - b)).toEqual(depths)
    expect(tour.steps.length).toBeGreaterThanOrEqual(5)
    expect(tour.steps.length).toBeLessThanOrEqual(10)
  })

  it('puts the riskiest reachable file in a "needs care" stop just before the wrap-up', () => {
    const tour = buildTour(appGraph())
    const risk = tour.steps.find((s) => s.kind === 'risk')
    expect(risk?.nodeId).toBe('file:src/lib/d.ts')
    expect(tour.steps[tour.steps.length - 2]).toBe(risk)
  })

  it('uses finding counts, when given, to choose the risk stop', () => {
    const index = appGraph()
    const tour = buildTour(index, { findings: new Map([['src/api/b.ts', 12]]) })
    expect(tour.steps.find((s) => s.kind === 'risk')?.nodeId).toBe('file:src/api/b.ts')
  })

  it('calls a file many others use a shared helper, and spreads picks across folders', () => {
    const tour = buildTour(appGraph())
    const util = tour.steps.find((s) => s.nodeId === 'file:src/lib/util.ts')
    expect(util?.kind).toBe('hub')
    expect(util?.facts.in).toBe(3)
  })

  it('spreads the first picks across folders when a layer has more files than it can show', () => {
    const files: FileSpec[] = [{ path: 'src/main.ts', entry: 'conventional-name' }]
    const imports: [string, string][] = []
    for (const [dir, count] of [['api', 4], ['lib', 2]] as const) {
      for (let i = 0; i < count; i += 1) {
        files.push({ path: 'src/' + dir + '/f' + i + '.ts' })
        imports.push(['src/main.ts', 'src/' + dir + '/f' + i + '.ts'])
      }
    }
    // Make the api files more important, so a plain "top by importance" pick would take only api files.
    files.push({ path: 'src/x/user.ts' })
    for (let i = 0; i < 4; i += 1) imports.push(['src/x/user.ts', 'src/api/f' + i + '.ts'])
    const tour = buildTour(graph(files, imports), { maxSteps: 5 })
    const folders = new Set(tour.steps.slice(1, -1).map((s) => s.facts.folder))
    expect(folders.has('api') && folders.has('lib')).toBe(true)
  })

  it('is deterministic', () => {
    expect(JSON.stringify(buildTour(appGraph()))).toBe(JSON.stringify(buildTour(appGraph())))
  })

  it('caps the length for a big graph', () => {
    const files: FileSpec[] = [{ path: 'src/main.ts', entry: 'conventional-name' }]
    const imports: [string, string][] = []
    for (let i = 0; i < 60; i += 1) {
      files.push({ path: 'src/m' + (i % 6) + '/f' + i + '.ts' })
      imports.push(['src/main.ts', 'src/m' + (i % 6) + '/f' + i + '.ts'])
    }
    const tour = buildTour(buildIndex(files, imports), { maxSteps: 8 })
    expect(tour.steps.length).toBe(8)
    expect(tour.steps[tour.steps.length - 1]!.total).toBe(61)
  })

  it('handles a small graph (entry plus one file)', () => {
    const index = graph([{ path: 'a/main.ts' }, { path: 'a/b.ts' }], [['a/main.ts', 'a/b.ts']])
    const tour = buildTour(index)
    expect(tour.steps.map((s) => s.kind)).toEqual(['start', 'leaf', 'wrap'])
  })

  it('returns no tour for empty graphs, single files, and files with no links', () => {
    expect(buildTour(indexGraph({ nodes: [], edges: [] } as unknown as GraphDocument)).mode).toBe('none')
    expect(buildTour(graph([{ path: 'a/only.ts' }], [])).mode).toBe('none')
    expect(buildTour(graph([{ path: 'a/x.ts' }, { path: 'a/y.ts' }], [])).mode).toBe('none')
  })

  it('without a clear entry begins with the most connected file and walks both ways', () => {
    const index = graph(
      [{ path: 'a/x.ts' }, { path: 'a/y.ts' }, { path: 'a/z.ts' }],
      [
        ['a/x.ts', 'a/y.ts'],
        ['a/y.ts', 'a/x.ts'],
        ['a/z.ts', 'a/y.ts'],
        ['a/y.ts', 'a/z.ts']
      ]
    )
    const tour = buildTour(index)
    expect(tour.mode).toBe('hubs')
    expect(tour.steps[0]!.kind).toBe('hubStart')
    expect(names(index, [tour.entryId])).toEqual(['y.ts'])
    expect(tour.steps.length).toBe(4)
  })

  it('works on the sample graph', () => {
    const result = readGraph(readFileSync(resolve('fixtures/sample-graph.json'), 'utf8'))
    if (!result.ok) throw new Error('bad fixture')
    const tour = buildTour(indexGraph(result.graph))
    expect(tour.mode).toBe('entry')
    expect(tour.entryId).toBe('file:apps/web/main.ts')
    expect(tour.steps.length).toBeGreaterThanOrEqual(3)
  })
})

function buildIndex(files: FileSpec[], imports: [string, string][]) {
  return graph(files, imports)
}

describe('tour captions', () => {
  it('builds the plain-language start caption with the folder the entry mostly uses', () => {
    const tour = buildTour(appGraph())
    const text = describeTourStep(tour.steps[0]!, viewerMessages('en').tour, 'en')
    expect(text.title).toBe('Where it starts')
    expect(tourCaptionText(text.caption)).toBe('main.ts starts the app. It uses 3 other files. Most of them are in the api folder.')
    expect(text.caption.filter((part) => part.bdi).map((part) => part.text)).toEqual(['main.ts', 'api'])
  })

  it('uses the singular form for one file', () => {
    const index = graph([{ path: 'a/main.ts' }, { path: 'a/b.ts' }], [['a/main.ts', 'a/b.ts']])
    const text = describeTourStep(buildTour(index).steps[0]!, viewerMessages('en').tour, 'en')
    expect(tourCaptionText(text.caption)).toBe('main.ts starts the app. It uses 1 other file.')
  })

  it('fills templates and wraps only names in bdi', () => {
    expect(fillTourTemplate('{name} has {n}', { name: 'a.ts', n: 3 })).toEqual([
      { text: 'a.ts', bdi: true },
      { text: ' has ', bdi: false },
      { text: '3', bdi: false }
    ])
  })

  it.each(WEB_LOCALES.map((l) => l.tag))('has a title and caption for every step kind in %s', (locale) => {
    const tour = buildTour(appGraph(), { findings: new Map([['src/api/b.ts', 3]]) })
    const hubs = buildTour(
      graph([{ path: 'a/x.ts' }, { path: 'a/y.ts' }], [['a/x.ts', 'a/y.ts'], ['a/y.ts', 'a/x.ts']])
    )
    const leaf = buildTour(graph([{ path: 'a/main.ts' }, { path: 'a/b.ts' }], [['a/main.ts', 'a/b.ts']]))
    const messages = viewerMessages(locale).tour
    const seen = new Set<string>()
    for (const step of [...tour.steps, ...hubs.steps, ...leaf.steps]) {
      const text = describeTourStep(step, messages, locale)
      seen.add(step.kind)
      expect(text.title.length).toBeGreaterThan(0)
      const caption = tourCaptionText(text.caption)
      expect(caption.length).toBeGreaterThan(0)
      expect(caption).not.toMatch(/\{[a-z]+\}/i)
      if (step.nodeId) expect(text.caption.some((part) => part.bdi && part.text === step.facts.name)).toBe(true)
    }
    expect([...seen].sort()).toEqual(['connector', 'hub', 'hubStart', 'leaf', 'link', 'risk', 'start', 'wrap'])
  })

  it('differs from English in every other language for the button and titles', () => {
    const en = viewerMessages('en').tour
    for (const locale of WEB_LOCALES.map((l) => l.tag).filter((l) => l !== 'en')) {
      const other = viewerMessages(locale).tour
      expect(other.button).not.toBe(en.button)
      expect(other.titles.start).not.toBe(en.titles.start)
    }
  })
})
