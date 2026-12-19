import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { scanRepository } from '../scan/scan.js'
import { rankEntryCandidates, selectDefaultEntryPoint } from './entry-ranking.js'
import { answerGraphQuestion } from './qa.js'
import type { EntryReason, FileNode, Graph, GraphEdge, GraphNode } from './types.js'

interface TestFileSpec {
  path: string
  language?: FileNode['language']
  entry?: EntryReason
}

function makeGraph(
  files: readonly TestFileSpec[],
  imports: readonly [string, string][],
  externals: readonly string[] = []
): Graph {
  const nodes: GraphNode[] = [
    { id: 'dir:.', kind: 'directory', path: '.', label: '.' },
    ...files.map((file): FileNode => ({
      id: `file:${file.path}`,
      kind: 'file',
      path: file.path,
      label: file.path.slice(file.path.lastIndexOf('/') + 1),
      language: file.language ?? 'python',
      lineCount: 10,
      parse: { status: 'parsed' },
      ...(file.entry ? { entryCandidate: { reason: file.entry, provenance: 'INFERRED' } } : {})
    })),
    ...externals.map((name): GraphNode => ({ id: `ext:pypi:${name}`, kind: 'external', ecosystem: 'pypi', label: name }))
  ]
  const edges: GraphEdge[] = [
    ...files.map((file): GraphEdge => ({
      source: 'dir:.',
      target: `file:${file.path}`,
      type: 'contains',
      provenance: 'EXTRACTED'
    })),
    ...imports.map(([source, target], i): GraphEdge => ({
      source,
      target,
      type: 'imports',
      specifier: target,
      span: { start: { line: i + 1, col: 1 }, end: { line: i + 1, col: 10 } },
      provenance: 'EXTRACTED'
    }))
  ]
  return {
    schemaVersion: '1.17.0',
    summary: { nodes: nodes.length, edges: edges.length, files: files.length },
    coverage: {
      files: { discovered: files.length, parsed: files.length, partial: 0, failed: 0, skipped: 0, ignored: 0 },
      byLanguage: [],
      skipped: [],
      failed: [],
      ignored: [],
      unresolved: [],
      accounting: { discovered: files.length, accounted: files.length }
    },
    nodes,
    edges
  }
}

test('Django-shaped repository scan picks architectural hub over tiny pkg/__main__.py', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'django-entry-'))
  try {
    const write = (rel: string, content: string) => {
      const full = path.join(repo, rel)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, content, 'utf8')
    }

    // Tiny nested CLI wrapper declared as a pyproject script (confidence 0.95) that sorts before project/*.py.
    write('pyproject.toml', '[project.scripts]\nmycli = "pkg.__main__:main"\n')
    write('pkg/__init__.py', '')
    write('pkg/cli.py', 'def main():\n    return 0\n')
    write('pkg/__main__.py', 'import sys\nfrom pkg.cli import main\n\nif __name__ == "__main__":\n    sys.exit(main())\n')

    // Realistic Django project hub: manage.py + project/{settings,wsgi,asgi,urls}.py + apps/{blog,accounts}.
    write('manage.py', 'import os\nimport sys\nfrom project.settings import DEBUG\n\nif __name__ == "__main__":\n    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "project.settings")\n')
    write('project/__init__.py', '')
    write('project/settings.py', 'DEBUG = True\nROOT_URLCONF = "project.urls"\n')
    write('project/wsgi.py', 'from project.settings import DEBUG\nfrom project.urls import urlpatterns\napplication = (DEBUG, urlpatterns)\n')
    write('project/asgi.py', 'from project.settings import DEBUG\napplication = DEBUG\n')
    write('project/urls.py', 'from blog.views import index\nfrom accounts.views import profile\nurlpatterns = [index, profile]\n')

    write('blog/__init__.py', '')
    write('blog/models.py', 'class Post:\n    pass\n')
    write('blog/services.py', 'from blog.models import Post\ndef list_posts():\n    return [Post()]\n')
    write('blog/views.py', 'from blog.services import list_posts\ndef index():\n    return list_posts()\n')

    write('accounts/__init__.py', '')
    write('accounts/models.py', 'class User:\n    pass\n')
    write('accounts/views.py', 'from accounts.models import User\ndef profile():\n    return User()\n')

    write('tests/test_views.py', 'from blog.views import index\nfrom accounts.views import profile\n')

    const { graph } = await scanRepository(repo, { noCache: true, metaPath: null, receiptPath: null })
    const ranked = rankEntryCandidates(graph)
    const selected = selectDefaultEntryPoint(graph)

    assert.ok(selected, 'expected a default entry point')
    assert.notEqual(selected.path, 'pkg/__main__.py')
    assert.ok(
      selected.path === 'project/wsgi.py' || selected.path === 'project/urls.py',
      `expected Django architectural hub (project/wsgi.py or project/urls.py), got ${selected.path}`
    )
    // Tiny pkg/__main__.py is deprioritized behind the real Django entry points.
    const dunderIndex = ranked.findIndex(c => c.path === 'pkg/__main__.py')
    const hubIndex = ranked.findIndex(c => c.path === selected.path)
    assert.ok(dunderIndex > hubIndex, 'expected pkg/__main__.py to rank below the Django hub')

    // Graph QA overview also surfaces the hub first rather than pkg/__main__.py.
    const overview = answerGraphQuestion(graph, 'Give me an overview of the project')
    assert.ok(overview.citations.some(c => c.kind === 'file' && c.path === selected.path))
    const listedEntries = overview.params?.entries as string[] | undefined
    assert.ok(Array.isArray(listedEntries) && listedEntries[0] === selected.path)
  } finally {
    fs.rmSync(repo, { recursive: true, force: true })
  }
})

