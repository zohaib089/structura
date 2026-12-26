<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  Ban,
  Check,
  Copy,
  Download,
  GitBranch,
  Layers,
  Plus,
  ShieldCheck,
  Trash2
} from '@lucide/vue'
import type { WebLocale } from '../../services/locale'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { rulesBuilderMessages } from '../../services/rules-builder-messages'
import {
  DEFAULT_PRESET,
  RULES_CONFIG_FILE,
  RULES_PRESETS,
  addRule,
  generateAtlasmithYaml,
  removeRule,
  splitSummaryTemplate,
  stateFromPreset,
  toggleRule,
  type PresetId,
  type RuleAction
} from '../../services/rules-builder'
import { workspaceRootPath } from '../../services/dashboard-routes'
import { useToast } from '../../composables/useToast'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
}>()

const copy = computed(() => dashboardHomeMessages(props.locale))
const t = computed(() => rulesBuilderMessages(props.locale))
const toast = useToast()
const copied = ref(false)

const state = ref(stateFromPreset(DEFAULT_PRESET))
const draftFrom = ref(state.value.layers[0]?.name ?? '')
const draftTo = ref(state.value.layers[1]?.name ?? '')
const draftAction = ref<RuleAction>('allow')
const formError = ref('')

const yaml = computed(() => generateAtlasmithYaml(state.value))
const layerNames = computed(() => state.value.layers.map(layer => layer.name))
const ruleCountLabel = computed(() => t.value.ruleCount.replace('{count}', String(state.value.rules.length)))

function selectPreset(id: PresetId) {
  state.value = stateFromPreset(id)
  draftFrom.value = state.value.layers[0]?.name ?? ''
  draftTo.value = state.value.layers[1]?.name ?? ''
  formError.value = ''
}

function onAddRule() {
  if (draftFrom.value === draftTo.value) {
    formError.value = t.value.sameLayerError
    return
  }
  const { state: next, result } = addRule(state.value, draftFrom.value, draftTo.value, draftAction.value)
  if (result === 'invalid') {
    formError.value = t.value.sameLayerError
    return
  }
  state.value = next
  formError.value = result === 'updated' ? t.value.duplicateUpdated : ''
}

function onToggle(id: string) {
  state.value = toggleRule(state.value, id)
}

function onRemove(id: string) {
  state.value = removeRule(state.value, id)
}

function summaryParts(from: string, to: string, action: RuleAction) {
  return splitSummaryTemplate(action === 'allow' ? t.value.summaryAllow : t.value.summaryBlock, from, to)
}

async function copyYaml() {
  try {
    await navigator.clipboard.writeText(yaml.value)
    copied.value = true
    toast.success(t.value.copied)
    window.setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    copied.value = false
  }
}

