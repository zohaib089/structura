<script setup lang="ts">
import { ENTITLEMENTS_KEY, entitlementsFor, planFromWorkspace } from '../../services/entitlements'
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { PLAN_NAMES } from '../../config/pricing'
import { checkoutReturnFrom } from '../../services/billing'
import { useRoute, useRouter } from 'vue-router'
import DashboardSidebar from '../../components/dashboard/DashboardSidebar.vue'
import DashboardTopBar, { type TopBarNavItem, type TopBarWorkspaceItem } from '../../components/dashboard/DashboardTopBar.vue'
import ErrorState from '../../components/ui/ErrorState.vue'
import HexLoader from '../../components/ui/HexLoader.vue'
import { storageKey } from '../../../../../packages/brand/src/brand'
import { getCurrentSession, logoutUser } from '../../services/auth'
import { dashboardMessages } from '../../services/dashboard-messages'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { isSupportedWebLocale, readLocalePreference, resolvePreferredWebLocale } from '../../services/locale'
import { listWorkspaces, type Workspace } from '../../services/workspaces'
import {
  openProjectPath,
  readLastWorkspaceId,
  rememberLastWorkspaceId,
  workspaceActivityPath,
  workspaceBillingPath,
  workspaceMembersPath,
  workspaceRootPath,
  workspaceRulesPath,
  workspaceScansPath,
  workspaceSettingsPath
} from '../../services/dashboard-routes'

const SIDEBAR_PREF_KEY = storageKey('dashboard-sidebar-collapsed')

const route = useRoute()
const router = useRouter()
const session = getCurrentSession()
const workspaces = ref<Workspace[]>([])
const loading = ref(true)
const loadError = ref('')
const searchQuery = ref('')
const mobileNavOpen = ref(false)

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_PREF_KEY) === '1'
  } catch {
    return false
  }
}

const sidebarCollapsedPref = ref(readSidebarCollapsed())
const workspaceRailOverride = ref<boolean | null>(null)

const locale = computed(() => {
  const routeLocale = route.params.locale
  if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})

const messages = computed(() => dashboardMessages(locale.value))
const homeCopy = computed(() => dashboardHomeMessages(locale.value))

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

const selectedPlan = computed(() => planFromWorkspace(selectedWorkspace.value))
provide(ENTITLEMENTS_KEY, computed(() => entitlementsFor(selectedPlan.value)))

const upgradeHref = computed(() =>
  selectedWorkspace.value && selectedPlan.value === 'free'
    ? workspaceBillingPath(locale.value, selectedWorkspace.value.id)
    : ''
)

const workspaceHomePath = computed(() =>
  workspaceParam.value && workspaceParam.value !== 'pending'
    ? workspaceRootPath(locale.value, workspaceParam.value)
    : undefined
)

const quickScanPath = computed(() =>
  workspaceParam.value && workspaceParam.value !== 'pending'
    ? openProjectPath(locale.value, workspaceParam.value)
    : undefined
)

provide('dashboardWorkspaceId', workspaceParam)
provide('dashboardProjectId', projectId)
provide('dashboardScanId', scanId)
provide('refreshDashboardWorkspaces', loadWorkspaces)
provide('dashboardSearch', searchQuery)

const primaryNav = computed<TopBarNavItem[]>(() => {
  const ws = workspaceParam.value || 'pending'
  const base = locale.value
  return [
    {
      id: 'projects',
      label: messages.value.projects,
      to: workspaceRootPath(base, ws),
      active:
        route.name === 'workspace-projects' ||
        route.name === 'open-project' ||
        route.name === 'workspace-project' ||
        route.name === 'project-graph' ||
        route.name === 'project-access'
    },
    {
      id: 'scans',
      label: messages.value.scansNav,
      to: workspaceScansPath(base, ws),
      active:
        route.name === 'workspace-scans' ||
        route.name === 'project-scans' ||
        route.name === 'scan-report' ||
        route.name === 'scan-compare'
    },
    {
      id: 'rules',
      label: homeCopy.value.rulesNav,
      to: workspaceRulesPath(base, ws),
      active: route.name === 'workspace-rules'
    }
  ]
})

