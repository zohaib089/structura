<script setup lang="ts">
import { computed } from 'vue'
import { oauthMessages, type OAuthAuthMessageKey } from '../../services/oauth-auth-messages'
import { getOAuthProvider, type OAuthProviderId } from '../../services/oauth-providers'

const props = withDefaults(defineProps<{
  locale: string
  href?: string
  provider?: OAuthProviderId
  errorKey?: OAuthAuthMessageKey
}>(), { href: '', provider: 'github', errorKey: undefined })

const definition = computed(() => getOAuthProvider(props.provider))
const text = computed(() => {
  const copy = oauthMessages(props.locale)
  return props.errorKey ? copy[props.errorKey] : copy[definition.value.labelKey]
})
const segments = computed(() => text.value.split(/(GitHub|Google|GitLab)/))
</script>

<template>
  <a
    v-if="!errorKey"
    class="otp-button github-login oauth-login"
    :href="href"
    :data-testid="provider + '-login'"
  >
    <svg class="github-login__icon" :viewBox="definition.brand.viewBox" width="17" height="17" aria-hidden="true" focusable="false">
      <path v-for="(path, i) in definition.brand.paths" :key="i" :d="path.d" :fill="path.fill" />
    </svg>
    <span><template v-for="(segment, i) in segments" :key="i"><bdi v-if="i % 2 === 1" dir="ltr">{{ segment }}</bdi><template v-else>{{ segment }}</template></template></span>
  </a>
  <span v-else><template v-for="(segment, i) in segments" :key="i"><bdi v-if="i % 2 === 1" dir="ltr">{{ segment }}</bdi><template v-else>{{ segment }}</template></template></span>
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
