import { describe, expect, it } from 'vitest'
import {
  collectEntryPoints,
  defaultFilters,
  defaultStartId,
  dependencyRingDepths,
  indexGraph,
  resolveNucleusId
} from '../../src/viewer/overview'
import type { GraphDocument } from '../../src/viewer/graph-types'

type Edge = [string, string]

/** Minimal graph: file nodes (with optional entry reason) and import edges between node ids. */
function graph(files: Array<{ path: string; entry?: string }>, imports: Edge[], externals: string[] = []): GraphDocument {
  const nodes = [
    { id: 'dir:.', kind: 'directory', path: '.', label: '.' },
    ...files.map((file) => ({
      id: `file:${file.path}`,
      kind: 'file',
      path: file.path,
      label: file.path.split('/').pop(),
      language: 'python',
      lineCount: 10,
      parse: 'parsed',
      ...(file.entry ? { entryCandidate: { reason: file.entry, provenance: 'INFERRED' } } : {})
    })),
    ...externals.map((name) => ({ id: `ext:pypi:${name}`, kind: 'external', label: name }))
  ]
  const edges = [
    ...files.map((file) => ({ source: 'dir:.', type: 'contains', target: `file:${file.path}`, provenance: 'EXTRACTED' })),
    ...imports.map(([source, target]) => ({ source, type: 'imports', target, provenance: 'EXTRACTED' }))
  ]
  return { schemaVersion: '1.1.0', nodes, edges } as unknown as GraphDocument
}

const shown = (index: ReturnType<typeof indexGraph>, id: string) => dependencyRingDepths(index, id, defaultFilters(), 6).size

/** Like the Django package: __main__.py is the only entry and only imports the installed package. */
function djangoLike() {
  return indexGraph(
    graph(
      [
        { path: '__main__.py', entry: 'conventional-name' },
        { path: 'template/defaulttags.py' },
        { path: 'template/base.py' },
        { path: 'template/library.py' },
        { path: 'template/loader.py' },
        { path: 'contrib/admin/static/admin/js/vendor/xregexp.js' },
        { path: 'lonely.py' }
      ],
      [
        ['file:__main__.py', 'ext:pypi:django'],
        ['file:template/defaulttags.py', 'file:template/base.py'],
        ['file:template/defaulttags.py', 'file:template/library.py'],
        ['file:template/base.py', 'file:template/loader.py'],
        ['file:contrib/admin/static/admin/js/vendor/xregexp.js', 'ext:npm:a'],
        ['file:contrib/admin/static/admin/js/vendor/xregexp.js', 'ext:npm:b'],
        ['file:contrib/admin/static/admin/js/vendor/xregexp.js', 'ext:npm:c'],
        ['file:contrib/admin/static/admin/js/vendor/xregexp.js', 'ext:npm:d']
      ],
      ['django', 'a', 'b', 'c', 'd']
    )
  )
}

describe('default start file', () => {
  it('moves off a tiny entry point to the strongest hub inside the project', () => {
    const index = djangoLike()
    expect(collectEntryPoints(index).map((entry) => entry.id)).toEqual(['file:__main__.py'])
    expect(shown(index, 'file:__main__.py')).toBe(2)
    expect(defaultStartId(index)).toBe('file:template/defaulttags.py')
    expect(resolveNucleusId(index, null)).toBe('file:template/defaulttags.py')
    expect(shown(index, 'file:template/defaulttags.py')).toBeGreaterThan(2)
  })

  it('prefers an entry point with real connectivity over the first entry', () => {
    const index = indexGraph(
      graph(
        [
          { path: '__main__.py', entry: 'conventional-name' },
          { path: 'cli.py', entry: 'pyproject-script' },
          { path: 'app.py' },
          { path: 'db.py' },
          { path: 'hub.py' },
          { path: 'a.py' },
          { path: 'b.py' },
          { path: 'c.py' }
        ],
        [
          ['file:__main__.py', 'ext:pypi:pkg'],
          ['file:cli.py', 'file:app.py'],
          ['file:app.py', 'file:db.py'],
          ['file:hub.py', 'file:a.py'],
          ['file:hub.py', 'file:b.py'],
          ['file:hub.py', 'file:c.py']
        ],
        ['pkg']
      )
    )
    expect(collectEntryPoints(index)[0]?.id).toBe('file:__main__.py')
    expect(defaultStartId(index)).toBe('file:cli.py')
  })

  it('keeps the first entry point when it already reaches the graph', () => {
    const index = indexGraph(
      graph(
        [
          { path: 'main.py', entry: 'conventional-name' },
          { path: 'z_hub.py' },
          { path: 'a.py' },
          { path: 'b.py' },
          { path: 'c.py' }
        ],
        [
          ['file:main.py', 'file:a.py'],
          ['file:main.py', 'file:b.py'],
          ['file:z_hub.py', 'file:a.py'],
          ['file:z_hub.py', 'file:b.py'],
          ['file:z_hub.py', 'file:c.py']
        ]
      )
    )
    expect(defaultStartId(index)).toBe('file:main.py')
  })

  it('keeps the old default when nothing reaches further', () => {
    const index = indexGraph(graph([{ path: 'src/app.ts' }, { path: 'src/util.ts' }], []))
    expect(defaultStartId(index)).toBe(collectEntryPoints(index)[0]?.id)
  })

  it('prefers a Django architectural hub (manage.py) over a small __main__.py wrapper', () => {
    const index = indexGraph(
      graph(
        [
          { path: 'myproj/__main__.py', entry: 'conventional-name' },
          { path: 'myproj/cli.py' },
          { path: 'manage.py', entry: 'conventional-name' },
          { path: 'myproj/settings.py' },
          { path: 'myproj/wsgi.py' },
          { path: 'myproj/urls.py' }
        ],
        [
          ['file:myproj/__main__.py', 'file:myproj/cli.py'],
          ['file:myproj/__main__.py', 'ext:pypi:django'],
          ['file:manage.py', 'file:myproj/settings.py'],
          ['file:manage.py', 'file:myproj/wsgi.py'],
          ['file:myproj/wsgi.py', 'file:myproj/urls.py']
        ],
        ['django']
      )
    )
    expect(defaultStartId(index)).toBe('file:manage.py')
    expect(resolveNucleusId(index, null)).toBe('file:manage.py')
  })

  it('leaves a manual choice unchanged, even when it is the tiny entry point', () => {
    const index = djangoLike()
    expect(resolveNucleusId(index, 'file:__main__.py')).toBe('file:__main__.py')
    expect(resolveNucleusId(index, 'file:lonely.py')).toBe('file:lonely.py')
    // An unknown choice falls back to the default start.
    expect(resolveNucleusId(index, 'file:missing.py')).toBe('file:template/defaulttags.py')
  })
})
