<script setup lang="ts">
import { computed, ref, watch, type Component } from 'vue'
import {
  BadgeCheck,
  Crown,
  FilePlus2,
  FileX2,
  FolderMinus,
  FolderCog,
  FolderSync,
  FolderPlus,

  Lock,
  ScrollText,
  MailPlus,
  MailX,
  UserCheck,
  UserMinus,
  FileX,
  Webhook,
  KeyRound,
  RefreshCw,
  Settings2,
  Trash2
} from '@lucide/vue'
import Skeleton from '../ui/Skeleton.vue'
import { classifyActivityError } from '../../services/activity-errors'
import { workspaceBillingPath } from '../../services/dashboard-routes'
import { dashboardMessages } from '../../services/dashboard-messages'
import type { WebLocale } from '../../services/locale'
import {
  auditActionFilterLabel,
  auditNameLookup,
  formatAuditRelativeTime,
  formatAuditSentence
} from '../../services/workspace-audit'
import {
  listProjects,
  listWorkspaceAudit,
  listWorkspaceMembers,
  WORKSPACE_AUDIT_ACTIONS,
  type Project,
  type Workspace,
  type WorkspaceAuditAction,
  type WorkspaceAuditEvent,
  type WorkspaceMember
} from '../../services/workspaces'

const props = defineProps<{
  locale: WebLocale
  workspaceId: string
  workspaceName: string
  currentRole: Workspace['role']
}>()

const messages = computed(() => dashboardMessages(props.locale))
const loading = ref(false)
const loadingMore = ref(false)
const forbidden = ref(false)
/** Plan 403 (PLAN_REQUIRED / PLAN_UPGRADE_REQUIRED): show an upgrade path, never the role message. */
const planRequired = ref(false)
const error = ref('')
const events = ref<WorkspaceAuditEvent[]>([])
const nextCursor = ref<string | null>(null)
const members = ref<WorkspaceMember[]>([])
const projects = ref<Project[]>([])
const actionFilter = ref<'' | WorkspaceAuditAction>('')
const projectFilter = ref('')
const now = ref(new Date())

const canView = computed(() => props.currentRole === 'owner' || props.currentRole === 'admin')
const names = computed(() => auditNameLookup(members.value, projects.value))

const actionOptions = computed(() =>
  WORKSPACE_AUDIT_ACTIONS.map(action => ({
    value: action,
    label: auditActionFilterLabel(action, messages.value)
  }))
)

type ActivityTone = 'danger' | 'success' | 'info' | 'warning' | 'brand'

type ActivityRow = {
  event: WorkspaceAuditEvent
  sentence: string
  relative: string
  exact: string
  timeLabel: string
  icon: Component
  tone: ActivityTone
  category: string
  scanId: string | null
}

type ActivityItem =
  | { kind: 'day'; key: string; label: string }
  | { kind: 'row'; key: string; row: ActivityRow }

const actionTones: Record<WorkspaceAuditAction, ActivityTone> = {
  'member.invited': 'info',
  'invite.revoked': 'warning',
  'invite.accepted': 'success',
  'member.role_changed': 'brand',
  'member.removed': 'danger',
  'ownership.transferred': 'brand',
  'project.access_changed': 'warning',
  'project.created': 'success',
  'project.deleted': 'danger',
  'scan.created': 'success',
  'scan.deleted': 'danger',
  'rules.updated': 'brand',
  'rules.cleared': 'warning',
  'webhook.created': 'success',
  'webhook.updated': 'brand',
  'webhook.deleted': 'danger',
  'webhook.secret_rotated': 'warning',
  'project.rules.updated': 'brand',
  'project.rules.cleared': 'warning',
  'api_token.rotated': 'brand'
}

function auditScanId(event: WorkspaceAuditEvent): string | null {
  if (event.action !== 'scan.created' && event.action !== 'scan.deleted') return null
  const fromDetails = event.details?.scan_id
  const id = typeof fromDetails === 'string' && fromDetails.trim() ? fromDetails.trim() : event.target_id
  return id ? id.slice(0, 8) : null
}

