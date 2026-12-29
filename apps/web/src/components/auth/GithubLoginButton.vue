<script setup lang="ts">
import type { GithubAuthMessageKey } from '../../services/github-auth-messages'
import OAuthLoginButton from './OAuthLoginButton.vue'

withDefaults(defineProps<{
  locale: string
  href?: string
  errorKey?: GithubAuthMessageKey
}>(), { href: '', errorKey: undefined })
</script>

<template>
  <OAuthLoginButton provider="github" :locale="locale" :href="href" :error-key="errorKey && errorKey !== 'continue' ? errorKey : undefined" />
</template>
