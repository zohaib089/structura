<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  Check,
  ChevronDown,
  ClipboardList,
  CreditCard,
  Globe,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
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

export interface TopBarWorkspaceItem {
  id: string
  name: string
  to: string
  roleLabel: string
}

export interface TopBarNavItem {
  id: string
  label: string
  to: string
  active: boolean
}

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
  userName: string
  userEmail: string
  searchQuery: string
}>()

const emit = defineEmits<{
  'update:searchQuery': [value: string]
  logout: []
}>()

const route = useRoute()
const router = useRouter()
const themeStore = useThemeStore()
const homeCopy = computed(() => dashboardHomeMessages(props.locale))
const dashCopy = computed(() => dashboardMessages(props.locale))
const navCopy = computed(() => navigationMessages(props.locale))

const wsOpen = ref(false)
const avatarOpen = ref(false)
const mobileOpen = ref(false)
const wsContainer = ref<HTMLElement | null>(null)
const avatarContainer = ref<HTMLElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)

const isDark = computed(() => themeStore.theme === 'dark')

const workspaceInitial = computed(() => {
  const ch = props.workspaceName.trim().charAt(0)
  return ch ? ch.toUpperCase() : 'W'
})

const userInitial = computed(() => {
  const source = props.userName.trim() || props.userEmail.trim()
  const ch = source.charAt(0)
  return ch ? ch.toUpperCase() : 'U'
})

const hasActiveAdminRoute = computed(
  () =>
    props.adminNav.members.active ||
    props.adminNav.activity.active ||
    props.adminNav.settings.active ||
    props.adminNav.billing.active
)

function closeAllMenus() {
  wsOpen.value = false
  avatarOpen.value = false
}

function toggleWsMenu() {
  const next = !wsOpen.value
  closeAllMenus()
  wsOpen.value = next
}

function toggleAvatarMenu() {
  const next = !avatarOpen.value
  closeAllMenus()
  avatarOpen.value = next
}

function toggleMobileMenu() {
  mobileOpen.value = !mobileOpen.value
  if (mobileOpen.value) closeAllMenus()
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
  closeAllMenus()
  mobileOpen.value = false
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
  if (avatarOpen.value && avatarContainer.value && !avatarContainer.value.contains(target)) {
    avatarOpen.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    closeAllMenus()
    mobileOpen.value = false
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    searchInput.value?.focus()
    searchInput.value?.select()
  }
}

