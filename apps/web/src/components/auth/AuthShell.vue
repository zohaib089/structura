<script setup lang="ts">
import { ArrowLeft, Lock, MessageSquareText, Sparkles } from '@lucide/vue'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { isSupportedWebLocale } from '../../services/locale'
import { navigationMessages } from '../../services/navigation-messages'
import { BRAND } from '../../../../../packages/brand/src/brand'
import { authRedesignMessages } from '../../services/auth-redesign-messages'
import { localizedPath, type WebLocale } from '../../services/locale'
import BrandMark from '../brand/BrandMark.vue'
import NucleusOrbits from '../brand/NucleusOrbits.vue'

const props = defineProps<{
  eyebrow?: string
  title?: string
  subtitle?: string
  locale?: WebLocale
}>()

const route = useRoute()
const resolvedLocale = computed<WebLocale>(() => {
  if (props.locale) return props.locale
  const param = route?.params?.locale
  if (typeof param === 'string' && isSupportedWebLocale(param)) return param
  return 'en'
})
const copy = computed(() => authRedesignMessages(resolvedLocale.value))
const navCopy = computed(() => navigationMessages(resolvedLocale.value))
const homePath = computed(() => localizedPath(resolvedLocale.value, '/'))
const viewerPath = computed(() => localizedPath(resolvedLocale.value, '/viewer'))

const valueIcons = [Lock, MessageSquareText, Sparkles]

interface ConstellationNode {
  x: number
  y: number
  r: number
  fill: string
}

const CX = 340
const CY = 180

const constellationNodes: ConstellationNode[] = [
  [250, 92, 4.5, '#6cb6ff'], [425, 88, 4, '#e0a040'], [500, 155, 5, '#55dfb0'],
  [458, 260, 4.5, '#6cb6ff'], [340, 300, 4, '#e0a040'], [220, 258, 4, '#8fa8c9'],
  [180, 174, 4.5, '#6cb6ff'], [300, 35, 3.5, '#8fa8c9'], [535, 65, 3.5, '#e0a040'],
  [590, 215, 3.5, '#6cb6ff'], [520, 310, 3.5, '#55dfb0'], [150, 315, 3.5, '#8fa8c9'],
  [90, 110, 3.5, '#e0a040'], [145, 60, 3.5, '#55dfb0']
].map(([x, y, r, fill]) => ({ x: Number(x), y: Number(y), r: Number(r), fill: String(fill) }))
</script>

