<script setup lang="ts">
import { localViewerPanelPrefs } from '../services/viewer-panel-pref'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import ViewerApp from '../viewer/ViewerApp.vue'
import { useThemeStore } from '../stores/theme'
import { isSupportedWebLocale, readLocalePreference, resolvePreferredWebLocale } from '../services/locale'
import '../viewer/viewer-base.css'

const route = useRoute()
const themeStore = useThemeStore()
const { theme } = storeToRefs(themeStore)

const locale = computed(() => {
  const routeLocale = route.params.locale
  if (typeof routeLocale === 'string' && isSupportedWebLocale(routeLocale)) return routeLocale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})
</script>

<template>
  <ViewerApp :locale="locale" boot-sample :shell-theme="theme" :panel-prefs="localViewerPanelPrefs" @toggle-theme="themeStore.toggleTheme()" />
</template>
