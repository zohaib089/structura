<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import {
  ChevronDown,
  Globe,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Sun,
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
  scanTo?: string
  workspaceName: string
  currentSectionLabel: string
  mobileOpen: boolean
  userName: string
  userEmail: string
  searchQuery: string
}>()

const emit = defineEmits<{
  'update:searchQuery': [value: string]
  'toggle-mobile': []
  logout: []
}>()

const route = useRoute()
const router = useRouter()
const themeStore = useThemeStore()
const homeCopy = computed(() => dashboardHomeMessages(props.locale))
const dashCopy = computed(() => dashboardMessages(props.locale))
const navCopy = computed(() => navigationMessages(props.locale))

const avatarOpen = ref(false)
const avatarContainer = ref<HTMLElement | null>(null)
const searchInput = ref<HTMLInputElement | null>(null)

const isDark = computed(() => themeStore.theme === 'dark')

const userInitial = computed(() => {
  const source = props.userName.trim() || props.userEmail.trim()
  const ch = source.charAt(0)
  return ch ? ch.toUpperCase() : 'U'
})

function toggleAvatarMenu() {
  avatarOpen.value = !avatarOpen.value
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
  avatarOpen.value = false
  await router.push({
    path: `/${target.value}${suffix}`,
    query: route.query,
    hash: route.hash
  })
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Node)) return
  if (avatarOpen.value && avatarContainer.value && !avatarContainer.value.contains(target)) {
    avatarOpen.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    avatarOpen.value = false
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
    avatarOpen.value = false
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
          @click="emit('toggle-mobile')"
        >
          <X v-if="mobileOpen" :size="18" aria-hidden="true" />
          <Menu v-else :size="18" aria-hidden="true" />
        </button>

        <RouterLink :to="homeTo ?? '/'" class="dash-topbar__mobile-brand">
          <BrandMark :size="24" />
          <span>{{ BRAND.name }}</span>
        </RouterLink>

        <div class="dash-topbar__crumb" aria-label="Breadcrumb">
          <RouterLink :to="homeTo ?? '/'" class="dash-topbar__crumb-ws">
            {{ workspaceName }}
          </RouterLink>
          <span class="dash-topbar__crumb-sep" aria-hidden="true">/</span>
          <span class="dash-topbar__crumb-page">{{ currentSectionLabel }}</span>
        </div>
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

        <RouterLink
          v-if="scanTo"
          :to="scanTo"
          class="dash-topbar__scan-cta"
          data-testid="topbar-scan-cta"
        >
          <Plus :size="14" aria-hidden="true" />
          <span>{{ homeCopy.scanRepo }}</span>
        </RouterLink>

        <button
          type="button"
          class="dash-topbar__icon-btn"
          :aria-label="isDark ? homeCopy.themeLight : homeCopy.themeDark"
          :title="isDark ? homeCopy.themeLight : homeCopy.themeDark"
          data-testid="topbar-theme-toggle"
          @click="themeStore.toggleTheme()"
        >
          <Sun v-if="isDark" :size="16" aria-hidden="true" />
          <Moon v-else :size="16" aria-hidden="true" />
        </button>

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
            <span class="dash-avatar-btn__circle" aria-hidden="true">{{ userInitial }}</span>
            <ChevronDown :size="13" class="dash-avatar-btn__chev" aria-hidden="true" />
          </button>

          <Transition name="menu-pop">
            <div
              v-if="avatarOpen"
              class="dash-dropdown dash-dropdown--avatar"
              role="menu"
              data-testid="avatar-menu-panel"
            >
              <div class="dash-dropdown__head dash-dropdown__head--account">
                <p class="dash-dropdown__label">{{ homeCopy.accountSection }}</p>
                <strong class="dash-dropdown__account-name">{{ userName || userEmail }}</strong>
                <span v-if="userEmail" class="dash-dropdown__account-email">{{ userEmail }}</span>
              </div>

              <div class="dash-dropdown__section">
                <button
                  type="button"
                  class="dash-dropdown__item dash-dropdown__item--btn"
                  role="menuitem"
                  data-testid="avatar-theme-toggle"
                  @click="themeStore.toggleTheme()"
                >
                  <Sun v-if="isDark" :size="15" aria-hidden="true" />
                  <Moon v-else :size="15" aria-hidden="true" />
                  <span>{{ homeCopy.themeLabel }}: {{ isDark ? homeCopy.themeDark : homeCopy.themeLight }}</span>
                </button>

                <label class="dash-dropdown__locale">
                  <Globe :size="15" aria-hidden="true" />
                  <span class="dash-dropdown__locale-text">{{ homeCopy.languageLabel }}</span>
                  <select
                    :value="locale"
                    class="dash-dropdown__select"
                    data-testid="avatar-locale-select"
                    :aria-label="navCopy.language"
                    @change="onLocaleChange"
                  >
                    <option v-for="item in WEB_LOCALES" :key="item.tag" :value="item.tag">
                      {{ item.nativeName }}
                    </option>
                  </select>
                </label>
              </div>

              <div class="dash-dropdown__section dash-dropdown__section--foot">
                <button
                  type="button"
                  class="dash-dropdown__item dash-dropdown__item--btn dash-dropdown__item--danger"
                  role="menuitem"
                  data-testid="avatar-logout"
                  @click="avatarOpen = false; emit('logout')"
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
  </header>
</template>

<style scoped>
.dash-topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  width: 100%;
  height: 56px;
  border-bottom: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
  background: rgb(11 11 13 / 0.82);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
}

