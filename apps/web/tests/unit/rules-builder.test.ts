import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { loadArchitectureFromYaml } from '@atlasmith/engine'
import WorkspaceRulesPanel from '../../src/components/dashboard/WorkspaceRulesPanel.vue'
import {
  RULES_PRESETS,
  addRule,
  generateAtlasmithYaml,
  removeRule,
  splitSummaryTemplate,
  stateFromPreset,
  toggleRule,
  type PresetId
} from '../../src/services/rules-builder'
import { rulesBuilderMessages } from '../../src/services/rules-builder-messages'
import { WEB_LOCALES, type WebLocale } from '../../src/services/locale'

const presetIds: PresetId[] = ['web-api', 'clean', 'monorepo']

describe('rules builder YAML generator', () => {
  it.each(presetIds)('preset %s emits atlasmith.yml accepted by the engine schema', id => {
    const state = stateFromPreset(id)
    const yaml = generateAtlasmithYaml(state)
    const resolved = loadArchitectureFromYaml(yaml, 'atlasmith.yml')
    expect(resolved).toBeDefined()
    expect(resolved?.defaultPolicy).toBe('deny-undeclared')
    expect(resolved?.modules.map(mod => mod.name).sort()).toEqual(state.layers.map(layer => layer.name).sort())
    for (const rule of state.rules) {
      const mod = resolved?.modules.find(item => item.name === rule.from)
      if (rule.action === 'allow') expect(mod?.allow).toContain(rule.to)
      else expect(mod?.deny).toContain(rule.to)
    }
  })

  it('reflects add, toggle, and remove in valid YAML', () => {
    let state = stateFromPreset('web-api')
    state = removeRule(state, 'ui->api')
    let resolved = loadArchitectureFromYaml(generateAtlasmithYaml(state), 'atlasmith.yml')
    expect(resolved?.modules.find(mod => mod.name === 'ui')?.allow).not.toContain('api')

    state = toggleRule(state, 'ui->db')
    resolved = loadArchitectureFromYaml(generateAtlasmithYaml(state), 'atlasmith.yml')
    expect(resolved?.modules.find(mod => mod.name === 'ui')?.allow).toContain('db')
    expect(resolved?.modules.find(mod => mod.name === 'ui')?.deny ?? []).not.toContain('db')

    const added = addRule(state, 'db', 'api', 'block')
    expect(added.result).toBe('added')
    state = added.state
    const yaml = generateAtlasmithYaml(state)
    resolved = loadArchitectureFromYaml(yaml, 'atlasmith.yml')
    expect(resolved?.modules.find(mod => mod.name === 'db')?.deny).toContain('api')

    const dup = addRule(state, 'db', 'api', 'allow')
    expect(dup.result).toBe('updated')
    expect(dup.state.rules.filter(rule => rule.id === 'db->api')).toHaveLength(1)
    expect(addRule(state, 'ui', 'ui', 'allow').result).toBe('invalid')
  })

  it('writes allow: [] for a layer with no allowed targets and stays valid', () => {
    let state = stateFromPreset('clean')
    for (const rule of [...state.rules]) state = removeRule(state, rule.id)
    const yaml = generateAtlasmithYaml(state)
    expect(yaml.match(/allow: \[\]/g)).toHaveLength(4)
    expect(loadArchitectureFromYaml(yaml, 'atlasmith.yml')?.modules).toHaveLength(4)
    expect(yaml.startsWith('# Atlasmith architecture rules')).toBe(true)
  })

  it('orders monorepo layers so core and internal match before packages', () => {
    const names = stateFromPreset('monorepo').layers.map(layer => layer.name)
    expect(names.indexOf('core')).toBeLessThan(names.indexOf('packages'))
    expect(names.indexOf('internal')).toBeLessThan(names.indexOf('packages'))
    expect(RULES_PRESETS).toHaveLength(3)
  })

  it('splits summary templates around layer placeholders', () => {
    expect(splitSummaryTemplate('{from} cannot import {to}', 'ui', 'db')).toEqual([
      { kind: 'from', value: 'ui' },
      { kind: 'text', value: ' cannot import ' },
      { kind: 'to', value: 'db' }
    ])
  })
})

describe('rules builder i18n parity', () => {
  const en = rulesBuilderMessages('en')
  it.each(WEB_LOCALES.map(locale => locale.tag))('%s has every builder string', tag => {
    const messages = rulesBuilderMessages(tag as WebLocale) as unknown as Record<string, unknown>
    for (const [key, value] of Object.entries(en)) {
      const actual = messages[key]
      if (typeof value === 'string') {
        expect(typeof actual, key).toBe('string')
        expect((actual as string).trim().length, key).toBeGreaterThan(0)
        if (tag !== 'en') expect(actual, key + ' untranslated?').not.toBe(undefined)
      } else {
        for (const preset of presetIds) {
          const nested = (actual as Record<string, string>)[preset]
          expect(typeof nested, key + '.' + preset).toBe('string')
          expect(nested.trim().length).toBeGreaterThan(0)
        }
      }
    }
    const m = rulesBuilderMessages(tag as WebLocale)
    expect(m.summaryAllow).toContain('{from}')
    expect(m.summaryAllow).toContain('{to}')
    expect(m.summaryBlock).toContain('{from}')
    expect(m.summaryBlock).toContain('{to}')
    expect(m.ruleCount).toContain('{count}')
    expect(JSON.stringify(m)).not.toMatch(/\bstructura\b/i)
    if (tag !== 'en') expect(m.rulesTitle).not.toBe(en.rulesTitle)
  })
})

