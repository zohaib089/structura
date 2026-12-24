<script setup lang="ts">
import { ArrowLeft, Compass, LayoutDashboard } from '@lucide/vue'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { BRAND } from '../../../../packages/brand/src/brand'
import BrandMark from '../components/brand/BrandMark.vue'
import LocaleSwitcher from '../components/layout/LocaleSwitcher.vue'
import ThemeToggle from '../components/layout/ThemeToggle.vue'
import { hostedAppEnabled } from '../hosted-app'
import { getCurrentSession } from '../services/auth'
import { fallbackMessages } from '../services/fallback-messages'
import { isSupportedWebLocale, localizedPath, readLocalePreference, resolvePreferredWebLocale } from '../services/locale'
import { navigationMessages } from '../services/navigation-messages'

const route = useRoute()
const locale = computed(() => {
  const param = route.params.locale
  if (typeof param === 'string' && isSupportedWebLocale(param)) return param
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})

const copy = computed(() => fallbackMessages(locale.value))
const navCopy = computed(() => navigationMessages(locale.value))
const signedIn = computed(() => hostedAppEnabled && Boolean(getCurrentSession()))
const homePath = computed(() => localizedPath(locale.value, '/'))
const viewerPath = computed(() => localizedPath(locale.value, '/viewer'))
const workspacePath = computed(() => localizedPath(locale.value, '/w/pending'))
</script>

