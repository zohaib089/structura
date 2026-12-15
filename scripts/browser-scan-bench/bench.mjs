// Manual benchmark for the in-browser scan (/{locale}/scan). Not run by CI: nothing calls it from npm scripts or workflows.
// Run from apps/web so 'playwright' resolves, with the web dev server on http://127.0.0.1:4173:
//   cd apps/web && npx vite --host 127.0.0.1 --port 4173 --strictPort &
//   node ../../scripts/browser-scan-bench/bench.mjs <chromium|firefox|webkit> <repo.zip> <label> <outDir>
// The zip should use a single top-level folder (git archive --prefix=<name>/) and, for large repos, ZIP_STORED
// entries: deflated entries over 1 MiB that shrink more than 200x are refused as zip bombs.

// usage: node bench.mjs <browser> <zip> <label> <outdir>
import { chromium, firefox, webkit } from 'playwright'
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
const [browserName, zipPath, label, outDir] = process.argv.slice(2)
mkdirSync(outDir, { recursive: true })
const types = { chromium, firefox, webkit }
const t0 = performance.now()
const browser = await types[browserName].launch()
const version = browser.version()
const context = await browser.newContext({ acceptDownloads: true })
const page = await context.newPage()
await page.addInitScript(() => {
  const W = window
  W.__bench = { tSet: 0, tDone: 0, reply: null, errors: [] }
  window.addEventListener('error', e => W.__bench.errors.push(String(e.message)))
  window.addEventListener('unhandledrejection', e => W.__bench.errors.push('rejection ' + String(e.reason)))
  const Orig = window.Worker
  window.Worker = class extends Orig {
    constructor(url, opts) {
      super(url, opts)
      if (String(url).includes('scan.worker')) {
        W.__bench.workerKind = opts && opts.type
        const post = this.postMessage.bind(this)
        this.postMessage = (m, t) => { W.__bench.tSet = performance.now(); return t === undefined ? post(m) : post(m, t) }
        this.addEventListener('message', ev => {
          const d = ev.data
          if (d && d.type !== 'progress') { W.__bench.tDone = performance.now(); W.__bench.reply = d }
        })
      }
    }
  }
})
// RSS sampler over all descendant processes of this node process that are browser processes
const me = process.pid
function descendants() {
  const kids = new Map()
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    try {
      const st = readFileSync(`/proc/${d}/stat`, 'utf8')
      const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1])
      if (!kids.has(ppid)) kids.set(ppid, [])
      kids.get(ppid).push(Number(d))
    } catch {}
  }
  const out = []
  const stack = [me]
  while (stack.length) { const p = stack.pop(); for (const c of kids.get(p) || []) { out.push(c); stack.push(c) } }
  return out
}
function rssSample() {
  let total = 0, n = 0
  for (const pid of descendants()) {
    try {
      const s = readFileSync(`/proc/${pid}/status`, 'utf8')
      const m = /VmRSS:\s+(\d+) kB/.exec(s)
      if (m) { total += Number(m[1]); n++ }
    } catch {}
  }
  return { kb: total, n }
}
let peak = 0, baseline = 0, peakProcs = 0
const timer = setInterval(() => { const s = rssSample(); if (s.kb > peak) { peak = s.kb; peakProcs = s.n } }, 200)
const result = { browser: browserName, version, label, zip: zipPath }
try {
  await page.goto('http://127.0.0.1:4173/en/scan')
  await page.getByTestId('zip-input').waitFor({ state: 'attached' })
  await page.waitForTimeout(1500)
  baseline = rssSample().kb
  const cdp = browserName === 'chromium' ? await context.newCDPSession(page) : null
  if (cdp) await cdp.send('Performance.enable')
  const tStart = performance.now()
  await page.getByTestId('zip-input').setInputFiles(zipPath)
  const outcome = await Promise.race([
    page.getByTestId('scan-done-title').waitFor({ timeout: 900000 }).then(() => 'done'),
    page.getByTestId('scan-error').waitFor({ timeout: 900000 }).then(() => 'error'),
    page.waitForEvent('crash', { timeout: 900000 }).then(() => 'crash'),
  ]).catch(e => 'timeout/other: ' + String(e).split('\n')[0])
  const tUiDone = performance.now()
  result.outcome = outcome
  if (outcome === 'error') result.errorText = await page.getByTestId('scan-error').innerText()
  const info = await page.evaluate(() => {
    const b = window.__bench
    const r = b.reply
    return { workerMs: b.tDone && b.tSet ? b.tDone - b.tSet : null, replyType: r ? r.type : null, stats: r && r.stats, message: r && (r.message || r.code), graphLen: r && r.graphJson ? r.graphJson.length : 0, errors: b.errors, crossOriginIsolated: window.crossOriginIsolated, hasMeasure: typeof performance.measureUserAgentSpecificMemory }
  }).catch(e => ({ evalError: String(e).split('\n')[0] }))
  Object.assign(result, info)
  result.uiWallMs = Math.round(tUiDone - tStart)
  if (outcome === 'done') result.doneStatsText = await page.locator('.result-stats').innerText().catch(() => null)
  if (cdp) {
    const m = await cdp.send('Performance.getMetrics')
    const get = n => (m.metrics.find(x => x.name === n) || {}).value
    result.cdp = { JSHeapUsedSize: get('JSHeapUsedSize'), JSHeapTotalSize: get('JSHeapTotalSize') }
  }
  const ua = await page.evaluate(async () => {
    if (!performance.measureUserAgentSpecificMemory) return null
    try { const r = await performance.measureUserAgentSpecificMemory(); return r.bytes } catch (e) { return 'err ' + e }
  }).catch(() => null)
  result.uaMemoryAfter = ua
  if (info.graphLen) {
    const dl = page.waitForEvent('download', { timeout: 300000 })
    await page.evaluate(() => {
      const b = window.__bench
      const blob = new Blob([b.reply.graphJson], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob); a.download = 'graph.json'
      document.body.appendChild(a); a.click()
    })
    const d = await dl
    const file = `${outDir}/${label}-${browserName}.graph.json`
    await d.saveAs(file)
    result.graphFile = file
    result.graphSha256 = createHash('sha256').update(readFileSync(file)).digest('hex')
    result.graphBytes = readFileSync(file).length
  }
} catch (e) {
  result.failure = String(e).split('\n').slice(0, 4).join(' | ')
} finally {
  clearInterval(timer)
  result.rssBaselineMiB = Math.round(baseline / 1024)
  result.rssPeakMiB = Math.round(peak / 1024)
  result.rssPeakProcs = peakProcs
  result.totalMs = Math.round(performance.now() - t0)
  await browser.close().catch(() => {})
}
writeFileSync(`${outDir}/${label}-${browserName}.json`, JSON.stringify(result, null, 2))
console.log(JSON.stringify(result))