function localDayKey(date: Date): string {
  return date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate()
}

/** Localised day heading: "today" / "yesterday" via Intl, otherwise a locale-formatted date. */
function dayGroupLabel(date: Date, locale: WebLocale, reference: Date): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const delta = Math.round((startOf(reference) - startOf(date)) / 86_400_000)
  if (delta === 0 || delta === 1) {
    const label = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-delta, 'day')
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
  }
  const sameYear = date.getFullYear() === reference.getFullYear()
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' })
  }).format(date)
}

const actionIcons: Record<WorkspaceAuditAction, Component> = {
  'member.invited': MailPlus,
  'invite.revoked': MailX,
  'invite.accepted': UserCheck,
  'member.role_changed': BadgeCheck,
  'member.removed': UserMinus,
  'ownership.transferred': Crown,
  'project.access_changed': Lock,
  'project.created': FolderPlus,
  'project.deleted': FolderMinus,
  'scan.created': FilePlus2,
  'scan.deleted': FileX2,
  'rules.updated': ScrollText,
  'rules.cleared': FileX,
  'webhook.created': Webhook,
  'webhook.updated': Settings2,
  'webhook.deleted': Trash2,
  'webhook.secret_rotated': KeyRound,
  'project.rules.updated': FolderCog,
  'project.rules.cleared': FolderSync,
  'api_token.rotated': RefreshCw
}

const rows = computed<ActivityRow[]>(() =>
  events.value.map(event => {
    const time = formatAuditRelativeTime(event.created_at, messages.value, props.locale, now.value)
    const action = event.action as WorkspaceAuditAction
    return {
      event,
      sentence: formatAuditSentence(event, messages.value, names.value),
      relative: time.relative,
      exact: time.exact,
      timeLabel: time.label,
      icon: actionIcons[action] ?? BadgeCheck,
      tone: actionTones[action] ?? 'brand',
      category: auditActionFilterLabel(event.action, messages.value),
      scanId: auditScanId(event)
    }
  })
)

/** Rows with a day heading inserted before the first event of each local calendar day. */
const timeline = computed<ActivityItem[]>(() => {
  const items: ActivityItem[] = []
  let lastKey = ''
  for (const row of rows.value) {
    const date = new Date(row.event.created_at)
    const key = Number.isNaN(date.getTime()) ? 'unknown' : localDayKey(date)
    if (key !== lastKey) {
      lastKey = key
      items.push({
        kind: 'day',
        key: 'day-' + key,
        label: Number.isNaN(date.getTime()) ? '' : dayGroupLabel(date, props.locale, now.value)
      })
    }
    items.push({ kind: 'row', key: row.event.id, row })
  }
  return items
})

function friendlyError(cause: unknown) {
  const kind = classifyActivityError(cause, props.currentRole)
  if (kind === 'forbidden') {
    forbidden.value = true
    return messages.value.activityForbidden
  }
  if (kind === 'plan') {
    planRequired.value = true
    return messages.value.activityPlanRequired
  }
  return messages.value.activityLoadError
}
const billingLink = computed(() => workspaceBillingPath(props.locale, props.workspaceId))