<template>
  <div class="not-found-page" data-testid="not-found-view">
    <header class="not-found-header">
      <RouterLink :to="homePath" class="not-found-brand">
        <BrandMark :size="28" />
        <span>{{ BRAND.name }}</span>
      </RouterLink>
      <div class="not-found-controls">
        <LocaleSwitcher />
        <ThemeToggle :label="navCopy.toggleTheme" />
      </div>
    </header>

    <main class="not-found-main">
      <div class="not-found-constellation" aria-hidden="true">
        <svg viewBox="0 0 420 420" fill="none">
          <circle cx="210" cy="210" r="68" stroke="#2a4a80" stroke-opacity="0.45" stroke-dasharray="3 5" />
          <circle cx="210" cy="210" r="132" stroke="#2a4a80" stroke-opacity="0.32" stroke-dasharray="2 6" />
          <circle cx="210" cy="210" r="196" stroke="#2a4a80" stroke-opacity="0.2" />
          <line x1="210" y1="210" x2="296" y2="124" stroke="#8fa8c9" stroke-opacity="0.35" />
          <line x1="210" y1="210" x2="114" y2="148" stroke="#8fa8c9" stroke-opacity="0.3" stroke-dasharray="5 4" />
          <line x1="210" y1="210" x2="278" y2="306" stroke="#8fa8c9" stroke-opacity="0.25" stroke-dasharray="2 5" />
          <circle cx="296" cy="124" r="5" fill="#e0a040" />
          <circle cx="114" cy="148" r="4" fill="#6cb6ff" />
          <circle cx="278" cy="306" r="4" fill="#ff6b6b" />
          <circle cx="210" cy="210" r="22" fill="#12264a" stroke="#4a6fa8" stroke-width="2" />
          <circle cx="210" cy="210" r="7" fill="#e0a040" />
        </svg>
      </div>

      <section class="not-found-card am-fade-up">
        <div class="not-found-eyebrow">
          <span class="not-found-eyebrow__line" aria-hidden="true" />
          <span>{{ copy.notFoundCode }} · {{ copy.notFoundEyebrow }}</span>
        </div>
        <h1 class="not-found-title">{{ copy.notFoundTitle }}</h1>
        <p class="not-found-desc">{{ copy.notFoundDescription }}</p>
        <p class="not-found-path">
          <bdi dir="ltr">{{ route.fullPath }}</bdi>
        </p>

        <div class="not-found-actions">
          <RouterLink :to="homePath" class="nf-btn nf-btn--amber" data-testid="not-found-home">
            <ArrowLeft class="cta-arrow" :size="16" aria-hidden="true" />
            <span>{{ copy.backToHome }}</span>
          </RouterLink>
          <RouterLink v-if="signedIn" :to="workspacePath" class="nf-btn nf-btn--ghost" data-testid="not-found-workspace">
            <LayoutDashboard :size="16" aria-hidden="true" />
            <span>{{ copy.goToWorkspace }}</span>
          </RouterLink>
          <RouterLink v-else :to="viewerPath" class="nf-btn nf-btn--ghost" data-testid="not-found-viewer">
            <Compass :size="16" aria-hidden="true" />
            <span>{{ copy.tryViewer }}</span>
          </RouterLink>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.not-found-page {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr;
  min-block-size: 100dvh;
  inline-size: 100%;
  background: var(--surface-navy-glow), var(--gray-0, #0b0d10);
  color: var(--gray-10, #e6e8eb);
  overflow: hidden;
}

.not-found-header {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 20px clamp(20px, 5vw, 72px);
}

.not-found-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--gray-10, #e6e8eb);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.015em;
  text-decoration: none;
}

.not-found-controls {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.not-found-main {
  position: relative;
  display: grid;
  place-items: center;
  padding: clamp(24px, 5vw, 64px) clamp(20px, 5vw, 72px);
}

.not-found-constellation {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  pointer-events: none;
  opacity: 0.55;
}

.not-found-constellation svg {
  inline-size: min(560px, 90vw);
  block-size: auto;
}

.not-found-card {
  position: relative;
  z-index: 1;
  display: grid;
  justify-items: center;
  gap: 16px;
  inline-size: min(100%, 580px);
  padding: clamp(28px, 4.5vw, 48px);
  border-radius: var(--r-xl, 16px);
  border: 1px solid var(--surface-glass-border);
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass);
  backdrop-filter: blur(12px);
  text-align: center;
}

.not-found-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--color-brand-amber-ui, #e0a040);
  font: 500 12px/1 var(--font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.not-found-eyebrow__line {
  inline-size: 22px;
  block-size: 1px;
  background: var(--color-brand-amber-ui, #e0a040);
}

.not-found-title {
  margin: 0;
  color: var(--gray-10, #e6e8eb);
  font-size: clamp(28px, 4vw, 40px);
  font-weight: 600;
  line-height: 1.08;
  letter-spacing: -0.03em;
}

.not-found-desc {
  max-inline-size: 46ch;
  margin: 0;
  color: var(--gray-8, #9ba1a9);
  font-size: 15px;
  line-height: 1.6;
}

.not-found-path {
  margin: 0;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--gray-4, #2a2f36);
  background: rgb(255 255 255 / 0.03);
  color: var(--gray-8, #9ba1a9);
  font: 500 12px/1.4 var(--font-mono, monospace);
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.not-found-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-block-start: 8px;
}

.nf-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  block-size: 42px;
  padding: 0 20px;
  border-radius: var(--r-md, 8px);
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  transition: transform 160ms var(--ease-out-expo, ease), background 160ms ease, border-color 160ms ease;
}

.nf-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.nf-btn--amber {
  background: var(--color-brand-amber-ui, #e0a040);
  color: #1a1203;
  box-shadow: 0 10px 28px rgb(224 160 64 / 0.22), inset 0 1px 0 rgb(255 248 236 / 0.35);
}

.nf-btn--amber:hover {
  transform: translateY(-1px);
  background: #eab25c;
}

.nf-btn--ghost {
  border-color: var(--gray-5, #3a4049);
  background: rgb(255 255 255 / 0.02);
  color: var(--gray-10, #e6e8eb);
}

.nf-btn--ghost:hover {
  transform: translateY(-1px);
  border-color: var(--gray-7, #7d838c);
  background: rgb(255 255 255 / 0.05);
}

[data-theme='light'] .not-found-path {
  background: rgb(15 23 42 / 0.04);
}
[data-theme='light'] .not-found-constellation {
  opacity: 0.28;
}

@media (prefers-reduced-motion: reduce) {
  .nf-btn {
    transition: none;
  }
  .nf-btn:hover {
    transform: none;
  }
}
</style>
