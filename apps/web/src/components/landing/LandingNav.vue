<script setup lang="ts">
import { BRAND } from '../../../../../packages/brand/src/brand'
import { useLandingLinks } from '../../composables/useLandingLinks'
import { useLandingCopy } from '../../composables/useLandingCopy'
import { navigationMessages } from '../../services/navigation-messages'
import { landingNavMessages } from '../../services/landing-nav-messages'
import { hostedAppEnabled } from '../../hosted-app'
import { LANDING_LINKS } from '../../landing-links'
import { pricingMessages } from '../../services/pricing-messages'
import { useRoute } from 'vue-router'
import { computed } from 'vue'
import { isSupportedWebLocale, localizedPath } from '../../services/locale'
import BrandMark from '../brand/BrandMark.vue'
import LocaleSwitcher from '../layout/LocaleSwitcher.vue'
import ThemeToggle from '../layout/ThemeToggle.vue'
import LandingCta from './LandingCta.vue'

const copy = useLandingCopy()
const actionMessages = computed(() => {
  const raw = route.params.locale
  return landingNavMessages(typeof raw === 'string' && isSupportedWebLocale(raw) ? raw : links.locale.value)
})
const account = computed(() => {
  if (!hostedAppEnabled) return null
  return links.signedIn.value
    ? { to: localizedPath(links.locale.value, LANDING_LINKS.projectsPath), label: actionMessages.value.dashboard, testid: 'nav-dashboard' }
    : { to: localizedPath(links.locale.value, '/auth/login'), label: actionMessages.value.logIn, testid: 'nav-login' }
})

const links = useLandingLinks()
const pricingLabel = computed(() => pricingMessages(links.locale.value).pricingNavLink)
const route = useRoute()
const navMessages = computed(() => {
  const raw = route.params.locale
  return navigationMessages(typeof raw === 'string' && isSupportedWebLocale(raw) ? raw : 'en')
})
</script>

<template>
  <header class="landing-nav">
    <RouterLink :to="links.home.value" class="landing-nav__brand" :aria-label="copy.homeLabel">
      <BrandMark :size="28" />
      <span class="landing-nav__name">{{ BRAND.name }}</span>
    </RouterLink>
    <nav class="landing-nav__links" :aria-label="copy.nav.label">
      <a class="landing-nav__product" :href="links.section('#product')">{{ copy.nav.product }}</a>
      <a class="landing-nav__how" :href="links.section('#how')">{{ copy.nav.how }}</a>
      <RouterLink :to="links.pricing.value" data-testid="nav-pricing">{{ pricingLabel }}</RouterLink>
      <a class="landing-nav__docs" :href="links.docs" rel="noopener noreferrer">{{ copy.nav.docs }}</a>
    </nav>
    <div class="landing-nav__spacer" />
    <div class="landing-nav__actions">
      <LocaleSwitcher class="landing-nav__locale" />
      <ThemeToggle :label="navMessages.toggleTheme" />
      <LandingCta class="landing-nav__scan" data-testid="nav-try-scan" :to="links.localScan.value" variant="ghost" size="sm">{{ actionMessages.tryScan }}</LandingCta>
      <LandingCta v-if="account" :data-testid="account.testid" :to="account.to" variant="neutral" size="sm">{{ account.label }}</LandingCta>
    </div>
  </header>
</template>

<style scoped>
.landing-nav {
  position: sticky;
  top: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  gap: 28px;
  block-size: var(--landing-nav-h);
  padding-inline: var(--landing-pad);
  background: color-mix(in srgb, var(--gray-0) 82%, transparent);
  backdrop-filter: blur(10px);
  border-block-end: 1px solid var(--gray-4);
}
.landing-nav__brand {
  display: inline-flex;
  align-items: center;
  gap: var(--space-3);
  flex: none;
  border-radius: var(--r-sm);
  color: var(--gray-10);
  text-decoration: none;
  font-size: 18px;
  font-weight: var(--font-weight-semibold);
  letter-spacing: -0.02em;
}
.landing-nav__links {
  display: flex;
  gap: var(--space-1);
  margin-inline-start: var(--space-3);
}
.landing-nav__links a {
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--r-sm);
  color: var(--gray-8);
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium);
  text-decoration: none;
}
.landing-nav__links a.router-link-active {
  color: var(--gray-10);
}
.landing-nav__links a:hover {
  color: var(--gray-10);
  background: var(--gray-3);
}
.landing-nav__locale :deep(select) {
  inline-size: 7.5rem;
  min-block-size: var(--header-control-h);
  padding-block: var(--space-1);
  font-size: var(--text-13);
}
.landing-nav__spacer {
  flex: 1;
}
.landing-nav__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* Four links + two actions. French and Portuguese are the longest; tests/e2e/pricing.spec.ts checks 960px to
   1920px in en, fr, pt and ur. Below 1200px the links move out (they are also in the hero and footer). */
@media (max-width: 1199px) {
  .landing-nav__links {
    display: none;
  }
}
@media (max-width: 560px) {
  .landing-nav__scan {
    display: none;
  }
}
@media (max-width: 480px) {
  .landing-nav { gap: var(--space-2); }
  .landing-nav__actions { gap: var(--space-1); }
  .landing-nav__locale :deep(select) { inline-size: 5.75rem; }
}
@media (max-width: 400px) {
  .landing-nav__name {
    display: none;
  }
}
</style>
