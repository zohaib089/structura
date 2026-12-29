<script setup lang="ts">
import { computed } from 'vue'
import { oauthLoginConfig, oauthStartUrl } from '../../services/oauth-auth'
import { OAUTH_PROVIDERS } from '../../services/oauth-providers'
import type { WebLocale } from '../../services/locale'
import OAuthLoginButton from './OAuthLoginButton.vue'

const props = defineProps<{
  locale: WebLocale
  redirect?: unknown
  invitation?: unknown
}>()

const enabled = computed(() => OAUTH_PROVIDERS
  .filter(provider => oauthLoginConfig.value?.[provider.id] === true)
  .map(provider => ({
    ...provider,
    href: oauthStartUrl(provider.id, props.locale, props.redirect, props.invitation)
  })))
</script>

<template>
  <div v-if="enabled.length" class="oauth-login-list" data-testid="oauth-login-list">
    <OAuthLoginButton
      v-for="provider in enabled"
      :key="provider.id"
      :provider="provider.id"
      :locale="locale"
      :href="provider.href"
    />
  </div>
</template>

<style scoped>
.oauth-login-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  inline-size: 100%;
  min-inline-size: 0;
}
</style>
