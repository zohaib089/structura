<script setup lang="ts">
import { computed } from 'vue'
import { resolveNodeLanguageIcon } from '../file-lang-icon'

const props = defineProps<{ path?: string; label: string; kind?: string; nucleus?: boolean }>()
const icon = computed(() => resolveNodeLanguageIcon(props.path ?? '', props.label, props.kind))
const fontSize = computed(() => icon.value.shortMark.length >= 3 ? 11 : icon.value.shortMark.length === 2 ? 15 : 18)
</script>

<template>
  <svg
    class="file-lang-icon"
    :class="{ 'file-lang-icon--nucleus': nucleus }"
    viewBox="0 0 32 32"
    width="24"
    height="24"
    role="img"
    :aria-label="icon.label"
    :data-lang-icon="icon.id"
    :style="{ '--lang-accent': icon.accent, '--lang-light-accent': icon.lightAccent }"
    focusable="false"
    xmlns="http://www.w3.org/2000/svg"
  >
    <title>{{ icon.label }}</title>
    <circle v-if="nucleus" class="nucleus-plate" cx="16" cy="16" r="16" />
    <g :transform="nucleus ? 'translate(4 4) scale(0.75)' : undefined">
      <g v-if="icon.badge">
        <rect x="1" y="3" width="30" height="26" rx="5" fill="currentColor" />
        <text x="16" y="16.5" :font-size="fontSize" class="badge-text">{{ icon.shortMark }}</text>
      </g>
      <g v-else-if="icon.id === 'angular'">
        <path d="M16 1.5 30 6.5l-2.2 16.2L16 30.5 4.2 22.7 2 6.5Z" fill="currentColor" />
        <path d="M16 6.5 8.8 23h3.4l1.4-3.6h4.8l1.4 3.6h3.4L16 6.5Zm0 6.8 1.5 3.6h-3L16 13.3Z" fill="#fff" fill-rule="evenodd" />
      </g>
      <g v-else-if="icon.id === 'react'">
        <g fill="none" stroke="currentColor" stroke-width="2.1">
          <ellipse cx="16" cy="16" rx="14" ry="5.6" />
          <ellipse cx="16" cy="16" rx="14" ry="5.6" transform="rotate(60 16 16)" />
          <ellipse cx="16" cy="16" rx="14" ry="5.6" transform="rotate(120 16 16)" />
        </g>
        <circle cx="16" cy="16" r="2.8" fill="currentColor" />
      </g>
      <g v-else-if="icon.id === 'vue'">
        <path d="M1 4h7l8 13.5L24 4h7L16 29 1 4Z" fill="currentColor" />
        <path d="M8 4h4.8L16 9.5 19.2 4H24l-8 13.5L8 4Z" class="vue-inner" />
      </g>
      <g v-else-if="icon.id === 'python'">
        <path d="M15.8 2C9.5 2 10 4.8 10 4.8v4.1h6.2v1.3H7.5S2 9.6 2 16s4.8 6.1 4.8 6.1h3v-4.1s-.2-5.3 5.1-5.3h5.3s5 .1 5-4.8V6.8S25.9 2 15.8 2Z" fill="currentColor" />
        <path class="python-gold" d="M16.2 30c6.3 0 5.8-2.8 5.8-2.8v-4.1h-6.2v-1.3h8.7S30 22.4 30 16s-4.8-6.1-4.8-6.1h-3V14s.2 5.3-5.1 5.3H11s-5-.1-5 4.8v2.1S6.1 30 16.2 30Z" />
        <circle cx="13.2" cy="5.8" r="1.2" fill="#fff" />
        <circle cx="18.8" cy="26.2" r="1.2" fill="#fff" />
      </g>
      <g v-else-if="icon.id === 'rust'">
        <path d="m14 1 4 0 1 3.5 3.2 1.3 3.2-1.7 2.8 2.8-1.7 3.2 1.3 3.2L31 14.3v4l-3.2 1-1.3 3.2 1.7 3.2-2.8 2.8-3.2-1.7-3.2 1.3-1 2.9h-4l-1-2.9-3.2-1.3-3.2 1.7-2.8-2.8 1.7-3.2-1.3-3.2L1 18.3v-4l3.2-1.2 1.3-3.2-1.7-3.2 2.8-2.8 3.2 1.7L13 4.5 14 1Z" fill="currentColor" />
        <text x="16" y="16.5" font-size="13" class="badge-text">Rs</text>
      </g>
      <g v-else-if="icon.id === 'java'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 10c-3-3 3-4 0-8M18 10c-3-3 3-4 0-8" />
        <path d="M5 13h18v7a7 7 0 0 1-7 7h-4a7 7 0 0 1-7-7v-7Z" fill="currentColor" />
        <path d="M23 15h2a4 4 0 0 1 0 8h-3M3 30h24" />
      </g>
      <g v-else-if="icon.id === 'perl'">
        <path d="M9 3h14l8 13-8 13H9L1 16 9 3Z" fill="currentColor" />
        <text x="16" y="16.5" font-size="14" class="badge-text">Pl</text>
      </g>
      <g v-else-if="icon.id === 'sql'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <ellipse cx="16" cy="7" rx="11" ry="4.5" fill="currentColor" />
        <path d="M5 7v18c0 2.5 4.9 4.5 11 4.5S27 27.5 27 25V7M5 16c0 2.5 4.9 4.5 11 4.5S27 18.5 27 16" />
      </g>
      <g v-else-if="icon.id === 'json'" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 4H9a3 3 0 0 0-3 3v5c0 2-1 4-4 4 3 0 4 2 4 4v5a3 3 0 0 0 3 3h3M20 4h3a3 3 0 0 1 3 3v5c0 2 1 4 4 4-3 0-4 2-4 4v5a3 3 0 0 1-3 3h-3" />
      </g>
      <g v-else-if="icon.id === 'shell'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
        <rect x="2" y="4" width="28" height="24" rx="4" />
        <path d="m8 11 6 5-6 5m10 0h7" />
      </g>
      <g v-else-if="icon.id === 'ruby'">
        <path d="m9 3 14 0 8 9-15 18L1 12l8-9Z" fill="currentColor" />
        <text x="16" y="16" font-size="12" class="badge-text">Rb</text>
      </g>
      <g v-else-if="icon.id === 'kotlin'">
        <path d="M3 3h26L16 16l13 13H3V3Z" fill="currentColor" />
      </g>
      <g v-else-if="icon.id === 'docker'" fill="currentColor">
        <path d="M4 12h5v5H4zm6 0h5v5h-5zm6 0h5v5h-5zm-6-6h5v5h-5zm6 0h5v5h-5zm0-6h5v5h-5z" />
        <path d="M2 18h25c1-3 3-4 5-3l-2 3c-1 8-7 12-15 12C7 30 3 25 2 18Z" />
      </g>
      <g v-else-if="icon.id === 'graphql'" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">
        <path d="M16 3 28 10v13l-12 7-12-7V10L16 3ZM4 23h24L16 3 4 23Z" />
        <g fill="currentColor" stroke="none">
          <circle cx="16" cy="3" r="2.7" /><circle cx="28" cy="10" r="2.7" /><circle cx="28" cy="23" r="2.7" />
          <circle cx="16" cy="30" r="2" /><circle cx="4" cy="23" r="2.7" /><circle cx="4" cy="10" r="2.7" />
        </g>
      </g>
      <g v-else-if="icon.id === 'config'" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
        <path d="M4 8h24M4 16h24M4 24h24" />
        <circle cx="11" cy="8" r="3" class="control-knob" />
        <circle cx="21" cy="16" r="3" class="control-knob" />
        <circle cx="13" cy="24" r="3" class="control-knob" />
      </g>
      <g v-else-if="icon.id === 'external'" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="m16 3 12 6.5v13L16 29 4 22.5v-13L16 3ZM4 9.5l12 7 12-7M16 16.5V29" />
      </g>
      <g v-else-if="icon.id === 'unresolved'" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
        <circle cx="16" cy="16" r="13" stroke-dasharray="4 3" />
        <path d="M12 12a4 4 0 1 1 6 3.5c-1.5.8-2 1.7-2 3.5" />
        <circle cx="16" cy="23" r="1.3" fill="currentColor" stroke="none" />
      </g>
      <g v-else fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M7 2h12l7 7v21H7V2Zm12 0v8h7M11 16h11M11 22h11" />
      </g>
    </g>
  </svg>
