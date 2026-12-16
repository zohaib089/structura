import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import {
  ENTITLEMENTS_KEY,
  FREE_QA_STORAGE_KEY,
  OPEN_CORE_ENTITLEMENTS,
  canAskMoreQuestions,
  entitlementsFor,
  freeQuestionsUsed,
  planFromWorkspace,
  questionsLeft,
  recordFreeQuestion,
  resetFreeQuestions,
  resolvePlan,
  useEntitlements,
  type Entitlements
} from '../../src/services/entitlements'

afterEach(() => resetFreeQuestions())

describe('plan resolution', () => {
  it('defaults to free for anonymous users and missing plans', () => {
    expect(resolvePlan(undefined)).toBe('free')
    expect(resolvePlan(null)).toBe('free')
    expect(resolvePlan('')).toBe('free')
    expect(planFromWorkspace(null)).toBe('free')
    expect(planFromWorkspace({})).toBe('free')
  })

  it('reads the workspace plan when present and falls back on unknown values', () => {
    expect(planFromWorkspace({ plan: 'pro' })).toBe('pro')
    expect(planFromWorkspace({ plan: ' Team ' })).toBe('team')
    expect(planFromWorkspace({ plan: 'enterprise-trial' })).toBe('free')
    expect(planFromWorkspace({ plan: 42 })).toBe('free')
  })
})

describe('entitlements', () => {
  it('locks Pro features on Free', () => {
    const free = entitlementsFor('free')
    expect(free).toMatchObject({
      plan: 'free',
      scope: 'hosted',
      qaQuestionsPerSession: 3,
      savedScans: 3,
      canViewQualityDetails: false,
      canUseArchitectureDiff: false,
      canUseChangeScope: false,
      canExportProFormats: false
    })
  })

  it('unlocks everything on Pro and Team', () => {
    for (const plan of ['pro', 'team'] as const) {
      expect(entitlementsFor(plan)).toMatchObject({
        plan,
        qaQuestionsPerSession: null,
        savedScans: null,
        canViewQualityDetails: true,
        canUseArchitectureDiff: true,
        canUseChangeScope: true,
        canExportProFormats: true
      })
    }
  })

  it('leaves views without a provider (viewer, VS Code webview) fully open', () => {
    let seen: Entitlements | null = null
    mount(defineComponent({ setup() { seen = useEntitlements().value; return () => h('div') } }))
    expect(seen).toEqual(OPEN_CORE_ENTITLEMENTS)
    expect(OPEN_CORE_ENTITLEMENTS.scope).toBe('open-core')
    expect(OPEN_CORE_ENTITLEMENTS.canViewQualityDetails).toBe(true)
  })

  it('uses the entitlements the dashboard provides', () => {
    let seen: Entitlements | null = null
    const Child = defineComponent({ setup() { seen = useEntitlements().value; return () => h('div') } })
    mount(defineComponent({ setup: () => () => h(Child) }), {
      global: { provide: { [ENTITLEMENTS_KEY as symbol]: computed(() => entitlementsFor('free')) } }
    })
    expect(seen!.plan).toBe('free')
    expect(seen!.scope).toBe('hosted')
  })
})

describe('free plain-English questions', () => {
  it('allows three questions per session on Free', () => {
    const free = entitlementsFor('free')
    expect(questionsLeft(free, freeQuestionsUsed.value)).toBe(3)
    recordFreeQuestion()
    recordFreeQuestion()
    expect(questionsLeft(free, freeQuestionsUsed.value)).toBe(1)
    expect(canAskMoreQuestions(free, freeQuestionsUsed.value)).toBe(true)
    recordFreeQuestion()
    expect(questionsLeft(free, freeQuestionsUsed.value)).toBe(0)
    expect(canAskMoreQuestions(free, freeQuestionsUsed.value)).toBe(false)
    expect(sessionStorage.getItem(FREE_QA_STORAGE_KEY)).toBe('3')
  })

  it('has no limit on Pro', () => {
    const pro = entitlementsFor('pro')
    for (let i = 0; i < 10; i += 1) recordFreeQuestion()
    expect(questionsLeft(pro, freeQuestionsUsed.value)).toBeNull()
    expect(canAskMoreQuestions(pro, freeQuestionsUsed.value)).toBe(true)
  })
})
