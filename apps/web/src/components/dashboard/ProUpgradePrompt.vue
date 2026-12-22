<script setup lang="ts">
/**
 * ProUpgradePrompt - a calm inline teaser for a feature that comes with Pro.
 * One badge, one sentence of value, one link to the pricing page. No modal, nothing blocks the page.
 */
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowRight } from '@lucide/vue'
import { localizedPath, type WebLocale } from '../../services/locale'
import { workspaceBillingPath } from '../../services/dashboard-routes'
import { pricingMessages } from '../../services/pricing-messages'
import ProBadge from '../ui/ProBadge.vue'

const props = withDefaults(
  defineProps<{
    locale: WebLocale
    title: string
    body: string
    /** Smaller padding, for menus and tight cards. */
    compact?: boolean
    headingLevel?: 'h3' | 'h4' | 'p'
    /** Overrides the default "See plans" link text. */
    ctaLabel?: string
    /** Keeps the workspace on the pricing link (?workspace=<id>). */
    workspaceId?: string | null
  }>(),
  { compact: false, headingLevel: 'h4' }
)

const copy = computed(() => pricingMessages(props.locale))
const pricingHref = computed(() => {
  const id = props.workspaceId?.trim()
  // Signed-in workspace users stay in the dashboard; the public pricing page is only for logged-out visitors.
  return id ? workspaceBillingPath(props.locale, id) : localizedPath(props.locale, '/pricing')
})
</script>

<template>
  <div class="pro-prompt" :class="{ 'pro-prompt--compact': compact }" data-testid="pro-upgrade-prompt">
    <div class="pro-prompt__head">
      <ProBadge :label="copy.gateProFeature" />
      <component :is="headingLevel" class="pro-prompt__title">{{ title }}</component>
    </div>
    <p class="pro-prompt__body">{{ body }}</p>
    <RouterLink class="pro-prompt__link" :to="pricingHref" data-testid="pro-upgrade-link">
      <span>{{ ctaLabel || copy.gateSeePlans }}</span>
      <ArrowRight class="pro-prompt__arrow" :size="14" aria-hidden="true" />
    </RouterLink>
  </div>
</template>

<style scoped>
.pro-prompt {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px dashed color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 50%, var(--color-border));
  border-radius: var(--r-md, 10px);
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a017) 6%, transparent);
  min-inline-size: 0;
}
.pro-prompt--compact {
  gap: var(--space-1);
  padding: var(--space-3);
}
.pro-prompt__head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-inline-size: 0;
}
.pro-prompt__title {
  margin: 0;
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  font-weight: var(--font-weight-semibold, 600);
  color: var(--color-text-primary);
  overflow-wrap: anywhere;
}
.pro-prompt__body {
  margin: 0;
  font-size: var(--text-13);
  line-height: var(--text-13-lh);
  color: var(--color-text-secondary);
  overflow-wrap: anywhere;
}
.pro-prompt__link {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  justify-self: start;
  border-radius: var(--r-sm, 6px);
  color: var(--color-link, var(--color-text-primary));
  font-size: var(--text-13);
  font-weight: var(--font-weight-medium);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.pro-prompt__link:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}
html[dir='rtl'] .pro-prompt__arrow {
  transform: scaleX(-1);
}
</style>
