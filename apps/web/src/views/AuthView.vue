<script setup lang="ts">
import { Mail } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AuthField from '../components/auth/AuthField.vue'
import GithubLoginButton from '../components/auth/GithubLoginButton.vue'
import AuthNav from '../components/auth/AuthNav.vue'
import AuthShell from '../components/auth/AuthShell.vue'
import InlineAlert from '../components/ui/InlineAlert.vue'
import InlineSpinner from '../components/ui/InlineSpinner.vue'
import { safeRedirectPath } from '../router/redirect'
import { authCoreMessages } from '../services/auth-core-messages'
import {
  deleteAccount,
  loginUser,
  requestPasswordReset,
  resendVerificationCode,
  resetPassword,
  sendOtpCode,
  signupUser,
  verifyEmail,
  verifyOtp,
  type AuthAccountType
} from '../services/auth'
import { isSupportedWebLocale, localizedPath, readLocalePreference, resolvePreferredWebLocale } from '../services/locale'
import { githubLoginConfig, githubStartUrl, preloadGithubLoginConfig } from '../services/github-auth'
import { githubErrorKey, type GithubAuthMessageKey } from '../services/github-auth-messages'

type AuthView = 'login' | 'signup' | 'forgot-password' | 'reset-password' | 'verify-email' | 'otp' | 'delete-account'

const route = useRoute()
const router = useRouter()
const routeLocale = computed(() => {
  const locale = route.params.locale
  if (typeof locale === 'string' && isSupportedWebLocale(locale)) return locale
  return resolvePreferredWebLocale(readLocalePreference(), navigator.languages)
})
const coreMessages = computed(() => authCoreMessages(routeLocale.value))

const accountType = ref<AuthAccountType>(route.query.plan === 'enterprise' ? 'enterprise' : 'individual')
const fullName = ref('')
const email = ref('')
const company = ref('')
const password = ref('')
const confirmPassword = ref('')
const resetPasswordValue = ref('')
const confirmResetPassword = ref('')
const rememberMe = ref(true)
const acceptTerms = ref(false)
const verificationCode = ref('')
const otpCode = ref('')
const deletePassword = ref('')
const deleteConfirmed = ref(false)
const verificationSent = ref(false)
const isSubmitting = ref(false)
const formMessage = ref('')
const formError = ref('')
const githubError = ref<GithubAuthMessageKey | null>(null)
const githubEnabled = computed(() => githubLoginConfig.value === true)
const githubHref = computed(() => githubStartUrl(routeLocale.value, route.query.redirect, route.query.invitation))

if (githubLoginConfig.value === null) void preloadGithubLoginConfig()

const activeView = computed<AuthView>(() => {
  const value = route.params.view
  if (
    value === 'signup' ||
    value === 'forgot-password' ||
    value === 'reset-password' ||
    value === 'verify-email' ||
    value === 'otp' ||
    value === 'delete-account'
  ) {
    return value
  }

  return 'login'
})

const routeEmail = computed(() => (
  typeof route.query.email === 'string' ? route.query.email : ''
))

watch(
  () => route.query.plan,
  (plan) => {
    accountType.value = plan === 'enterprise' ? 'enterprise' : 'individual'
  },
  { immediate: true }
)

watch(
  routeEmail,
  (value) => {
    if (value) email.value = value
  },
  { immediate: true }
)

watch(
  () => route.params.view,
  () => {
    formMessage.value = ''
    formError.value = ''
    githubError.value = null
    verificationSent.value = false
  },
  { immediate: true }
)

watch(
  () => route.query.notice,
  (notice) => {
    if (typeof notice === 'string') formMessage.value = notice
  },
  { immediate: true }
)

watch(
  () => route.query.error,
  (error) => {
    if (error === undefined) return
    githubError.value = githubErrorKey(error)
    const url = new URL(window.location.href)
    url.searchParams.delete('error')
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
  },
  { immediate: true }
)

function preservedQuery(extra: Record<string, string | undefined> = {}) {
  const query: Record<string, string> = {}
  if (accountType.value === 'enterprise') query.plan = 'enterprise'
  if (typeof route.query.invitation === 'string' && route.query.invitation) {
    query.invitation = route.query.invitation
  }
  const redirect = safeRedirectPath(route.query.redirect)
  if (redirect) query.redirect = redirect
  for (const [k, v] of Object.entries(extra)) {
    if (v) query[k] = v
    else delete query[k]
  }
  return query
}

