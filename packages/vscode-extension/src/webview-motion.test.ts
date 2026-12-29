/* eslint-disable @typescript-eslint/no-explicit-any */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { build, type Plugin } from 'esbuild'
import { parse, compileScript } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const extensionRoot = fileURLToPath(new URL('..', import.meta.url))

test('extension webview enables shared graph motion and keeps the viewer mounted across rescans', async () => {
  const plugins: Plugin[] = [{
    name: 'extension-test',
    setup(b) {
      b.onResolve({ filter: /viewer\/ViewerApp\.vue$|brand\/BrandMark\.vue$/ }, (args) => ({
        path: args.path.includes('ViewerApp') ? 'viewer' : 'brand',
        namespace: 'stub'
      }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => {
        if (args.path === 'brand') return { contents: 'export default { render() { return null } }', resolveDir: extensionRoot }
        const signals = fileURLToPath(new URL('../../../apps/web/src/viewer/edge-signals.ts', import.meta.url))
        return {
          resolveDir: extensionRoot,
          contents: [
            "import { defineComponent, h, inject, onMounted, onBeforeUnmount } from 'vue'",
            'import { EDGE_SIGNALS_KEY } from ' + JSON.stringify(signals),
            "export default defineComponent({",
            "  props: ['graphDocument', 'rescanBusy'],",
            "  setup(props) {",
            "    const signals = inject(EDGE_SIGNALS_KEY, null)",
            "    onMounted(() => { window.viewerMounts++ })",
            "    onBeforeUnmount(() => { window.viewerUnmounts++ })",
            "    return () => h('div', { id: 'test-viewer', 'data-animated': String(Boolean(signals)), 'data-busy': String(Boolean(props.rescanBusy)), 'data-nodes': String(props.graphDocument.nodes.length) })",
            "  }",
            "})"
          ].join('\n')
        }
      })
      b.onLoad({ filter: /\.vue$/ }, (args) => {
        const source = readFileSync(args.path, 'utf8')
        const { descriptor } = parse(source, { filename: args.path })
        const script = compileScript(descriptor, { id: 'extension-test', inlineTemplate: true })
        return { contents: script.content, loader: 'ts', resolveDir: fileURLToPath(new URL('../webview/', import.meta.url)) }
      })
    }
  }]
  const result = await build({
    stdin: {
      contents: "import { createApp } from 'vue'; import App from './webview/ExtensionApp.vue'; window.app = createApp(App); window.app.mount('#app')",
      resolveDir: extensionRoot,
      loader: 'ts'
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    plugins,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    logLevel: 'silent'
  })

  const webRequire = createRequire(fileURLToPath(new URL('../../../apps/web/package.json', import.meta.url)))
  let jsdom: any
  try { jsdom = require('jsdom') } catch { jsdom = webRequire('jsdom') }
  const dom = new jsdom.JSDOM('<!doctype html><html><body class="vscode-dark"><div id="app"></div></body></html>', {
    url: 'https://webview.test/',
    runScripts: 'outside-only'
  })
  const w: any = dom.window
  try {
    w.viewerMounts = 0
    w.viewerUnmounts = 0
    let saved: unknown
    w.acquireVsCodeApi = () => ({ postMessage() {}, getState: () => saved, setState: (s: unknown) => { saved = s } })
    runInNewContext(result.outputFiles[0]!.text, dom.getInternalVMContext())
    const tick = async () => { await new Promise((resolve) => setTimeout(resolve, 10)) }
    const send = async (data: unknown) => { w.dispatchEvent(new w.MessageEvent('message', { data })); await tick() }
    const graph = (count: number) => ({
      kind: 'graph', mode: 'project', focusPath: null, theme: 'dark',
      graph: { schemaVersion: 'graph.v1', summary: { nodes: count, edges: 0, files: count }, coverage: {}, nodes: Array.from({ length: count }, (_, i) => ({ id: String(i) })), edges: [] }
    })
    await tick()
    assert.equal(w.document.querySelector('.state-screen')?.getAttribute('data-state'), 'loading')

    await send({ type: 'state', state: graph(1) })
    const viewer = w.document.querySelector('#test-viewer')
    assert.ok(viewer)
    assert.equal(viewer.getAttribute('data-animated'), 'true')
    assert.equal(w.document.querySelector('.state-screen'), null)

    await send({ type: 'busy', busy: true })
    assert.equal(w.document.querySelector('#test-viewer'), viewer)
    assert.equal(viewer.getAttribute('data-busy'), 'true')
    assert.equal(w.document.querySelector('[data-testid=extension-updating]')?.getAttribute('role'), 'status')
    assert.equal(w.document.querySelector('.state-screen'), null)

    await send({ type: 'state', state: graph(2) })
    await send({ type: 'busy', busy: false })
    assert.equal(w.document.querySelector('#test-viewer'), viewer)
    assert.equal(viewer.getAttribute('data-nodes'), '2')
    assert.equal(viewer.getAttribute('data-busy'), 'false')
    assert.equal(w.document.querySelector('[data-testid=extension-updating]'), null)

    await send({ type: 'theme', theme: 'light' })
    assert.equal(w.document.documentElement.dataset.theme, 'light')
    assert.equal(w.document.querySelector('#test-viewer'), viewer)
    assert.equal(w.viewerMounts, 1)
    assert.equal(w.viewerUnmounts, 0)

    await send({ type: 'state', state: { kind: 'empty-folder' } })
    assert.equal(w.document.querySelector('#test-viewer'), null)
    assert.equal(w.document.querySelector('.state-screen')?.getAttribute('data-state'), 'empty-folder')
    assert.equal(w.document.querySelector('[data-testid=extension-updating]'), null)
  } finally {
    w.app?.unmount()
    w.close()
  }
})
