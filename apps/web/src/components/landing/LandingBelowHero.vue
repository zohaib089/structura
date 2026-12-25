<script setup lang="ts">
import { ArrowRight, Check, Copy, TriangleAlert } from '@lucide/vue'
import { computed, onBeforeUnmount, ref } from 'vue'
import { useLandingLinks } from '../../composables/useLandingLinks'
import { useToast } from '../../composables/useToast'
import { landingRedesignMessages } from '../../services/landing-redesign-messages'
import BrandMark from '../brand/BrandMark.vue'

const links = useLandingLinks()
const toast = useToast()
const copy = computed(() => landingRedesignMessages(links.locale.value))

const copied = ref(false)
const mapPulse = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
let pulseTimer: ReturnType<typeof setTimeout> | undefined

const FIX_SNIPPET = `// stores/cart.ts
import type { CartItem } from '../types/cart'
// api/cart-api.ts stays as it is`

interface ShowcaseNode {
  id: string
  label: string
  x: number
  y: number
  r: number
  fill: string
  selected?: boolean
  labelDx?: number
  labelDy?: number
  anchor?: 'start' | 'middle' | 'end'
}

interface ShowcaseEdge {
  x1: number
  y1: number
  x2: number
  y2: number
  kind: 'found' | 'likely' | 'unconfirmed' | 'cycle'
}

const CX = 310
const CY = 198

const nodes: ShowcaseNode[] = [
  { id: 'router', label: 'router.ts', x: 310, y: 120, r: 5.5, fill: '#ff9a5c', labelDx: 0, labelDy: -12, anchor: 'middle' },
  { id: 'theme', label: 'theme', x: 348, y: 132, r: 5, fill: '#6cb6ff', labelDx: 10, labelDy: -3, anchor: 'start' },
  { id: 'app', label: 'App.vue', x: 372, y: 158, r: 5, fill: '#e9e45c', labelDx: 10, labelDy: 3, anchor: 'start' },
  { id: 'stores', label: 'stores', x: 382, y: 214, r: 6, fill: '#ff6b6b', labelDx: 10, labelDy: 14, anchor: 'start' },
  { id: 'cart-api', label: 'cart-api', x: 438, y: 186, r: 7, fill: '#ff9a5c', selected: true, labelDx: 14, labelDy: 4, anchor: 'start' },
  { id: 'api', label: 'api', x: 342, y: 266, r: 5.5, fill: '#6cb6ff', labelDx: 10, labelDy: 5, anchor: 'start' },
  { id: 'auth', label: 'auth', x: 274, y: 266, r: 5.5, fill: '#e9e45c', labelDx: -10, labelDy: 5, anchor: 'end' },
  { id: 'config', label: 'config', x: 238, y: 214, r: 5, fill: '#a1a8b3', labelDx: -10, labelDy: 4, anchor: 'end' },
  { id: 'i18n', label: 'i18n', x: 260, y: 148, r: 4.5, fill: '#a1a8b3', labelDx: -10, labelDy: 2, anchor: 'end' },
  { id: 'dashboard', label: 'DashboardView', x: 260, y: 90, r: 5.5, fill: '#ff9a5c', labelDx: -10, labelDy: 4, anchor: 'end' },
  { id: 'graph', label: 'GraphCanvas', x: 350, y: 80, r: 5, fill: '#e9e45c', labelDx: 10, labelDy: 4, anchor: 'start' },
  { id: 'guards', label: 'route-guards', x: 408, y: 112, r: 5, fill: '#e9e45c', labelDx: 10, labelDy: 3, anchor: 'start' },
  { id: 'parse', label: 'parse', x: 332, y: 38, r: 4.5, fill: '#ff9a5c', labelDx: 10, labelDy: 3, anchor: 'start' },
  { id: 'checkout', label: 'checkout', x: 416, y: 276, r: 5, fill: '#6cb6ff', labelDx: 10, labelDy: 4, anchor: 'start' },
  { id: 'session', label: 'session', x: 256, y: 322, r: 5, fill: '#e9e45c', labelDx: -10, labelDy: 4, anchor: 'end' },
  { id: 'severity', label: 'severity', x: 184, y: 234, r: 4.5, fill: '#a1a8b3', labelDx: -10, labelDy: 4, anchor: 'end' },
  { id: 'plugin', label: 'plugin-loader', x: 168, y: 314, r: 4, fill: '#7d838c', labelDx: -10, labelDy: 4, anchor: 'end' }
]

