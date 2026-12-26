import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import WorkspaceRulesPanel from '../../src/components/dashboard/WorkspaceRulesPanel.vue'
import WorkspaceActivityPanel from '../../src/components/dashboard/WorkspaceActivityPanel.vue'
import {
  WorkspaceRulesApiError,
  clearWorkspaceRules,
  getWorkspaceRules,
  saveWorkspaceRules
} from '../../src/api/workspace-rules'
import { generateAtlasmithYaml, stateFromPreset, stateFromYaml } from '../../src/services/rules-builder'
import { rulesPersistenceMessages } from '../../src/services/rules-persistence-messages'
import { dashboardMessages } from '../../src/services/dashboard-messages'
import { auditActionFilterLabel, formatAuditSentence } from '../../src/services/workspace-audit'
import { useToast } from '../../src/composables/useToast'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'
import type { WorkspaceAuditEvent } from '../../src/services/workspaces'

const listWorkspaceAudit = vi.fn()
const listWorkspaceMembers = vi.fn()
const listProjects = vi.fn()

vi.mock('../../src/services/workspaces', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/workspaces')>('../../src/services/workspaces')
  return {
    ...actual,
    listWorkspaceAudit: (...args: unknown[]) => listWorkspaceAudit(...args),
    listWorkspaceMembers: (...args: unknown[]) => listWorkspaceMembers(...args),
    listProjects: (...args: unknown[]) => listProjects(...args)
  }
})

const locales = WEB_LOCALES.map(locale => locale.tag as WebLocale)
const savedYaml = generateAtlasmithYaml(stateFromPreset('clean'))
const savedAt = '2026-12-20T10:30:00.000Z'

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

