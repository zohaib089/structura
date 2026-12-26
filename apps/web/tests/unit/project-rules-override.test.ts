import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import WorkspaceRulesPanel from '../../src/components/dashboard/WorkspaceRulesPanel.vue'
import WorkspaceActivityPanel from '../../src/components/dashboard/WorkspaceActivityPanel.vue'
import OpenProjectPanel from '../../src/components/dashboard/OpenProjectPanel.vue'
import { clearProjectRules, getProjectRules, saveProjectRules, type ProjectRulesRecord } from '../../src/api/workspace-rules'
import { generateAtlasmithYaml, stateFromPreset } from '../../src/services/rules-builder'
import { projectRulesMessages } from '../../src/services/project-rules-messages'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { auditActionFilterLabel, formatAuditSentence } from '../../src/services/workspace-audit'
import { fetchRulesForBrowserScan } from '../../src/services/browser-scan-rules'
import { resolveBrowserScanFilesWithRules } from '../../src/browser-scan/workspace-rules-inject'
import type { ScanInputFile } from '../../src/browser-scan/input'
import type { ScanRequest } from '../../src/browser-scan/protocol'
import { ENTITLEMENTS_KEY, entitlementsFor } from '../../src/services/entitlements'
import { useToast } from '../../src/composables/useToast'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'
import { WORKSPACE_AUDIT_ACTIONS, type WorkspaceAuditEvent } from '../../src/services/workspaces'

const { listProjects, listWorkspaceAudit, startScanMock, saveBrowserScanMock } = vi.hoisted(() => ({
  listProjects: vi.fn(),
  listWorkspaceAudit: vi.fn(),
  startScanMock: vi.fn(),
  saveBrowserScanMock: vi.fn()
}))

vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>('../../src/services/workspaces')
  return {
    ...actual,
    listProjects,
    listWorkspaceAudit,
    listWorkspaceMembers: async () => [{ id: 'user-1', full_name: 'Owner', email: 'o@example.test', role: 'owner', created_at: '' }]
  }
})
vi.mock('../../src/browser-scan/scan-client', () => ({ startScan: startScanMock }))
vi.mock('../../src/services/browser-scan-save', () => ({ saveBrowserScan: saveBrowserScanMock }))

const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)
const workspaceYaml = generateAtlasmithYaml(stateFromPreset('clean'))
const projectYaml = generateAtlasmithYaml(stateFromPreset('monorepo'))
const customYaml = 'architecture:\n  defaultPolicy: allow-undeclared\n  layers:\n    - name: ui\n      paths:\n        - "apps/web/src/components/**"\n        - "packages/design-system/**"\n      policy: deny-undeclared\n'
const savedAt = '2026-12-26T08:00:00.000Z'
const projects = ['proj-1', 'proj-2'].map((id, i) => ({
  id, name: i === 0 ? 'Checkout API' : 'Storefront', description: '', created_at: savedAt, updated_at: savedAt
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function file(path: string, text = 'export const a = 1\n'): ScanInputFile {
  const bytes = new TextEncoder().encode(text)
  return { path, size: bytes.byteLength, source: bytes }
}

let overrides: Record<string, string>
let workspace: string | null
let rejection: { status: number; code: string } | null
let fetchMock: ReturnType<typeof vi.fn>
let wrappers: VueWrapper[] = []

function resolved(id: string): ProjectRulesRecord {
  if (overrides[id] !== undefined) return { success: true, source: 'project', rulesYaml: overrides[id]!, updatedAt: savedAt, hasProjectOverride: true }
  if (workspace) return { success: true, source: 'workspace', rulesYaml: workspace, updatedAt: savedAt, hasProjectOverride: false }
  return { success: true, source: 'none', rulesYaml: null, updatedAt: null, hasProjectOverride: false }
}

beforeEach(() => {
  document.body.innerHTML = ''
  localStorage.clear()
  localStorage.setItem('structura-auth-session-v2', JSON.stringify({
    token: 'unit-token',
    expiresAt: new Date(Date.now() + 3600e3).toISOString(),
    user: { id: 'user-1', fullName: 'Owner', email: 'o@example.test', verified: true }
  }))
  overrides = { 'proj-1': projectYaml }
  workspace = workspaceYaml
  rejection = null
  listProjects.mockReset().mockResolvedValue(projects)
  listWorkspaceAudit.mockReset()
  startScanMock.mockReset()
  saveBrowserScanMock.mockReset()
  useToast().clear()
  fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const match = /\/projects\/([^/]+)\/rules$/.exec(input)
    if (match) {
      const id = match[1]!
      if (method === 'PUT') {
        if (rejection) return json({ success: false, code: rejection.code, message: 'Rejected' }, rejection.status)
        overrides[id] = (JSON.parse(String(init?.body)) as { rulesYaml: string }).rulesYaml
      }
      if (method === 'DELETE') delete overrides[id]
      return json(resolved(id))
    }
    return json({ success: true, rulesYaml: workspace, updatedAt: workspace ? savedAt : null, updatedBy: null })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const wrapper of wrappers) wrapper.unmount()
  wrappers = []
  vi.unstubAllGlobals()
})

async function router() {
  const r = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })
  await r.push('/en/w/ws-1/rules')
  await r.isReady()
  return r
}