const edges: ShowcaseEdge[] = [
  { x1: CX, y1: CY, x2: 310, y2: 120, kind: 'found' },
  { x1: CX, y1: CY, x2: 348, y2: 132, kind: 'found' },
  { x1: CX, y1: CY, x2: 372, y2: 158, kind: 'found' },
  { x1: CX, y1: CY, x2: 382, y2: 214, kind: 'found' },
  { x1: CX, y1: CY, x2: 342, y2: 266, kind: 'found' },
  { x1: CX, y1: CY, x2: 274, y2: 266, kind: 'found' },
  { x1: CX, y1: CY, x2: 238, y2: 214, kind: 'found' },
  { x1: CX, y1: CY, x2: 260, y2: 148, kind: 'found' },
  { x1: 310, y1: 120, x2: 260, y2: 90, kind: 'found' },
  { x1: 310, y1: 120, x2: 350, y2: 80, kind: 'found' },
  { x1: 350, y1: 80, x2: 332, y2: 38, kind: 'likely' },
  { x1: 372, y1: 158, x2: 408, y2: 112, kind: 'found' },
  { x1: 342, y1: 266, x2: 416, y2: 276, kind: 'found' },
  { x1: 274, y1: 266, x2: 256, y2: 322, kind: 'found' },
  { x1: 238, y1: 214, x2: 184, y2: 234, kind: 'likely' },
  { x1: 256, y1: 322, x2: 168, y2: 314, kind: 'unconfirmed' },
  { x1: 382, y1: 214, x2: 438, y2: 186, kind: 'cycle' }
]

async function handleCopyFix() {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(FIX_SNIPPET)
    }
  } catch {
    // Clipboard API may be unavailable in restricted contexts; still provide visual feedback.
  }
  copied.value = true
  toast.success(copy.value.copiedToast)
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => {
    copied.value = false
  }, 2000)
}

function handleShowOnMap() {
  mapPulse.value = true
  if (pulseTimer) clearTimeout(pulseTimer)
  pulseTimer = setTimeout(() => {
    mapPulse.value = false
  }, 1800)
}

onBeforeUnmount(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
  if (pulseTimer) clearTimeout(pulseTimer)
})
</script>

