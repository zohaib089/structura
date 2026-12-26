<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  Check,
  ChevronDown,
  ClipboardList,
  CreditCard,
  FolderKanban,
  Globe,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ScanSearch,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  X
} from '@lucide/vue'
import BrandMark from '../brand/BrandMark.vue'
import { BRAND } from '../../../../../packages/brand/src/brand'
import { WEB_LOCALES, isSupportedWebLocale, type WebLocale } from '../../services/locale'
import { useThemeStore } from '../../stores/theme'
import { dashboardHomeMessages } from '../../services/dashboard-home-messages'
import { dashboardMessages } from '../../services/dashboard-messages'
import { navigationMessages } from '../../services/navigation-messages'
import { sidebarShellMessages } from '../../services/sidebar-shell-messages'
import { openProjectPath } from '../../services/dashboard-routes'
import type { TopBarNavItem, TopBarWorkspaceItem } from './DashboardTopBar.vue'

const props = defineProps<{
  locale: WebLocale
  homeTo?: string
  primaryNav: TopBarNavItem[]
  adminNav: {
    members: { label: string; to: string; active: boolean }
    activity: { label: string; to: string; active: boolean }
    settings: { label: string; to: string; active: boolean }
    billing: { label: string; to: string; active: boolean }
  }
  workspaceName: string
  workspacePlan: string
  workspacePlanId: string
  upgradeHref?: string
  workspaces: TopBarWorkspaceItem[]
  currentWorkspaceId: string
  collapsed: boolean
  mobileOpen: boolean
  userName: string
  userEmail: string
}>()

const emit = defineEmits<{
  'toggle-collapse': []
  'close-mobile': []
  logout: []
}>()

const route = useRoute()
const router = useRouter()
const themeStore = useThemeStore()
const homeCopy = computed(() => dashboardHomeMessages(props.locale))
const dashCopy = computed(() => dashboardMessages(props.locale))
const navCopy = computed(() => navigationMessages(props.locale))
const shellCopy = computed(() => sidebarShellMessages(props.locale))

const workNav = computed<TopBarNavItem[]>(() => {
  const ws = props.currentWorkspaceId
  if (!ws || ws === 'pending') return props.primaryNav
  const scanning = route.name === 'open-project'
  const items = props.primaryNav.map(item =>
    scanning && item.id === 'projects' ? { ...item, active: false } : item
  )
  items.splice(Math.min(1, items.length), 0, {
    id: 'scan-codebase',
    label: shellCopy.value.scanCodebase,
    to: openProjectPath(props.locale, ws),
    active: scanning
  })
  return items
})

const userInitial = computed(() => {
  const source = props.userName.trim() || props.userEmail.trim()
  return source ? Array.from(source)[0]!.toUpperCase() : 'U'
})

const railTip = ref<{ label: string; top: number; start: number; rtl: boolean } | null>(null)

function showRailTip(event: Event) {
  if (!props.collapsed || !(event.target instanceof Element)) {
    railTip.value = null
    return
  }
  const target = event.target.closest<HTMLElement>('[data-rail-tip]')
  const sidebar = target?.closest<HTMLElement>('.dash-sidebar')
  if (!target || !sidebar) {
    railTip.value = null
    return
  }
  const rect = target.getBoundingClientRect()
  const side = sidebar.getBoundingClientRect()
  const rtl = getComputedStyle(sidebar).direction === 'rtl'
  railTip.value = {
    label: target.dataset.railTip ?? '',
    top: rect.top + rect.height / 2,
    start: rtl ? window.innerWidth - side.left + 10 : side.right + 10,
    rtl
  }
}

function hideRailTip() {
  railTip.value = null
}

watch(() => [props.collapsed, props.locale, route.fullPath], hideRailTip)

const wsOpen = ref(false)
const wsContainer = ref<HTMLElement | null>(null)
const isDark = computed(() => themeStore.theme === 'dark')

const workspaceInitial = computed(() => {
  const ch = props.workspaceName.trim().charAt(0)
  return ch ? ch.toUpperCase() : 'W'
})