async function mountRules(role: 'owner' | 'admin' | 'member' = 'owner', locale: WebLocale = 'en') {
  const wrapper = mount(WorkspaceRulesPanel, {
    props: { locale, workspaceId: 'ws-1', currentRole: role },
    global: { plugins: [await router()] },
    attachTo: document.body
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

async function select(wrapper: VueWrapper, id: string) {
  await wrapper.get('[data-testid="rules-scope-select"]').setValue(id)
  await flushPromises()
}

describe('project rules API', () => {
  it('gets, saves and clears project rules using the encoded project endpoint', async () => {
    const record = resolved('proj-1')
    fetchMock.mockImplementation(async () => json(record))
    expect(await getProjectRules('ws 1', 'p/1')).toEqual(record)
    await saveProjectRules('ws 1', 'p/1', customYaml)
    await clearProjectRules('ws 1', 'p/1')
    expect(fetchMock.mock.calls.map(call => [call[0], (call[1] as RequestInit).method])).toEqual([
      ['/api/workspaces/ws%201/projects/p%2F1/rules', 'GET'],
      ['/api/workspaces/ws%201/projects/p%2F1/rules', 'PUT'],
      ['/api/workspaces/ws%201/projects/p%2F1/rules', 'DELETE']
    ])
    const put = fetchMock.mock.calls[1]![1] as RequestInit
    expect(JSON.parse(String(put.body))).toEqual({ rulesYaml: customYaml })
    expect((put.headers as Record<string, string>).Authorization).toBe('Bearer unit-token')
  })

  it('classifies validation, size and permission errors and rejects malformed responses', async () => {
    for (const [status, code, expected] of [
      [400, 'INVALID_RULES_YAML', 'INVALID_RULES_YAML'],
      [413, 'RULES_YAML_TOO_LARGE', 'RULES_YAML_TOO_LARGE'],
      [413, '', 'RULES_YAML_TOO_LARGE'],
      [403, 'FORBIDDEN', 'FORBIDDEN'],
      [404, '', 'NOT_FOUND']
    ] as const) {
      fetchMock.mockResolvedValueOnce(json({ success: false, code }, status))
      await expect(saveProjectRules('ws-1', 'proj-1', projectYaml)).rejects.toMatchObject({ status, code: expected })
    }
    fetchMock.mockResolvedValueOnce(json({ success: true }))
    await expect(getProjectRules('ws-1', 'proj-1')).rejects.toMatchObject({ code: 'UNKNOWN' })
  })
})

describe('WorkspaceRulesPanel project overrides', () => {
  it('switches scopes, saves an override and clears it with inline confirmation', async () => {
    const confirm = vi.spyOn(window, 'confirm')
    const w = await mountRules()
    expect(w.get('[data-testid="rules-yaml"]').text()).toContain('- name: presentation')
    await select(w, 'proj-1')
    expect(w.get('[data-testid="rules-project-source"]').text()).toBe('Project override')
    expect(w.get('[data-testid="rules-saved-updated"]').text()).toContain('Last updated')
    expect(w.get('[data-testid="rules-preset-monorepo"]').attributes('aria-checked')).toBe('true')

    await select(w, 'proj-2')
    expect(w.get('[data-testid="rules-project-source"]').text()).toBe('Inherited from workspace')
    expect(w.find('[data-testid="rules-clear-project"]').exists()).toBe(false)
    await w.get('[data-testid="rules-preset-monorepo"]').trigger('click')
    await w.get('[data-testid="rules-save-project"]').trigger('click')
    await flushPromises()
    expect(overrides['proj-2']).toBe(projectYaml)
    expect(workspace).toBe(workspaceYaml)
    expect(w.get('[data-testid="rules-project-source"]').attributes('data-source')).toBe('project')
    expect(useToast().toasts.some(t => t.title === 'Project override saved')).toBe(true)

    await w.get('[data-testid="rules-clear-project"]').trigger('click')
    expect(overrides['proj-2']).toBe(projectYaml)
    await w.get('[data-testid="rules-clear-cancel"]').trigger('click')
    expect(w.find('[data-testid="rules-clear-confirm"]').exists()).toBe(false)
    await w.get('[data-testid="rules-clear-project"]').trigger('click')
    await w.get('[data-testid="rules-clear-confirm-button"]').trigger('click')
    await flushPromises()
    expect(confirm).not.toHaveBeenCalled()
    confirm.mockRestore()
    expect(w.get('[data-testid="rules-project-source"]').attributes('data-source')).toBe('workspace')
    expect(w.get('[data-testid="rules-preset-clean"]').attributes('aria-checked')).toBe('true')
    await w.get('[data-testid="rules-mode-raw"]').trigger('click')
    expect((w.get('[data-testid="rules-raw-textarea"]').element as HTMLTextAreaElement).value).toBe(workspaceYaml)

    await select(w, '')
    expect(w.find('[data-testid="rules-project-source"]').exists()).toBe(false)
    expect(w.get('[data-testid="rules-saved-badge"]').text()).toContain('Saved to workspace')
  })

  it('preserves custom YAML losslessly and shows the empty fallback', async () => {
    overrides['proj-1'] = customYaml
    workspace = null
    const w = await mountRules('admin')
    await select(w, 'proj-1')
    await w.get('[data-testid="rules-mode-raw"]').trigger('click')
    expect((w.get('[data-testid="rules-raw-textarea"]').element as HTMLTextAreaElement).value).toBe(customYaml)
    await w.get('[data-testid="rules-mode-visual"]').trigger('click')
    expect(w.find('[data-testid="rules-custom-preserved-notice"]').exists()).toBe(true)
    await w.get('[data-testid="rules-save-project"]').trigger('click')
    await flushPromises()
    expect(overrides['proj-1']).toBe(customYaml)

    await w.get('[data-testid="rules-clear-project"]').trigger('click')
    await w.get('[data-testid="rules-clear-confirm-button"]').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="rules-project-source"]').text()).toBe('No saved rules')
    expect(w.find('[data-testid="rules-clear-project"]').exists()).toBe(false)
  })

  it('shows inline errors for invalid and oversized project rules', async () => {
    const w = await mountRules()
    await select(w, 'proj-1')
    for (const [status, code, text] of [
      [400, 'INVALID_RULES_YAML', 'The server rejected the rules as invalid'],
      [413, 'RULES_YAML_TOO_LARGE', '64 KiB']
    ] as const) {
      rejection = { status, code }
      await w.get('[data-testid="rules-save-project"]').trigger('click')
      await flushPromises()
      expect(w.get('[data-testid="rules-save-error"]').text()).toContain(text)
    }
    await w.get('[data-testid="rules-mode-raw"]').trigger('click')
    const calls = fetchMock.mock.calls.length
    await w.get('[data-testid="rules-raw-textarea"]').setValue('bad: [')
    await w.get('[data-testid="rules-save-project"]').trigger('click')
    expect(w.get('[data-testid="rules-save-error"]').text()).toContain('The server rejected')
    await w.get('[data-testid="rules-raw-textarea"]').setValue(projectYaml + '# ' + 'x'.repeat(65536))
    await w.get('[data-testid="rules-save-project"]').trigger('click')
    expect(w.get('[data-testid="rules-save-error"]').text()).toContain('64 KiB')
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('ignores stale responses when switching projects quickly', async () => {
    const w = await mountRules()
    let finish!: (response: Response) => void
    fetchMock.mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve }))
    await select(w, 'proj-1')
    expect(w.get('[data-testid="rules-save-project"]').attributes('disabled')).toBeDefined()
    await select(w, 'proj-2')
    finish(json(resolved('proj-1')))
    await flushPromises()
    expect(w.get('[data-testid="rules-project-source"]').attributes('data-source')).toBe('workspace')
  })

  it('blocks writes after a project load failure and allows retrying', async () => {
    const w = await mountRules()
    fetchMock.mockResolvedValueOnce(json({ success: false }, 404))
    await select(w, 'proj-1')
    expect(w.get('[data-testid="rules-load-error"]').text()).toContain('Project rules could not be loaded')
    expect(w.get('[data-testid="rules-save-project"]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid="rules-load-error"] button').trigger('click')
    await flushPromises()
    expect(w.get('[data-testid="rules-project-source"]').attributes('data-source')).toBe('project')
  })

  it.each(locales)('%s shows members a read-only project view', async locale => {
    const w = await mountRules('member', locale)
    await select(w, 'proj-1')
    expect(w.get('[data-testid="rules-readonly-notice"]').text()).toBe(projectRulesMessages(locale).readOnly)
    expect(w.get('[data-testid="rules-project-source"]').text()).toBe(projectRulesMessages(locale).override)
    expect(w.find('[data-testid="rules-save-project"]').exists()).toBe(false)
    expect(w.find('[data-testid="rules-clear-project"]').exists()).toBe(false)
  })
})

describe('browser scan project rules precedence', () => {
  it('applies repository rules before project overrides and workspace defaults', async () => {
    const project = await fetchRulesForBrowserScan('ws-1', 'proj-1')
    expect(project).toEqual({ rulesYaml: projectYaml, source: 'project' })
    const repo = file('atlasmith.yml', workspaceYaml)
    expect(resolveBrowserScanFilesWithRules([file('src/a.ts'), repo], project.rulesYaml, 'project')).toEqual({
      files: [file('src/a.ts'), repo], rulesSource: 'repo'
    })
    const applied = resolveBrowserScanFilesWithRules([file('src/a.ts')], project.rulesYaml, 'project')
    expect(applied.rulesSource).toBe('project')
    expect(new TextDecoder().decode(applied.files[1]!.source as Uint8Array)).toBe(projectYaml)

    expect(await fetchRulesForBrowserScan('ws-1', 'proj-2')).toEqual({ rulesYaml: workspaceYaml, source: 'workspace' })
    fetchMock.mockClear()
    expect(await fetchRulesForBrowserScan('ws-1')).toEqual({ rulesYaml: workspaceYaml, source: 'workspace' })
    expect(await fetchRulesForBrowserScan('ws-1', 'default')).toEqual({ rulesYaml: workspaceYaml, source: 'workspace' })
    expect(fetchMock.mock.calls.every(call => call[0] === '/api/workspaces/ws-1/rules')).toBe(true)

    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    expect(await fetchRulesForBrowserScan('ws-1', 'proj-1')).toEqual({ rulesYaml: null, source: 'none' })
  })

  it.each([
    ['proj-1', false, 'project', 'Applied project rules'],
    ['proj-2', false, 'workspace', 'Applied workspace rules'],
    ['proj-1', true, 'repo', 'Applied repo atlasmith.yml'],
    [null, false, 'workspace', 'Applied workspace rules']
  ] as const)('scans project %s (repo config: %s) with %s rules', async (projectId, hasRepo, expected, label) => {
    startScanMock.mockImplementation((request: ScanRequest) => {
      const files = [file('src/a.ts'), ...(hasRepo ? [file('atlasmith.yml', workspaceYaml)] : [])]
      const result = resolveBrowserScanFilesWithRules(files, request.workspaceRulesYaml, request.savedRulesSource)
      return {
        promise: Promise.resolve({
          type: 'done',
          graphBytes: new Uint8Array([123, 125]),
          stats: { name: 'demo', files: 1, bytes: 10, skipped: 0, sensitive: 0, elapsedMs: 1, rulesSource: result.rulesSource }
        }),
        cancel: vi.fn()
      }
    })
    saveBrowserScanMock.mockResolvedValue({ ok: true, scanId: 'scan-1', workspaceId: 'ws-1' })
    const w = mount(OpenProjectPanel, {
      props: { workspaceId: 'ws-1', locale: 'en', projectId },
      global: {
        plugins: [await router()],
        provide: { [ENTITLEMENTS_KEY as symbol]: computed(() => entitlementsFor('free')) }
      },
      attachTo: document.body
    })
    wrappers.push(w)
    const f = new File(['export const a = 1\n'], 'a.ts')
    const input = w.get('[data-testid="open-folder-source"] input[type="file"]')
    Object.defineProperty(input.element, 'files', { configurable: true, value: [f] })
    await input.trigger('change')
    await flushPromises()
    const request = startScanMock.mock.calls[0]![0] as ScanRequest
    expect(fetchMock.mock.calls[0]![0]).toBe(projectId
      ? '/api/workspaces/ws-1/projects/' + projectId + '/rules'
      : '/api/workspaces/ws-1/rules')
    expect(request.workspaceRulesYaml).toBe(projectId === 'proj-1' ? projectYaml : workspaceYaml)
    expect(useToast().toasts.some(t => t.title.includes(label))).toBe(true)
    expect(resolveBrowserScanFilesWithRules(
      hasRepo ? [file('atlasmith.yml')] : [], request.workspaceRulesYaml, request.savedRulesSource
    ).rulesSource).toBe(expected)
  })
})

describe('project rules activity and translations', () => {
  it.each(locales)('%s translates all project rules copy and activity events', locale => {
    const m = projectRulesMessages(locale)
    expect(locales).toHaveLength(10)
    expect(Object.keys(m).sort()).toEqual(Object.keys(projectRulesMessages('en')).sort())
    for (const value of Object.values(m)) {
      expect(value.trim().length).toBeGreaterThan(0)
      expect(value.toLowerCase()).not.toContain('structura')
    }
    const d = dashboardMessages(locale)
    for (const action of ['project.rules.updated', 'project.rules.cleared'] as const) {
      expect(WORKSPACE_AUDIT_ACTIONS).toContain(action)
      const event: WorkspaceAuditEvent = {
        id: action, actor_user_id: 'user-1', action, target_type: 'project', target_id: 'proj-1',
        details: { projectId: 'proj-1' }, created_at: savedAt
      }
      const sentence = formatAuditSentence(event, d, {
        memberName: () => 'Owner',
        projectName: id => id === 'proj-1' ? 'Checkout API' : undefined
      })
      expect(sentence).toContain('Owner')
      expect(sentence).toContain('\u2068Checkout API\u2069')
      expect(sentence).not.toContain('{')
      expect(auditActionFilterLabel(action, d)).not.toBe(action)
      if (locale !== 'en') expect(auditActionFilterLabel(action, d)).not.toBe(auditActionFilterLabel(action, dashboardMessages('en')))
    }
  })

  it('renders activity badges and icons and filters project rules events', async () => {
    listWorkspaceAudit.mockResolvedValue({
      events: [
        { id: '1', actor_user_id: 'user-1', action: 'project.rules.updated', target_type: 'project', target_id: 'proj-1', details: { projectId: 'proj-1', byteLength: 100 }, created_at: savedAt },
        { id: '2', actor_user_id: 'user-1', action: 'project.rules.cleared', target_type: 'project', target_id: 'gone', details: { projectId: 'gone' }, created_at: savedAt }
      ],
      next_cursor: null
    })
    const w = mount(WorkspaceActivityPanel, {
      attachTo: document.body,
      global: { stubs: { RouterLink: true } },
      props: { locale: 'en', workspaceId: 'ws-1', workspaceName: 'Core', currentRole: 'owner' }
    })
    wrappers.push(w)
    await flushPromises()
    const updated = w.get('[data-action="project.rules.updated"]')
    const cleared = w.get('[data-action="project.rules.cleared"]')
    expect(updated.text()).toContain('Owner saved architecture rules for')
    expect(updated.text()).toContain('Checkout API')
    expect(updated.text()).toContain('Project rules updated')
    expect(cleared.text()).toContain('this project')
    expect(cleared.text()).toContain('Project rules override cleared')
    expect(updated.find('svg').exists()).toBe(true)
    expect(cleared.find('svg').exists()).toBe(true)
    await w.get('[data-testid="activity-action-filter"]').setValue('project.rules.cleared')
    await flushPromises()
    expect(listWorkspaceAudit).toHaveBeenLastCalledWith('ws-1', expect.objectContaining({ action: 'project.rules.cleared' }))
  })
})
