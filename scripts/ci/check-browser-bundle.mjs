#!/usr/bin/env node
/**
 * Bundles `@atlasmith/engine/browser-scan` for the browser with esbuild and fails if the bundle needs Node:
 *  1. the build fails (esbuild cannot resolve a `node:` or other Node built-in import for the browser platform);
 *  2. the bundle keeps any external import;
 *  3. an input is a Node built-in, or a built-in stubbed by a `browser` field is imported by engine code
 *     (a dependency's own stub for its Node-only branch, such as web-tree-sitter's, is listed and allowed);
 *  4. the output text has a static or dynamic import of a Node built-in.
 * Then it runs the bundle in a fresh `vm` context with web globals only (no process, Buffer, require) and checks
 * that it scans every golden-corpus fixture to a graph byte-identical to the Node scan.
 *
 * Needs `npm run build -w packages/engine` first. Usage: node scripts/ci/check-browser-bundle.mjs
 */
import fs from 'node:fs'
import { builtinModules, createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { build } from 'esbuild'
import { repoRoot } from './corpus-paths.mjs'

const engineRoot = path.join(repoRoot, 'packages/engine')
const entry = path.join(engineRoot, 'dist/browser-scan.js')
if (!fs.existsSync(entry)) {
  console.error(`Missing ${path.relative(repoRoot, entry)}. Run: npm run build -w packages/engine`)
  process.exit(1)
}

const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]))
const isBuiltin = specifier => specifier.startsWith('node:') || builtins.has(specifier) || builtins.has(specifier.split('/')[0])
const failures = []

const common = { entryPoints: [entry], bundle: true, platform: 'browser', write: false, metafile: true, logLevel: 'silent', absWorkingDir: engineRoot }
let esm
try {
  esm = await build({ ...common, format: 'esm' })
} catch (error) {
  for (const message of error.errors ?? [error]) failures.push(`build: ${message.text ?? message.message}${message.location ? ` (${message.location.file})` : ''}`)
}

const allowedStubs = []
if (esm) {
  const output = Object.values(esm.metafile.outputs)[0]
  for (const imported of output.imports) failures.push(`external import left in the bundle: ${imported.path}`)
  for (const [file, input] of Object.entries(esm.metafile.inputs)) {
    if (isBuiltin(file)) failures.push(`Node built-in bundled: ${file}`)
    for (const imported of input.imports) {
      if (!imported.path.startsWith('(disabled):')) continue
      const stubbed = imported.path.slice('(disabled):'.length)
      if (!isBuiltin(stubbed)) continue
      if (file.includes('node_modules/')) allowedStubs.push(`${stubbed} <- ${file}`)
      else failures.push(`engine code imports the Node built-in ${stubbed}: ${file}`)
    }
  }
  const text = esm.outputFiles[0].text
  const patterns = [/\bfrom\s*["']([^"']+)["']/g, /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, /^\s*import\s*["']([^"']+)["']/gm]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) if (isBuiltin(match[1])) failures.push(`bundle imports ${match[1]}`)
  }
  console.log(`browser bundle: ${Object.keys(esm.metafile.inputs).length} inputs, ${(text.length / 1024).toFixed(0)} KiB`)
  for (const stub of [...new Set(allowedStubs)]) console.log(`  allowed dependency stub (Node-only branch, browser field): ${stub}`)
}

if (failures.length === 0) {
  const iife = await build({ ...common, format: 'iife', globalName: 'BrowserScanBundle', metafile: false })
  const requireFromEngine = createRequire(path.join(engineRoot, 'package.json'))
  const grammarIds = ['typescript', 'tsx', 'javascript', 'python']
  const hostGrammars = {
    core: fs.readFileSync(requireFromEngine.resolve('web-tree-sitter/web-tree-sitter.wasm')),
    grammars: Object.fromEntries(grammarIds.map(id => [id, fs.readFileSync(requireFromEngine.resolve(`@vscode/tree-sitter-wasm/wasm/tree-sitter-${id}.wasm`))]))
  }
  // Web globals only. No process, Buffer, require, module or global: a hidden Node dependency throws here.
  const context = vm.createContext({ TextEncoder, TextDecoder, URL, console, setTimeout, clearTimeout, queueMicrotask, structuredClone, atob, btoa, performance })
  vm.runInContext(`${iife.outputFiles[0].text}\nglobalThis.BrowserScanBundle = BrowserScanBundle;`, context, { filename: 'browser-scan.bundle.js' })
  const runInBrowserContext = vm.runInContext(`(async (files, grammars) => {
    const copy = bytes => new Uint8Array(bytes)
    const api = globalThis.BrowserScanBundle
    const memory = {}
    for (const [name, bytes] of Object.entries(files)) memory[name] = copy(bytes)
    const source = api.bytesGrammarSource({ core: copy(grammars.core), grammars: Object.fromEntries(Object.entries(grammars.grammars).map(([id, bytes]) => [id, copy(bytes)])) })
    const output = await api.browserScan('/repo', { fs: api.createMemorySourceFs({ files: memory }), grammars: source })
    return output.graphJson
  })`, context)

  const { OUT_DIR, scanRepository } = await import(pathToFileURL(path.join(engineRoot, 'dist/index.js')).href)
  const fixturesRoot = path.join(repoRoot, 'packages/test-fixtures')
  const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-bundle-check-'))
  let compared = 0
  try {
    for (const name of fs.readdirSync(fixturesRoot).sort()) {
      const fixture = path.join(fixturesRoot, name, 'repo')
      if (!fs.existsSync(fixture) || fs.readdirSync(fixture).length === 0) continue
      // A clean copy (no output folder from an earlier corpus run); both scans use the default output folder.
      const repo = path.join(outRoot, name)
      fs.cpSync(fixture, repo, { recursive: true, filter: source => path.basename(source) !== OUT_DIR })
      const files = {}
      const visit = dir => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const abs = path.join(dir, item.name)
          if (item.isDirectory()) visit(abs)
          else if (item.isFile()) files[`/repo/${path.relative(repo, abs).split(path.sep).join('/')}`] = fs.readFileSync(abs)
        }
      }
      visit(repo)
      const nodeGraph = (await scanRepository(repo, { noCache: true, metaPath: null, receiptPath: null })).graphJson
      const browserGraph = await runInBrowserContext(files, hostGrammars)
      if (browserGraph !== nodeGraph) failures.push(`${name}: the bundled browser scan graph differs from the Node scan`)
      compared += 1
    }
  } finally {
    fs.rmSync(outRoot, { recursive: true, force: true })
  }
  if (compared === 0) failures.push('no golden-corpus fixtures found to compare')
  else console.log(`bundled browser scan (vm, web globals only): ${compared} fixtures byte-identical to the Node scan`)
}

if (failures.length > 0) {
  console.error('Browser bundle check FAILED:')
  for (const failure of failures) console.error(`  ${failure}`)
  process.exit(1)
}
console.log('Browser bundle check passed: no Node built-in imports.')
