<script setup lang="ts">
import { ENTITLEMENTS_KEY, entitlementsFor, planFromWorkspace } from '../../services/entitlements'
import { computed, onBeforeUnmount, onMounted, provide, ref, watch, type Component } from 'vue'
import { ClipboardList, CreditCard, FolderKanban, FolderOpen, ScanSearch, Settings, Sparkles, Users } from '@lucide/vue'
import { PLAN_NAMES } from '../../config/pricing'
import { checkoutReturnFrom } from '../../services/billing'
import { useRoute, useRouter } from 'vue-router'
import AppShell from '../../components/ui/AppShell.vue'
import LocaleSwitcher from '../../components/layout/LocaleSwitcher.vue'
import { getCurrentSession, logoutUser } from '../../services/auth'
import ThemeToggle from '../../components/layout/ThemeToggle.vue'
import { dashboardMessages } from '../../services/dashboard-messages'
import { scanReportMessages } from '../../services/scan-report-messages'
import { compareScansMessages } from '../../services/compare-scans-messages'
import { reportTabBreadcrumbLabel } from '../../services/report-tab-label'
import { shortScanId } from '../../services/scan-report-format'
import { navigationMessages } from '../../services/navigation-messages'
import { isSupportedWebLocale, readLocalePreference, resolvePreferredWebLocale } from '../../services/locale'
import {
  getProject,
  listWorkspaces,
  type Workspace
} from '../../services/workspaces'
import {
  openProjectPath,
  projectGraphPath,
  rememberLastWorkspaceId,
  scanReportPath,
  workspaceActivityPath,
  workspaceMembersPath,
  workspaceRootPath,
  workspaceScansPath,
  workspaceSettingsPath, workspaceBillingPath
} from '../../services/dashboard-routes'

interface SidebarNavItem {
  id: string
  label: string
  to: string
  active: boolean
  icon?: Component
  group?: string
}

interface BreadcrumbItem {
  label: string
  to?: string
}

const route = useRoute()
const router = useRouter()
const session = getCurrentSession()
const workspaces = ref<Workspace[]>([])
const loading = ref(true)
const loadError = ref('')

const locale = computed(() => {
  const routeLocale = route.params.locale
  if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})

const messages = computed(() => dashboardMessages(locale.value))
const reportMessages = computed(() => scanReportMessages(locale.value))
const navMessages = computed(() => navigationMessages(locale.value))

const workspaceParam = computed(() =>
  typeof route.params.workspace === 'string' ? route.params.workspace : ''
)

const projectId = computed(() =>
  typeof route.params.projectId === 'string' ? route.params.projectId : ''
)

const scanId = computed(() => (typeof route.params.scanId === 'string' ? route.params.scanId : ''))

const scanTab = computed(() => (typeof route.params.tab === 'string' ? route.params.tab : ''))

const selectedWorkspace = computed(
  () => workspaces.value.find(workspace => workspace.id === workspaceParam.value) ?? null
)

const projectName = ref('')
let projectNameRequest = 0

async function loadProjectName() {
  const request = ++projectNameRequest
  const workspaceId = workspaceParam.value
  const id = projectId.value
  if (!workspaceId || workspaceId === 'pending' || !id) {
    if (request === projectNameRequest) projectName.value = ''
    return
  }
  try {
    const project = await getProject(workspaceId, id)
    if (request === projectNameRequest) projectName.value = project.name
  } catch {
    if (request === projectNameRequest) projectName.value = ''
  }
}

// Free-tier gating: the live plan of the open workspace from GET /api/workspaces, Free when the API sends none.
const selectedPlan = computed(() => planFromWorkspace(selectedWorkspace.value))
provide(ENTITLEMENTS_KEY, computed(() => entitlementsFor(selectedPlan.value)))

const upgradeHref = computed(() =>
  selectedWorkspace.value && selectedPlan.value === 'free'
    ? workspaceBillingPath(locale.value, selectedWorkspace.value.id)
    : ''
)
/** Logo target for signed-in users: the active workspace dashboard, never public /pricing or /. */
const workspaceHomePath = computed(() =>
  workspaceParam.value && workspaceParam.value !== 'pending'
    ? '/' + locale.value + '/w/' + encodeURIComponent(workspaceParam.value)
    : undefined
)
provide('dashboardWorkspaceId', workspaceParam)
provide('dashboardProjectId', projectId)
provide('dashboardScanId', scanId)
provide('refreshDashboardWorkspaces', loadWorkspaces)