.dash-topbar__inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  height: 100%;
  padding-inline: clamp(14px, 2.2vw, 28px);
}

.dash-topbar__left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.dash-topbar__mobile-btn {
  display: none;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.1));
  border-radius: 8px;
  background: var(--surface-glass, rgb(255 255 255 / 0.04));
  color: var(--color-text-primary);
  cursor: pointer;
}

.dash-topbar__mobile-brand {
  display: none;
  align-items: center;
  gap: 8px;
  color: var(--color-text-primary);
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
}

.dash-topbar__crumb {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 13.5px;
}

.dash-topbar__crumb-ws {
  color: var(--color-text-secondary);
  text-decoration: none;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 200px;
}

.dash-topbar__crumb-ws:hover {
  color: var(--color-text-primary);
}

.dash-topbar__crumb-sep {
  color: var(--color-text-muted);
}

.dash-topbar__crumb-page {
  font-weight: 600;
  color: var(--color-text-primary);
  white-space: nowrap;
}

.dash-topbar__right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dash-topbar__search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: clamp(180px, 22vw, 280px);
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.09));
  border-radius: 9px;
  background: var(--surface-glass, rgb(255 255 255 / 0.04));
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.dash-topbar__search:focus-within {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 55%, transparent);
  box-shadow: 0 0 0 3px rgb(212 168 83 / 0.14);
}

.dash-topbar__search-icon {
  flex: none;
  color: var(--color-text-muted);
}

.dash-topbar__search-input {
  flex: 1 1 auto;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.dash-topbar__search-input::placeholder {
  color: var(--color-text-muted);
}

.dash-topbar__kbd {
  flex: none;
  padding: 2px 6px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.1));
  border-radius: 5px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--color-text-muted);
}

.dash-topbar__scan-cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border-radius: 9px;
  background: var(--color-brand-amber-ui, #d4a853);
  color: #0b0b0d;
  font-size: 12.5px;
  font-weight: 600;
  text-decoration: none;
  white-space: nowrap;
  transition: filter 140ms ease, transform 140ms ease, box-shadow 140ms ease;
}

.dash-topbar__scan-cta:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
  box-shadow: 0 6px 18px rgb(212 168 83 / 0.24);
}

.dash-topbar__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.09));
  border-radius: 9px;
  background: var(--surface-glass, rgb(255 255 255 / 0.04));
  color: var(--color-text-secondary);
  cursor: pointer;
  transition: color 140ms ease, border-color 140ms ease, background 140ms ease;
}

.dash-topbar__icon-btn:hover {
  color: var(--color-text-primary);
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 45%, transparent);
}

/* Avatar menu */
.dash-menu-wrap {
  position: relative;
}

.dash-avatar-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 3px 8px 3px 4px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.09));
  border-radius: 999px;
  background: var(--surface-glass, rgb(255 255 255 / 0.04));
  color: var(--color-text-primary);
  cursor: pointer;
  transition: border-color 140ms ease;
}