</template>

<style scoped>
.file-lang-icon {
  display: block;
  flex: none;
  inline-size: 76%;
  block-size: 76%;
  color: var(--lang-accent);
  text-transform: none;
  letter-spacing: normal;
  pointer-events: none;
  direction: ltr;
  overflow: visible;
}
.file-lang-icon--nucleus { inline-size: 78%; block-size: 78%; }
text {
  font-family: Arial, Helvetica, sans-serif;
  font-weight: 800;
  text-anchor: middle;
  dominant-baseline: central;
  text-transform: none;
  letter-spacing: 0;
}
.nucleus-plate { fill: #101a2e; }
.vue-inner { fill: #c4d3e8; }
.python-gold { fill: #ffd43b; }
.badge-text { fill: #10131c; }
.control-knob { fill: #101a2e; }
</style>

<style>
[data-theme='light'] .file-lang-icon:not(.file-lang-icon--nucleus):not(.language-mark) { color: var(--lang-light-accent); }
[data-theme='light'] .file-lang-icon:not(.file-lang-icon--nucleus):not(.language-mark) .vue-inner { fill: #35495e; }
[data-theme='light'] .file-lang-icon:not(.file-lang-icon--nucleus):not(.language-mark) .python-gold { fill: #c58b00; }
[data-theme='light'] .file-lang-icon:not(.file-lang-icon--nucleus):not(.language-mark):not([data-lang-icon='javascript']) .badge-text { fill: #fff; }
[data-theme='light'] .file-lang-icon:not(.file-lang-icon--nucleus):not(.language-mark) .control-knob { fill: #fff; }
</style>