const adminNav = computed(() => {
  const ws = workspaceParam.value || 'pending'
  const base = locale.value
  return {
    members: {
      label: messages.value.membersNav,
      to: workspaceMembersPath(base, ws),
      active: route.name === 'workspace-members'
    },
    activity: {
      label: messages.value.activityNav,
      to: workspaceActivityPath(base, ws),
      active: route.name === 'workspace-activity'
    },
    settings: {
      label: messages.value.settingsNav,
      to: workspaceSettingsPath(base, ws),
      active: route.name === 'workspace-settings'
    },
    billing: {
      label: messages.value.planBillingNav,
      to: workspaceBillingPath(base, ws),
      active: route.name === 'workspace-billing'
    }
  }
})

const currentSectionLabel = computed(() => {
  const activePrimary = primaryNav.value.find(item => item.active)
  if (activePrimary) return activePrimary.label
  if (adminNav.value.members.active) return adminNav.value.members.label
  if (adminNav.value.activity.active) return adminNav.value.activity.label
  if (adminNav.value.billing.active) return adminNav.value.billing.label
  if (adminNav.value.settings.active) return adminNav.value.settings.label
  return messages.value.projects
})

const topBarWorkspaces = computed<TopBarWorkspaceItem[]>(() =>
  workspaces.value.map(workspace => ({
    id: workspace.id,
    name: workspace.name,
    to: workspaceRootPath(locale.value, workspace.id),
    roleLabel:
      workspace.role === 'owner'
        ? messages.value.roleOwner
        : workspace.role === 'admin'
          ? messages.value.roleAdmin
          : messages.value.roleMember
  }))
)

const isProjectWorkspace = computed(() => route.name === 'project-graph')
const flushContent = computed(() => isProjectWorkspace.value)
const fillContent = computed(
  () => route.name === 'project-graph' || (route.name === 'scan-report' && scanTab.value === 'graph')
)

// On Project Workspace and scan reports, auto-collapse to the 68px icon rail so the Nucleus map stays wide;
// user can still toggle it open/closed at any time.
const usesWorkspaceRail = computed(
  () =>
    isProjectWorkspace.value ||
    route.name === 'scan-report' ||
    route.name === 'scan-compare'
)
const effectiveSidebarCollapsed = computed(() =>
  usesWorkspaceRail.value
    ? (workspaceRailOverride.value ?? true)
    : sidebarCollapsedPref.value
)

function toggleSidebarCollapse() {
  if (usesWorkspaceRail.value) {
    workspaceRailOverride.value = !effectiveSidebarCollapsed.value
    return
  }
  sidebarCollapsedPref.value = !sidebarCollapsedPref.value
  try {
    localStorage.setItem(SIDEBAR_PREF_KEY, sidebarCollapsedPref.value ? '1' : '0')
  } catch {
    // Ignore storage failures
  }
}

watch(usesWorkspaceRail, inWorkspace => {
  if (!inWorkspace) workspaceRailOverride.value = null
})