test('deprioritizes tiny __main__.py even when it reaches 3 total nodes (1 local + 1 external)', () => {
  const graph = makeGraph(
    [
      { path: '__main__.py', entry: 'python-name-main' },
      { path: 'cli_shim.py' },
      { path: 'manage.py', entry: 'conventional-name' },
      { path: 'project/urls.py', entry: 'conventional-name' },
      { path: 'blog/views.py' },
      { path: 'blog/models.py' },
      { path: 'accounts/views.py' },
      { path: 'accounts/models.py' }
    ],
    [
      ['file:__main__.py', 'file:cli_shim.py'],
      ['file:__main__.py', 'ext:pypi:sys'],
      ['file:manage.py', 'ext:pypi:django'],
      ['file:project/urls.py', 'file:blog/views.py'],
      ['file:project/urls.py', 'file:accounts/views.py'],
      ['file:blog/views.py', 'file:blog/models.py'],
      ['file:accounts/views.py', 'file:accounts/models.py']
    ],
    ['sys', 'django']
  )

  const selected = selectDefaultEntryPoint(graph)
  assert.equal(selected?.path, 'project/urls.py')
  const ranked = rankEntryCandidates(graph)
  assert.equal(ranked[0]?.path, 'project/urls.py')
  assert.equal(ranked[ranked.length - 1]?.path, '__main__.py')
})

test('falls back to strongest non-side internal hub when only entry is a dead-end __main__.py', () => {
  const graph = makeGraph(
    [
      { path: '__main__.py', entry: 'conventional-name' },
      { path: 'template/defaulttags.py' },
      { path: 'template/base.py' },
      { path: 'template/library.py' },
      { path: 'template/loader.py' },
      { path: 'tests/test_all.py' },
      { path: 'vendor/third_party.py' }
    ],
    [
      ['file:__main__.py', 'ext:pypi:django'],
      ['file:template/defaulttags.py', 'file:template/base.py'],
      ['file:template/defaulttags.py', 'file:template/library.py'],
      ['file:template/base.py', 'file:template/loader.py'],
      ['file:tests/test_all.py', 'file:template/defaulttags.py'],
      ['file:tests/test_all.py', 'file:template/base.py'],
      ['file:tests/test_all.py', 'file:template/library.py'],
      ['file:tests/test_all.py', 'file:template/loader.py'],
      ['file:vendor/third_party.py', 'ext:pypi:a'],
      ['file:vendor/third_party.py', 'ext:pypi:b'],
      ['file:vendor/third_party.py', 'ext:pypi:c']
    ],
    ['django', 'a', 'b', 'c']
  )

  const selected = selectDefaultEntryPoint(graph)
  assert.equal(selected?.path, 'template/defaulttags.py')
})

