import assert from 'node:assert/strict'
import test from 'node:test'
import { ENTRY_CONFIDENCE, findEntryCandidates } from './entries.js'

const files = new Set([
  'package.json',
  'pyproject.toml',
  'setup.cfg',
  'Dockerfile',
  'src/index.ts',
  'src/run.py',
  'pkg/cli.py'
])

const texts = new Map<string, string>([
  ['package.json', '{"name":"demo","exports":"./src/index.ts","main":"./src/index.ts","bin":{"cli":"./src/index.ts"},"scripts":{"start":"node ./src/run.py","dev":"tsx src/index.ts"}}'],
  ['pyproject.toml', '[project.scripts]\nserve = "pkg.cli:main"\n'],
  ['setup.cfg', '[options.entry_points]\nconsole_scripts =\n    demo = pkg.cli:main\n'],
  ['Dockerfile', 'FROM node:22\nCMD ["node", "src/index.ts"]\n'],
  ['src/index.ts', 'export {}\n'],
  ['src/run.py', 'if __name__ == "__main__":\n    pass\n'],
  ['pkg/cli.py', 'def main(): pass\n']
])

test('findEntryCandidates collects config, conventional and python guard evidence', () => {
  const result = findEntryCandidates(files, path => texts.get(path), path => {
    const raw = texts.get(path)
    return raw ? JSON.parse(raw) : undefined
  })
  const index = result.get('src/index.ts')
  assert.ok(index)
  assert.equal(index?.primary.reason, 'package-exports')
  assert.equal(index?.primary.provenance, 'EXTRACTED')
  assert.ok(index?.candidates.length >= 3)
  assert.equal(index?.candidates[0]?.reason, 'package-exports')
  assert.equal(index?.candidates[0]?.confidence, ENTRY_CONFIDENCE['package-exports'])
  assert.match(index?.candidates[0]?.evidence.pointer ?? '', /package\.json#\/exports/)

  const runPy = result.get('src/run.py')
  assert.ok(runPy?.candidates.some(item => item.reason === 'python-name-main' && item.evidence.span?.start.line === 1))

  const cliPy = result.get('pkg/cli.py')
  assert.ok(cliPy?.candidates.some(item => item.reason === 'pyproject-script'))
})

test('package scripts accept tsx and ts-node literals only', () => {
  const localFiles = new Set(['package.json', 'src/a.ts'])
  const localTexts = new Map([
    ['package.json', '{"scripts":{"a":"tsx src/a.ts","b":"ts-node src/a.ts","c":"npm start"}}'],
    ['src/a.ts', '']
  ])
  const result = findEntryCandidates(localFiles, path => localTexts.get(path), path => JSON.parse(localTexts.get('package.json') as string))
  const candidates = result.get('src/a.ts')?.candidates ?? []
  assert.equal(candidates.filter(item => item.reason === 'package-script').length, 2)
})

test('findEntryCandidates recognizes Python and Django framework entry points outside side folders', () => {
  const pyFiles = new Set([
    'manage.py',
    'app.py',
    'myproject/__init__.py',
    'myproject/settings.py',
    'myproject/wsgi.py',
    'myproject/asgi.py',
    'myproject/urls.py',
    'blog/__init__.py',
    'blog/urls.py',
    'blog/views.py',
    'pkg/__init__.py',
    'pkg/app.py',
    'pkg/__main__.py',
    'tests/manage.py',
    'tests/wsgi.py',
    'tests/urls.py',
    'tests/settings.py'
  ])
  const pyTexts = new Map<string, string>([
    ['manage.py', 'if __name__ == "__main__":\n    pass\n'],
    ['pkg/__main__.py', 'if __name__ == "__main__":\n    pass\n']
  ])
  const result = findEntryCandidates(pyFiles, path => pyTexts.get(path), () => undefined)

  // Root and Django project entry points are discovered.
  assert.ok(result.get('manage.py')?.candidates.some(c => c.reason === 'conventional-name'))
  assert.ok(result.get('manage.py')?.candidates.some(c => c.reason === 'python-name-main'))
  assert.equal(result.get('app.py')?.primary.reason, 'conventional-name')
  assert.equal(result.get('myproject/wsgi.py')?.primary.reason, 'conventional-name')
  assert.equal(result.get('myproject/asgi.py')?.primary.reason, 'conventional-name')
  assert.equal(result.get('myproject/urls.py')?.primary.reason, 'conventional-name')

  // Nested app urls.py (without sibling settings/wsgi/asgi), nested pkg/app.py, and test files are not falsely promoted.
  assert.equal(result.get('blog/urls.py'), undefined)
  assert.equal(result.get('pkg/app.py'), undefined)
  assert.equal(result.get('tests/manage.py'), undefined)
  assert.equal(result.get('tests/wsgi.py'), undefined)
  assert.equal(result.get('tests/urls.py'), undefined)
})