function primaryIconFor(id: string) {
  if (id === 'scan-codebase') return ScanSearch
  if (id === 'scans') return ClipboardList
  if (id === 'rules') return ShieldCheck
  return FolderKanban
}

function toggleWsMenu() {
  wsOpen.value = !wsOpen.value
}

function closeWsMenu() {
  wsOpen.value = false
}

async function onLocaleChange(event: Event) {
  const target = event.target
  if (!(target instanceof HTMLSelectElement) || !isSupportedWebLocale(target.value)) return
  const currentLocale = route.params.locale
  const suffix =
    typeof currentLocale === 'string' && isSupportedWebLocale(currentLocale)
      ? route.path.slice(currentLocale.length + 1)
      : route.path === '/'
        ? ''
        : route.path
  closeWsMenu()
  emit('close-mobile')
  await router.push({
    path: `/${target.value}${suffix}`,
    query: route.query,
    hash: route.hash
  })
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Node)) return
  if (wsOpen.value && wsContainer.value && !wsContainer.value.contains(target)) {
    wsOpen.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    hideRailTip()
    wsOpen.value = false
    if (props.mobileOpen) emit('close-mobile')
  }
}

watch(
  () => route.fullPath,
  () => {
    wsOpen.value = false
    if (props.mobileOpen) emit('close-mobile')
  }
)

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <!-- Desktop persistent sidebar -->
  <aside
    class="dash-sidebar"
    :class="{ 'is-collapsed': collapsed }"
    data-testid="dashboard-sidebar"
    :aria-label="dashCopy.appShellNavigation"
    :data-sidebar-mode="collapsed ? 'rail' : 'expanded'"
    @mouseover="showRailTip"
    @mouseleave="hideRailTip"
    @focusin="showRailTip"
    @focusout="hideRailTip"
  >
    <div class="dash-sidebar__head">
      <RouterLink
        :to="homeTo ?? '/'"
        class="dash-sidebar__brand"
        data-testid="sidebar-brand-link"
        :aria-label="BRAND.name"
        :data-rail-tip="collapsed ? BRAND.name : undefined"
      >
        <BrandMark :size="26" />
        <span v-if="!collapsed" class="dash-sidebar__wordmark">{{ BRAND.name }}</span>
      </RouterLink>

    </div>

    <!-- Workspace switcher -->
    <div ref="wsContainer" class="dash-sidebar__ws-wrap">
      <button
        type="button"
        class="dash-sidebar__ws-btn"
        :class="{ 'is-open': wsOpen }"
        data-testid="workspace-menu-trigger"
        :aria-label="homeCopy.workspaceMenuLabel"
        :aria-expanded="wsOpen"
        aria-haspopup="menu"
        :data-rail-tip="collapsed ? workspaceName : undefined"
        @click="toggleWsMenu"
      >
        <span class="dash-sidebar__ws-badge" aria-hidden="true">{{ workspaceInitial }}</span>
        <span v-if="!collapsed" class="dash-sidebar__ws-meta">
          <span class="dash-sidebar__ws-name"><bdi>{{ workspaceName }}</bdi></span>
          <span
            v-if="workspacePlan"
            class="dash-sidebar__plan-pill"
            :class="`dash-sidebar__plan-pill--${workspacePlanId}`"
            data-testid="workspace-plan-badge"
          >
            {{ workspacePlan }}
          </span>
        </span>
        <ChevronDown v-if="!collapsed" :size="14" class="dash-sidebar__ws-chev" aria-hidden="true" />
      </button>

      <Transition name="menu-pop">
        <div
          v-if="wsOpen"
          class="dash-sidebar__ws-panel"
          role="menu"
          data-testid="workspace-menu-panel"
        >
          <div class="dash-sidebar__ws-panel-head">
            <div class="dash-sidebar__ws-panel-title-row">
              <strong class="dash-sidebar__ws-panel-title">{{ workspaceName }}</strong>
              <span
                v-if="workspacePlan"
                class="dash-sidebar__plan-pill"
                :class="`dash-sidebar__plan-pill--${workspacePlanId}`"
              >
                {{ workspacePlan }}
              </span>
            </div>
            <RouterLink
              v-if="upgradeHref"
              :to="upgradeHref"
              class="dash-sidebar__upgrade"
              data-testid="workspace-upgrade-link"
              @click="closeWsMenu"
            >
              <Sparkles :size="13" aria-hidden="true" />
              <span>{{ homeCopy.upgradePlan }}</span>
            </RouterLink>
          </div>

          <div v-if="workspaces.length > 0" class="dash-sidebar__ws-list">
            <p class="dash-sidebar__ws-label">{{ homeCopy.workspaceMenuSwitch }}</p>
            <RouterLink
              v-for="ws in workspaces"
              :key="ws.id"
              :to="ws.to"
              class="dash-sidebar__ws-item"
              :class="{ 'is-current': ws.id === currentWorkspaceId }"
              role="menuitem"
              data-testid="workspace-switch-item"
              @click="closeWsMenu"
            >
              <span class="dash-sidebar__ws-item-main">
                <span class="dash-sidebar__ws-item-name">{{ ws.name }}</span>
                <span class="dash-sidebar__ws-item-role">{{ ws.roleLabel }}</span>
              </span>
              <Check v-if="ws.id === currentWorkspaceId" :size="14" class="dash-sidebar__ws-check" aria-hidden="true" />
            </RouterLink>
          </div>
        </div>
      </Transition>
    </div>

    <!-- Navigation links -->
    <nav class="dash-sidebar__nav" data-testid="dashboard-sidebar-nav" :aria-label="dashCopy.appShellNavigation" @scroll="hideRailTip">
      <div class="dash-sidebar__group dash-sidebar__group--work" role="group" :aria-label="shellCopy.work" data-testid="sidebar-work-group">
        <p v-if="!collapsed" class="dash-sidebar__section" aria-hidden="true">{{ shellCopy.work }}</p>
        <RouterLink
          v-for="item in workNav"
          :key="item.id"
          :to="item.to"
          class="dash-sidebar__link"
          :class="{ 'is-active': item.active }"
          :aria-current="item.active ? 'page' : undefined"
          :data-testid="`nav-${item.id}`"
          :aria-label="item.label"
        :data-rail-tip="collapsed ? item.label : undefined"
        >
          <component :is="primaryIconFor(item.id)" :size="17" class="dash-sidebar__icon" aria-hidden="true" />
          <span v-if="!collapsed" class="dash-sidebar__label">{{ item.label }}</span>
        </RouterLink>
      </div>

      <div class="dash-sidebar__divider" aria-hidden="true" />

      <div class="dash-sidebar__group dash-sidebar__group--manage" role="group" :aria-label="shellCopy.manage" data-testid="sidebar-manage-group">
        <p v-if="!collapsed" class="dash-sidebar__section" aria-hidden="true">{{ shellCopy.manage }}</p>

        <RouterLink
          :to="adminNav.members.to"
          class="dash-sidebar__link"
          :class="{ 'is-active': adminNav.members.active }"
          :aria-current="adminNav.members.active ? 'page' : undefined"
          data-testid="nav-members"
          :aria-label="adminNav.members.label"
        :data-rail-tip="collapsed ? adminNav.members.label : undefined"
        >
          <Users :size="17" class="dash-sidebar__icon" aria-hidden="true" />
          <span v-if="!collapsed" class="dash-sidebar__label">{{ adminNav.members.label }}</span>
        </RouterLink>

        <RouterLink
          :to="adminNav.activity.to"
          class="dash-sidebar__link"
          :class="{ 'is-active': adminNav.activity.active }"
          :aria-current="adminNav.activity.active ? 'page' : undefined"
          data-testid="nav-activity"
          :aria-label="adminNav.activity.label"
        :data-rail-tip="collapsed ? adminNav.activity.label : undefined"
        >
          <ClipboardList :size="17" class="dash-sidebar__icon" aria-hidden="true" />
          <span v-if="!collapsed" class="dash-sidebar__label">{{ adminNav.activity.label }}</span>
        </RouterLink>

        <RouterLink
          :to="adminNav.billing.to"
          class="dash-sidebar__link"
          :class="{ 'is-active': adminNav.billing.active }"
          :aria-current="adminNav.billing.active ? 'page' : undefined"
          data-testid="nav-billing"
          :aria-label="adminNav.billing.label"
        :data-rail-tip="collapsed ? adminNav.billing.label : undefined"
        >
          <CreditCard :size="17" class="dash-sidebar__icon" aria-hidden="true" />
          <span v-if="!collapsed" class="dash-sidebar__label">{{ adminNav.billing.label }}</span>
        </RouterLink>

        <RouterLink
          :to="adminNav.settings.to"
          class="dash-sidebar__link"
          :class="{ 'is-active': adminNav.settings.active }"
          :aria-current="adminNav.settings.active ? 'page' : undefined"
          data-testid="nav-settings"
          :aria-label="adminNav.settings.label"
        :data-rail-tip="collapsed ? adminNav.settings.label : undefined"
        >
          <Settings :size="17" class="dash-sidebar__icon" aria-hidden="true" />
          <span v-if="!collapsed" class="dash-sidebar__label">{{ adminNav.settings.label }}</span>
        </RouterLink>
      </div>
    </nav>

    <div class="dash-sidebar__foot">
      <RouterLink v-if="upgradeHref && !collapsed" :to="upgradeHref" class="dash-sidebar__foot-upgrade">
        <Sparkles :size="14" aria-hidden="true" />
        <span>{{ homeCopy.upgradePlan }}</span>
      </RouterLink>

      <div v-if="!collapsed" class="dash-sidebar__privacy">
        <strong><ShieldCheck :size="13" aria-hidden="true" />{{ shellCopy.localFirst }}</strong>
        <p>{{ shellCopy.privacy }}</p>
      </div>

      <div class="dash-sidebar__profile-row">
        <div
          class="dash-sidebar__profile"
          data-testid="sidebar-profile"
        :data-rail-tip="collapsed ? (userName || userEmail || shellCopy.yourAccount) : undefined"
        >
          <span class="dash-sidebar__avatar" aria-hidden="true">{{ userInitial }}</span>
          <span v-if="!collapsed" class="dash-sidebar__profile-text">
            <strong><bdi>{{ userName || userEmail || shellCopy.yourAccount }}</bdi></strong>
            <small>{{ shellCopy.yourAccount }}</small>
          </span>
          <span v-else class="sr-only">{{ userName || userEmail || shellCopy.yourAccount }}</span>
        </div>
      <button
        type="button"
        class="dash-sidebar__collapse"
        data-testid="sidebar-collapse-toggle"
        :aria-label="collapsed ? dashCopy.expandSidebar : dashCopy.collapseSidebar"
        :aria-expanded="!collapsed"
        :data-rail-tip="collapsed ? dashCopy.expandSidebar : undefined"
        @click="emit('toggle-collapse')"
      >
        <PanelLeftOpen v-if="collapsed" :size="16" class="dash-sidebar__collapse-icon" aria-hidden="true" />
        <PanelLeftClose v-else :size="16" class="dash-sidebar__collapse-icon" aria-hidden="true" />
      </button>
      </div>
    </div>
  </aside>

  <Teleport to="body">
    <div
      v-if="railTip && collapsed"
      class="dash-sidebar-tooltip"
      role="tooltip"
      data-testid="sidebar-rail-tooltip"
      :dir="railTip.rtl ? 'rtl' : 'ltr'"
      :style="{
        top: railTip.top + 'px',
        ...(railTip.rtl ? { right: railTip.start + 'px' } : { left: railTip.start + 'px' })
      }"
    >
      <bdi>{{ railTip.label }}</bdi>
    </div>
  </Teleport>

  <!-- Mobile slide-over drawer (< 960px) -->
  <Transition name="drawer-fade">
    <div
      v-if="mobileOpen"
      class="dash-mobile-backdrop"
      @click.self="emit('close-mobile')"
    >
      <aside
        id="dashboard-mobile-drawer"
        class="dash-mobile-drawer"
        data-testid="mobile-nav-drawer"
        :aria-label="homeCopy.mobileMenuLabel"
      >
        <div class="dash-mobile-drawer__head">
          <RouterLink :to="homeTo ?? '/'" class="dash-sidebar__brand" @click="emit('close-mobile')">
            <BrandMark :size="24" />
            <span class="dash-sidebar__wordmark">{{ BRAND.name }}</span>
          </RouterLink>
          <button
            type="button"
            class="dash-sidebar__collapse"
            :aria-label="homeCopy.mobileMenuLabel"
            @click="emit('close-mobile')"
          >
            <X :size="18" aria-hidden="true" />
          </button>
        </div>

        <div class="dash-mobile-drawer__ws">
          <div class="dash-sidebar__ws-panel-title-row">
            <strong class="dash-sidebar__ws-panel-title">{{ workspaceName }}</strong>
            <span
              v-if="workspacePlan"
              class="dash-sidebar__plan-pill"
              :class="`dash-sidebar__plan-pill--${workspacePlanId}`"
              data-testid="mobile-plan-badge"
            >
              {{ workspacePlan }}
            </span>
          </div>
          <RouterLink
            v-if="upgradeHref"
            :to="upgradeHref"
            class="dash-sidebar__upgrade"
            data-testid="mobile-upgrade-link"
            @click="emit('close-mobile')"
          >
            <Sparkles :size="13" aria-hidden="true" />
            <span>{{ homeCopy.upgradePlan }}</span>
          </RouterLink>
        </div>

        <nav class="dash-mobile-drawer__nav" :aria-label="dashCopy.appShellNavigation">
          <p class="dash-sidebar__section">{{ shellCopy.work }}</p>
          <RouterLink
            v-for="item in workNav"
            :key="`m-${item.id}`"
            :to="item.to"
            class="dash-sidebar__link"
            :class="{ 'is-active': item.active }"
            @click="emit('close-mobile')"
          >
            <component :is="primaryIconFor(item.id)" :size="17" class="dash-sidebar__icon" aria-hidden="true" />
            <span class="dash-sidebar__label">{{ item.label }}</span>
          </RouterLink>

          <div class="dash-sidebar__divider" aria-hidden="true" />

          <p class="dash-sidebar__section">{{ shellCopy.manage }}</p>

          <RouterLink
            :to="adminNav.members.to"
            class="dash-sidebar__link"
            :class="{ 'is-active': adminNav.members.active }"
            @click="emit('close-mobile')"
          >
            <Users :size="17" class="dash-sidebar__icon" aria-hidden="true" />
            <span class="dash-sidebar__label">{{ adminNav.members.label }}</span>
          </RouterLink>
          <RouterLink
            :to="adminNav.activity.to"
            class="dash-sidebar__link"
            :class="{ 'is-active': adminNav.activity.active }"
            @click="emit('close-mobile')"
          >
            <ClipboardList :size="17" class="dash-sidebar__icon" aria-hidden="true" />
            <span class="dash-sidebar__label">{{ adminNav.activity.label }}</span>
          </RouterLink>
          <RouterLink
            :to="adminNav.billing.to"
            class="dash-sidebar__link"
            :class="{ 'is-active': adminNav.billing.active }"
            data-testid="mobile-nav-billing"
            @click="emit('close-mobile')"
          >
            <CreditCard :size="17" class="dash-sidebar__icon" aria-hidden="true" />
            <span class="dash-sidebar__label">{{ adminNav.billing.label }}</span>
          </RouterLink>
          <RouterLink
            :to="adminNav.settings.to"
            class="dash-sidebar__link"
            :class="{ 'is-active': adminNav.settings.active }"
            @click="emit('close-mobile')"
          >
            <Settings :size="17" class="dash-sidebar__icon" aria-hidden="true" />
            <span class="dash-sidebar__label">{{ adminNav.settings.label }}</span>
          </RouterLink>
        </nav>

        <div class="dash-mobile-drawer__foot">
          <button type="button" class="dash-mobile-drawer__action" @click="themeStore.toggleTheme()">
            <Sun v-if="isDark" :size="15" aria-hidden="true" />
            <Moon v-else :size="15" aria-hidden="true" />
            <span>{{ isDark ? homeCopy.themeLight : homeCopy.themeDark }}</span>
          </button>

          <label class="dash-mobile-drawer__locale">
            <Globe :size="15" aria-hidden="true" />
            <select
              :value="locale"
              class="dash-mobile-drawer__select"
              :aria-label="navCopy.language"
              @change="onLocaleChange"
            >
              <option v-for="item in WEB_LOCALES" :key="item.tag" :value="item.tag">
                {{ item.nativeName }}
              </option>
            </select>
          </label>

          <button
            type="button"
            class="dash-mobile-drawer__action dash-mobile-drawer__action--danger"
            @click="emit('close-mobile'); emit('logout')"
          >
            <LogOut :size="15" aria-hidden="true" />
            <span>{{ dashCopy.logOut }}</span>
          </button>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.dash-sidebar {
  position: sticky;
  top: 0;
  z-index: 35;
  display: flex;
  flex-direction: column;
  flex: none;
  width: 232px;
  height: 100vh;
  padding: 12px 10px 14px;
  background:
    radial-gradient(120% 42% at 0% 0%, rgb(212 168 83 / 0.08), transparent 60%),
    linear-gradient(180deg, rgb(13 14 18 / 0.96), rgb(11 11 13 / 0.98));
  border-inline-end: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  transition: width 220ms var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1));
}