test('keeps __main__.py when it is the primary high-reachability entry point', () => {
  const graph = makeGraph(
    [
      { path: 'mycli/__main__.py', entry: 'python-name-main' },
      { path: 'mycli/cli.py' },
      { path: 'mycli/commands.py' },
      { path: 'mycli/core.py' },
      { path: 'mycli/io.py' }
    ],
    [
      ['file:mycli/__main__.py', 'file:mycli/cli.py'],
      ['file:mycli/cli.py', 'file:mycli/commands.py'],
      ['file:mycli/commands.py', 'file:mycli/core.py'],
      ['file:mycli/core.py', 'file:mycli/io.py']
    ]
  )

  const selected = selectDefaultEntryPoint(graph)
  assert.equal(selected?.path, 'mycli/__main__.py')
  assert.equal(selected?.internalFileReach, 5)
})

test('keeps __main__.py when it is the only entry point in a disconnected repo', () => {
  const graph = makeGraph(
    [
      { path: '__main__.py', entry: 'conventional-name' },
      { path: 'util.py' }
    ],
    []
  )

  const selected = selectDefaultEntryPoint(graph)
  assert.equal(selected?.path, '__main__.py')
})

test('returns null on an empty graph with no file nodes', () => {
  const graph = makeGraph([], [])
  assert.equal(selectDefaultEntryPoint(graph), null)
  assert.deepEqual(rankEntryCandidates(graph), [])
})

test('preserves standard JS/TS entry-point selection', () => {
  const graph = makeGraph(
    [
      { path: 'src/index.ts', language: 'typescript', entry: 'package-exports' },
      { path: 'src/router.ts', language: 'typescript' },
      { path: 'src/db.ts', language: 'typescript' },
      { path: 'tests/helper.ts', language: 'typescript', entry: 'package-script' }
    ],
    [
      ['file:src/index.ts', 'file:src/router.ts'],
      ['file:src/router.ts', 'file:src/db.ts'],
      ['file:tests/helper.ts', 'file:src/index.ts'],
      ['file:tests/helper.ts', 'file:src/router.ts'],
      ['file:tests/helper.ts', 'file:src/db.ts']
    ]
  )

  const selected = selectDefaultEntryPoint(graph)
  assert.equal(selected?.path, 'src/index.ts')
})

test('Go: selects cmd/server/main.go over tiny examples/hello/main.go and tools/gen/main.go', () => {
  const graph = makeGraph(
    [
      { path: 'examples/hello/main.go', language: 'go', entry: 'conventional-name' },
      { path: 'tools/gen/main.go', language: 'go', entry: 'conventional-name' },
      { path: 'cmd/server/main.go', language: 'go', entry: 'conventional-name' },
      { path: 'internal/http/router.go', language: 'go' },
      { path: 'internal/service/orders.go', language: 'go' },
      { path: 'internal/store/db.go', language: 'go' }
    ],
    [
      ['file:examples/hello/main.go', 'file:internal/http/router.go'],
      ['file:tools/gen/main.go', 'file:internal/store/db.go'],
      ['file:cmd/server/main.go', 'file:internal/http/router.go'],
      ['file:internal/http/router.go', 'file:internal/service/orders.go'],
      ['file:internal/service/orders.go', 'file:internal/store/db.go']
    ]
  )

  const selected = selectDefaultEntryPoint(graph)
  assert.equal(selected?.path, 'cmd/server/main.go')
  const ranked = rankEntryCandidates(graph)
  assert.equal(ranked[0]?.path, 'cmd/server/main.go')
})

