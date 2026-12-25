<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { Check, Copy, Download, GitBranch, Layers, ShieldCheck } from '@lucide/vue'
import type { WebLocale } from '../../services/locale'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { workspaceRootPath } from '../../services/dashboard-routes'
import { useToast } from '../../composables/useToast'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
}>()

const copy = computed(() => dashboardHomeMessages(props.locale))
const toast = useToast()
const copied = ref(false)

const STARTER_YAML = `# Atlasmith architecture rules (.atlasmith.yml)
version: 1
layers:
  - name: ui
    match: ["src/components/**", "src/views/**"]
    allow: ["domain", "shared"]
  - name: domain
    match: ["src/domain/**", "src/services/**"]
    allow: ["shared"]
  - name: shared
    match: ["src/shared/**", "src/utils/**"]
    allow: []
checks:
  circularDependencies: error
  maxFanOut: 12
`

async function copyYaml() {
  try {
    await navigator.clipboard.writeText(STARTER_YAML)
    copied.value = true
    toast.success(copy.value.rulesCopied)
    window.setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    copied.value = false
  }
}

function downloadYaml() {
  const blob = new Blob([STARTER_YAML], { type: 'text/yaml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = '.atlasmith.yml'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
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

    <section class="rules-starter" aria-labelledby="rules-starter-heading">
      <div class="rules-starter__head">
        <div>
          <h2 id="rules-starter-heading">{{ copy.rulesStarterTitle }}</h2>
          <p>{{ copy.rulesStarterBody }}</p>
        </div>
        <div class="rules-starter__actions">
          <button type="button" class="rules-btn rules-btn--ghost" data-testid="rules-copy-yaml" @click="copyYaml">
            <Check v-if="copied" :size="14" class="am-check-pop" aria-hidden="true" />
            <Copy v-else :size="14" aria-hidden="true" />
            <span>{{ copied ? copy.rulesCopied : copy.rulesCopyYaml }}</span>
          </button>
          <button type="button" class="rules-btn rules-btn--primary am-cta-sheen" data-testid="rules-download-yaml" @click="downloadYaml">
            <Download :size="14" aria-hidden="true" />
            <span>{{ copy.rulesDownloadYaml }}</span>
          </button>
        </div>
      </div>
      <pre class="rules-starter__code" dir="ltr"><code>{{ STARTER_YAML }}</code></pre>
    </section>
  </section>
</template>

<style scoped>
.rules-page {
  display: flex;
  flex-direction: column;
  gap: 22px;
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

.rules-benefit-card {
  padding: 20px;
  border-radius: 14px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rules-benefit-card__icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 14%, transparent);
  color: var(--color-brand-amber-ui, #e0a040);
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

.rules-starter {
  border-radius: 16px;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  overflow: hidden;
}

.rules-starter__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 18px 20px;
  border-bottom: 1px solid var(--color-border);
}

.rules-starter__head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.rules-starter__head p {
  margin: 4px 0 0;
  font-size: 13.5px;
  color: var(--color-text-secondary);
}

.rules-starter__actions {
  display: flex;
  align-items: center;
  gap: 8px;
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
}

.rules-btn--ghost {
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
}

.rules-btn--primary {
  border: 1px solid transparent;
  background: var(--color-brand-amber-ui, #e0a040);
  color: #0b0d10;
}

.rules-starter__code {
  margin: 0;
  padding: 18px 20px;
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 13px;
  line-height: 1.6;
  overflow-x: auto;
}

@media (max-width: 820px) {
  .rules-benefits {
    grid-template-columns: 1fr;
  }
}
</style>