.dash-sidebar.is-collapsed {
  width: 64px;
  padding-inline: 8px;
}

.dash-sidebar__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 36px;
  padding: 2px 4px 10px;
}

.dash-sidebar.is-collapsed .dash-sidebar__head {
  flex-direction: column;
  gap: 6px;
  padding-inline: 0;
}

.dash-sidebar__brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  color: var(--color-text-primary);
  text-decoration: none;
}

.dash-sidebar__wordmark {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.015em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dash-sidebar__collapse {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex: none;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
}

.dash-sidebar__collapse:hover {
  background: var(--surface-glass, rgb(255 255 255 / 0.05));
  border-color: var(--surface-glass-border, rgb(255 255 255 / 0.09));
  color: var(--color-text-primary);
}

.dash-sidebar__collapse:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

/* Workspace switcher */
.dash-sidebar__ws-wrap {
  position: relative;
  margin-bottom: 12px;
}

.dash-sidebar__ws-btn {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 8px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.09));
  border-radius: 10px;
  background: var(--surface-glass, rgb(255 255 255 / 0.04));
  color: var(--color-text-primary);
  text-align: start;
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease;
}

.dash-sidebar.is-collapsed .dash-sidebar__ws-btn {
  justify-content: center;
  padding: 7px;
}