<template>
  <div class="auth-shell" data-testid="auth-split-shell">
    <!-- Left brand & value panel -->
    <aside class="brand-panel">
      <div class="brand-panel__inner">
        <div class="brand-panel__top">
          <div class="brand-lockup">
            <BrandMark :size="28" class="brand-mark" />
            <span class="wordmark">{{ BRAND.name }}</span>
          </div>
          <RouterLink :to="homePath" class="back-home" data-testid="auth-back-home">
            <ArrowLeft class="cta-arrow" :size="14" aria-hidden="true" />
            <span>{{ copy.backToHome }}</span>
          </RouterLink>
        </div>

        <div class="brand-hero am-fade-up">
          <div class="brand-eyebrow">
            <span class="brand-eyebrow__line" aria-hidden="true" />
            <span>{{ copy.leftEyebrow }}</span>
          </div>
          <p class="brand-headline">
            {{ copy.leftTitleLead }}<em>{{ copy.leftTitleEmphasis }}</em>
          </p>
          <p class="brand-subtitle">{{ copy.leftSubtitle }}</p>
          <span class="tagline sr-only">{{ navCopy.brandTagline }}</span>
        </div>

        <div class="brand-constellation" aria-hidden="true" data-testid="auth-nucleus">
          <svg viewBox="0 0 680 360" fill="none">
            <defs>
              <radialGradient id="authCore" cx="35%" cy="30%" r="70%">
                <stop offset="0%" stop-color="#fff8ec" />
                <stop offset="28%" stop-color="#f5c878" />
                <stop offset="68%" stop-color="#d99b38" />
                <stop offset="100%" stop-color="#80500f" />
              </radialGradient>
            </defs>
            <NucleusOrbits :cx="CX" :cy="CY" />
            <line
              v-for="(node, idx) in constellationNodes"
              :key="`edge-${idx}`"
              :x1="CX"
              :y1="CY"
              :x2="node.x"
              :y2="node.y"
              class="v2-auth-edge"
              :stroke-opacity="idx < 7 ? 0.5 : 0.25"
              :stroke-dasharray="idx % 3 === 1 ? '5 4' : undefined"
            />
            <g v-for="(node, idx) in constellationNodes" :key="`node-${idx}`">
              <circle :cx="node.x" :cy="node.y" :r="node.r + 5" :fill="node.fill" fill-opacity="0.12" />
              <circle :cx="node.x" :cy="node.y" :r="node.r" :fill="node.fill" />
            </g>
            <circle :cx="CX" :cy="CY" r="62" class="v2-core-plate" stroke="#4a6fa8" stroke-width="1.5" />
            <g transform="translate(340 180)">
              <g class="v2-orbit v2-orbit--reverse">
                <circle r="62" fill="none" stroke="#e0a040" stroke-width="2.5" stroke-dasharray="100 290" stroke-linecap="round" />
              </g>
            </g>
            <path d="M340 132 L382 156 V204 L340 228 L298 204 V156 Z" class="v2-core-plate" stroke="#6c91ca" stroke-width="1.5" />
            <path d="M340 143 L372 162 V198 L340 217 L308 198 V162 Z" fill="none" stroke="#4a6fa8" />
            <circle :cx="CX" :cy="CY" r="25" fill="url(#authCore)" class="v2-core" />
          </svg>
        </div>

        <ul class="value-list">
          <li
            v-for="(item, idx) in copy.values"
            :key="item.title"
            class="value-card am-fade-up"
            :style="{ '--stagger-delay': `${(idx + 1) * 70}ms` }"
          >
            <span class="value-card__icon" aria-hidden="true">
              <component :is="valueIcons[idx]" :size="16" :stroke-width="1.9" />
            </span>
            <div class="value-card__copy">
              <strong>{{ item.title }}</strong>
              <p>{{ item.body }}</p>
            </div>
          </li>
        </ul>
      </div>
    </aside>

    <!-- Right form panel -->
    <main class="form-panel">
      <div class="form-panel__wrap">
        <div class="form-panel__inner am-fade-up">
          <div v-if="$slots.top" class="form-top">
            <slot name="top" />
          </div>

          <header class="form-header">
            <p v-if="eyebrow" class="eyebrow">{{ eyebrow }}</p>
            <h1>{{ title }}</h1>
            <p v-if="subtitle" class="subtitle">{{ subtitle }}</p>
          </header>

          <slot />
        </div>

        <div class="viewer-pill-wrap">
          <RouterLink :to="viewerPath" class="viewer-pill" data-testid="auth-try-viewer-pill">
            <Lock :size="12" aria-hidden="true" />
            <span>{{ copy.noAccountViewer }}</span>
          </RouterLink>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.auth-shell {
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 0.92fr);
  min-block-size: calc(100dvh - 56px);
  inline-size: 100%;
  background: var(--gray-0, #0b0d10);
  color: var(--gray-10, #e6e8eb);
}

.sr-only {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

/* Left panel */
.brand-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: clamp(28px, 3.6vw, 48px) clamp(28px, 4.5vw, 68px);
  border-inline-end: 1px solid var(--gray-4, #2a2f36);
  background:
    radial-gradient(62% 58% at 74% 40%, rgb(18 38 74 / 0.65) 0%, transparent 72%),
    #0b0d10;
  color: #e6e8eb;
  overflow: hidden;
}

.brand-constellation {
  position: absolute;
  inset: 0;
  pointer-events: none;
  opacity: 0.92;
}

.brand-constellation svg {
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.brand-panel__fade {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgb(11 13 16 / 0.92) 0%, rgb(11 13 16 / 0.72) 48%, rgb(11 13 16 / 0.18) 100%);
  pointer-events: none;
}

[dir='rtl'] .brand-panel__fade {
  background: linear-gradient(270deg, rgb(11 13 16 / 0.92) 0%, rgb(11 13 16 / 0.72) 48%, rgb(11 13 16 / 0.18) 100%);
}

.brand-panel__inner {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 32px;
  block-size: 100%;
  max-inline-size: 560px;
}

.brand-panel__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand-lockup {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.wordmark {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.015em;
  color: #e6e8eb;
}

.back-home {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #9ba1a9;
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  transition: color 150ms ease;
}

.back-home:hover {
  color: #e6e8eb;
}

.brand-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: #e0a040;
  font: 500 12px/16px var(--font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.brand-eyebrow__line {
  inline-size: 22px;
  block-size: 1px;
  background: #e0a040;
}

.brand-headline {
  margin: 16px 0 0;
  color: #e6e8eb;
  font-size: clamp(32px, 3.4vw, 48px);
  font-weight: 600;
  line-height: 1.06;
  letter-spacing: -0.03em;
}

.brand-headline em {
  font-style: normal;
  color: #e0a040;
}

.brand-subtitle {
  margin: 18px 0 0;
  max-inline-size: 46ch;
  color: #9ba1a9;
  font-size: 15.5px;
  line-height: 1.58;
}

.value-list {
  display: grid;
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.value-card {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 14px 16px;
  border-radius: 12px;
  border: 1px solid rgb(42 47 54 / 0.9);
  background: linear-gradient(180deg, rgb(24 27 32 / 0.72), rgb(17 19 23 / 0.78));
  backdrop-filter: blur(8px);
}

.value-card__icon {
  flex: none;
  display: grid;
  place-items: center;
  inline-size: 34px;
  block-size: 34px;
  border-radius: 9px;
  border: 1px solid rgb(224 160 64 / 0.28);
  background: rgb(224 160 64 / 0.1);
  color: #e0a040;
}

.value-card__copy strong {
  display: block;
  color: #e6e8eb;
  font-size: 14px;
  font-weight: 600;
  margin-block-end: 2px;
}

.value-card__copy p {
  margin: 0;
  color: #9ba1a9;
  font-size: 13px;
  line-height: 1.45;
}

/* Right panel */
.form-panel {
  display: grid;
  place-items: center;
  padding: clamp(24px, 4vw, 48px) clamp(20px, 4vw, 48px);
  background:
    radial-gradient(50% 45% at 50% 0%, rgb(224 160 64 / 0.05), transparent 65%),
    var(--gray-0, #0b0d10);
}

.form-panel__wrap {
  inline-size: 100%;
  max-inline-size: 448px;
  display: grid;
  gap: 18px;
}

.form-panel__inner {
  inline-size: 100%;
  padding: clamp(22px, 3vw, 30px);
  border-radius: 16px;
  border: 1px solid var(--surface-glass-border);
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass);
}

.form-top {
  margin-block-end: 18px;
}

.form-header {
  margin-block-end: 18px;
}

.eyebrow {
  margin: 0 0 6px;
  color: var(--color-brand-amber-ui, #e0a040);
  font: 500 11.5px/1.2 var(--font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.form-header h1 {
  margin: 0;
  color: var(--gray-10, #e6e8eb);
  font-size: 24px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.02em;
}

.subtitle {
  margin: 6px 0 0;
  color: var(--gray-8, #9ba1a9);
  font-size: 13.5px;
  line-height: 1.5;
}

.viewer-pill-wrap {
  display: flex;
  justify-content: center;
}

.constellation-ring {
  transform-box: fill-box;
  transform-origin: center;
  animation: am-orbit-spin 84s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .constellation-ring {
    animation: none !important;
  }
}

.viewer-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-block-size: 34px;
  padding: 6px 15px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, #3fb950 38%, var(--gray-4, #2a2f36));
  background: rgb(63 185 80 / 0.08);
  color: #9fd8a8;
  font: 500 12px/1.45 var(--font-mono, monospace);
  text-decoration: none;
  transition: background 150ms ease, border-color 150ms ease, transform 150ms var(--ease-out-expo, ease);
}

.viewer-pill:hover {
  background: rgb(63 185 80 / 0.14);
  border-color: color-mix(in srgb, #3fb950 60%, var(--gray-4, #2a2f36));
}

[data-theme='light'] .form-panel {
  background: var(--gray-0, #f6f8fa);
}

[data-theme='light'] .viewer-pill {
  background: #f0fdf4;
  border-color: #bbf7d0;
  color: #166534;
}

@media (max-width: 960px) {
  .auth-shell {
    grid-template-columns: 1fr;
    min-block-size: auto;
  }
  .brand-panel {
    border-inline-end: none;
    border-block-end: 1px solid var(--gray-4, #2a2f36);
    padding: 24px 20px;
  }
  .brand-panel__inner {
    gap: 20px;
    max-inline-size: none;
  }
  .value-list {
    display: none;
  }
  .form-panel {
    padding: 24px 16px 40px;
  }
}
</style>