function setAccountType(type: AuthAccountType) {
  accountType.value = type
  const query = preservedQuery({ plan: type === 'enterprise' ? 'enterprise' : undefined })
  router.replace({ path: localizedPath(routeLocale.value, `/auth/${activeView.value}`), query })
}

function setView(view: AuthView) {
  const query = preservedQuery()
  router.push({ path: localizedPath(routeLocale.value, `/auth/${view}`), query })
}

function navigatePostAuth() {
  const invitation = typeof route.query.invitation === 'string' ? route.query.invitation : ''
  const back = safeRedirectPath(route.query.redirect)
  if (back) {
    router.push(back)
    return
  }
  router.push({
    path: localizedPath(routeLocale.value, '/dashboard'),
    query: invitation ? { invitation } : {}
  })
}

async function handleResendCode() {
  formError.value = ''
  formMessage.value = ''
  isSubmitting.value = true

  try {
    const result = await resendVerificationCode(email.value)
    if (!result.success) {
      formError.value = result.message
      return
    }
    formMessage.value = result.message
  } finally {
    isSubmitting.value = false
  }
}

async function handleOtpFlow() {
  formError.value = ''
  formMessage.value = ''
  isSubmitting.value = true

  try {
    const result = await sendOtpCode(email.value)
    if (!result.success) {
      formError.value = result.message
      return
    }
    formMessage.value = result.message
    router.push({
      path: localizedPath(routeLocale.value, '/auth/otp'),
      query: preservedQuery({ email: email.value })
    })
  } finally {
    isSubmitting.value = false
  }
}

async function handleSubmit() {
  formError.value = ''
  githubError.value = null
  formMessage.value = ''
  isSubmitting.value = true

  try {
    if (activeView.value === 'login') {
      const result = await loginUser({ email: email.value, password: password.value })
      if (!result.success) {
        formError.value = result.message
        return
      }
      formMessage.value = result.message
      navigatePostAuth()
      return
    }

    if (activeView.value === 'signup') {
      if (!acceptTerms.value) {
        formError.value = coreMessages.value.acceptTermsError
        return
      }
      if (password.value !== confirmPassword.value) {
        formError.value = coreMessages.value.passwordsMismatch
        return
      }

      const result = await signupUser({
        fullName: fullName.value,
        email: email.value,
        company: company.value,
        accountType: accountType.value,
        password: password.value
      })

      if (!result.success) {
        formError.value = result.message
        return
      }

      formMessage.value = coreMessages.value.signupSuccess
      router.push({
        path: localizedPath(routeLocale.value, '/auth/verify-email'),
        query: { email: email.value, ...preservedQuery() }
      })
      return
    }

    if (activeView.value === 'forgot-password') {
      const result = await requestPasswordReset(email.value)
      if (!result.success) {
        formError.value = result.message
        return
      }
      verificationSent.value = true
      formMessage.value = result.message
      return
    }

    if (activeView.value === 'reset-password') {
      if (resetPasswordValue.value !== confirmResetPassword.value) {
        formError.value = coreMessages.value.passwordsMismatch
        return
      }

      const token = typeof route.query.token === 'string' ? route.query.token : ''
      const result = await resetPassword(email.value, token, resetPasswordValue.value)
      if (!result.success) {
        formError.value = result.message
        return
      }

      formMessage.value = result.message
      router.push({
        path: localizedPath(routeLocale.value, '/auth/login'),
        query: preservedQuery()
      })
      return
    }

    if (activeView.value === 'verify-email') {
      const result = await verifyEmail(email.value, verificationCode.value)
      if (!result.success) {
        formError.value = result.message
        return
      }

      formMessage.value = result.message
      router.push({
        path: localizedPath(routeLocale.value, '/auth/login'),
        query: preservedQuery()
      })
      return
    }

    if (activeView.value === 'otp') {
      const result = await verifyOtp(email.value, otpCode.value)
      if (!result.success) {
        formError.value = result.message
        return
      }

      formMessage.value = result.message
      navigatePostAuth()
      return
    }

    if (activeView.value === 'delete-account') {
      if (!deleteConfirmed.value) {
        formError.value = coreMessages.value.confirmDeleteWarning
        return
      }

      const result = await deleteAccount(email.value, deletePassword.value)
      if (!result.success) {
        formError.value = result.message
        return
      }

      formMessage.value = result.message
      router.push(localizedPath(routeLocale.value, '/auth/login'))
    }
  } finally {
    isSubmitting.value = false
  }
}