.dash-sidebar__ws-btn:hover,
.dash-sidebar__ws-btn.is-open {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 48%, transparent);
  background: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 8%, var(--surface-glass, rgb(255 255 255 / 0.04)));
}

.dash-sidebar__ws-btn:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.dash-sidebar__ws-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: 7px;
  background: linear-gradient(135deg, rgb(212 168 83 / 0.25), rgb(212 168 83 / 0.08));
  border: 1px solid rgb(212 168 83 / 0.35);
  color: var(--color-brand-amber-ui, #d4a853);
  font-size: 12px;
  font-weight: 700;
}

.dash-sidebar__ws-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1 1 auto;
}

.dash-sidebar__ws-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dash-sidebar__plan-pill {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: rgb(212 168 83 / 0.14);
  color: var(--color-brand-amber-ui, #d4a853);
  border: 1px solid rgb(212 168 83 / 0.28);
}

.dash-sidebar__plan-pill--free {
  background: rgb(148 163 184 / 0.14);
  color: var(--color-text-secondary);
  border-color: rgb(148 163 184 / 0.25);
}

.dash-sidebar__ws-chev {
  flex: none;
  color: var(--color-text-muted);
  transition: transform 150ms ease;
}

.dash-sidebar__ws-btn.is-open .dash-sidebar__ws-chev {
  transform: rotate(180deg);
}

.dash-sidebar__ws-panel {
  position: absolute;
  top: calc(100% + 6px);
  inset-inline-start: 0;
  z-index: 60;
  width: 244px;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.12));
  background: var(--color-surface-elevated, #13151a);
  box-shadow: 0 18px 44px rgb(0 0 0 / 0.48);
  backdrop-filter: blur(18px);
}

