import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import WorkspaceRulesPanel from '../../src/components/dashboard/WorkspaceRulesPanel.vue'
import { canRepresentInVisualBuilder, validateRulesYaml } from '../../src/services/rules-yaml-validator'
import { rulesRawYamlMessages } from '../../src/services/rules-raw-yaml-messages'
import { generateAtlasmithYaml, stateFromPreset } from '../../src/services/rules-builder'
import { resolveBrowserScanFilesWithRules } from '../../src/browser-scan/workspace-rules-inject'
import { fetchWorkspaceRulesForBrowserScan } from '../../src/services/browser-scan-rules'
import type { ScanInputFile } from '../../src/browser-scan/input'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)

const validVisualYaml = generateAtlasmithYaml(stateFromPreset('web-api'))

const customDenyAndGlobsYaml = [
  'architecture:',
  '  defaultPolicy: allow-undeclared',
  '  layers:',
  '    - name: ui',
  '      paths:',
  '        - "apps/web/src/components/**"',
  '        - "packages/design-system/**"',
  '      deny:',
  '        - db',
  '    - name: db',
  '      paths:',
  '        - "apps/api/src/db/**"',
  '      policy: deny-undeclared',
  ''
].join('\n')

function signIn() {
  localStorage.setItem(
    'structura-auth-session-v2',
    JSON.stringify({
      token: 'unit-token',
      expiresAt: new Date(Date.now() + 3600e3).toISOString(),
      user: { id: 'user-1', fullName: 'Owner', email: 'o@example.test', verified: true }
    })
  )
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function mountRulesPanel(role: 'owner' | 'admin' | 'member' = 'owner') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
  })
  await router.push('/en/w/ws-1/rules')
  await router.isReady()
  const wrapper = mount(WorkspaceRulesPanel, {
    props: { locale: 'en', workspaceId: 'ws-1', currentRole: role },
    global: { plugins: [router] }
  })
  await flushPromises()
  return wrapper
}

describe('validateRulesYaml', () => {
  it('accepts valid visual-builder YAML without custom constructs', () => {
    const result = validateRulesYaml(validVisualYaml)
    expect(result).toEqual({ valid: true, layersCount: 4, hasCustomConstructs: false })
    expect(canRepresentInVisualBuilder(validVisualYaml)).toBe(true)
  })

  it('accepts custom deny rules, multi-layer globs, and custom policies and marks hasCustomConstructs', () => {
    const result = validateRulesYaml(customDenyAndGlobsYaml)
    expect(result).toEqual({ valid: true, layersCount: 2, hasCustomConstructs: true })
    expect(canRepresentInVisualBuilder(customDenyAndGlobsYaml)).toBe(false)
  })

  it('rejects empty YAML, invalid syntax, and non-mapping root documents', () => {
    expect(validateRulesYaml('   \n')).toMatchObject({ valid: false, code: 'empty' })
    expect(validateRulesYaml('architecture:\n  layers: [unclosed')).toMatchObject({ valid: false, code: 'syntax' })
    expect(validateRulesYaml('- just\n- a\n- list')).toMatchObject({ valid: false, code: 'mapping' })
  })

  it('rejects missing architecture section, unknown fields like match:, empty layers, duplicate names, and unknown dependencies', () => {
    expect(validateRulesYaml('foo: bar')).toMatchObject({ valid: false, code: 'missing-architecture' })
    expect(
      validateRulesYaml('architecture:\n  layers:\n    - name: ui\n      match: "src/**"\n')
    ).toMatchObject({ valid: false, code: 'schema' })
    expect(validateRulesYaml('architecture:\n  layers: []\n')).toMatchObject({ valid: false, code: 'empty-layers' })
    expect(
      validateRulesYaml(
        'architecture:\n  layers:\n    - name: ui\n      paths: ["a/**"]\n    - name: ui\n      paths: ["b/**"]\n'
      )
    ).toMatchObject({ valid: false, code: 'duplicate-layer' })
    expect(
      validateRulesYaml(
        'architecture:\n  layers:\n    - name: ui\n      paths: ["src/ui/**"]\n      deny: [ghost]\n'
      )
    ).toMatchObject({ valid: false, code: 'unknown-dependency' })
  })
})

