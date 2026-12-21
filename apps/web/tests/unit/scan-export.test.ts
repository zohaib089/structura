import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  downloadScanFindingsExport,
  fallbackExportFilename,
  filenameFromContentDisposition,
  scanExportUrl
} from '../../src/api/scan-export'
import { findingsExportMessagesByLocale } from '../../src/services/findings-export-messages'

vi.mock('../../src/services/auth', () => ({ getCurrentSession: () => ({ token: 'tok' }) }))

afterEach(() => vi.unstubAllGlobals())

describe('scan findings export', () => {
  it('builds csv and sarif URLs', () => {
    expect(scanExportUrl('w 1', 's1', 'csv')).toBe('/api/workspaces/w%201/scans/s1/export?format=csv')
    expect(scanExportUrl('w1', 's1', 'sarif')).toBe('/api/workspaces/w1/scans/s1/export?format=sarif')
  })

  it('parses Content-Disposition and falls back', () => {
    expect(filenameFromContentDisposition('attachment; filename="atlasmith-findings-a.csv"')).toBe('atlasmith-findings-a.csv')
    expect(filenameFromContentDisposition("attachment; filename*=UTF-8''r%C3%A9.sarif.json")).toBe('ré.sarif.json')
    expect(filenameFromContentDisposition('attachment; filename=../x.csv')).toBe('x.csv')
    expect(filenameFromContentDisposition(null)).toBeNull()
    expect(filenameFromContentDisposition('attachment')).toBeNull()
    expect(fallbackExportFilename('s1', 'csv')).toBe('atlasmith-findings-s1.csv')
    expect(fallbackExportFilename('s1', 'sarif')).toBe('atlasmith-findings-s1.sarif.json')
  })

  it('downloads with auth and revokes the object URL', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async () => new Response('a,b', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const revoke = vi.fn()
    vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: () => 'blob:x', revokeObjectURL: revoke }))
    const click = vi.fn()
    const link = { click, remove: vi.fn(), style: {} as Record<string, string> } as unknown as HTMLAnchorElement
    vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } })
    const name = await downloadScanFindingsExport('w1', 's1', 'sarif')
    expect(name).toBe('atlasmith-findings-s1.sarif.json')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/workspaces/w1/scans/s1/export?format=sarif')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(click).toHaveBeenCalled()
    vi.runAllTimers()
    expect(revoke).toHaveBeenCalledWith('blob:x')
    vi.useRealTimers()
  })

  it('throws the server message on non-OK responses', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ message: 'Scan not found.' }), { status: 404 }))
    await expect(downloadScanFindingsExport('w1', 's1', 'csv')).rejects.toThrow('Scan not found.')
    vi.stubGlobal('fetch', async () => new Response('oops', { status: 500 }))
    await expect(downloadScanFindingsExport('w1', 's1', 'csv')).rejects.toThrow('status 500')
  })

  it('has the same non-empty keys in all 10 locales', () => {
    const locales = Object.keys(findingsExportMessagesByLocale)
    expect(locales.sort()).toEqual(['en', 'es', 'fr', 'hi', 'it', 'ja', 'nl', 'pt', 'ur', 'zh-Hans'])
    const keys = Object.keys(findingsExportMessagesByLocale.en).sort()
    for (const l of locales) {
      const m = findingsExportMessagesByLocale[l as keyof typeof findingsExportMessagesByLocale]
      expect(Object.keys(m).sort()).toEqual(keys)
      for (const v of Object.values(m)) expect(v.trim().length).toBeGreaterThan(0)
      expect(JSON.stringify(m)).not.toMatch(/structura/i)
    }
    expect(findingsExportMessagesByLocale.ur.sarifLabel).toContain('SARIF 2.1.0')
  })
})