const activeTitle = computed(() => activeView.value === 'login'
  ? coreMessages.value.loginTitle
  : activeView.value === 'signup'
    ? coreMessages.value.signupTitle
    : activeView.value === 'forgot-password'
      ? coreMessages.value.forgotPasswordTitle
      : activeView.value === 'reset-password'
        ? coreMessages.value.resetPasswordTitle
        : activeView.value === 'verify-email'
          ? coreMessages.value.verifyEmailTitle
          : activeView.value === 'otp'
            ? coreMessages.value.otpTitle
            : coreMessages.value.deleteAccountTitle)

const activeSubtitle = computed(() => activeView.value === 'login'
  ? coreMessages.value.loginSubtitle
  : activeView.value === 'signup'
    ? coreMessages.value.signupSubtitle
    : activeView.value === 'forgot-password'
      ? coreMessages.value.forgotPasswordSubtitle
      : activeView.value === 'reset-password'
        ? coreMessages.value.resetPasswordSubtitle
        : activeView.value === 'verify-email'
          ? coreMessages.value.verifyEmailSubtitle
          : activeView.value === 'otp'
            ? coreMessages.value.otpSubtitle
            : coreMessages.value.deleteAccountSubtitle)

const activeEyebrow = computed(() => activeView.value === 'login'
  ? coreMessages.value.loginEyebrow
  : activeView.value === 'signup'
    ? coreMessages.value.signupEyebrow
    : activeView.value === 'forgot-password'
      ? coreMessages.value.secureRecovery
      : coreMessages.value.verifyIdentity)
</script>