describe('WorkspaceRulesPanel Raw YAML editor mode', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    signIn()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('validates live in Raw YAML mode, disables Save when invalid, and saves edited raw YAML when valid', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null }))
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          rulesYaml: customDenyAndGlobsYaml,
          updatedAt: '2026-12-26T09:00:00.000Z',
          updatedBy: 'user-1'
        })
      )

    const wrapper = await mountRulesPanel('owner')
    await wrapper.get('[data-testid="rules-mode-raw"]').trigger('click')
    expect(wrapper.find('[data-testid="rules-raw-editor-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="rules-yaml-valid-badge"]').exists()).toBe(true)

    const textarea = wrapper.get('[data-testid="rules-raw-textarea"]')
    await textarea.setValue('architecture:\n  layers:\n    - name: ui\n      match: "src/**"\n')
    expect(wrapper.find('[data-testid="rules-yaml-invalid-badge"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="rules-yaml-validation-error"]').exists()).toBe(true)
    expect((wrapper.get('[data-testid="rules-save-workspace"]').element as HTMLButtonElement).disabled).toBe(true)

    await textarea.setValue(customDenyAndGlobsYaml)
    expect(wrapper.find('[data-testid="rules-yaml-valid-badge"]').exists()).toBe(true)
    expect((wrapper.get('[data-testid="rules-save-workspace"]').element as HTMLButtonElement).disabled).toBe(false)

    await wrapper.get('[data-testid="rules-save-workspace"]').trigger('click')
    await flushPromises()

    const putCall = fetchMock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === 'PUT')
    expect(putCall).toBeDefined()
    expect(JSON.parse(String((putCall![1] as RequestInit).body))).toEqual({ rulesYaml: customDenyAndGlobsYaml })
  })

  it('preserves custom YAML without silent data loss when switching back to Visual builder', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null }))
    const wrapper = await mountRulesPanel('owner')

    await wrapper.get('[data-testid="rules-mode-raw"]').trigger('click')
    await wrapper.get('[data-testid="rules-raw-textarea"]').setValue(customDenyAndGlobsYaml)

    await wrapper.get('[data-testid="rules-mode-visual"]').trigger('click')
    expect(wrapper.find('[data-testid="rules-custom-preserved-notice"]').exists()).toBe(true)

    // Returning to Raw YAML keeps the exact custom YAML intact.
    await wrapper.get('[data-testid="rules-keep-raw-yaml"]').trigger('click')
    expect((wrapper.get('[data-testid="rules-raw-textarea"]').element as HTMLTextAreaElement).value).toBe(
      customDenyAndGlobsYaml
    )

    // Switching back and explicitly choosing "Replace with visual builder" clears the preservation notice.
    await wrapper.get('[data-testid="rules-mode-visual"]').trigger('click')
    await wrapper.get('[data-testid="rules-replace-with-visual"]').trigger('click')
    expect(wrapper.find('[data-testid="rules-custom-preserved-notice"]').exists()).toBe(false)
  })
})

describe('Local browser scan workspace-rules auto-apply', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    signIn()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  const sampleFiles: ScanInputFile[] = [
    { path: 'src/ui/app.ts', size: 32, source: new TextEncoder().encode("import '../db/client'\n") },
    { path: 'src/db/client.ts', size: 20, source: new TextEncoder().encode('export const db = 1\n') }
  ]

  it('injects workspace rules as atlasmith.yml when repo has no atlasmith.yml', () => {
    const res = resolveBrowserScanFilesWithRules(sampleFiles, validVisualYaml)
    expect(res.rulesSource).toBe('workspace')
    const injected = res.files.find(f => f.path === 'atlasmith.yml')
    expect(injected).toBeDefined()
    expect(new TextDecoder().decode(injected!.source as Uint8Array)).toBe(validVisualYaml)
  })

  it('preserves repo atlasmith.yml precedence over saved workspace rules', () => {
    const repoYaml = 'architecture:\n  layers:\n    - name: app\n      paths: ["src/**"]\n'
    const withRepoConfig: ScanInputFile[] = [
      ...sampleFiles,
      { path: 'atlasmith.yml', size: repoYaml.length, source: new TextEncoder().encode(repoYaml) }
    ]
    const res = resolveBrowserScanFilesWithRules(withRepoConfig, validVisualYaml)
    expect(res.rulesSource).toBe('repo')
    expect(res.files.filter(f => f.path === 'atlasmith.yml')).toHaveLength(1)
    expect(new TextDecoder().decode(res.files.find(f => f.path === 'atlasmith.yml')!.source as Uint8Array)).toBe(
      repoYaml
    )
  })

  it('returns rulesSource none when neither repo nor workspace has rules', () => {
    expect(resolveBrowserScanFilesWithRules(sampleFiles, null)).toMatchObject({ rulesSource: 'none' })
    expect(resolveBrowserScanFilesWithRules(sampleFiles, '   ')).toMatchObject({ rulesSource: 'none' })
  })

  it('fetchWorkspaceRulesForBrowserScan returns saved rules and degrades gracefully on errors', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ success: true, rulesYaml: validVisualYaml, updatedAt: '2026-12-26T09:00:00.000Z', updatedBy: 'u1' })
    )
    expect(await fetchWorkspaceRulesForBrowserScan('ws-1')).toBe(validVisualYaml)

    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null }))
    expect(await fetchWorkspaceRulesForBrowserScan('ws-1')).toBeNull()

    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false, message: 'Not found' }, 404))
    expect(await fetchWorkspaceRulesForBrowserScan('ws-1')).toBeNull()

    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    expect(await fetchWorkspaceRulesForBrowserScan('ws-1')).toBeNull()
  })
})

describe('rules-raw-yaml 10-locale parity', () => {
  it('provides non-empty localized copy across all 10 locales with zero Structura references', () => {
    expect(locales).toHaveLength(10)
    for (const locale of locales) {
      const m = rulesRawYamlMessages(locale)
      const allStrings = [
        m.modeGroupLabel,
        m.visualMode,
        m.rawMode,
        m.editorLabel,
        m.editorHint,
        m.validBadge,
        m.invalidBadge,
        m.validationErrorTitle,
        m.customPreservedTitle,
        m.customPreservedBody,
        m.keepEditingRaw,
        m.replaceWithVisual,
        m.appliedWorkspaceRules,
        m.appliedRepoRules,
        ...Object.values(m.validationMessages)
      ]
      for (const value of allStrings) {
        expect(value.trim().length, `${locale} has empty string`).toBeGreaterThan(0)
        expect(value.toLowerCase()).not.toContain('structura')
      }
    }
  })
})