<template>
  <div class="below-hero" data-testid="landing-below-hero">
    <div class="below-hero__wrap">
      <header id="how" class="below-hero__head am-fade-up">
        <div>
          <div class="bh-eyebrow">
            <span class="bh-eyebrow__line" aria-hidden="true" />
            <span>{{ copy.eyebrow }}</span>
          </div>
          <h2 class="bh-title">
            {{ copy.headlineLead }}<br />
            <em>{{ copy.headlineEmphasis }}</em>
          </h2>
        </div>
        <p class="bh-lead">{{ copy.lead }}</p>
      </header>

      <!-- 3-step core loop -->
      <ol class="bh-loop" :aria-label="copy.eyebrow">
        <template v-for="(step, idx) in copy.steps" :key="step.num">
          <li class="bh-step am-fade-up am-spotlight" :style="{ '--stagger-delay': `${idx * 70}ms` }">
            <span class="bh-step__num">{{ step.num }}</span>
            <div class="bh-step__body">
              <h3>{{ step.title }}</h3>
              <p>{{ step.body }}</p>
            </div>
          </li>
          <li v-if="idx < 2" class="bh-conn" aria-hidden="true">
            <ArrowRight class="cta-arrow" :size="18" />
          </li>
        </template>
      </ol>

      <!-- Interactive-style Nucleus map + plain-English Finding showcase -->
      <section id="product" class="bh-showcase" aria-labelledby="bh-finding-title">
        <!-- Left: Nucleus Map panel -->
        <div class="bh-panel bh-map am-fade-up" :class="{ 'bh-map--pulsed': mapPulse }" data-testid="showcase-map">
          <div class="bh-map__bar">
            <div class="bh-map__title">
              <BrandMark :size="18" />
              <span><bdi dir="ltr">{{ copy.mapTitle }}</bdi></span>
            </div>
            <span class="bh-map__stats">{{ copy.mapStats }}</span>
          </div>

          <div class="bh-map__canvas">
            <svg class="bh-map__svg" viewBox="0 0 620 380" role="img" :aria-label="copy.mapTitle">
              <defs>
                <radialGradient id="bhNucleusGlow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#1b3a6b" stop-opacity="0.55" />
                  <stop offset="65%" stop-color="#12264a" stop-opacity="0.18" />
                  <stop offset="100%" stop-color="#0b0d10" stop-opacity="0" />
                </radialGradient>
              </defs>

              <circle :cx="CX" :cy="CY" r="185" fill="url(#bhNucleusGlow)" />
              <circle :cx="CX" :cy="CY" r="78" fill="none" stroke="#2a4a80" stroke-opacity="0.45" stroke-dasharray="3 4" />
              <circle :cx="CX" :cy="CY" r="138" fill="none" stroke="#2a4a80" stroke-opacity="0.32" stroke-dasharray="2 5" />
              <circle :cx="CX" :cy="CY" r="192" fill="none" stroke="#2a4a80" stroke-opacity="0.18" />

              <!-- Edges -->
              <template v-for="(edge, idx) in edges" :key="idx">
                <line
                  v-if="edge.kind !== 'cycle'"
                  :x1="edge.x1"
                  :y1="edge.y1"
                  :x2="edge.x2"
                  :y2="edge.y2"
                  :stroke="edge.kind === 'found' ? '#8fa8c9' : '#9ba1a9'"
                  :stroke-opacity="edge.kind === 'found' ? 0.55 : 0.42"
                  :stroke-width="edge.kind === 'found' ? 1.4 : 1.2"
                  :stroke-dasharray="edge.kind === 'likely' ? '5 4' : edge.kind === 'unconfirmed' ? '2 4' : undefined"
                />
                <g v-else class="bh-cycle-edge">
                  <line
                    :x1="edge.x1"
                    :y1="edge.y1"
                    :x2="edge.x2"
                    :y2="edge.y2"
                    stroke="#ff6b6b"
                    stroke-width="3"
                    stroke-linecap="round"
                  />
                  <circle cx="410" cy="200" r="8" fill="#2a1215" stroke="#ff6b6b" stroke-width="1.5" />
                  <path d="M407 197 L413 203 M413 197 L407 203" stroke="#ff6b6b" stroke-width="1.5" stroke-linecap="round" />
                </g>
              </template>

              <!-- Center nucleus node: main.ts -->
              <g class="bh-core-node">
                <circle :cx="CX" :cy="CY" r="24" fill="#12264a" stroke="#4a6fa8" stroke-width="1.8" />
                <circle :cx="CX" :cy="CY" r="14" fill="#0e1d38" stroke="#4a6fa8" stroke-opacity="0.65" stroke-width="1.2" />
                <circle :cx="CX" :cy="CY" r="6" fill="#e0a040" />
                <text :x="CX" :y="CY + 40" text-anchor="middle" class="bh-node-label bh-node-label--core">main.ts</text>
              </g>

              <!-- Orbiting nodes -->
              <g v-for="node in nodes" :key="node.id">
                <circle
                  v-if="node.selected"
                  :cx="node.x"
                  :cy="node.y"
                  r="14"
                  fill="rgb(224 160 64 / 0.14)"
                  stroke="#e0a040"
                  stroke-width="1.8"
                  class="bh-selected-ring"
                />
                <circle :cx="node.x" :cy="node.y" :r="node.r" :fill="node.fill" />
                <text
                  :x="node.x + (node.labelDx ?? 0)"
                  :y="node.y + (node.labelDy ?? 0)"
                  :text-anchor="node.anchor ?? 'start'"
                  class="bh-node-label"
                  :class="{ 'bh-node-label--selected': node.selected }"
                >
                  {{ node.label }}
                </text>
              </g>
            </svg>
          </div>

          <div class="bh-map__legend">
            <span>
              <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="#8fa8c9" stroke-width="1.5" /></svg>
              {{ copy.legendFound }}
            </span>
            <span>
              <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="#9ba1a9" stroke-width="1.5" stroke-dasharray="5 3" /></svg>
              {{ copy.legendLikely }}
            </span>
            <span>
              <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke="#9ba1a9" stroke-width="1.5" stroke-dasharray="2 3" /></svg>
              {{ copy.legendUnconfirmed }}
            </span>
          </div>

          <div class="bh-callout">
            <div class="bh-callout__head">
              <span class="bh-callout__dot" aria-hidden="true" />
              <strong><bdi dir="ltr">{{ copy.calloutTitle }}</bdi></strong>
            </div>
            <p class="bh-callout__body">
              <span class="bh-callout__sev">{{ copy.calloutSeverity }}</span> · {{ copy.calloutDetail }}
            </p>
          </div>
        </div>

        <!-- Right: Plain-English Finding panel -->
        <article class="bh-panel bh-finding am-fade-up" style="--stagger-delay: 80ms" data-testid="showcase-finding">
          <div class="bh-finding__top">
            <span class="bh-finding__index">{{ copy.findingIndex }}</span>
            <span class="bh-sev bh-sev--critical">
              <TriangleAlert :size="12" aria-hidden="true" />
              <span>{{ copy.findingSeverity }}</span>
            </span>
          </div>

          <h3 id="bh-finding-title" class="bh-finding__title">{{ copy.findingTitle }}</h3>

          <div class="bh-why">
            <span class="bh-micro-label">{{ copy.whyLabel }}</span>
            <p>{{ copy.whyBody }}</p>
          </div>

          <div class="bh-fix">
            <span class="bh-micro-label bh-micro-label--amber">{{ copy.fixLabel }}</span>
            <div class="bh-diff" dir="ltr">
              <div class="bh-diff__line bh-diff__line--ctx">// stores/cart.ts</div>
              <div class="bh-diff__line bh-diff__line--del">- import type { CartItem } from '../api/cart-api'</div>
              <div class="bh-diff__line bh-diff__line--add">+ import type { CartItem } from '../types/cart'</div>
              <div class="bh-diff__line bh-diff__line--ctx">// api/cart-api.ts stays as it is</div>
            </div>
          </div>

          <div class="bh-finding__actions">
            <div class="bh-finding__btns">
              <button
                type="button"
                class="bh-btn bh-btn--neutral"
                data-testid="landing-copy-fix"
                @click="handleCopyFix"
              >
                <Check v-if="copied" :size="14" class="am-check-pop" aria-hidden="true" />
                <Copy v-else :size="14" aria-hidden="true" />
                <span>{{ copied ? copy.copiedFix : copy.copyFix }}</span>
              </button>
              <button
                type="button"
                class="bh-btn bh-btn--ghost"
                data-testid="landing-show-on-map"
                @click="handleShowOnMap"
              >
                {{ copy.showOnMap }}
              </button>
            </div>
            <span class="bh-finding__foot">{{ copy.fixFoot }}</span>
          </div>
        </article>
      </section>

      <!-- Bottom 2-column band: Local-first privacy + Quiet pricing strip -->
      <section class="bh-bottom" aria-label="Privacy and pricing">
        <div class="bh-panel bh-privacy am-fade-up am-spotlight">
          <h3 class="bh-privacy__title">{{ copy.privacyTitle }}</h3>
          <p class="bh-privacy__body">{{ copy.privacyBody }}</p>
          <div class="bh-privacy__pills">
            <span v-for="pill in copy.privacyPills" :key="pill" class="bh-pill">{{ pill }}</span>
          </div>
        </div>

        <div class="bh-panel bh-pricing am-fade-up am-spotlight" style="--stagger-delay: 80ms">
          <div class="bh-pricing__copy">
            <span class="bh-micro-label">{{ copy.pricingEyebrow }}</span>
            <h3 class="bh-pricing__title">
              {{ copy.pricingLine1 }}<br />
              {{ copy.pricingLine2 }}
            </h3>
            <p class="bh-pricing__body">{{ copy.pricingBody }}</p>
          </div>
          <div class="bh-pricing__ctas">
            <RouterLink :to="links.viewer.value" class="bh-btn bh-btn--amber am-cta-sheen" data-testid="below-hero-try-viewer">
              {{ copy.tryViewer }}
            </RouterLink>
            <RouterLink :to="links.pricing.value" class="bh-btn bh-btn--ghost" data-testid="below-hero-see-pricing">
              {{ copy.seePricing }}
            </RouterLink>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.below-hero {
  position: relative;
  scroll-margin-top: 76px;
  inline-size: 100%;
  padding-block: clamp(32px, 4vw, 56px) clamp(48px, 6vw, 72px);
  border-block-start: 1px solid color-mix(in srgb, var(--gray-4, #2a2f36) 75%, transparent);
  background: var(--surface-navy-glow), var(--gray-0, #0b0d10);
  color: var(--gray-10, #e6e8eb);
}

.below-hero__wrap {
  inline-size: 100%;
  max-inline-size: 1680px;
  margin-inline: auto;
  padding-inline: clamp(20px, 5vw, 72px);
  display: grid;
  gap: 20px;
}

.below-hero__head {
  scroll-margin-top: 76px;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px 48px;
  flex-wrap: wrap;
}

.bh-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--color-brand-amber-ui, #e0a040);
  font: 500 12px/16px var(--landing-font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.bh-eyebrow__line {
  inline-size: 22px;
  block-size: 1px;
  background: var(--color-brand-amber-ui, #e0a040);
}

.bh-title {
  margin: 12px 0 0;
  color: var(--gray-10, #e6e8eb);
  font: 600 clamp(28px, 3vw, 38px)/1.06 var(--landing-font-sans, sans-serif);
  letter-spacing: -0.03em;
}

.bh-title em {
  font-style: normal;
  color: var(--color-brand-amber-ui, #e0a040);
}

.bh-lead {
  margin: 0 0 4px;
  max-inline-size: 420px;
  color: var(--gray-8, #9ba1a9);
  font-size: 15.5px;
  line-height: 1.55;
}

/* 3-step loop */
.bh-loop {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 44px minmax(0, 1fr) 44px minmax(0, 1fr);
  align-items: stretch;
  margin: 0;
  padding: 0;
  list-style: none;
}

.bh-step {
  display: flex;
  gap: 14px;
  align-items: flex-start;
  padding: 16px 18px;
  border-radius: 14px;
  border: 1px solid var(--surface-glass-border);
  background: var(--surface-glass-subtle);
  box-shadow: var(--surface-glass-highlight);
}

.bh-step__num {
  flex: none;
  inline-size: 38px;
  block-size: 38px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  font: 600 13px/1 var(--landing-font-mono, monospace);
  color: var(--color-brand-amber-ui, #e0a040);
  background: rgb(224 160 64 / 0.09);
  border: 1px solid rgb(224 160 64 / 0.3);
}

.bh-step__body h3 {
  margin: 0 0 4px;
  color: var(--gray-10, #e6e8eb);
  font-size: 15.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.bh-step__body p {
  margin: 0;
  color: var(--gray-8, #9ba1a9);
  font-size: 13.5px;
  line-height: 1.48;
}

.bh-conn {
  display: grid;
  place-items: center;
  color: var(--color-brand-amber-ui, #e0a040);
  opacity: 0.85;
}

/* Showcase */
.bh-showcase {
  scroll-margin-top: 76px;
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) minmax(0, 1fr);
  gap: 20px;
  align-items: stretch;
}

.bh-panel {
  position: relative;
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid var(--surface-glass-border);
}

.bh-map {
  min-block-size: 420px;
  display: grid;
  grid-template-rows: auto 1fr auto;
  background: radial-gradient(70% 80% at 50% 50%, rgb(14 29 56 / 0.92), rgb(11 13 16 / 0.96) 80%);
  border-color: #22304a;
  transition: border-color 220ms ease, box-shadow 220ms ease;
}

.bh-map--pulsed {
  border-color: var(--color-brand-amber-ui, #e0a040);
  box-shadow: 0 0 0 1px rgb(224 160 64 / 0.35), 0 18px 40px rgb(0 0 0 / 0.45);
}

.bh-map__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 20px 0;
  z-index: 2;
}

.bh-map__title {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  color: #e6e8eb;
  font-size: 14px;
  font-weight: 600;
}

.bh-map__stats {
  color: #9ba1a9;
  font: 500 12px/1 var(--landing-font-mono, monospace);
}

.bh-map__canvas {
  display: grid;
  place-items: center;
  padding: 4px 12px;
}

.bh-map__svg {
  inline-size: 100%;
  max-block-size: 330px;
  block-size: auto;
}

.bh-node-label {
  fill: #cbd5e1;
  font: 500 11px/1 var(--landing-font-mono, monospace);
}
.bh-node-label--core {
  fill: #f2c27a;
  font-weight: 600;
}
.bh-node-label--selected {
  fill: #f2c27a;
  font-weight: 600;
}

.bh-map--pulsed .bh-cycle-edge line {
  stroke-width: 4.5;
  filter: drop-shadow(0 0 8px rgb(255 107 107 / 0.85));
}

.bh-map__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px 18px;
  align-items: center;
  padding: 0 20px 16px;
  color: #9ba1a9;
  font-size: 12px;
  z-index: 2;
}

.bh-map__legend span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.bh-callout {
  position: absolute;
  inset-inline-end: 16px;
  inset-block-end: 14px;
  inline-size: min(270px, calc(100% - 32px));
  padding: 11px 13px;
  border-radius: 10px;
  border: 1px solid #3a4049;
  background: rgb(24 27 32 / 0.94);
  box-shadow: 0 12px 30px rgb(0 0 0 / 0.45);
  color: #e6e8eb;
  font-size: 12.5px;
  line-height: 1.45;
  z-index: 3;
}

.bh-callout__head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-block-end: 2px;
}

.bh-callout__dot {
  inline-size: 8px;
  block-size: 8px;
  border-radius: 50%;
  background: #ff6b6b;
}

.bh-callout__body {
  margin: 0;
  color: #9ba1a9;
}

.bh-callout__sev {
  color: #ff6b6b;
  font-weight: 600;
}

/* Finding card */
.bh-finding {
  display: flex;
  flex-direction: column;
  padding: 18px 20px 20px;
  background: var(--surface-glass);
  box-shadow: var(--surface-glass-highlight);
}

.bh-finding__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.bh-finding__index {
  color: var(--gray-7, #7d838c);
  font: 500 12px/1 var(--landing-font-mono, monospace);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.bh-sev {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  block-size: 24px;
  padding: 0 9px 0 7px;
  border-radius: 999px;
  border: 1px solid;
  font-size: 11.5px;
  font-weight: 600;
}

.bh-sev--critical {
  color: #ff6b6b;
  background: #2a1215;
  border-color: #5c2328;
}

.bh-finding__title {
  margin: 12px 0 0;
  color: var(--gray-10, #e6e8eb);
  font-size: clamp(19px, 1.8vw, 22px);
  font-weight: 600;
  line-height: 1.24;
  letter-spacing: -0.015em;
}

.bh-why {
  margin-block-start: 14px;
  padding: 12px 14px;
  border-inline-start: 2px solid var(--gray-5, #3a4049);
  border-radius: 0 8px 8px 0;
  background: rgb(255 255 255 / 0.025);
}

.bh-why p {
  margin: 0;
  color: var(--gray-8, #9ba1a9);
  font-size: 13.5px;
  line-height: 1.52;
}

.bh-micro-label {
  display: block;
  margin-block-end: 5px;
  color: var(--gray-7, #7d838c);
  font: 500 11px/1.2 var(--landing-font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.bh-micro-label--amber {
  color: var(--color-brand-amber-ui, #e0a040);
}

.bh-fix {
  margin-block-start: 14px;
}

.bh-diff {
  border-radius: 10px;
  border: 1px solid var(--gray-4, #2a2f36);
  background: #0d1015;
  padding: 10px 0;
  font: 400 12px/1.65 var(--landing-font-mono, monospace);
  overflow-x: auto;
}

.bh-diff__line {
  padding: 1px 14px;
  white-space: pre;
}

.bh-diff__line--ctx {
  color: #7d838c;
}

.bh-diff__line--del {
  color: #ff9d9d;
  background: rgb(255 107 107 / 0.12);
}

.bh-diff__line--add {
  color: #9be9a8;
  background: rgb(63 185 80 / 0.13);
}

.bh-finding__actions {
  margin-block-start: auto;
  padding-block-start: 18px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.bh-finding__btns {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.bh-finding__foot {
  color: var(--gray-7, #7d838c);
  font: 500 12px/1 var(--landing-font-mono, monospace);
}

/* Bottom privacy & pricing band */
.bh-bottom {
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) minmax(0, 1fr);
  gap: 20px;
}

.bh-privacy {
  padding: 24px 26px;
  background:
    radial-gradient(65% 90% at 15% 10%, rgb(18 38 74 / 0.65), transparent 75%),
    var(--surface-glass);
  border-color: #24385c;
}

.bh-privacy__title {
  margin: 0 0 8px;
  color: var(--gray-10, #e6e8eb);
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.bh-privacy__body {
  margin: 0 0 16px;
  max-inline-size: 54ch;
  color: var(--gray-8, #9ba1a9);
  font-size: 14px;
  line-height: 1.55;
}

.bh-privacy__pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.bh-pill {
  display: inline-flex;
  align-items: center;
  block-size: 28px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid #2a3c5c;
  background: rgb(18 38 74 / 0.45);
  color: #cbd5e1;
  font: 500 12px/1 var(--landing-font-mono, monospace);
}

.bh-pricing {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 24px 26px;
  background: var(--surface-glass);
}

.bh-pricing__title {
  margin: 4px 0 8px;
  color: var(--gray-10, #e6e8eb);
  font-size: 20px;
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.02em;
}

.bh-pricing__body {
  margin: 0;
  max-inline-size: 34ch;
  color: var(--gray-8, #9ba1a9);
  font-size: 13.5px;
  line-height: 1.5;
}

.bh-pricing__ctas {
  flex: none;
  display: grid;
  gap: 10px;
  min-inline-size: 148px;
}

/* Buttons */
.bh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  block-size: 38px;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-size: 13.5px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
  transition: transform 150ms var(--ease-out-expo, ease), background 150ms ease, border-color 150ms ease;
}

.bh-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.bh-btn--amber {
  background: var(--color-brand-amber-ui, #e0a040);
  color: #1a1203;
  box-shadow: 0 10px 28px rgb(224 160 64 / 0.22), inset 0 1px 0 rgb(255 248 236 / 0.35);
}
.bh-btn--amber:hover {
  transform: translateY(-1px);
  background: #ebb35e;
}

.bh-btn--neutral {
  background: var(--gray-10, #e6e8eb);
  color: var(--gray-0, #0b0d10);
}
.bh-btn--neutral:hover {
  transform: translateY(-1px);
  background: #ffffff;
}

.bh-btn--ghost {
  border-color: var(--gray-5, #3a4049);
  background: rgb(255 255 255 / 0.02);
  color: var(--gray-10, #e6e8eb);
}
.bh-btn--ghost:hover {
  transform: translateY(-1px);
  border-color: var(--gray-7, #7d838c);
  background: rgb(255 255 255 / 0.06);
}

/* Light theme polish */
[data-theme='light'] .bh-why {
  background: rgb(15 23 42 / 0.035);
}
[data-theme='light'] .bh-privacy {
  background:
    radial-gradient(65% 90% at 15% 10%, rgb(18 38 74 / 0.09), transparent 75%),
    var(--surface-glass);
  border-color: #cbd5e1;
}
[data-theme='light'] .bh-pill {
  background: #eef2f8;
  border-color: #cbd5e1;
  color: #1e293b;
}
[data-theme='light'] .bh-sev--critical {
  color: #b91c1c;
  background: #fef2f2;
  border-color: #fecaca;
}
[data-theme='light'] .bh-btn--neutral {
  background: #0f172a;
  color: #ffffff;
}
[data-theme='light'] .bh-btn--neutral:hover {
  background: #1e293b;
}

@media (max-width: 1080px) {
  .bh-loop {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .bh-conn {
    display: none;
  }
  .bh-showcase,
  .bh-bottom {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .bh-pricing {
    flex-direction: column;
    align-items: stretch;
  }
  .bh-callout {
    position: static;
    margin: 0 16px 14px;
    inline-size: auto;
  }
}
</style>