<template>
  <div class="auth-page">
  <AuthNav />

  <AuthShell
    :eyebrow="activeEyebrow"
    :title="activeTitle"
    :subtitle="activeSubtitle"
    :locale="routeLocale"
  >
    <template #top>
      <div class="mode-switcher" :aria-label="coreMessages.modeSelector">
        <div class="mode-group">
          <button :class="{ active: activeView === 'login' }" type="button" @click="setView('login')">
            {{ coreMessages.logIn }}
          </button>
          <button :class="{ active: activeView === 'signup' }" type="button" @click="setView('signup')">
            {{ coreMessages.signUp }}
          </button>
        </div>
        <div v-if="activeView === 'signup'" class="account-type" :aria-label="coreMessages.accountTypeSelector">
          <button :class="{ active: accountType === 'individual' }" type="button" @click="setAccountType('individual')">
            {{ coreMessages.individual }}
          </button>
          <button :class="{ active: accountType === 'enterprise' }" type="button" @click="setAccountType('enterprise')">
            {{ coreMessages.enterprise }}
          </button>
        </div>
      </div>
    </template>

    <InlineAlert
      v-if="githubError"
      class="github-auth-error"
      variant="error"
      data-testid="github-auth-error"
    >
      <GithubLoginButton :locale="routeLocale" :error-key="githubError" />
    </InlineAlert>

    <form v-if="activeView === 'login'" class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <AuthField
        v-model="email"
        :label="coreMessages.workEmail"
        type="email"
        :placeholder="coreMessages.workEmailPlaceholder"
        autocomplete="email"
      />
      <AuthField
        v-model="password"
        :label="coreMessages.password"
        type="password"
        :placeholder="coreMessages.enterPassword"
        autocomplete="current-password"
        :password-visibility-labels="{ show: coreMessages.showPassword, hide: coreMessages.hidePassword }"
      />

      <div class="row split">
        <label class="checkbox-row">
          <input v-model="rememberMe" type="checkbox" />
          <span>{{ coreMessages.rememberMe }}</span>
        </label>

        <button class="text-button" type="button" @click="setView('forgot-password')">
          {{ coreMessages.forgotPassword }}
        </button>
      </div>

      <button class="primary-button am-cta-sheen" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.signingIn : coreMessages.signInToDashboard }}</span>
      </button>

      <div class="divider"><span>{{ coreMessages.orContinueWith }}</span></div>

      <button type="button" class="otp-button" :disabled="isSubmitting" @click="handleOtpFlow">
        <Mail :size="15" aria-hidden="true" />
        <span>{{ coreMessages.emailCodeSignIn }}</span>
      </button>

      <GithubLoginButton v-if="githubEnabled" :locale="routeLocale" :href="githubHref" />

      <p class="meta-copy">
        {{ coreMessages.teamAccessPrompt }}
        <button type="button" class="inline-link" @click="setView('signup')">
          {{ coreMessages.createEnterpriseWorkspace }}
        </button>
      </p>
    </form>

    <form v-else-if="activeView === 'signup'" class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <div class="row two-col">
        <AuthField v-model="fullName" :label="coreMessages.fullName" :placeholder="coreMessages.namePlaceholder" />
        <AuthField v-model="company" :label="coreMessages.company" :placeholder="coreMessages.companyPlaceholder" />
      </div>

      <AuthField
        v-model="email"
        :label="coreMessages.workEmail"
        type="email"
        :placeholder="coreMessages.emailPlaceholder"
        autocomplete="email"
      />

      <div class="row two-col">
        <AuthField
          v-model="password"
          :label="coreMessages.password"
          type="password"
          :placeholder="coreMessages.createPassword"
          autocomplete="new-password"
          :password-visibility-labels="{ show: coreMessages.showPassword, hide: coreMessages.hidePassword }"
        />
        <AuthField
          v-model="confirmPassword"
          :label="coreMessages.confirm"
          type="password"
          :placeholder="coreMessages.repeatPassword"
          autocomplete="new-password"
          :password-visibility-labels="{ show: coreMessages.showPassword, hide: coreMessages.hidePassword }"
        />
      </div>

      <div class="password-meta">
        <span>{{ coreMessages.passwordRequirements }}</span>
      </div>

      <label class="checkbox-row full-width">
        <input v-model="acceptTerms" type="checkbox" />
        <span>{{ coreMessages.acceptTerms }}</span>
      </label>

      <button class="primary-button am-cta-sheen" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.creatingAccount : accountType === 'enterprise' ? coreMessages.createEnterpriseAccount : coreMessages.createPersonalAccount }}</span>
      </button>
      <GithubLoginButton v-if="githubEnabled" :locale="routeLocale" :href="githubHref" />
    </form>

    <form v-else-if="activeView === 'forgot-password'" class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <AuthField
        v-model="email"
        :label="coreMessages.recoveryEmail"
        type="email"
        :placeholder="coreMessages.workEmailPlaceholder"
        autocomplete="email"
      />

      <p v-if="!verificationSent" class="helper-text">
        {{ coreMessages.recoveryInstructions }}
      </p>

      <InlineAlert
        v-if="verificationSent"
        variant="success"
        :title="coreMessages.resetLinkSent"
        :message="coreMessages.resetLinkInstructions"
      />

      <button class="primary-button am-cta-sheen" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.sending : verificationSent ? coreMessages.sendAgain : coreMessages.sendResetLink }}</span>
      </button>

      <button class="text-button back-link" type="button" @click="setView('login')">
        {{ coreMessages.backToLogin }}
      </button>
    </form>

    <form v-else-if="activeView === 'reset-password'" class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <AuthField
        v-model="resetPasswordValue"
        :label="coreMessages.newPassword"
        type="password"
        :placeholder="coreMessages.createPassword"
        autocomplete="new-password"
        :password-visibility-labels="{ show: coreMessages.showPassword, hide: coreMessages.hidePassword }"
      />
      <AuthField
        v-model="confirmResetPassword"
        :label="coreMessages.confirmNewPassword"
        type="password"
        :placeholder="coreMessages.repeatPassword"
        autocomplete="new-password"
        :password-visibility-labels="{ show: coreMessages.showPassword, hide: coreMessages.hidePassword }"
      />
      <p class="password-meta">{{ coreMessages.passwordRequirements }}</p>

      <button class="primary-button am-cta-sheen" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.updatingPassword : coreMessages.setNewPassword }}</span>
      </button>
      <button class="text-button back-link" type="button" @click="setView('login')">
        {{ coreMessages.backToLogin }}
      </button>
    </form>

    <form v-else-if="activeView === 'verify-email'" class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <AuthField v-model="verificationCode" :label="coreMessages.verificationCode" :placeholder="coreMessages.enterSixDigitCode" />

      <p class="helper-text">
        {{ coreMessages.verificationSentTo }} <strong><bdi dir="ltr">{{ email || coreMessages.yourInbox }}</bdi></strong>.
      </p>

      <button class="primary-button am-cta-sheen" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.verifying : coreMessages.verifyEmail }}</span>
      </button>

      <div class="inline-actions">
        <button class="text-button" type="button" @click="handleResendCode">{{ coreMessages.resendCode }}</button>
        <button class="text-button" type="button" @click="setView('login')">{{ coreMessages.useAnotherEmail }}</button>
      </div>
    </form>

    <form v-else-if="activeView === 'otp'" class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <AuthField
        v-model="email"
        :label="coreMessages.emailAddress"
        type="email"
        :placeholder="coreMessages.workEmailPlaceholder"
        autocomplete="email"
      />
      <AuthField v-model="otpCode" :label="coreMessages.oneTimePassword" :placeholder="coreMessages.enterSixDigitOtp" />

      <button class="primary-button am-cta-sheen" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.checkingOtp : coreMessages.verifyOtp }}</span>
      </button>

      <div class="inline-actions">
        <button class="text-button" type="button" @click="handleOtpFlow">{{ coreMessages.sendNewOtp }}</button>
        <button class="text-button" type="button" @click="setView('login')">{{ coreMessages.backToLogin }}</button>
      </div>
    </form>

    <form v-else class="auth-form" :data-auth-view="activeView" novalidate @submit.prevent="handleSubmit">
      <InlineAlert v-if="formError" variant="error" :message="formError" data-testid="auth-form-error" />
      <InlineAlert v-if="formMessage" variant="success" :message="formMessage" data-testid="auth-form-success" />

      <AuthField
        v-model="email"
        :label="coreMessages.accountEmail"
        type="email"
        :placeholder="coreMessages.workEmailPlaceholder"
        autocomplete="email"
      />
      <AuthField
        v-model="deletePassword"
        :label="coreMessages.confirmPassword"
        type="password"
        :placeholder="coreMessages.enterPassword"
        autocomplete="current-password"
        :password-visibility-labels="{ show: coreMessages.showPassword, hide: coreMessages.hidePassword }"
      />

      <label class="checkbox-row full-width warning-row">
        <input v-model="deleteConfirmed" type="checkbox" />
        <span>{{ coreMessages.confirmDeleteWarning }}</span>
      </label>

      <button class="danger-button" type="submit" :disabled="isSubmitting">
        <InlineSpinner v-if="isSubmitting" :size="15" />
        <span>{{ isSubmitting ? coreMessages.deletingAccount : coreMessages.deleteMyAccount }}</span>
      </button>

      <button class="text-button back-link" type="button" @click="setView('login')">
        {{ coreMessages.keepMyAccount }}
      </button>
    </form>
  </AuthShell>
  </div>