watch(
  () => route.fullPath,
  () => {
    closeAllMenus()
    mobileOpen.value = false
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
  <header class="dash-topbar" data-testid="dashboard-topbar">
    <div class="dash-topbar__inner">
      <div class="dash-topbar__left">
        <button
          type="button"
          class="dash-topbar__mobile-btn"
          data-testid="shell-menu-button"
          :aria-label="homeCopy.mobileMenuLabel"
          :aria-expanded="mobileOpen"
          aria-controls="dashboard-mobile-drawer"
          @click="toggleMobileMenu"
        >
          <X v-if="mobileOpen" :size="18" aria-hidden="true" />
          <Menu v-else :size="18" aria-hidden="true" />
        </button>

        <RouterLink
          :to="homeTo ?? '/'"
          class="dash-topbar__brand"
          data-testid="topbar-brand-link"
        >
          <BrandMark :size="26" />
          <span class="dash-topbar__wordmark">{{ BRAND.name }}</span>
        </RouterLink>

        <nav class="dash-topbar__nav" :aria-label="dashCopy.appShellNavigation">
          <RouterLink
            v-for="item in primaryNav"
            :key="item.id"
            :to="item.to"
            class="topbar-nav__link"
            :class="{ 'is-active': item.active }"
            :aria-current="item.active ? 'page' : undefined"
            :data-testid="`nav-${item.id}`"
          >
            {{ item.label }}
          </RouterLink>
        </nav>
      </div>

      <div class="dash-topbar__right">
        <label class="dash-topbar__search">
          <Search :size="14" class="dash-topbar__search-icon" aria-hidden="true" />
          <input
            ref="searchInput"
            :value="searchQuery"
            type="search"
            class="dash-topbar__search-input"
            data-testid="topbar-search"
            :placeholder="homeCopy.searchPlaceholder"
            :aria-label="homeCopy.searchAriaLabel"
            @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          />
          <kbd class="dash-topbar__kbd" aria-hidden="true">{{ homeCopy.searchShortcutHint }}</kbd>
        </label>

        <!-- Workspace switcher + admin dropdown -->
        <div ref="wsContainer" class="dash-menu-wrap">
          <button
            type="button"
            class="dash-ws-btn"
            :class="{ 'is-open': wsOpen, 'is-admin-active': hasActiveAdminRoute }"
            data-testid="workspace-menu-trigger"
            :aria-label="homeCopy.workspaceMenuLabel"
            :aria-expanded="wsOpen"
            aria-haspopup="menu"
            @click="toggleWsMenu"
          >
            <span class="dash-ws-btn__badge" aria-hidden="true">{{ workspaceInitial }}</span>
            <span class="dash-ws-btn__name">{{ workspaceName }}</span>
            <ChevronDown :size="14" class="dash-ws-btn__chev" aria-hidden="true" />
          </button>

          <Transition name="menu-pop">
            <div
              v-if="wsOpen"
              class="dash-dropdown dash-dropdown--ws"
              role="menu"
              data-testid="workspace-menu-panel"
            >
              <div class="dash-dropdown__head">
                <div class="dash-dropdown__ws-meta">
                  <strong class="dash-dropdown__ws-title">{{ workspaceName }}</strong>
                  <span
                    v-if="workspacePlan"
                    class="dash-plan-pill"
                    :class="`dash-plan-pill--${workspacePlanId}`"
                    data-testid="workspace-plan-badge"
                  >
                    {{ workspacePlan }}
                  </span>
                </div>
                <RouterLink
                  v-if="upgradeHref"
                  :to="upgradeHref"
                  class="dash-dropdown__upgrade"
                  data-testid="workspace-upgrade-link"
                  @click="closeAllMenus"
                >
                  <Sparkles :size="13" aria-hidden="true" />
                  <span>{{ homeCopy.upgradePlan }}</span>
                </RouterLink>
              </div>

              <div class="dash-dropdown__section">
                <p class="dash-dropdown__label">{{ homeCopy.workspaceMenuManage }}</p>
                <RouterLink
                  :to="adminNav.members.to"
                  class="dash-dropdown__item"
                  :class="{ 'is-active': adminNav.members.active }"
                  :aria-current="adminNav.members.active ? 'page' : undefined"
                  role="menuitem"
                  data-testid="nav-members"
                  @click="closeAllMenus"
                >
                  <Users :size="15" aria-hidden="true" />
                  <span>{{ adminNav.members.label }}</span>
                </RouterLink>
                <RouterLink
                  :to="adminNav.activity.to"
                  class="dash-dropdown__item"
                  :class="{ 'is-active': adminNav.activity.active }"
                  :aria-current="adminNav.activity.active ? 'page' : undefined"
                  role="menuitem"
                  data-testid="nav-activity"
                  @click="closeAllMenus"
                >
                  <ClipboardList :size="15" aria-hidden="true" />
                  <span>{{ adminNav.activity.label }}</span>
                </RouterLink>
                <RouterLink
                  :to="adminNav.settings.to"
                  class="dash-dropdown__item"
                  :class="{ 'is-active': adminNav.settings.active }"
                  :aria-current="adminNav.settings.active ? 'page' : undefined"
                  role="menuitem"
                  data-testid="nav-settings"
                  @click="closeAllMenus"
                >
                  <Settings :size="15" aria-hidden="true" />
                  <span>{{ adminNav.settings.label }}</span>
                </RouterLink>
                <RouterLink
                  :to="adminNav.billing.to"
                  class="dash-dropdown__item"
                  :class="{ 'is-active': adminNav.billing.active }"
                  :aria-current="adminNav.billing.active ? 'page' : undefined"
                  role="menuitem"
                  data-testid="nav-billing"
                  @click="closeAllMenus"
                >
                  <CreditCard :size="15" aria-hidden="true" />
                  <span>{{ adminNav.billing.label }}</span>
                </RouterLink>
              </div>

              <div v-if="workspaces.length > 0" class="dash-dropdown__section">
                <p class="dash-dropdown__label">{{ homeCopy.workspaceMenuSwitch }}</p>
                <RouterLink
                  v-for="ws in workspaces"
                  :key="ws.id"
                  :to="ws.to"
                  class="dash-dropdown__item dash-dropdown__ws-row"
                  :class="{ 'is-active': ws.id === currentWorkspaceId }"
                  role="menuitem"
                  @click="closeAllMenus"
                >
                  <span class="dash-dropdown__ws-dot" aria-hidden="true">{{ ws.name.charAt(0).toUpperCase() }}</span>
                  <span class="dash-dropdown__ws-info">
                    <span class="dash-dropdown__ws-row-name">{{ ws.name }}</span>
                    <span class="dash-dropdown__ws-row-role">{{ ws.roleLabel }}</span>
                  </span>
                  <Check v-if="ws.id === currentWorkspaceId" :size="14" class="dash-dropdown__check" aria-hidden="true" />
                </RouterLink>
              </div>
            </div>
          </Transition>
        </div>

        <!-- Avatar menu -->
        <div ref="avatarContainer" class="dash-menu-wrap">
          <button
            type="button"
            class="dash-avatar-btn"
            :class="{ 'is-open': avatarOpen }"
            data-testid="avatar-menu-trigger"
            :aria-label="homeCopy.avatarMenuLabel"
            :aria-expanded="avatarOpen"
            aria-haspopup="menu"
            @click="toggleAvatarMenu"
          >
            {{ userInitial }}
          </button>

          <Transition name="menu-pop">
            <div
              v-if="avatarOpen"
              class="dash-dropdown dash-dropdown--avatar"
              role="menu"
              data-testid="avatar-menu-panel"
            >
              <div class="dash-dropdown__head dash-dropdown__head--account">
                <strong v-if="userName" class="dash-dropdown__user-name">{{ userName }}</strong>
                <span v-if="userEmail" class="dash-dropdown__user-email"><bdi dir="ltr">{{ userEmail }}</bdi></span>
              </div>

              <div class="dash-dropdown__section">
                <button
                  type="button"
                  class="dash-dropdown__item dash-dropdown__btn"
                  role="menuitem"
                  data-testid="avatar-theme-toggle"
                  :aria-label="navCopy.toggleTheme"
                  @click="themeStore.toggleTheme()"
                >
                  <Sun v-if="isDark" :size="15" aria-hidden="true" />
                  <Moon v-else :size="15" aria-hidden="true" />
                  <span>{{ homeCopy.themeLabel }}</span>
                  <span class="dash-dropdown__meta">{{ isDark ? homeCopy.themeDark : homeCopy.themeLight }}</span>
                </button>

                <label class="dash-dropdown__locale">
                  <span class="dash-dropdown__locale-label">
                    <Globe :size="15" aria-hidden="true" />
                    <span>{{ homeCopy.languageLabel }}</span>
                  </span>
                  <select
                    class="dash-dropdown__select"
                    data-testid="avatar-locale-select"
                    :aria-label="navCopy.language"
                    :value="locale"
                    @change="onLocaleChange"
                  >
                    <option v-for="item in WEB_LOCALES" :key="item.tag" :value="item.tag">
                      {{ item.nativeName }}
                    </option>
                  </select>
                </label>
              </div>

              <div class="dash-dropdown__section">
                <button
                  type="button"
                  class="dash-dropdown__item dash-dropdown__btn dash-dropdown__btn--danger"
                  role="menuitem"
                  data-testid="avatar-logout"
                  @click="closeAllMenus(); emit('logout')"
                >
                  <LogOut :size="15" aria-hidden="true" />
                  <span>{{ dashCopy.logOut }}</span>
                </button>
              </div>
            </div>
          </Transition>
        </div>
      </div>
    </div>

    <!-- Mobile slide-down drawer -->
    <Transition name="drawer-slide">
      <div
        v-if="mobileOpen"
        id="dashboard-mobile-drawer"
        class="dash-mobile-drawer"
        data-testid="mobile-nav-drawer"
      >
        <div class="dash-mobile-drawer__search">
          <Search :size="14" class="dash-topbar__search-icon" aria-hidden="true" />
          <input
            :value="searchQuery"
            type="search"
            class="dash-topbar__search-input"
            :placeholder="homeCopy.searchPlaceholder"
            :aria-label="homeCopy.searchAriaLabel"
            @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          />
        </div>

        <nav class="dash-mobile-drawer__group" :aria-label="dashCopy.appShellNavigation">
          <RouterLink
            v-for="item in primaryNav"
            :key="item.id"
            :to="item.to"
            class="dash-dropdown__item"
            :class="{ 'is-active': item.active }"
            @click="mobileOpen = false"
          >
            <span>{{ item.label }}</span>
          </RouterLink>
        </nav>

        <div class="dash-mobile-drawer__group">
          <div class="dash-dropdown__ws-meta" style="padding: 4px 8px;">
            <strong class="dash-dropdown__ws-title">{{ workspaceName }}</strong>
            <span v-if="workspacePlan" class="dash-plan-pill" :class="`dash-plan-pill--${workspacePlanId}`" data-testid="mobile-plan-badge">{{ workspacePlan }}</span>
          </div>
          <p class="dash-dropdown__label">{{ homeCopy.workspaceMenuManage }}</p>
          <RouterLink :to="adminNav.members.to" class="dash-dropdown__item" :class="{ 'is-active': adminNav.members.active }" @click="mobileOpen = false">
            <Users :size="15" aria-hidden="true" /><span>{{ adminNav.members.label }}</span>
          </RouterLink>
          <RouterLink :to="adminNav.activity.to" class="dash-dropdown__item" :class="{ 'is-active': adminNav.activity.active }" @click="mobileOpen = false">
            <ClipboardList :size="15" aria-hidden="true" /><span>{{ adminNav.activity.label }}</span>
          </RouterLink>
          <RouterLink :to="adminNav.settings.to" class="dash-dropdown__item" :class="{ 'is-active': adminNav.settings.active }" @click="mobileOpen = false">
            <Settings :size="15" aria-hidden="true" /><span>{{ adminNav.settings.label }}</span>
          </RouterLink>
          <RouterLink :to="adminNav.billing.to" class="dash-dropdown__item" :class="{ 'is-active': adminNav.billing.active }" data-testid="mobile-nav-billing" @click="mobileOpen = false">
            <CreditCard :size="15" aria-hidden="true" /><span>{{ adminNav.billing.label }}</span>
          </RouterLink>
          <RouterLink v-if="upgradeHref" :to="upgradeHref" class="dash-dropdown__upgrade" data-testid="mobile-upgrade-link" @click="mobileOpen = false">
            <Sparkles :size="13" aria-hidden="true" /><span>{{ homeCopy.upgradePlan }}</span>
          </RouterLink>
        </div>

        <div class="dash-mobile-drawer__group">
          <button type="button" class="dash-dropdown__item dash-dropdown__btn" @click="themeStore.toggleTheme()">
            <Sun v-if="isDark" :size="15" aria-hidden="true" />
            <Moon v-else :size="15" aria-hidden="true" />
            <span>{{ homeCopy.themeLabel }}: {{ isDark ? homeCopy.themeDark : homeCopy.themeLight }}</span>
          </button>
          <label class="dash-dropdown__locale">
            <span class="dash-dropdown__locale-label">
              <Globe :size="15" aria-hidden="true" />
              <span>{{ homeCopy.languageLabel }}</span>
            </span>
            <select class="dash-dropdown__select" :aria-label="navCopy.language" :value="locale" @change="onLocaleChange">
              <option v-for="item in WEB_LOCALES" :key="item.tag" :value="item.tag">{{ item.nativeName }}</option>
            </select>
          </label>
          <button type="button" class="dash-dropdown__item dash-dropdown__btn dash-dropdown__btn--danger" @click="mobileOpen = false; emit('logout')">
            <LogOut :size="15" aria-hidden="true" />
            <span>{{ dashCopy.logOut }}</span>
          </button>
        </div>
      </div>
    </Transition>
  </header>
</template>

<style scoped>
.dash-topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  border-bottom: 1px solid var(--color-border);
  background: linear-gradient(180deg, color-mix(in srgb, var(--color-surface-raised) 88%, var(--color-canvas)), var(--color-canvas));
  backdrop-filter: blur(12px);
}

.dash-topbar__inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 56px;
  width: 100%;
  padding: 0 clamp(16px, 2.8vw, 40px);
}