test('Rust: selects src/main.rs or workspace crate main/lib over examples/ and benches/', () => {
  const singleCrate = makeGraph(
    [
      { path: 'benches/perf.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'examples/demo.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'src/lib.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'src/main.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'src/router.rs', language: 'rust' },
      { path: 'src/db.rs', language: 'rust' }
    ],
    [
      ['file:benches/perf.rs', 'file:src/lib.rs'],
      ['file:examples/demo.rs', 'file:src/lib.rs'],
      ['file:src/main.rs', 'file:src/lib.rs'],
      ['file:src/lib.rs', 'file:src/router.rs'],
      ['file:src/router.rs', 'file:src/db.rs']
    ]
  )

  assert.equal(selectDefaultEntryPoint(singleCrate)?.path, 'src/main.rs')

  const workspace = makeGraph(
    [
      { path: 'examples/quick/src/main.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'crates/util/src/lib.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'crates/server/src/main.rs', language: 'rust', entry: 'conventional-name' },
      { path: 'crates/server/src/api.rs', language: 'rust' },
      { path: 'crates/server/src/store.rs', language: 'rust' }
    ],
    [
      ['file:examples/quick/src/main.rs', 'file:crates/server/src/api.rs'],
      ['file:crates/server/src/main.rs', 'file:crates/server/src/api.rs'],
      ['file:crates/server/src/api.rs', 'file:crates/server/src/store.rs'],
      ['file:crates/server/src/store.rs', 'file:crates/util/src/lib.rs']
    ]
  )

  assert.equal(selectDefaultEntryPoint(workspace)?.path, 'crates/server/src/main.rs')
})

test('Java and Kotlin: selects src/main Application/Main over src/test and tiny sample mains', () => {
  const javaGraph = makeGraph(
    [
      { path: 'src/test/java/com/acme/AppApplication.java', language: 'java', entry: 'conventional-name' },
      { path: 'examples/demo/src/main/java/com/acme/Main.java', language: 'java', entry: 'conventional-name' },
      { path: 'src/main/java/com/acme/AppApplication.java', language: 'java', entry: 'conventional-name' },
      { path: 'src/main/java/com/acme/web/Controller.java', language: 'java' },
      { path: 'src/main/java/com/acme/service/BillingService.java', language: 'java' },
      { path: 'src/main/java/com/acme/repo/BillingRepo.java', language: 'java' }
    ],
    [
      ['file:src/test/java/com/acme/AppApplication.java', 'file:src/main/java/com/acme/AppApplication.java'],
      ['file:examples/demo/src/main/java/com/acme/Main.java', 'file:src/main/java/com/acme/web/Controller.java'],
      ['file:src/main/java/com/acme/AppApplication.java', 'file:src/main/java/com/acme/web/Controller.java'],
      ['file:src/main/java/com/acme/web/Controller.java', 'file:src/main/java/com/acme/service/BillingService.java'],
      ['file:src/main/java/com/acme/service/BillingService.java', 'file:src/main/java/com/acme/repo/BillingRepo.java']
    ]
  )

  assert.equal(selectDefaultEntryPoint(javaGraph)?.path, 'src/main/java/com/acme/AppApplication.java')

  const kotlinGraph = makeGraph(
    [
      { path: 'src/test/kotlin/com/acme/Main.kt', language: 'kotlin', entry: 'conventional-name' },
      { path: 'src/main/kotlin/com/acme/Main.kt', language: 'kotlin', entry: 'conventional-name' },
      { path: 'src/main/kotlin/com/acme/Routes.kt', language: 'kotlin' },
      { path: 'src/main/kotlin/com/acme/Service.kt', language: 'kotlin' }
    ],
    [
      ['file:src/test/kotlin/com/acme/Main.kt', 'file:src/main/kotlin/com/acme/Main.kt'],
      ['file:src/main/kotlin/com/acme/Main.kt', 'file:src/main/kotlin/com/acme/Routes.kt'],
      ['file:src/main/kotlin/com/acme/Routes.kt', 'file:src/main/kotlin/com/acme/Service.kt']
    ]
  )

  assert.equal(selectDefaultEntryPoint(kotlinGraph)?.path, 'src/main/kotlin/com/acme/Main.kt')
})