.dash-sidebar__ws-panel-head {
  display: grid;
  gap: 8px;
  padding: 2px 4px 10px;
  border-bottom: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
}

.dash-sidebar__ws-panel-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dash-sidebar__ws-panel-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-sidebar__upgrade {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgb(212 168 83 / 0.16);
  border: 1px solid rgb(212 168 83 / 0.35);
  color: var(--color-brand-amber-ui, #d4a853);
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
  transition: background 140ms ease;
}

.dash-sidebar__upgrade:hover {
  background: rgb(212 168 83 / 0.24);
}

.dash-sidebar__ws-list {
  display: grid;
  gap: 2px;
  padding-top: 8px;
}

.dash-sidebar__ws-label {
  margin: 0 0 4px;
  padding-inline: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-muted);
}

.dash-sidebar__ws-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 8px;
  color: var(--color-text-primary);
  text-decoration: none;
  font-size: 13px;
  transition: background 120ms ease;
}

.dash-sidebar__ws-item:hover,
.dash-sidebar__ws-item.is-current {
  background: rgb(212 168 83 / 0.1);
}

.dash-sidebar__ws-item-main {
  display: grid;
  gap: 1px;
  min-width: 0;
}

.dash-sidebar__ws-item-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-sidebar__ws-item-role {
  font-size: 11px;
  color: var(--color-text-muted);
}