async function loadPage(reset: boolean) {
  if (!props.workspaceId) return
  if (!canView.value) {
    events.value = []
    nextCursor.value = null
    forbidden.value = true
    error.value = ''
    loading.value = false
    loadingMore.value = false
    return
  }

  forbidden.value = false
  planRequired.value = false
  error.value = ''
  if (reset) {
    loading.value = true
    events.value = []
    nextCursor.value = null
  } else {
    loadingMore.value = true
  }

  try {
    const [page, memberList, projectList] = await Promise.all([
      listWorkspaceAudit(props.workspaceId, {
        limit: 50,
        cursor: reset ? undefined : nextCursor.value ?? undefined,
        action: actionFilter.value || undefined,
        project: projectFilter.value || undefined
      }),
      reset || members.value.length === 0
        ? listWorkspaceMembers(props.workspaceId).catch(() => members.value)
        : Promise.resolve(members.value),
      reset || projects.value.length === 0
        ? listProjects(props.workspaceId).catch(() => projects.value)
        : Promise.resolve(projects.value)
    ])
    members.value = memberList
    projects.value = projectList
    now.value = new Date()
    if (reset) {
      events.value = page.events
    } else {
      const seen = new Set(events.value.map(event => event.id))
      events.value = [...events.value, ...page.events.filter(event => !seen.has(event.id))]
    }
    nextCursor.value = page.next_cursor
  } catch (cause) {
    error.value = friendlyError(cause)
    if (reset) events.value = []
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

function onActionFilter(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  actionFilter.value = (WORKSPACE_AUDIT_ACTIONS as readonly string[]).includes(value)
    ? (value as WorkspaceAuditAction)
    : ''
}

function onProjectFilter(event: Event) {
  projectFilter.value = (event.target as HTMLSelectElement).value
}

watch(
  () => [props.workspaceId, props.currentRole, actionFilter.value, projectFilter.value] as const,
  () => {
    void loadPage(true)
  },
  { immediate: true }
)
</script>

<template>
  <section class="activity-page" data-testid="activity-page">
    <header class="activity-header">
      <div class="activity-intro">
        <p class="eyebrow">{{ workspaceName }}</p>
        <p class="activity-copy">{{ messages.activityDescription }}</p>
      </div>

      <div
        v-if="canView && !forbidden"
        class="activity-filters"
        data-testid="activity-filters"
      >
        <label class="filter-field">
          <span>{{ messages.activityFilterAction }}</span>
          <span class="dash-select-wrap">
            <select class="dash-select"
              data-testid="activity-action-filter"
              :value="actionFilter"
              :disabled="loading || loadingMore"
              @change="onActionFilter"
            >
              <option value="">{{ messages.activityFilterAllActions }}</option>
              <option v-for="option in actionOptions" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </span>
        </label>
        <label class="filter-field">
          <span>{{ messages.activityFilterProject }}</span>
          <span class="dash-select-wrap">
            <select class="dash-select"
              data-testid="activity-project-filter"
              :value="projectFilter"
              :disabled="loading || loadingMore"
              @change="onProjectFilter"
            >
              <option value="">{{ messages.activityFilterAllProjects }}</option>
              <option v-for="project in projects" :key="project.id" :value="project.id">
                {{ project.name }}
              </option>
            </select>
          </span>
        </label>
      </div>
    </header>

    <div
      v-if="forbidden"
      class="state-card"
      role="status"
      data-testid="activity-forbidden"
    >
      <p>{{ messages.activityForbidden }}</p>
    </div>
    <div v-else-if="planRequired" class="state-card" role="status" data-testid="activity-plan-required">
      <p>{{ messages.activityPlanRequired }}</p>
      <RouterLink class="primary-button" :to="billingLink" data-testid="activity-plan-link">{{ messages.activityPlanLink }}</RouterLink>
    </div>
    <div v-else-if="error" class="state-card error-state" role="alert" data-testid="activity-error">
      <p>{{ error }}</p>
      <button class="primary-button" type="button" @click="loadPage(true)">{{ messages.retry }}</button>
    </div>
    <div
      v-else-if="loading"
      class="state-card"
      role="status"
      data-testid="activity-loading"
      aria-busy="true"
    >
      <p class="activity-loading__label"><span class="activity-spinner" aria-hidden="true" />{{ messages.activityLoading }}</p>
      <Skeleton :rows="4" :label="messages.activityLoading" />
    </div>
    <section v-else class="activity-card" :aria-label="messages.activityNav">
      <p
        v-if="rows.length === 0"
        class="activity-card__empty"
        data-testid="activity-empty"
      >
        {{ actionFilter || projectFilter ? messages.activityEmptyFiltered : messages.activityEmpty }}
      </p>
      <ol v-else class="activity-list" data-testid="activity-list">
        <template v-for="item in timeline" :key="item.key">
          <li
            v-if="item.kind === 'day'"
            class="activity-day"
            data-testid="activity-day-group"
          >
            <h2 class="activity-day__label">{{ item.label }}</h2>
          </li>
          <li
            v-else
            class="activity-row"
            :data-action="item.row.event.action"
            data-testid="activity-row"
          >
            <span class="activity-icon" :class="'activity-icon--' + item.row.tone" aria-hidden="true">
              <component :is="item.row.icon" :size="16" />
            </span>
            <div class="activity-body">
              <p class="activity-sentence">{{ item.row.sentence }}</p>
              <p class="activity-meta">
                <span class="activity-badge" :class="'activity-badge--' + item.row.tone" data-testid="activity-category">
                  {{ item.row.category }}
                </span>
                <span
                  v-if="item.row.scanId"
                  class="activity-scan-id"
                  data-testid="activity-scan-id"
                ><bdi dir="ltr">{{ item.row.scanId }}</bdi></span>
              </p>
            </div>
            <time
              class="activity-time"
              :datetime="item.row.event.created_at"
              :title="item.row.exact"
              :aria-label="item.row.timeLabel"
              data-testid="activity-time"
            >
              {{ item.row.relative }}
            </time>
          </li>
        </template>
      </ol>
      <div v-if="nextCursor" class="activity-footer">
        <button
          class="primary-button"
          type="button"
          data-testid="activity-load-more"
          :disabled="loadingMore"
          @click="loadPage(false)"
        >
          {{ messages.activityLoadMore }}
        </button>
      </div>
    </section>
  </section>
</template>

<style scoped>
.activity-loading__label { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-3); }
.activity-spinner {
  inline-size: 14px; block-size: 14px; flex: none; border-radius: 50%;
  border: 2px solid color-mix(in srgb, currentColor 25%, transparent); border-block-start-color: currentColor;
  animation: activity-spin 0.8s linear infinite;
}
@keyframes activity-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .activity-spinner { animation: none; } }

