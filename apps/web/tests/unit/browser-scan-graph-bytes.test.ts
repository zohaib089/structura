import { describe, expect, it } from 'vitest'
import { graphToJsonBytes, isGraphTooLargeError } from '../../src/browser-scan/graph-bytes'
import { browserScanLimits, isWebKitBrowser, BROWSER_SCAN_LIMITS, WEBKIT_BROWSER_SCAN_LIMITS } from '../../src/browser-scan/limits'
import { readGraph } from '../../src/viewer/read-graph'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

describe('graphToJsonBytes', () => {
  it('writes the same JSON as JSON.stringify, including unicode and escaping', () => {
    const graph = {
      schemaVersion: '1.0.0',
      text: 'quote " backslash \\ newline \n ünïcödé 日本語 اردو',
      list: [1, -0, 1.5, null, true, 'x'],
      nested: { a: { b: [] }, c: {} },
      skip: undefined,
      nodes: Array.from({ length: 50 }, (_, i) => ({ id: 'file:' + i, kind: 'file', path: 'src/' + i + '.ts' }))
    }
    expect(decode(graphToJsonBytes(graph))).toBe(JSON.stringify(graph) + '\n')
  })

  it('matches the engine graph for a real scan fixture when parsed back', () => {
    const sample = JSON.parse(readFileSync(resolve('fixtures/v1.0.0.graph.json'), 'utf8').toString()) as unknown
    const bytes = graphToJsonBytes(sample)
    expect(JSON.parse(decode(bytes))).toEqual(sample)
    expect(readGraph(decode(bytes)).ok).toBe(true)
  })

  it('writes a graph whose text is longer than one block, across block boundaries', () => {
    const big = { nodes: Array.from({ length: 40000 }, (_, i) => ({ id: 'file:' + i, label: 'n'.repeat(40) })) }
    const text = decode(graphToJsonBytes(big))
    expect(text.length).toBeGreaterThan(2 * 1024 * 1024)
    expect(text).toBe(JSON.stringify(big) + '\n')
  })

  it('recognises the engine error for a graph too large for one string', () => {
    expect(isGraphTooLargeError(new Error('the graph is 612042737 bytes, too large to hold as one string; read /vscode/.atlasmith/graph.json instead'))).toBe(true)
    expect(isGraphTooLargeError(new RangeError('Invalid string length'))).toBe(true)
    expect(isGraphTooLargeError(new Error('something else'))).toBe(false)
  })
})

describe('browser scan limits', () => {
  it('uses 5,000 files or 32 MiB by default and 4,000 files or 24 MiB on WebKit', () => {
    expect(BROWSER_SCAN_LIMITS.maxFiles).toBe(5000)
    expect(BROWSER_SCAN_LIMITS.maxSourceBytes).toBe(32 * 1024 * 1024)
    expect(WEBKIT_BROWSER_SCAN_LIMITS.maxFiles).toBe(4000)
    expect(WEBKIT_BROWSER_SCAN_LIMITS.maxSourceBytes).toBe(24 * 1024 * 1024)
    const chrome = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', vendor: 'Google Inc.' }
    const firefox = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', vendor: '' }
    const safari = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', vendor: 'Apple Computer, Inc.' }
    const iphoneChrome = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1', vendor: 'Apple Computer, Inc.' }
    const ipadDesktop = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', vendor: 'Apple Computer, Inc.', platform: 'MacIntel', maxTouchPoints: 5 }
    expect([chrome, firefox].map(isWebKitBrowser)).toEqual([false, false])
    expect([safari, iphoneChrome, ipadDesktop].map(isWebKitBrowser)).toEqual([true, true, true])
    expect(browserScanLimits(safari).maxFiles).toBe(4000)
    expect(browserScanLimits(chrome).maxFiles).toBe(5000)
  })
})
