<script setup lang="ts">
import { computed } from 'vue'
import { githubMessages, type GithubAuthMessageKey } from '../../services/github-auth-messages'

const props = withDefaults(defineProps<{
  locale: string
  href?: string
  errorKey?: GithubAuthMessageKey
}>(), { href: '', errorKey: undefined })

const text = computed(() => {
  const copy = githubMessages(props.locale)
  return props.errorKey ? copy[props.errorKey] : copy.continue
})
const segments = computed(() => text.value.split('GitHub'))
</script>

<template>
  <a
    v-if="!errorKey"
    class="otp-button github-login"
    :href="href"
    data-testid="github-login"
  >
    <svg class="github-login__icon" viewBox="0 0 16 16" width="17" height="17" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
    <span><template v-for="(segment, i) in segments" :key="i"><bdi v-if="i > 0" dir="ltr">GitHub</bdi>{{ segment }}</template></span>
  </a>
  <span v-else><template v-for="(segment, i) in segments" :key="i"><bdi v-if="i > 0" dir="ltr">GitHub</bdi>{{ segment }}</template></span>
</template>

<style scoped>
.github-login {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  inline-size: 100%;
  min-block-size: 40px;
  padding: 0 14px;
  border: 1px solid var(--v2-edge-strong, var(--gray-5, #3a4049));
  border-radius: 10px;
  background: var(--v2-control, rgb(255 255 255 / 0.02));
  box-shadow: var(--v2-specular-sm, none);
  backdrop-filter: blur(12px);
  color: var(--v2-text, var(--gray-10, #e6e8eb));
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.4;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease;
}
.github-login:hover {
  border-color: var(--v2-amber, #e0a040);
  background: var(--v2-hover);
}
.github-login:focus-visible {
  outline: 2px solid var(--v2-amber, #e0a040);
  outline-offset: 2px;
}
.github-login__icon {
  flex: none;
}
[lang='ur'] .github-login,
[lang='hi'] .github-login {
  letter-spacing: normal;
  line-height: 1.9;
  text-transform: none;
  min-block-size: 44px;
  padding-block: 4px;
}
@media (prefers-reduced-motion: reduce) {
  .github-login { transition: none; }
}
</style>