const navItems = computed<SidebarNavItem[]>(() => {
  if (!workspaceParam.value) return []
  const base = locale.value
  const ws = workspaceParam.value
  return [
    {
      id: 'projects',
      icon: FolderKanban,
      group: messages.value.navGroupWork,
      label: messages.value.projects,
      to: workspaceRootPath(base, ws),
      active: route.name === 'workspace-projects' || route.name === 'workspace-project' || route.name === 'project-graph' || route.name === 'project-access'
    },
    {
      id: 'open-project',
      icon: FolderOpen,
      group: messages.value.navGroupWork,
      label: messages.value.openProjectNav,
      to: openProjectPath(base, ws),
      active: route.name === 'open-project'
    },
    {
      id: 'scans',
      icon: ScanSearch,
      group: messages.value.navGroupWork,
      label: messages.value.scansNav,
      to: workspaceScansPath(base, ws),
      active:
        route.name === 'workspace-scans'
        || route.name === 'project-scans'
        || route.name === 'scan-report'
        || route.name === 'scan-compare'
    },
    {
      id: 'members',
      icon: Users,
      group: messages.value.navGroupManage,
      label: messages.value.membersNav,
      to: workspaceMembersPath(base, ws),
      active: route.name === 'workspace-members'
    },
    {
      id: 'activity',
      icon: ClipboardList,
      group: messages.value.navGroupManage,
      label: messages.value.activityNav,
      to: workspaceActivityPath(base, ws),
      active: route.name === 'workspace-activity'
    },
    {
      id: 'settings',
      icon: Settings,
      group: messages.value.navGroupManage,
      label: messages.value.settingsNav,
      to: workspaceSettingsPath(base, ws),
      active: route.name === 'workspace-settings'
    },
    {
      id: 'billing',
      icon: CreditCard,
      group: messages.value.navGroupManage,
      label: messages.value.planBillingNav,
      to: workspaceBillingPath(base, ws),
      active: route.name === 'workspace-billing'
    }
  ]
})

const sidebarWorkspaces = computed(() =>
  workspaces.value.map(workspace => ({
    id: workspace.id,
    name: workspace.name,
    to: workspaceRootPath(locale.value, workspace.id),
    meta: workspace.role === 'owner' ? messages.value.roleOwner : workspace.role === 'admin' ? messages.value.roleAdmin : messages.value.roleMember
  }))
)

const flushContent = computed(
  () => route.name === 'project-graph'
)

const fillContent = computed(
  () => route.name === 'project-graph' || (route.name === 'scan-report' && scanTab.value === 'graph')
)

const breadcrumbs = computed<BreadcrumbItem[]>(() => {
  const items: BreadcrumbItem[] = []
  if (selectedWorkspace.value) {
    items.push({
      label: selectedWorkspace.value.name,
      to: workspaceRootPath(locale.value, selectedWorkspace.value.id)
    })
  }
  if (projectId.value) {
    const project = projectId.value
    items.push({
      label: projectName.value || messages.value.projectBreadcrumb,
      to: projectGraphPath(locale.value, workspaceParam.value, project)
    })
  }
  if (scanId.value) {
    items.push({
      label: messages.value.scanBreadcrumb(shortScanId(scanId.value)),
      to: scanReportPath(locale.value, workspaceParam.value, projectId.value || 'default', scanId.value)
    })
  }
  if (route.name === 'project-graph' || scanTab.value === 'graph') {
    items.push({ label: messages.value.graphTabBreadcrumb })
  } else if (scanTab.value) {
    items.push({ label: reportTabBreadcrumbLabel(scanTab.value, reportMessages.value) })
  } else if (route.name === 'scan-compare') {
    items.push({ label: compareScansMessages(locale.value).compareTitle })
  } else if (route.name === 'open-project') {
    items.push({ label: messages.value.openProjectNav })
  } else if (route.name === 'workspace-settings') {
    items.push({ label: messages.value.settingsNav })
  } else if (route.name === 'workspace-billing') {
    items.push({ label: messages.value.planBillingNav })
  } else if (route.name === 'workspace-members') {
    items.push({ label: messages.value.membersNav })
  } else if (route.name === 'workspace-activity') {
    items.push({ label: messages.value.activityNav })
  } else if (route.name === 'project-access') {
    items.push({ label: messages.value.projectAccessNav })
  }
  return items
})

async function loadWorkspaces() {
  loading.value = true
  loadError.value = ''
  try {
    workspaces.value = await listWorkspaces()
    if (workspaceParam.value === 'pending' && workspaces.value[0]) {
      await router.replace({
        path: workspaceRootPath(locale.value, workspaces.value[0].id),
        query: route.query,
        hash: route.hash
      })
      return
    }
    if (
      workspaceParam.value &&
      workspaceParam.value !== 'pending' &&
      !workspaces.value.some(workspace => workspace.id === workspaceParam.value)
    ) {
      await router.replace(workspaceRootPath(locale.value, workspaces.value[0]?.id ?? 'pending'))
    }
    if (selectedWorkspace.value) rememberLastWorkspaceId(selectedWorkspace.value.id)
  } catch (cause) {
    loadError.value = cause instanceof Error ? cause.message : messages.value.loadWorkspaceError
  } finally {
    loading.value = false
  }
}

/** Re-reads workspaces without the loading state, so the open view stays mounted while the plan updates. */
async function refreshWorkspacesQuietly() {
  try {
    workspaces.value = await listWorkspaces()
  } catch {
    // Keep the last known list; the next refresh or a reload will pick up the plan.
  }
}