function downloadYaml() {
  const blob = new Blob([yaml.value], { type: 'text/yaml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = RULES_CONFIG_FILE
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  toast.success(t.value.downloaded)
}
</script>

<template>
  <section class="rules-page" data-testid="workspace-rules-page">
    <header class="rules-page__head">
      <div>
        <h1>{{ copy.rulesTitle }}</h1>
        <p class="rules-page__sub">{{ copy.rulesSubtitle }}</p>
      </div>
      <RouterLink :to="workspaceRootPath(locale, workspaceId)" class="rules-page__back">
        {{ copy.rulesGoToProjects }}
      </RouterLink>
    </header>

    <div class="rules-benefits">
      <article class="rules-benefit-card am-fade-up am-spotlight">
        <span class="rules-benefit-card__icon" aria-hidden="true"><Layers :size="18" /></span>
        <h2>{{ copy.rulesBenefitBoundariesTitle }}</h2>
        <p>{{ copy.rulesBenefitBoundariesBody }}</p>
      </article>
      <article class="rules-benefit-card am-fade-up am-spotlight">
        <span class="rules-benefit-card__icon" aria-hidden="true"><GitBranch :size="18" /></span>
        <h2>{{ copy.rulesBenefitCyclesTitle }}</h2>
        <p>{{ copy.rulesBenefitCyclesBody }}</p>
      </article>
      <article class="rules-benefit-card am-fade-up am-spotlight">
        <span class="rules-benefit-card__icon" aria-hidden="true"><ShieldCheck :size="18" /></span>
        <h2>{{ copy.rulesBenefitCiTitle }}</h2>
        <p>{{ copy.rulesBenefitCiBody }}</p>
      </article>
    </div>

    <section class="rb-presets" aria-labelledby="rb-presets-heading" data-testid="rules-presets">
      <div class="rb-section-head">
        <h2 id="rb-presets-heading">{{ t.presetsTitle }}</h2>
        <p>{{ t.presetsBody }}</p>
      </div>
      <div class="rb-presets__grid" role="radiogroup" :aria-labelledby="'rb-presets-heading'">
        <button
          v-for="preset in RULES_PRESETS"
          :key="preset.id"
          type="button"
          role="radio"
          class="rb-preset"
          :class="{ 'rb-preset--active': state.presetId === preset.id }"
          :aria-checked="state.presetId === preset.id"
          :data-testid="'rules-preset-' + preset.id"
          @click="selectPreset(preset.id)"
        >
          <span class="rb-preset__top">
            <span class="rb-preset__name">{{ t.presetNames[preset.id] }}</span>
            <span class="rb-preset__check" aria-hidden="true"><Check v-if="state.presetId === preset.id" :size="13" /></span>
          </span>
          <span class="rb-preset__body">{{ t.presetBodies[preset.id] }}</span>
          <span class="rb-preset__layers" aria-hidden="true">
            <bdi v-for="layer in preset.layers" :key="layer.name" dir="ltr" class="rb-chip">{{ layer.name }}</bdi>
          </span>
        </button>
      </div>
    </section>

    <div class="rb-layout">
      <section class="rb-card rb-builder" aria-labelledby="rb-rules-heading" data-testid="rules-builder">
        <div class="rb-section-head rb-section-head--row">
          <div>
            <h2 id="rb-rules-heading">{{ t.rulesTitle }}</h2>
            <p>{{ t.rulesBody }}</p>
          </div>
          <span class="rb-count" data-testid="rules-count">{{ ruleCountLabel }}</span>
        </div>

        <div class="rb-layers" data-testid="rules-layers">
          <span class="rb-layers__label">{{ t.layersLabel }}</span>
          <TransitionGroup name="rb-chip" tag="span" class="rb-layers__list">
            <bdi v-for="layer in state.layers" :key="layer.name" dir="ltr" class="rb-chip rb-chip--layer">{{ layer.name }}</bdi>
          </TransitionGroup>
        </div>

        <form class="rb-add" data-testid="rules-add-form" @submit.prevent="onAddRule">
          <h3 class="rb-add__title">{{ t.addTitle }}</h3>
          <div class="rb-add__fields">
            <label class="rb-field">
              <span>{{ t.sourceLabel }}</span>
              <select v-model="draftFrom" class="rb-select" dir="ltr" data-testid="rules-add-from">
                <option v-for="name in layerNames" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <span class="rb-add__arrow" aria-hidden="true"><ArrowRight :size="16" /></span>
            <label class="rb-field">
              <span>{{ t.targetLabel }}</span>
              <select v-model="draftTo" class="rb-select" dir="ltr" data-testid="rules-add-to">
                <option v-for="name in layerNames" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <label class="rb-field">
              <span>{{ t.actionLabel }}</span>
              <select v-model="draftAction" class="rb-select" data-testid="rules-add-action">
                <option value="allow">{{ t.allow }}</option>
                <option value="block">{{ t.block }}</option>
              </select>
            </label>
            <button type="submit" class="rules-btn rules-btn--primary rb-add__submit" data-testid="rules-add-submit">
              <Plus :size="14" aria-hidden="true" />
              <span>{{ t.addRule }}</span>
            </button>
          </div>
          <p v-if="formError" class="rb-add__error" role="status" data-testid="rules-add-error">{{ formError }}</p>
        </form>

        <TransitionGroup name="rb-rule" tag="ul" class="rb-rules" data-testid="rules-list">
          <li
            v-for="item in state.rules"
            :key="item.id"
            class="rb-rule"
            :class="item.action === 'allow' ? 'rb-rule--allow' : 'rb-rule--block'"
            :data-testid="'rules-rule-' + item.id"
            :data-action="item.action"
          >
            <span class="rb-rule__pill" :class="item.action === 'allow' ? 'rb-rule__pill--allow' : 'rb-rule__pill--block'">
              <Check v-if="item.action === 'allow'" :size="12" aria-hidden="true" />
              <Ban v-else :size="12" aria-hidden="true" />
              <span>{{ item.action === 'allow' ? t.allow : t.block }}</span>
            </span>
            <span class="rb-rule__summary">
              <template v-for="(part, index) in summaryParts(item.from, item.to, item.action)" :key="index">
                <bdi v-if="part.kind !== 'text'" dir="ltr" class="rb-rule__layer">{{ part.value }}</bdi>
                <span v-else>{{ part.value }}</span>
              </template>
            </span>
            <span class="rb-rule__actions">
              <button
                type="button"
                class="rb-rule__toggle"
                :aria-label="(item.action === 'allow' ? t.toggleToBlock : t.toggleToAllow) + ': ' + item.from + ' → ' + item.to"
                :data-testid="'rules-toggle-' + item.id"
                @click="onToggle(item.id)"
              >
                {{ item.action === 'allow' ? t.toggleToBlock : t.toggleToAllow }}
              </button>
              <button
                type="button"
                class="rb-rule__remove"
                :aria-label="t.removeRule + ': ' + item.from + ' → ' + item.to"
                :data-testid="'rules-remove-' + item.id"
                @click="onRemove(item.id)"
              >
                <Trash2 :size="14" aria-hidden="true" />
                <span class="rb-rule__remove-text">{{ t.remove }}</span>
              </button>
            </span>
          </li>
          <li v-if="state.rules.length === 0" key="empty" class="rb-rules__empty" data-testid="rules-empty">
            {{ t.emptyRules }}
          </li>
        </TransitionGroup>
      </section>

      <section class="rb-card rb-yaml" aria-labelledby="rb-yaml-heading" data-testid="rules-yaml-panel">
        <div class="rb-yaml__head">
          <div>
            <h2 id="rb-yaml-heading"><bdi dir="ltr">{{ t.yamlTitle }}</bdi></h2>
            <p>{{ t.yamlBody }}</p>
          </div>
          <div class="rb-yaml__actions">
            <button type="button" class="rules-btn rules-btn--ghost" data-testid="rules-copy-yaml" @click="copyYaml">
              <Check v-if="copied" :size="14" class="am-check-pop" aria-hidden="true" />
              <Copy v-else :size="14" aria-hidden="true" />
              <span>{{ copied ? t.copied : t.copyYaml }}</span>
            </button>
            <button type="button" class="rules-btn rules-btn--primary am-cta-sheen" data-testid="rules-download-yaml" @click="downloadYaml">
              <Download :size="14" aria-hidden="true" />
              <span><bdi dir="ltr">{{ t.downloadYaml }}</bdi></span>
            </button>
          </div>
        </div>
        <pre class="rb-yaml__code" dir="ltr" data-testid="rules-yaml"><code>{{ yaml }}</code></pre>
        <p class="rb-yaml__note">{{ t.validNote }}</p>
      </section>
    </div>
  </section>
</template>

<style scoped>
.rules-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: 100%;
}

.rules-page__head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.rules-page__head h1 {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.rules-page__sub {
  margin: 6px 0 0;
  color: var(--color-text-secondary);
  font-size: 14px;
}

.rules-page__back {
  display: inline-flex;
  align-items: center;
  height: 36px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: none;
}

.rules-page__back:hover {
  border-color: var(--color-border-strong);
}

.rules-benefits {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.rules-benefit-card,
.rb-card,
.rb-presets {
  border-radius: 16px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
}

.rules-benefit-card {
  padding: 12px 16px;
  border-radius: 14px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: 12px;
  row-gap: 2px;
  align-items: start;
}

.rules-benefit-card__icon {
  display: grid;
  place-items: center;
  grid-row: span 2;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: color-mix(in srgb, #d4a853 16%, transparent);
  color: #d4a853;
}

.rules-benefit-card h2 {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 600;
}

.rules-benefit-card p {
  margin: 0;
  font-size: 13.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.rb-section-head h2,
.rb-yaml__head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.rb-section-head p,
.rb-yaml__head p {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.rb-section-head--row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.rb-presets {
  padding: 14px 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rb-presets__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.rb-preset {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 14px 16px;
  text-align: start;
  border-radius: 12px;
  border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface-raised) 70%, transparent);
  color: var(--color-text-primary);
  cursor: pointer;
  transition: border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease, background-color 180ms ease;
}

.rb-preset:hover {
  border-color: color-mix(in srgb, #d4a853 55%, var(--color-border));
  transform: translateY(-1px);
}

.rb-preset:focus-visible,
.rb-rule__toggle:focus-visible,
.rb-rule__remove:focus-visible,
.rules-btn:focus-visible,
.rb-select:focus-visible {
  outline: 2px solid #d4a853;
  outline-offset: 2px;
}

.rb-preset--active {
  border-color: #d4a853;
  background: color-mix(in srgb, #d4a853 9%, var(--color-surface-raised));
  box-shadow: 0 0 0 1px color-mix(in srgb, #d4a853 60%, transparent), 0 8px 24px -16px rgba(212, 168, 83, 0.6);
}

.rb-preset__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rb-preset__name {
  font-size: 14.5px;
  font-weight: 600;
}

.rb-preset__check {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  border: 1px solid var(--color-border-strong);
  color: #0b0b0d;
  flex: none;
}

.rb-preset--active .rb-preset__check {
  background: #d4a853;
  border-color: #d4a853;
}

.rb-preset__body {
  font-size: 13px;
  line-height: 1.5;
  color: var(--color-text-secondary);
}

.rb-preset__layers,
.rb-layers__list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.rb-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--color-border);
  background: var(--color-canvas);
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--color-text-secondary);
  unicode-bidi: isolate;
}

.rb-chip--layer {
  color: var(--color-text-primary);
  border-color: color-mix(in srgb, #d4a853 35%, var(--color-border));
}

.rb-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.rb-builder {
  padding: 16px 18px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.rb-count {
  flex: none;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  color: #d4a853;
  background: color-mix(in srgb, #d4a853 12%, transparent);
  border: 1px solid color-mix(in srgb, #d4a853 30%, transparent);
}

.rb-layers {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.rb-layers__label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--color-text-secondary);
}

.rb-add {
  padding: 14px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, #d4a853 35%, var(--color-border));
  background: color-mix(in srgb, var(--color-canvas) 60%, transparent);
}

.rb-add__title {
  margin: 0 0 10px;
  font-size: 13.5px;
  font-weight: 600;
}

.rb-add__fields {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 10px;
}

.rb-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1 1 120px;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--color-text-secondary);
}

.rb-add__arrow {
  display: grid;
  place-items: center;
  height: 36px;
  color: var(--color-text-secondary);
}

[dir='rtl'] .rb-add__arrow {
  transform: scaleX(-1);
}

.rb-select {
  appearance: none;
  -webkit-appearance: none;
  height: 36px;
  width: 100%;
  padding-inline: 12px 30px;
  border-radius: 8px;
  border: 1px solid var(--color-border-strong);
  background-color: var(--color-surface-raised);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23d4a853' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 10px center;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

/*
 * RTL: the chevron sits on the physical left edge. The layer selects force dir="ltr"
 * (Latin layer names), so logical padding-inline-end would land on the right; use physical
 * padding-left so the chevron always keeps ~14px clearance from short names like "ui"/"api"
 * and from Urdu option text.
 */
[dir='rtl'] .rb-select {
  background-position: left 12px center;
  padding-left: 38px;
  padding-right: 12px;
}

[dir='rtl'] .rb-select[dir='ltr'] {
  text-align: right;
}

.rb-add__submit {
  height: 36px;
  flex: none;
}

.rb-add__error {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: #e0a040;
}

.rb-rules {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  position: relative;
}

.rb-rule {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-surface-raised) 65%, transparent);
  transition: border-color 180ms ease, background-color 180ms ease;
}

.rb-rule:hover {
  border-color: var(--color-border-strong);
}

.rb-rule__pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  min-width: 64px;
  justify-content: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.5;
  transition: background-color 180ms ease, color 180ms ease;
}

.rb-rule__pill--allow {
  color: #3fb27f;
  background: color-mix(in srgb, #3fb27f 14%, transparent);
  border: 1px solid color-mix(in srgb, #3fb27f 35%, transparent);
}

.rb-rule__pill--block {
  color: #e5646e;
  background: color-mix(in srgb, #e5646e 13%, transparent);
  border: 1px solid color-mix(in srgb, #e5646e 35%, transparent);
}

.rb-rule__summary {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 13.5px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.rb-rule__layer {
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 12.5px;
  padding: 0 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-text-primary) 6%, transparent);
  unicode-bidi: isolate;
}

.rb-rule__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.rb-rule__toggle,
.rb-rule__remove {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: color 160ms ease, border-color 160ms ease, background-color 160ms ease;
}

.rb-rule__toggle:hover {
  color: #d4a853;
  border-color: color-mix(in srgb, #d4a853 50%, var(--color-border));
}

.rb-rule__remove:hover {
  color: #e5646e;
  border-color: color-mix(in srgb, #e5646e 50%, var(--color-border));
}

.rb-rules__empty {
  padding: 18px;
  border-radius: 10px;
  border: 1px dashed var(--color-border-strong);
  text-align: center;
  font-size: 13.5px;
  color: var(--color-text-secondary);
}

.rb-yaml {
  position: sticky;
  top: 76px;
  overflow: hidden;
  min-width: 0;
}

.rb-yaml__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 16px 18px;
  border-bottom: 1px solid var(--color-border);
}

.rb-yaml__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.rules-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 34px;
  padding: 0 13px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 160ms ease, filter 160ms ease;
}

.rules-btn--ghost {
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
}

.rules-btn--ghost:hover {
  border-color: #d4a853;
}

.rules-btn--primary {
  border: 1px solid transparent;
  background: #d4a853;
  color: #0b0b0d;
}

.rules-btn--primary:hover {
  filter: brightness(1.06);
}

.rb-yaml__code {
  margin: 0;
  padding: 16px 18px;
  max-height: min(640px, calc(100vh - 240px));
  overflow: auto;
  background: #0b0b0d;
  color: #e8e4da;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 12.5px;
  line-height: 1.65;
  text-align: left;
  white-space: pre;
  tab-size: 2;
}

:global(html[data-theme='light']) .rb-yaml__code,
:global([data-theme='light']) .rb-yaml__code {
  background: #f6f3ec;
  color: #1d1b16;
}

.rb-yaml__note {
  margin: 0;
  padding: 12px 18px;
  border-top: 1px solid var(--color-border);
  font-size: 12.5px;
  color: var(--color-text-secondary);
  line-height: 1.5;
}

.rb-rule-enter-active,
.rb-rule-leave-active,
.rb-rule-move,
.rb-chip-enter-active,
.rb-chip-leave-active,
.rb-chip-move {
  transition: opacity 220ms ease, transform 220ms ease;
}

.rb-rule-enter-from,
.rb-rule-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

.rb-chip-enter-from,
.rb-chip-leave-to {
  opacity: 0;
  transform: scale(0.85);
}

.rb-rule-leave-active,
.rb-chip-leave-active {
  position: absolute;
}

@media (prefers-reduced-motion: reduce) {
  .rb-preset,
  .rb-rule,
  .rb-rule__pill,
  .rules-btn,
  .rb-rule-enter-active,
  .rb-rule-leave-active,
  .rb-rule-move,
  .rb-chip-enter-active,
  .rb-chip-leave-active,
  .rb-chip-move {
    transition: none;
  }

  .rb-preset:hover {
    transform: none;
  }
}

@media (max-width: 1100px) {
  .rb-layout {
    grid-template-columns: 1fr;
  }

  .rb-yaml {
    position: static;
  }
}

@media (max-width: 820px) {
  .rules-benefits,
  .rb-presets__grid {
    grid-template-columns: 1fr;
  }

  .rb-rule {
    flex-wrap: wrap;
  }

  .rb-rule__remove-text {
    display: none;
  }
}
</style>