.dash-sidebar__ws-check {
  flex: none;
  color: var(--color-brand-amber-ui, #d4a853);
}

/* Primary & Workspace nav */
.dash-sidebar__nav {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}

.dash-sidebar__group {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dash-sidebar__section {
  margin: 4px 0 4px;
  padding-inline: 10px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-muted);
}

.dash-sidebar__divider {
  height: 1px;
  margin: 6px 6px;
  background: var(--surface-glass-border, rgb(255 255 255 / 0.07));
}

.dash-sidebar__link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 9px;
  color: var(--color-text-secondary);
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: none;
  transition: background 150ms ease, color 150ms ease, transform 150ms ease;
}

.dash-sidebar.is-collapsed .dash-sidebar__link {
  justify-content: center;
  padding: 9px;
}

.dash-sidebar__link:hover {
  background: var(--surface-glass, rgb(255 255 255 / 0.05));
  color: var(--color-text-primary);
}

.dash-sidebar__link.is-active {
  background: linear-gradient(90deg, rgb(212 168 83 / 0.16), rgb(212 168 83 / 0.04));
  color: var(--color-text-primary);
  font-weight: 600;
}

.dash-sidebar__link.is-active::before {
  content: '';
  position: absolute;
  inset-inline-start: 0;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 999px;
  background: var(--color-brand-amber-ui, #d4a853);
  box-shadow: 0 0 10px rgb(212 168 83 / 0.55);
}

.dash-sidebar__link:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.dash-sidebar__icon {
  flex: none;
  color: currentColor;
  opacity: 0.85;
}

.dash-sidebar__link.is-active .dash-sidebar__icon {
  color: var(--color-brand-amber-ui, #d4a853);
  opacity: 1;
}

.dash-sidebar__label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dash-sidebar__foot {
  padding-top: 10px;
  border-top: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.07));
}

