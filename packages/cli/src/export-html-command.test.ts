import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CLI_BIN, PRODUCT_NAME } from '@atlasmith/engine'
import { REPORT_HTML_FILE, runExportHtml } from './export-html-command.js'
import { exitCodeFor, run } from './run.js'

const XSS_PATH = 'src/<script>alert("xss")<\/script>.ts'
const XSS_MSG = '"><img src=x onerror=alert(1)>'
const files = ['src/main.ts', 'src/a.ts', 'src/b.ts', 'packages/core/index.ts', 'apps/web/page.ts', XSS_PATH]
const graph = {
  nodes: files.map(p => ({ id: 'f:' + p, kind: 'file', path: p, label: p, language: 'typescript', lineCount: 3, parse: { status: 'parsed' },
    ...(p === 'src/main.ts' ? { entryCandidate: { reason: 'package-main', provenance: 'heuristic' } } : {}) })),
  edges: [['src/main.ts', 'src/a.ts'], ['src/a.ts', 'src/b.ts'], ['src/main.ts', 'packages/core/index.ts'], ['apps/web/page.ts', 'packages/core/index.ts'], ['src/b.ts', XSS_PATH]]
    .map(([a, b], i) => ({ id: 'e' + i, source: 'f:' + a, target: 'f:' + b, type: 'imports' }))
}
const report = { score: 72, grade: 'C', findings: [
  { section: 'cycles', rule: 'cycle', severity: 'high', files: ['src/a.ts', 'src/b.ts'], message: 'import cycle' },
  { section: 'hygiene', rule: 'dead-file', severity: 'low', file: XSS_PATH, message: XSS_MSG }
] }

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'export-html-'))
  mkdirSync(join(root, 'scan'))
  writeFileSync(join(root, 'scan', 'graph.json'), JSON.stringify(graph))
  writeFileSync(join(root, 'scan', 'report.json'), JSON.stringify(report))
  writeFileSync(join(root, 'g.json'), JSON.stringify(graph))
  writeFileSync(join(root, 'bad.json'), '{nope')
  writeFileSync(join(root, 'notgraph.json'), '{"foo":1}')
  return root
}
function io(cwd: string) {
  const out: string[] = []
  return { io: { cwd, stdout: (t: string) => out.push(t), stderr: () => {} }, out }
}
async function code(p: Promise<number>): Promise<number> { try { return await p } catch (e) { return exitCodeFor(e) } }

test('default output name uses the CLI brand', () => { assert.equal(REPORT_HTML_FILE, CLI_BIN + '-report.html') })

test('scan dir writes default report with KPIs, entries, svg, files and findings', async () => {
  const root = setup()
  const { io: i } = io(root)
  assert.equal(await runExportHtml(['scan'], i), 0)
  const html = readFileSync(join(root, 'scan', REPORT_HTML_FILE), 'utf8')
  assert.match(html, /^<!doctype html>/)
  assert.ok(html.includes(PRODUCT_NAME + ' architecture report'))
  assert.ok(html.includes('<b>6</b>Files') && html.includes('<b>5</b>Internal links') && html.includes('<b>2</b>Findings') && html.includes('<b>1</b>Cycles'))
  assert.ok(html.includes('<b>72</b>Score') && html.includes('<b>C</b>Grade'))
  assert.match(html, /<table id="entries">[\s\S]*<code>src\/main\.ts<\/code>/)
  assert.ok(html.includes('<svg') && html.includes('packages/core') && html.includes('apps/web'))
  assert.ok(html.includes('id="file-filter"') && html.includes('<table id="files">'))
  assert.ok(html.includes('id="findings"') && html.includes('data-sev="high"') && html.includes('import cycle'))
})

test('direct graph.json with --stdout and --out; no report note', async () => {
  const root = setup()
  const a = io(root)
  assert.equal(await runExportHtml(['g.json', '--stdout'], a.io), 0)
  const html = a.out.join('')
  assert.ok(html.includes('No report.json was included') && html.includes('<b>—</b>Findings'))
  assert.ok(!existsSync(join(root, REPORT_HTML_FILE)))
  const b = io(root)
  assert.equal(await runExportHtml(['g.json', '--out', 'x.html'], b.io), 0)
  assert.equal(readFileSync(join(root, 'x.html'), 'utf8'), html)
  assert.equal(await run(['export-html', 'g.json'], io(root).io), 0)
  assert.ok(existsSync(join(root, REPORT_HTML_FILE)))
})

test('escapes malicious paths and messages', async () => {
  const root = setup()
  const a = io(root)
  await runExportHtml(['scan', '--stdout'], a.io)
  const html = a.out.join('')
  assert.ok(!html.includes('<script>alert'))
  assert.ok(!html.includes('<img src=x'))
  assert.ok(html.includes('src/&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;.ts'))
  assert.ok(html.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;'))
  assert.equal(html.match(/<script>/g)?.length, 1)
})

test('output is self-contained: no external resources', async () => {
  const root = setup()
  const a = io(root)
  await runExportHtml(['scan', '--stdout'], a.io)
  const html = a.out.join('')
  assert.doesNotMatch(html, /<(script|link|img|iframe)[^>]*(src|href)\s*=\s*["']?(https?:)?\/\//i)
  assert.doesNotMatch(html, /(src|href)\s*=\s*["']?https?:/i)
  assert.doesNotMatch(html, /@import|url\(\s*["']?https?:/i)
  assert.doesNotMatch(html, /<link/i)
})

test('usage errors exit 2', async () => {
  const root = setup()
  for (const args of [[], ['a', 'b'], ['missing'], ['bad.json'], ['notgraph.json'], ['scan', '--bogus'], ['scan', '--out', 'x.html', '--stdout']]) {
    assert.equal(await code(runExportHtml(args, io(root).io)), 2, args.join(' '))
  }
})
