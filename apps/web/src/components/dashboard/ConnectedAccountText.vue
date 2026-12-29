<script setup lang="ts">
import { computed } from 'vue'
import { connectedAccountMessages, type ConnectedAccountMessageKey } from '../../services/connected-accounts-messages'
import { getOAuthProvider, type OAuthProviderId } from '../../services/oauth-providers'

const props = defineProps<{
  locale: string
  message: ConnectedAccountMessageKey
  provider?: OAuthProviderId | undefined
}>()

const chunks = computed(() => connectedAccountMessages(props.locale)[props.message].split('{provider}'))
</script>

<template>
  <span><template v-for="(chunk, i) in chunks" :key="i"><bdi v-if="i > 0 && provider" dir="ltr">{{ getOAuthProvider(provider).name }}</bdi>{{ chunk }}</template></span>
</template>