.dash-topbar__left {
  display: flex;
  align-items: center;
  gap: 20px;
  min-width: 0;
}

.dash-topbar__mobile-btn {
  display: none;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 1px solid var(--color-border);
  border-radius: 7px;
  background: transparent;
  color: var(--color-text-primary);
  cursor: pointer;
}

.dash-topbar__brand {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  text-decoration: none;
  color: var(--color-text-primary);
  flex-shrink: 0;
}

.dash-topbar__wordmark {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.dash-topbar__nav {
  display: flex;
  align-items: center;
  gap: 4px;
}

.topbar-nav__link {
  display: inline-flex;
  align-items: center;
  height: 32px;
  padding: 0 12px;
  border-radius: 7px;
  color: var(--color-text-secondary);
  font-size: 14px;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  transition: color 150ms ease, background-color 150ms ease, box-shadow 150ms ease;
}

.topbar-nav__link:hover {
  color: var(--color-text-primary);
  background: color-mix(in srgb, var(--color-surface-raised) 70%, transparent);
}

.topbar-nav__link.is-active {
  color: var(--color-text-primary);
  background: var(--color-surface-raised);
  box-shadow: inset 0 -2px 0 var(--color-brand-amber-ui, #e0a040);
}

.dash-topbar__right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.dash-topbar__search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  width: 240px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-muted);
  transition: border-color 150ms ease, box-shadow 150ms ease;
}