describe('workspace-rules API client', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    localStorage.clear()
    signIn()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('reads saved workspace rules with the bearer token', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true, rulesYaml: savedYaml, updatedAt: savedAt, updatedBy: 'user-1' }))
    const record = await getWorkspaceRules('ws 1')
    expect(record).toEqual({ rulesYaml: savedYaml, updatedAt: savedAt, updatedBy: 'user-1' })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/workspaces/ws%201/rules')
    expect(init.method).toBe('GET')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer unit-token')
  })

  it('returns null fields when no rules are saved', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true, rulesYaml: null, updatedAt: null, updatedBy: null }))
    expect(await getWorkspaceRules('ws-1')).toEqual({ rulesYaml: null, updatedAt: null, updatedBy: null })
  })

  it('saves rules as JSON { rulesYaml } with PUT', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true, rulesYaml: savedYaml, updatedAt: savedAt, updatedBy: 'user-1' }))
    const record = await saveWorkspaceRules('ws-1', savedYaml)
    expect(record.rulesYaml).toBe(savedYaml)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(init.method).toBe('PUT')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init.body))).toEqual({ rulesYaml: savedYaml })
  })

  it('preserves the 400 INVALID_RULES_YAML code and server message', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ success: false, code: 'INVALID_RULES_YAML', message: 'rulesYaml must declare an architecture section.' }, 400)
    )
    const error = await saveWorkspaceRules('ws-1', 'nope').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WorkspaceRulesApiError)
    const typed = error as WorkspaceRulesApiError
    expect(typed.status).toBe(400)
    expect(typed.code).toBe('INVALID_RULES_YAML')
    expect(typed.serverCode).toBe('INVALID_RULES_YAML')
    expect(typed.serverMessage).toBe('rulesYaml must declare an architecture section.')
  })

  it('preserves RULES_YAML_TOO_LARGE and 403 FORBIDDEN codes', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false, code: 'RULES_YAML_TOO_LARGE', message: 'too big' }, 400))
    await expect(saveWorkspaceRules('ws-1', savedYaml)).rejects.toMatchObject({ code: 'RULES_YAML_TOO_LARGE' })
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: false, code: 'FORBIDDEN', message: 'nope' }, 403))
    await expect(clearWorkspaceRules('ws-1')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
  })

  it('clears rules with DELETE and reports network failures', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }))
    await expect(clearWorkspaceRules('ws-1')).resolves.toBeUndefined()
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].method).toBe('DELETE')
    fetchMock.mockRejectedValueOnce(new TypeError('offline'))
    await expect(getWorkspaceRules('ws-1')).rejects.toMatchObject({ code: 'NETWORK' })
  })

  it('fails as signed out without a session', async () => {
    localStorage.clear()
    await expect(getWorkspaceRules('ws-1')).rejects.toMatchObject({ code: 'SIGNED_OUT' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('stateFromYaml', () => {
  it('round-trips generated preset YAML and recognises the preset', () => {
    for (const id of ['web-api', 'clean', 'monorepo'] as const) {
      const state = stateFromYaml(generateAtlasmithYaml(stateFromPreset(id)))
      expect(state?.presetId).toBe(id)
      expect(generateAtlasmithYaml(state!)).toBe(generateAtlasmithYaml(stateFromPreset(id)))
    }
  })

  it('returns null for YAML without layers', () => {
    expect(stateFromYaml('foo: bar\n')).toBeNull()
    expect(stateFromYaml(': : :')).toBeNull()
  })
})

async function mountRules(role: 'owner' | 'admin' | 'member' = 'owner', locale: WebLocale = 'en', workspaceId = 'ws-1') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
  })
  await router.push('/' + locale + '/w/' + workspaceId + '/rules')
  await router.isReady()
  const wrapper = mount(WorkspaceRulesPanel, {
    props: { locale, workspaceId, currentRole: role },
    global: { plugins: [router] },
    attachTo: document.body
  })
  await flushPromises()
  return wrapper
}

describe('WorkspaceRulesPanel workspace persistence', () => {
  const fetchMock = vi.fn()
  let stored: { rulesYaml: string | null; updatedAt: string | null; updatedBy: string | null }

  beforeEach(() => {
    document.body.innerHTML = ''
    localStorage.clear()
    signIn()
    stored = { rulesYaml: savedYaml, updatedAt: savedAt, updatedBy: 'user-1' }
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET') return jsonResponse({ success: true, ...stored })
      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { rulesYaml: string }
        stored = { rulesYaml: body.rulesYaml, updatedAt: '2026-12-26T08:00:00.000Z', updatedBy: 'user-1' }
        return jsonResponse({ success: true, ...stored })
      }
      stored = { rulesYaml: null, updatedAt: null, updatedBy: null }
      return jsonResponse({ success: true })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('hydrates saved workspace rules and shows the saved badge with last-updated time', async () => {
    const wrapper = await mountRules()
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/workspaces/ws-1/rules')
    const yaml = wrapper.get('[data-testid="rules-yaml"]').text()
    expect(yaml.trim()).toBe(savedYaml.trim())
    expect(wrapper.get('[data-testid="rules-preset-clean"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('[data-testid="rules-saved-badge"]').text()).toContain('Saved to workspace')
    expect(wrapper.get('[data-testid="rules-saved-updated"]').text()).toContain('Last updated')
    expect(wrapper.find('[data-testid="rules-clear-saved"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('marks unsaved changes after editing and saves the draft with PUT', async () => {
    const wrapper = await mountRules('admin')
    await wrapper.get('[data-testid="rules-preset-monorepo"]').trigger('click')
    expect(wrapper.find('[data-testid="rules-unsaved-badge"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="rules-saved-badge"]').exists()).toBe(false)
    const draft = wrapper.get('[data-testid="rules-yaml"]').text()
    expect(draft).toContain('- name: core')

    await wrapper.get('[data-testid="rules-save-workspace"]').trigger('click')
    await flushPromises()
    const put = fetchMock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === 'PUT')
    expect(put).toBeDefined()
    expect((JSON.parse(String((put![1] as RequestInit).body)) as { rulesYaml: string }).rulesYaml.trim()).toBe(draft.trim())
    expect(wrapper.get('[data-testid="rules-saved-badge"]').text()).toContain('Saved to workspace')
    expect(useToast().toasts.some(item => item.title === 'Rules saved to workspace')).toBe(true)
    wrapper.unmount()
  })

  it('shows an inline error when the server rejects the YAML with 400 INVALID_RULES_YAML', async () => {
    const wrapper = await mountRules()
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse({ success: false, code: 'INVALID_RULES_YAML', message: 'invalid' }, 400)
    )
    await wrapper.get('[data-testid="rules-save-workspace"]').trigger('click')
    await flushPromises()
    const alert = wrapper.get('[data-testid="rules-save-error"]')
    expect(alert.attributes('role')).toBe('alert')
    expect(alert.text()).toContain(rulesPersistenceMessages('en').invalidYamlBody)
    expect(wrapper.find('[data-testid="rules-saved-badge"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('clears saved rules only after the inline confirmation', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    const wrapper = await mountRules()
    await wrapper.get('[data-testid="rules-clear-saved"]').trigger('click')
    expect(wrapper.get('[data-testid="rules-clear-confirm"]').text()).toContain('Clear the saved workspace rules?')
    expect(fetchMock.mock.calls.some(call => (call[1] as RequestInit | undefined)?.method === 'DELETE')).toBe(false)

    await wrapper.get('[data-testid="rules-clear-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="rules-clear-confirm"]').exists()).toBe(false)

    await wrapper.get('[data-testid="rules-clear-saved"]').trigger('click')
    await wrapper.get('[data-testid="rules-clear-confirm-button"]').trigger('click')
    await flushPromises()
    expect(fetchMock.mock.calls.some(call => (call[1] as RequestInit | undefined)?.method === 'DELETE')).toBe(true)
    expect(wrapper.find('[data-testid="rules-saved-badge"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="rules-not-saved-badge"]').text()).toContain('Not saved')
    expect(wrapper.find('[data-testid="rules-clear-saved"]').exists()).toBe(false)
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
    wrapper.unmount()
  })

  it('reloads saved rules when the workspace changes', async () => {
    const wrapper = await mountRules()
    stored = { rulesYaml: null, updatedAt: null, updatedBy: null }
    await wrapper.setProps({ workspaceId: 'ws-2' })
    await flushPromises()
    expect(fetchMock.mock.calls.some(call => call[0] === '/api/workspaces/ws-2/rules')).toBe(true)
    expect(wrapper.find('[data-testid="rules-saved-badge"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a read-only notice and hides write buttons for members', async () => {
    const wrapper = await mountRules('member', 'ur')
    expect(wrapper.find('[data-testid="rules-save-workspace"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="rules-clear-saved"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="rules-readonly-notice"]').text()).toBe(rulesPersistenceMessages('ur').readOnlyNotice)
    expect(wrapper.get('[data-testid="rules-saved-badge"]').text()).toContain(rulesPersistenceMessages('ur').savedBadge)
    wrapper.unmount()
  })
})

describe('rules persistence i18n parity', () => {
  const en = rulesPersistenceMessages('en')
  it.each(locales)('%s has every persistence string', tag => {
    const m = rulesPersistenceMessages(tag)
    for (const key of Object.keys(en) as Array<keyof typeof en>) {
      expect(typeof m[key], key).toBe('string')
      expect(m[key].trim().length, key).toBeGreaterThan(0)
      if (tag !== 'en') expect(m[key], key).not.toBe(en[key])
    }
    expect(m.lastUpdated).toContain('{time}')
    expect(JSON.stringify(m)).not.toMatch(/\bstructura\b/i)
    const d = dashboardMessages(tag)
    for (const key of ['activityActionRulesUpdated', 'activityActionRulesCleared'] as const) {
      expect(d[key].trim().length, key).toBeGreaterThan(0)
    }
    expect(d.activityRulesUpdated('Sam')).toContain('Sam')
    expect(d.activityRulesCleared('Sam')).toContain('Sam')
    if (tag !== 'en') {
      expect(d.activityActionRulesUpdated).not.toBe(dashboardMessages('en').activityActionRulesUpdated)
      expect(d.activityRulesCleared('Sam')).not.toBe(dashboardMessages('en').activityRulesCleared('Sam'))
    }
  })
})

describe('Activity log rules events', () => {
  it.each(locales)('%s renders plain-language rules.updated and rules.cleared labels', tag => {
    const d = dashboardMessages(tag)
    const names = { memberName: () => 'Sam Designer', projectName: () => undefined }
    for (const action of ['rules.updated', 'rules.cleared'] as const) {
      const event: WorkspaceAuditEvent = {
        id: 'e-' + action,
        actor_user_id: 'user-2',
        action,
        target_type: 'rules',
        target_id: 'ws-1',
        details: {},
        created_at: '2026-12-26T08:00:00.000Z'
      }
      const sentence = formatAuditSentence(event, d, names)
      expect(sentence).not.toContain('rules.')
      expect(sentence).not.toBe(d.activityUnknown('Sam Designer'))
      const label = auditActionFilterLabel(action, d)
      expect(label).not.toBe(action)
    }
  })

  it('renders rules events in the activity panel with badges and icons', async () => {
    document.body.innerHTML = ''
    listWorkspaceMembers.mockResolvedValue([
      { id: 'user-2', full_name: 'Sam Designer', email: 's@example.test', role: 'admin', created_at: savedAt }
    ])
    listProjects.mockResolvedValue([])
    listWorkspaceAudit.mockResolvedValue({
      events: [
        { id: 'r1', actor_user_id: 'user-2', action: 'rules.updated', target_type: 'rules', target_id: 'ws-1', details: { byteLength: 400 }, created_at: '2026-12-26T08:00:00.000Z' },
        { id: 'r2', actor_user_id: 'user-2', action: 'rules.cleared', target_type: 'rules', target_id: 'ws-1', details: {}, created_at: '2026-12-26T07:00:00.000Z' }
      ],
      next_cursor: null
    })
    const wrapper = mount(WorkspaceActivityPanel, {
      attachTo: document.body,
      global: { stubs: { RouterLink: true } },
      props: { locale: 'en', workspaceId: 'ws-1', workspaceName: 'Core', currentRole: 'owner' }
    })
    await flushPromises()
    const updated = wrapper.get('[data-action="rules.updated"]')
    const cleared = wrapper.get('[data-action="rules.cleared"]')
    expect(updated.text()).toContain('Sam Designer updated the workspace architecture rules')
    expect(updated.text()).toContain('Rules updated')
    expect(cleared.text()).toContain('Sam Designer cleared the saved workspace architecture rules')
    expect(cleared.text()).toContain('Rules cleared')
    expect(updated.find('svg').exists()).toBe(true)
    expect(cleared.find('svg').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('rules.updated')
    wrapper.unmount()
  })
})