</template>

<style scoped>
.mode-switcher {
  display: grid;
  gap: 10px;
}

.mode-group {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--gray-4, #2a2f36);
  border-radius: 10px;
  background: var(--gray-0, #0b0d10);
}

.account-type {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--gray-4, #2a2f36);
  border-radius: 8px;
  background: var(--gray-0, #0b0d10);
}

button {
  font: inherit;
}

.mode-group button,
.account-type button {
  position: relative;
  border: 1px solid transparent;
  border-radius: 7px;
  padding: 8px var(--space-3);
  background: transparent;
  color: var(--gray-8, #9ba1a9);
  font-size: var(--font-size-sm, 13.5px);
  font-weight: var(--font-weight-semibold, 600);
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease, border-color 150ms ease;
}

.mode-group button.active {
  background: var(--gray-2, #181b20);
  border-color: var(--gray-4, #2a2f36);
  color: var(--gray-10, #e6e8eb);
}

.mode-group button.active::after {
  content: '';
  position: absolute;
  inset-block-end: -1px;
  inset-inline: 14px;
  block-size: 2px;
  border-radius: 2px;
  background: var(--color-brand-amber-ui, #e0a040);
}

.account-type button.active {
  background: var(--gray-3, #1f2329);
  color: var(--gray-10, #e6e8eb);
}

.mode-group button:hover:not(.active),
.account-type button:hover:not(.active) {
  color: var(--gray-10, #e6e8eb);
}

.mode-group button:focus-visible,
.account-type button:focus-visible,
.text-button:focus-visible,
.inline-link:focus-visible,
.primary-button:focus-visible,
.otp-button:focus-visible,
.danger-button:focus-visible {
  outline: none;
  box-shadow: var(--focus-ring);
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.row {
  display: flex;
  gap: var(--space-3);
}

.two-col > * {
  flex: 1;
  min-inline-size: 0;
}

.split {
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--gray-8, #9ba1a9);
  font-size: var(--font-size-sm, 13px);
}

.checkbox-row input {
  accent-color: var(--color-brand-amber-ui, #e0a040);
}

.text-button,
.inline-link {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--color-brand-amber-ui, #e0a040);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.text-button:hover,
.inline-link:hover {
  text-decoration: underline;
}

.primary-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  inline-size: 100%;
  block-size: 44px;
  border: 1px solid transparent;
  border-radius: 9px;
  padding: 0 var(--space-4);
  background: var(--gray-10, #e6e8eb);
  color: var(--gray-0, #0b0d10);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background 150ms ease, transform 150ms ease;
}

.primary-button:hover:not(:disabled) {
  background: #ffffff;
  transform: translateY(-1px);
}

.primary-button:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.otp-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  inline-size: 100%;
  block-size: 40px;
  border: 1px solid var(--gray-5, #3a4049);
  border-radius: 9px;
  background: rgb(255 255 255 / 0.02);
  color: var(--gray-10, #e6e8eb);
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease;
}

.otp-button:hover:not(:disabled) {
  border-color: var(--gray-7, #7d838c);
  background: rgb(255 255 255 / 0.05);
}

.danger-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  inline-size: 100%;
  block-size: 44px;
  border: 1px solid var(--sev-critical-border);
  border-radius: 9px;
  padding: 0 var(--space-4);
  background: var(--sev-critical-bg);
  color: var(--sev-critical-fg);
  font-weight: 600;
  cursor: pointer;
}

.danger-button:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.divider {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding-block: 4px;
  color: var(--gray-7, #7d838c);
  font: 500 11px/1.5 var(--font-mono, monospace);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.divider::before,
.divider::after {
  content: '';
  flex: 1;
  block-size: 1px;
  background: var(--gray-4, #2a2f36);
}

.meta-copy,
.helper-text {
  margin: 0;
  color: var(--gray-8, #9ba1a9);
  line-height: 1.5;
  font-size: 13px;
  text-align: center;
}

.password-meta {
  margin: 0;
  font-size: 12px;
  color: var(--gray-7, #7d838c);
  line-height: 1.45;
}

.full-width {
  inline-size: 100%;
}

.inline-actions {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.back-link {
  align-self: center;
}

[data-theme='light'] .primary-button {
  background: #0f172a;
  color: #ffffff;
}
[data-theme='light'] .primary-button:hover:not(:disabled) {
  background: #1e293b;
}

@media (max-width: 560px) {
  .two-col {
    flex-direction: column;
  }
}
.github-auth-error {
  margin-block-end: 15px;
}
[lang='ur'] .github-auth-error,
[lang='hi'] .github-auth-error {
  letter-spacing: normal;
  line-height: 1.9;
  text-transform: none;
}
[lang='ur'] .github-auth-error :deep(*),
[lang='hi'] .github-auth-error :deep(*) {
  letter-spacing: normal;
  line-height: inherit;
  text-transform: none;
}
</style>