.dash-topbar__search:focus-within {
  border-color: var(--color-brand-amber-ui, #e0a040);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 20%, transparent);
}

.dash-topbar__search-icon {
  flex-shrink: 0;
  color: var(--color-text-muted);
}

.dash-topbar__search-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-primary);
  font-size: 13px;
  outline: none;
}

.dash-topbar__search-input::placeholder {
  color: var(--color-text-muted);
}

.dash-topbar__kbd {
  flex-shrink: 0;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 11px;
  font-weight: 500;
  color: var(--color-text-muted);
  border: 1px solid var(--color-border);
  border-radius: 4px;
  padding: 1px 5px;
}

.dash-menu-wrap {
  position: relative;
}

.dash-ws-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  max-width: 220px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-primary);
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 150ms ease, background-color 150ms ease;
}

.dash-ws-btn:hover,
.dash-ws-btn.is-open {
  border-color: var(--color-border-strong);
  background: var(--color-surface-raised);
}

.dash-ws-btn.is-admin-active {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 55%, var(--color-border));
}

.dash-ws-btn__badge {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  background: #1b3b72;
  color: #dbe6f8;
  font-family: var(--font-family-mono, ui-monospace, monospace);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.dash-ws-btn__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-ws-btn__chev {
  flex-shrink: 0;
  color: var(--color-text-muted);
  transition: transform 150ms ease;
}

.dash-ws-btn.is-open .dash-ws-btn__chev {
  transform: rotate(180deg);
}

.dash-avatar-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 150ms ease, transform 150ms ease;
}