.activity-page {
  display: grid;
  gap: var(--space-4);
  align-content: start;
}

.activity-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--space-4);
}

.activity-intro {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.activity-intro > p,
.activity-sentence,
.activity-meta,
.state-card p {
  margin: 0;
}

.eyebrow {
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  color: var(--color-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.activity-copy {
  color: var(--color-text-secondary);
  max-inline-size: 42rem;
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
}

.activity-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3);
}

.filter-field {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  min-inline-size: 12rem;
}

.filter-field span {
  font-size: var(--text-13);
  line-height: var(--text-14-lh);
  color: var(--color-text-secondary);
}

.filter-field select {
  min-inline-size: 12rem;
  width: auto;
  min-block-size: 2.5rem;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--r-md);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font: inherit;
}

.filter-field select:focus-visible {
  outline: none;
  border-color: var(--color-brand-amber-ui);
  box-shadow: var(--focus-ring);
}

.activity-filters {
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  background: var(--color-surface);
}

.activity-card,
.state-card {
  min-width: 0;
  border: 1px solid var(--surface-glass-border, var(--color-border));
  border-radius: 14px;
  background: var(--surface-glass);
  box-shadow: var(--shadow-glass-sm);
  overflow: hidden;
}

.activity-card__empty,
.state-card {
  padding: var(--space-4);
  color: var(--color-text-secondary);
}

.state-card p {
  margin: 0 0 var(--space-3);
  color: var(--color-text-secondary);
}

.state-card p:last-child {
  margin-bottom: 0;
}

.error-state {
  border-color: color-mix(in srgb, var(--color-danger) var(--alpha-40), var(--color-border));
}

.activity-list {
  display: grid;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.activity-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-block-end: 1px solid var(--color-border);
  transition: background-color 150ms ease;
}

.activity-row:hover {
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 5%, transparent);
}

.activity-row:last-child {
  border-block-end: 0;
}

.activity-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 2rem;
  height: 2rem;
  border-radius: var(--r-full);
  border: 1px solid var(--color-border);
  background: var(--surface-brand-soft);
  color: var(--color-brand-amber-ui);
}