.dash-avatar-btn:hover,
.dash-avatar-btn.is-open {
  border-color: color-mix(in srgb, var(--color-brand-amber-ui, #d4a853) 50%, transparent);
}

.dash-avatar-btn__circle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgb(212 168 83 / 0.3), rgb(212 168 83 / 0.12));
  color: var(--color-brand-amber-ui, #d4a853);
  font-size: 12px;
  font-weight: 700;
}

.dash-avatar-btn__chev {
  color: var(--color-text-muted);
}

.dash-dropdown {
  position: absolute;
  top: calc(100% + 8px);
  inset-inline-end: 0;
  z-index: 60;
  width: 256px;
  padding: 10px;
  border-radius: 12px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.12));
  background: var(--color-surface-elevated, #13151a);
  box-shadow: 0 18px 44px rgb(0 0 0 / 0.48);
  backdrop-filter: blur(18px);
}

.dash-dropdown__head--account {
  display: grid;
  gap: 2px;
  padding: 4px 6px 10px;
  border-bottom: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
}

.dash-dropdown__label {
  margin: 0 0 2px;
  font-size: 11px;
  font-weight: 600;
  color: var(--color-text-muted);
}

.dash-dropdown__account-name {
  font-size: 13.5px;
  color: var(--color-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-dropdown__account-email {
  font-size: 12px;
  color: var(--color-text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dash-dropdown__section {
  display: grid;
  gap: 4px;
  padding-top: 8px;
}

.dash-dropdown__section--foot {
  margin-top: 6px;
  border-top: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.08));
}

.dash-dropdown__item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-primary);
  font: inherit;
  font-size: 13px;
  text-align: start;
  text-decoration: none;
  cursor: pointer;
}

.dash-dropdown__item:hover {
  background: var(--surface-glass, rgb(255 255 255 / 0.06));
}

.dash-dropdown__item--danger {
  color: var(--color-danger, #f97066);
}

.dash-dropdown__locale {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 8px;
  color: var(--color-text-primary);
  font-size: 13px;
}

.dash-dropdown__locale::after {
  content: '';
  position: absolute;
  inset-inline-end: 18px;
  top: 50%;
  width: 6px;
  height: 6px;
  border-inline-end: 1.5px solid var(--color-text-muted);
  border-bottom: 1.5px solid var(--color-text-muted);
  transform: translateY(-65%) rotate(45deg);
  pointer-events: none;
}

.dash-dropdown__locale-text {
  flex: none;
  color: var(--color-text-secondary);
}

.dash-dropdown__select {
  appearance: none;
  flex: 1 1 auto;
  min-width: 0;
  padding: 4px 6px;
  padding-inline-end: 26px;
  border: 1px solid var(--surface-glass-border, rgb(255 255 255 / 0.1));
  border-radius: 6px;
  background: var(--color-surface, #0e1015);
  color: var(--color-text-primary);
  font: inherit;
  font-size: 12.5px;
}

.menu-pop-enter-active,
.menu-pop-leave-active {
  transition: opacity 150ms ease, transform 150ms var(--ease-out-expo, cubic-bezier(0.16, 1, 0.3, 1));
}
.menu-pop-enter-from,
.menu-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

@media (max-width: 959px) {
  .dash-topbar__mobile-btn,
  .dash-topbar__mobile-brand {
    display: inline-flex;
  }

  .dash-topbar__crumb,
  .dash-topbar__search,
  .dash-topbar__scan-cta {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dash-topbar__scan-cta,
  .dash-topbar__icon-btn,
  .menu-pop-enter-active,
  .menu-pop-leave-active {
    transition: none;
  }
}
</style>

<style>
html[data-theme='light'] .dash-topbar {
  background: rgb(255 255 255 / 0.92);
  border-bottom-color: rgb(15 23 42 / 0.1);
}

html[data-theme='light'] .dash-topbar__search,
html[data-theme='light'] .dash-topbar__icon-btn,
html[data-theme='light'] .dash-avatar-btn {
  background: #f8fafc;
  border-color: rgb(15 23 42 / 0.12);
  color: #0f172a;
}

html[data-theme='light'] .dash-dropdown {
  background: #ffffff;
  border-color: rgb(15 23 42 / 0.12);
  box-shadow: 0 16px 38px rgb(15 23 42 / 0.14);
}

html[data-theme='light'] .dash-dropdown__select {
  background: #f8fafc;
  border-color: rgb(15 23 42 / 0.14);
}
</style>