async function mountPanel(locale: WebLocale = 'en') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
  })
  await router.push('/' + locale + '/w/ws-1/rules')
  await router.isReady()
  return mount(WorkspaceRulesPanel, {
    props: { locale, workspaceId: 'ws-1' },
    global: { plugins: [router] },
    attachTo: document.body
  })
}

describe('WorkspaceRulesPanel interactive builder', () => {
  const writeText = vi.fn(async () => undefined)

  beforeEach(() => {
    document.body.innerHTML = ''
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    writeText.mockClear()
  })

  it('switches presets and updates the live YAML', async () => {
    const wrapper = await mountPanel()
    const yaml = () => wrapper.get('[data-testid="rules-yaml"]').text()
    expect(yaml()).toContain('- name: ui')
    expect(wrapper.get('[data-testid="rules-preset-web-api"]').attributes('aria-checked')).toBe('true')

    await wrapper.get('[data-testid="rules-preset-clean"]').trigger('click')
    expect(yaml()).toContain('- name: domain')
    expect(yaml()).not.toContain('- name: ui')
    expect(wrapper.get('[data-testid="rules-preset-clean"]').attributes('aria-checked')).toBe('true')

    await wrapper.get('[data-testid="rules-preset-monorepo"]').trigger('click')
    expect(yaml()).toContain('- name: core')
    expect(loadArchitectureFromYaml(yaml(), 'atlasmith.yml')?.modules).toHaveLength(4)
    wrapper.unmount()
  })

  it('adds, toggles, and removes rules with live YAML feedback', async () => {
    const wrapper = await mountPanel()
    const yaml = () => wrapper.get('[data-testid="rules-yaml"]').text()
    const before = wrapper.findAll('[data-testid^="rules-rule-"]').length

    await wrapper.get('[data-testid="rules-add-from"]').setValue('db')
    await wrapper.get('[data-testid="rules-add-to"]').setValue('api')
    await wrapper.get('[data-testid="rules-add-action"]').setValue('block')
    await wrapper.get('[data-testid="rules-add-form"]').trigger('submit')
    expect(wrapper.findAll('[data-testid^="rules-rule-"]')).toHaveLength(before + 1)
    const added = wrapper.get('[data-testid="rules-rule-db->api"]')
    expect(added.attributes('data-action')).toBe('block')
    expect(added.text()).toContain('db cannot import api')

    await wrapper.get('[data-testid="rules-toggle-db->api"]').trigger('click')
    expect(wrapper.get('[data-testid="rules-rule-db->api"]').attributes('data-action')).toBe('allow')
    expect(loadArchitectureFromYaml(yaml(), 'atlasmith.yml')?.modules.find(mod => mod.name === 'db')?.allow).toContain('api')

    await wrapper.get('[data-testid="rules-remove-db->api"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="rules-rule-db->api"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid^="rules-rule-"]')).toHaveLength(before)

    await wrapper.get('[data-testid="rules-add-from"]').setValue('ui')
    await wrapper.get('[data-testid="rules-add-to"]').setValue('ui')
    await wrapper.get('[data-testid="rules-add-form"]').trigger('submit')
    expect(wrapper.get('[data-testid="rules-add-error"]').text()).toBe('Pick two different layers.')
    wrapper.unmount()
  })

  it('shows the empty state after removing every rule', async () => {
    const wrapper = await mountPanel()
    for (const button of wrapper.findAll('[data-testid^="rules-remove-"]')) await button.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="rules-empty"]').text()).toContain('No rules yet')
    expect(loadArchitectureFromYaml(wrapper.get('[data-testid="rules-yaml"]').text(), 'atlasmith.yml')).toBeDefined()
    wrapper.unmount()
  })

  it('copies the live YAML and downloads atlasmith.yml', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-testid="rules-copy-yaml"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(generateAtlasmithYaml(stateFromPreset('web-api')))
    expect(wrapper.get('[data-testid="rules-copy-yaml"]').text()).toContain('Copied')

    const createObjectURL = vi.fn(() => 'blob:rules')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    const downloads: string[] = []
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
    await wrapper.get('[data-testid="rules-download-yaml"]').trigger('click')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(downloads).toEqual(['atlasmith.yml'])
    click.mockRestore()
    wrapper.unmount()
  })

  it('renders Urdu with LTR-isolated layer names and YAML', async () => {
    const wrapper = await mountPanel('ur')
    expect(wrapper.get('[data-testid="rules-yaml"]').attributes('dir')).toBe('ltr')
    const summary = wrapper.get('[data-testid="rules-rule-ui->db"]')
    const bdis = summary.findAll('bdi[dir="ltr"]').map(node => node.text())
    expect(bdis).toEqual(expect.arrayContaining(['ui', 'db']))
    expect(wrapper.text()).toContain(rulesBuilderMessages('ur').rulesTitle)
    expect(wrapper.html()).not.toMatch(/\bstructura\b/i)
    wrapper.unmount()
  })
})