.dash-sidebar__foot-upgrade {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px 12px;
  border-radius: 9px;
  border: 1px solid rgb(212 168 83 / 0.35);
  background: rgb(212 168 83 / 0.12);
  color: var(--color-brand-amber-ui, #d4a853);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  transition: background 140ms ease, transform 140ms ease;
}

.dash-sidebar__foot-upgrade:hover {
  background: rgb(212 168 83 / 0.2);
  transform: translateY(-1px);
}

/* Mobile slide-over drawer */
.dash-mobile-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  background: rgb(0 0 0 / 0.62);
  backdrop-filter: blur(4px);
}

.dash-mobile-drawer {
  display: flex;
  flex-direction: column;
  width: min(300px, 86vw);
  height: 100%;
  padding: 14px 12px;
  background: var(--color-surface-elevated, #0f1116);
  border-inline-end: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.1));
  box-shadow: 0 24px 60px rgb(0 0 0 / 0.55);
  overflow-y: auto;
}

.dash-mobile-drawer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
}

.dash-mobile-drawer__ws {
  display: grid;
  gap: 8px;
  padding: 12px 4px;
  border-bottom: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
}

.dash-mobile-drawer__nav {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 0;
  flex: 1 1 auto;
}

.dash-mobile-drawer__foot {
  display: grid;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
}