// Back from Stripe checkout (?checkout=success): refresh now and again shortly after, so a webhook
// that lands a moment late still unlocks Pro / Team features without a manual reload.
let checkoutTimers: number[] = []
watch(
  () => checkoutReturnFrom(route.query as Record<string, unknown>),
  state => {
    if (state !== 'success') return
    checkoutTimers.forEach(timer => window.clearTimeout(timer))
    checkoutTimers = [0, 3000, 8000].map(delay => window.setTimeout(() => void refreshWorkspacesQuietly(), delay))
  },
  { immediate: true }
)
onBeforeUnmount(() => checkoutTimers.forEach(timer => window.clearTimeout(timer)))

async function handleLogout() {
  await logoutUser()
  await router.push(`/${locale.value}/auth/login`)
}

watch(workspaceParam, workspaceId => {
  if (workspaceId && workspaceId !== 'pending') rememberLastWorkspaceId(workspaceId)
})

watch([workspaceParam, projectId], () => {
  void loadProjectName()
}, { immediate: true })

onMounted(loadWorkspaces)
</script>

<template>
  <AppShell
    :workspace-name="selectedWorkspace?.name ?? messages.loadingWorkspaces"
    :nav-items="navItems"
    :home-to="workspaceHomePath"
    :breadcrumbs="breadcrumbs"
    :app-navigation-label="messages.appShellNavigation"
    :workspace-label="messages.workspace"
    :skip-to-content-label="messages.skipToContent"
    :breadcrumb-label="messages.breadcrumbLabel"
    :command-palette-label="messages.commandPalette"
    :command-palette-hint="messages.commandPaletteHint"
    :close-navigation-label="navMessages.closeMenu"
    :workspaces="sidebarWorkspaces"
    :current-workspace-id="workspaceParam"
    :workspace-plan="selectedWorkspace ? PLAN_NAMES[selectedPlan] : ''"
    :workspace-plan-id="selectedPlan"
    :workspace-plan-label="messages.workspacePlan"
    :switch-workspace-label="messages.switchWorkspace"
    :collapse-navigation-label="messages.sidebarCollapse"
    :expand-navigation-label="messages.sidebarExpand"
    :user-name="session?.user?.fullName ?? ''"
    :user-email="session?.user?.email ?? ''"
    :flush-content="flushContent"
    :fill-content="fillContent"
  >
    <template v-if="upgradeHref" #sidebar-footer>
      <RouterLink
        :to="upgradeHref"
        class="sidebar-upgrade"
        data-testid="sidebar-upgrade"
        :title="messages.sidebarUpgrade"
      >
        <Sparkles :size="16" aria-hidden="true" />
        <span class="sidebar-upgrade__label">{{ messages.sidebarUpgrade }}</span>
      </RouterLink>
    </template>
    <template #top-actions>
      <LocaleSwitcher class="topbar-locale" />
      <ThemeToggle :label="navMessages.toggleTheme" />
      <button v-if="session" type="button" class="ghost-button topbar-logout" @click="handleLogout">
        {{ messages.logOut }}
      </button>
    </template>

    <div v-if="loading" class="state-card" role="status" :aria-label="messages.loadingWorkspaces">
      {{ messages.loadingWorkspaces }}
    </div>
    <div v-else-if="loadError" class="state-card error" role="alert">
      <p>{{ loadError }}</p>
      <button type="button" class="primary-button" @click="loadWorkspaces">{{ messages.retry }}</button>
    </div>
    <RouterView v-else class="shell-route" />
  </AppShell>
</template>

<style scoped>
.sidebar-upgrade {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-block-size: 34px;
  margin-block-end: var(--space-2);
  padding: 0 var(--space-3);
  border: 1px solid var(--button-primary-border);
  border-radius: var(--r-sm);
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font-size: var(--text-13);
  font-weight: var(--font-weight-semibold);
  text-decoration: none;
  white-space: nowrap;
}
.sidebar-upgrade:hover { background: var(--button-primary-hover-bg); }
.topbar-logout {
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  block-size: var(--header-control-h);
  padding: 0 var(--space-3);
  font-size: var(--text-13);
  font-weight: var(--font-weight-semibold);
  line-height: 1;
  white-space: nowrap;
}
.topbar-locale :deep(select) {
  inline-size: 7.5rem;
  min-block-size: var(--header-control-h);
  padding-block: var(--space-1);
  font-size: var(--text-13);
}
.shell-route {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.state-card {
  padding: var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--r-md);
  background: var(--color-surface);
}

.state-card.error {
  color: var(--color-danger);
}

.ghost-button {
  justify-self: start;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
}

.ghost-button:hover {
  background: var(--gray-3);
  color: var(--color-text-primary);
}

.user-meta {
  margin: 0;
  font-size: var(--text-12);
  line-height: var(--text-12-lh);
  color: var(--color-text-muted);
}

.primary-button {
  margin-top: var(--space-3);
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--button-primary-border);
  border-radius: var(--r-sm);
  background: var(--button-primary-bg);
  color: var(--button-primary-fg);
  font-size: var(--text-14);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
}

.primary-button:hover {
  background: var(--button-primary-hover-bg);
}
</style>