.activity-day {
  display: flex;
  align-items: center;
  padding: var(--space-2) var(--space-4);
  border-block-end: 1px solid var(--color-border);
  background: var(--color-surface-raised);
}

.activity-day__label {
  margin: 0;
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  font-weight: var(--font-weight-semibold);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-text-secondary);
}

.activity-row {
  align-items: center;
}

.activity-icon--danger { color: var(--color-danger); border-color: color-mix(in srgb, var(--color-danger) 35%, transparent); background: color-mix(in srgb, var(--color-danger) 12%, transparent); }
.activity-icon--success { color: var(--color-success); border-color: color-mix(in srgb, var(--color-success) 35%, transparent); background: color-mix(in srgb, var(--color-success) 12%, transparent); }
.activity-icon--info { color: var(--color-info); border-color: color-mix(in srgb, var(--color-info) 35%, transparent); background: color-mix(in srgb, var(--color-info) 12%, transparent); }
.activity-icon--warning { color: var(--color-text-primary); border-color: var(--color-border-strong); background: var(--color-surface-raised); }
.activity-icon--brand { color: var(--color-brand-amber-ui); border-color: var(--border-brand); background: var(--surface-brand-soft); }

.activity-badge {
  display: inline-flex;
  align-items: center;
  padding: 0 var(--space-2);
  min-block-size: 1.25rem;
  border-radius: var(--r-full);
  border: 1px solid var(--color-border);
  background: var(--color-surface-raised);
  color: var(--color-text-secondary);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  white-space: nowrap;
}

.activity-badge--danger { color: var(--color-danger); border-color: color-mix(in srgb, var(--color-danger) 35%, transparent); }
.activity-badge--success { color: var(--color-success); border-color: color-mix(in srgb, var(--color-success) 35%, transparent); }
.activity-badge--info { color: var(--color-info); border-color: color-mix(in srgb, var(--color-info) 35%, transparent); }
.activity-badge--brand { color: var(--color-brand-amber-ui); border-color: var(--border-brand); }

.activity-scan-id {
  display: inline-flex;
  align-items: center;
  padding: 0 var(--space-2);
  min-block-size: 1.25rem;
  border-radius: var(--r-sm);
  border: 1px solid var(--color-border);
  background: var(--color-canvas);
  color: var(--color-text-primary);
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
}

.activity-time {
  flex: 0 0 auto;
  margin-inline-start: auto;
  align-self: center;
  color: var(--color-text-secondary);
  font-size: var(--text-13);
  line-height: var(--text-14-lh);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.activity-body {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.activity-sentence {
  color: var(--color-text-primary);
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  font-weight: var(--font-weight-medium);
}

.activity-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  color: var(--color-text-secondary);
  font-size: var(--text-13);
  line-height: var(--text-14-lh);
}

.activity-footer {
  display: flex;
  justify-content: flex-start;
  padding: var(--space-3) var(--space-4);
  border-block-start: 1px solid var(--color-border);
}

.primary-button {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  min-block-size: 2.5rem;
  padding-inline: var(--space-4);
  border: 1px solid transparent;
  border-radius: var(--r-sm);
  background: var(--color-brand-amber-ui);
  color: var(--color-on-brand-amber);
  font-size: var(--text-14);
  line-height: var(--text-14-lh);
  font-weight: var(--font-weight-medium);
  white-space: nowrap;
  cursor: pointer;
}

.primary-button:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-brand-amber-ui) 88%, var(--color-text-primary));
}

.primary-button:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.primary-button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 720px) {
  .activity-header {
    align-items: stretch;
    flex-direction: column;
    gap: var(--space-2);
  }

  .activity-intro {
    gap: var(--space-1);
  }

  .activity-filters,
  .filter-field,
  .filter-field select {
    width: 100%;
    min-inline-size: 0;
  }

  .activity-filters {
    gap: var(--space-2);
  }

  .activity-page {
    gap: var(--space-2);
  }

  .activity-row {
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }

  .activity-footer {
    padding: var(--space-2) var(--space-3);
  }
}
</style>