async function loadWorkspaces() {
  loading.value = true
  loadError.value = ''
  try {
    workspaces.value = await listWorkspaces()
    if (workspaceParam.value === 'pending' && workspaces.value[0]) {
      if (route.meta.dashboardSection === 'settings') {
        let remembered: string | null = null
        try {
          remembered = readLastWorkspaceId()
        } catch {
          // Fall back to the first workspace when storage is unavailable.
        }
        const target = workspaces.value.find(workspace => workspace.id === remembered) ?? workspaces.value[0]
        await router.replace({
          path: workspaceSettingsPath(locale.value, target.id),
          query: route.query,
          hash: route.hash
        })
        return
      }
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

async function refreshWorkspacesQuietly() {
  try {
    workspaces.value = await listWorkspaces()
  } catch {
    // Keep last known list
  }
}

let checkoutTimers: number[] = []
watch(
  () => checkoutReturnFrom(route.query as Record<string, unknown>),
  state => {
    if (state !== 'success') return
    checkoutTimers.forEach(timer => window.clearTimeout(timer))
    checkoutTimers = [0, 3000, 8000].map(delay =>
      window.setTimeout(() => void refreshWorkspacesQuietly(), delay)
    )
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

onMounted(loadWorkspaces)
</script>

<template>
  <div class="dash-shell" data-testid="dashboard-shell">
    <a class="skip-link" href="#app-main-content">{{ messages.skipToContent }}</a>

    <DashboardSidebar
      :locale="locale"
      :home-to="workspaceHomePath"
      :primary-nav="primaryNav"
      :admin-nav="adminNav"
      :workspace-name="selectedWorkspace?.name ?? messages.loadingWorkspaces"
      :workspace-plan="selectedWorkspace ? PLAN_NAMES[selectedPlan] : ''"
      :workspace-plan-id="selectedPlan"
      :upgrade-href="upgradeHref"
      :workspaces="topBarWorkspaces"
      :current-workspace-id="workspaceParam"
      :collapsed="effectiveSidebarCollapsed"
      :mobile-open="mobileNavOpen"
      :user-name="session?.user?.fullName ?? ''"
      :user-email="session?.user?.email ?? ''"
      @toggle-collapse="toggleSidebarCollapse"
      @close-mobile="mobileNavOpen = false"
      @logout="handleLogout"
    />

    <div class="dash-shell__body">
      <DashboardTopBar
        v-if="!isProjectWorkspace"
        :locale="locale"
        :home-to="workspaceHomePath"
        :scan-to="quickScanPath"
        :workspace-name="selectedWorkspace?.name ?? messages.loadingWorkspaces"
        :current-section-label="currentSectionLabel"
        :mobile-open="mobileNavOpen"
        :user-name="session?.user?.fullName ?? ''"
        :user-email="session?.user?.email ?? ''"
        :search-query="searchQuery"
        @update:search-query="searchQuery = $event"
        @toggle-mobile="mobileNavOpen = !mobileNavOpen"
        @logout="handleLogout"
      />

      <main
        id="app-main-content"
        class="dash-shell__main"
        :class="{
          'dash-shell__main--flush': flushContent,
          'dash-shell__main--fill': fillContent
        }"
        tabindex="-1"
      >
        <div v-if="loading" class="dash-shell__loading" role="status" :aria-label="messages.loadingWorkspaces">
          <HexLoader :label="messages.loadingWorkspaces" />
        </div>
        <ErrorState
          v-else-if="loadError"
          :title="messages.loadWorkspaceError"
          :detail="loadError"
          :retry-label="messages.retry"
          @retry="loadWorkspaces"
        />
        <RouterView v-else v-slot="{ Component }">
          <Transition name="am-panel-swap" mode="out-in">
            <component :is="Component" class="shell-route" />
          </Transition>
        </RouterView>
      </main>
    </div>
  </div>
</template>

<style scoped>
.dash-shell {
  display: flex;
  flex-direction: row;
  min-height: 100vh;
  width: 100%;
  background: var(--color-canvas);
  color: var(--color-text-primary);
}

.dash-shell__body {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 100vh;
}

.skip-link {
  position: fixed;
  inset-inline-start: 16px;
  top: 8px;
  z-index: 100;
  padding: 8px 14px;
  border-radius: 6px;
  background: var(--color-brand-amber-ui, #e0a040);
  color: #0b0d10;
  font-weight: 600;
  text-decoration: none;
  transform: translateY(-200%);
  opacity: 0;
  pointer-events: none;
}

.skip-link:focus {
  transform: translateY(0);
  opacity: 1;
  pointer-events: auto;
}

.dash-shell__main {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  padding: 24px clamp(16px, 2.5vw, 36px) 36px;
  background: radial-gradient(50% 40% at 50% 0%, rgb(18 38 74 / 0.34), transparent 70%);
}

.dash-shell__main--flush {
  padding: 0;
  background: none;
}

.dash-shell__main--fill {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

.dash-shell:has(.ws-page--map),
.dash-shell__body:has(.ws-page--map),
.dash-shell__main:has(.ws-page--map) {
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  overflow: clip;
}

.dash-shell__loading {
  display: grid;
  place-items: center;
  min-height: 360px;
}

.shell-route {
  width: 100%;
  min-width: 0;
}
</style>

<style>
html[data-theme='light'] .dash-shell__main {
  background: radial-gradient(50% 40% at 50% 0%, rgb(91 157 255 / 0.08), transparent 70%);
}
</style>