.dash-mobile-drawer__action,
.dash-mobile-drawer__locale {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
  background: var(--surface-glass, rgb(255 255 255 / 0.03));
  color: var(--color-text-primary);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.dash-mobile-drawer__action--danger {
  color: var(--color-danger, #f97066);
}

.dash-mobile-drawer__select {
  flex: 1 1 auto;
  background: transparent;
  border: 0;
  color: inherit;
  font: inherit;
}

/* Transitions */
.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 150ms ease, transform 150ms var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1));
}
.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

.drawer-fade-enter-active,
.drawer-fade-leave-active {
  transition: opacity 180ms ease;
}
.drawer-fade-enter-from,
.drawer-fade-leave-to {
  opacity: 0;
}

@media (max-width: 959px) {
  .dash-sidebar {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dash-sidebar,
  .dash-sidebar__link,
  .dash-sidebar__collapse,
  .dash-sidebar__ws-btn,
  .dash-sidebar__ws-chev,
  .menu-pop-enter-active,
  .menu-pop-leave-active,
  .drawer-fade-enter-active,
  .drawer-fade-leave-active {
    transition: none;
  }
}
</style>

<style>
html[dir='rtl'] .dash-sidebar__collapse-icon {
  transform: scaleX(-1);
}

html[data-theme='light'] .dash-sidebar {
  background:
    radial-gradient(120% 42% at 0% 0%, rgb(212 168 83 / 0.1), transparent 60%),
    linear-gradient(180deg, rgb(255 255 255 / 0.98), rgb(246 247 251 / 0.99));
  border-inline-end-color: rgb(15 23 42 / 0.1);
}

html[data-theme='light'] .dash-sidebar__brand,
html[data-theme='light'] .dash-sidebar__ws-name,
html[data-theme='light'] .dash-sidebar__link.is-active {
  color: #0f172a;
}

html[data-theme='light'] .dash-sidebar__link {
  color: #475569;
}

html[data-theme='light'] .dash-sidebar__link:hover {
  background: rgb(15 23 42 / 0.05);
  color: #0f172a;
}

html[data-theme='light'] .dash-sidebar__link.is-active {
  background: linear-gradient(90deg, rgb(212 168 83 / 0.2), rgb(212 168 83 / 0.05));
}

html[data-theme='light'] .dash-sidebar__ws-btn {
  background: #ffffff;
  border-color: rgb(15 23 42 / 0.12);
}

html[data-theme='light'] .dash-sidebar__divider {
  background: rgb(15 23 42 / 0.09);
}

html[data-theme='light'] .dash-sidebar__ws-panel,
html[data-theme='light'] .dash-mobile-drawer {
  background: #ffffff;
  border-color: rgb(15 23 42 / 0.12);
  box-shadow: 0 16px 38px rgb(15 23 42 / 0.14);
}
</style>