.dash-avatar-btn:hover,
.dash-avatar-btn.is-open {
  border-color: var(--color-brand-amber-ui, #e0a040);
}

.dash-dropdown {
  position: absolute;
  top: calc(100% + 8px);
  inset-inline-end: 0;
  z-index: 60;
  min-width: 260px;
  border-radius: 12px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface);
  box-shadow: 0 20px 50px rgb(0 0 0 / 0.45);
  overflow: hidden;
}

.dash-dropdown--avatar {
  min-width: 248px;
}

.dash-dropdown__head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dash-dropdown__head--account {
  gap: 2px;
}

.dash-dropdown__ws-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dash-dropdown__ws-title,
.dash-dropdown__user-name {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-dropdown__user-email {
  font-size: 12px;
  color: var(--color-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-plan-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-secondary);
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.dash-plan-pill--pro,
.dash-plan-pill--team {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 55%, transparent);
  background: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 14%, transparent);
  color: var(--color-brand-amber-ui, #e0a040);
}

.dash-dropdown__upgrade {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 6px 10px;
  border-radius: 7px;
  background: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 45%, transparent);
  color: var(--color-brand-amber-ui, #e0a040);
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  transition: background-color 150ms ease;
}

.dash-dropdown__upgrade:hover {
  background: color-mix(in srgb, var(--color-brand-amber-ui, #e0a040) 24%, transparent);
}

.dash-dropdown__section {
  padding: 6px;
  border-bottom: 1px solid var(--color-border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dash-dropdown__section:last-child {
  border-bottom: 0;
}

.dash-dropdown__label {
  margin: 0;
  padding: 6px 8px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.dash-dropdown__item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 7px;
  border: 0;
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 13.5px;
  font-weight: 500;
  text-decoration: none;
  text-align: start;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.dash-dropdown__item:hover,
.dash-dropdown__item.is-active {
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
}

.dash-dropdown__item.is-active {
  box-shadow: inset 2px 0 0 var(--color-brand-amber-ui, #e0a040);
}

:global(html[dir='rtl']) .dash-dropdown__item.is-active {
  box-shadow: inset -2px 0 0 var(--color-brand-amber-ui, #e0a040);
}

.dash-dropdown__btn--danger:hover {
  color: var(--sev-critical-fg, #ff6b6b);
}

.dash-dropdown__meta {
  margin-inline-start: auto;
  font-size: 12px;
  color: var(--color-text-muted);
}

.dash-dropdown__ws-dot {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: #1b3b72;
  color: #dbe6f8;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.dash-dropdown__ws-info {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.dash-dropdown__ws-row-name {
  font-size: 13px;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-dropdown__ws-row-role {
  font-size: 11px;
  color: var(--color-text-muted);
}

.dash-dropdown__check {
  color: var(--color-brand-amber-ui, #e0a040);
  flex-shrink: 0;
}

.dash-dropdown__locale {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  font-size: 13.5px;
  color: var(--color-text-secondary);
}

.dash-dropdown__locale-label {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-weight: 500;
}

.dash-dropdown__select {
  appearance: none;
  max-width: 128px;
  padding: 5px 26px 5px 10px;
  border-radius: 6px;
  border: 1px solid var(--color-border-strong);
  background: var(--color-surface-raised);
  color: var(--color-text-primary);
  font-size: 12.5px;
  cursor: pointer;
}

.dash-mobile-drawer {
  display: none;
  padding: 12px 16px 16px;
  border-top: 1px solid var(--color-border);
  background: var(--color-surface);
  flex-direction: column;
  gap: 12px;
}

.dash-mobile-drawer__search {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--color-border);
  background: var(--color-canvas);
}

.dash-mobile-drawer__group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding-top: 8px;
  border-top: 1px solid var(--color-border);
}

.dash-mobile-drawer__group:first-of-type {
  padding-top: 0;
  border-top: 0;
}

/* Menu transitions */
.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 140ms var(--ease-out-expo, ease-out), transform 140ms var(--ease-out-expo, ease-out);
}

.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: opacity 160ms ease, transform 160ms ease;
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

@media (max-width: 960px) {
  .dash-topbar__search {
    width: 170px;
  }
}

@media (max-width: 820px) {
  .dash-topbar__mobile-btn {
    display: inline-flex;
  }
  .dash-topbar__nav,
  .dash-topbar__search {
    display: none;
  }
  .dash-mobile-drawer {
    display: flex;
  }
}
</style>
