<script setup lang="ts">
/**
 * Plan & billing page (/:locale/w/:workspace/billing): its own heading and the workspace billing panel,
 * kept apart from Settings. Stripe checkout returns (?checkout=success|canceled) are handled by the panel.
 */
import { computed } from 'vue'
import WorkspaceBillingPanel from '../../components/dashboard/WorkspaceBillingPanel.vue'
import WorkspaceUsagePanel from '../../components/dashboard/WorkspaceUsagePanel.vue'
import { dashboardMessages } from '../../services/dashboard-messages'
import type { WebLocale } from '../../services/locale'
import type { Workspace } from '../../services/workspaces'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  workspaceName: string
  role: Workspace['role']
}>()

const messages = computed(() => dashboardMessages(props.locale))
</script>

<template>
  <section class="billing-section" data-testid="workspace-billing-view">
    <p class="eyebrow">{{ workspaceName }}</p>
    <p>{{ messages.billingDescription }}</p>
    <WorkspaceUsagePanel :locale="locale" :workspace-id="workspaceId" />
    <WorkspaceBillingPanel :locale="locale" :workspace-id="workspaceId" :role="role" />
  </section>
</template>

<style scoped>
.billing-section {
  display: grid;
  gap: 16px;
}
.billing-section .eyebrow {
  color: var(--color-brand-amber-ui, #e0a040);
  font: 500 11.5px/1.3 var(--font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.billing-section > p {
  margin: 0;
}
</style>
