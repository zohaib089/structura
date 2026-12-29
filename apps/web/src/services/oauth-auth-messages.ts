import { isSupportedWebLocale, type WebLocale } from './locale'
import { githubMessages, type GithubAuthMessageKey } from './github-auth-messages'
import { OAUTH_ERROR_CODES, OAUTH_PROVIDERS, type OAuthErrorCode, type OAuthProviderId } from './oauth-providers'

export type OAuthAuthMessageKey =
  | `${OAuthProviderId}_continue`
  | `${OAuthProviderId}_${OAuthErrorCode}`
  | 'oauth_failed'

const genericFailure: Record<WebLocale, string> = {
  en: "Something went wrong while signing in. Please try again or use your email.",
  pt: "Ocorreu um erro ao iniciar sessão. Tente novamente ou use o seu e-mail.",
  it: "Si è verificato un errore durante l'accesso. Riprova oppure usa la tua email.",
  fr: "Une erreur s'est produite lors de la connexion. Réessayez ou utilisez votre adresse e-mail.",
  nl: "Er ging iets mis bij het aanmelden. Probeer het opnieuw of gebruik je e-mailadres.",
  es: "Se produjo un error al iniciar sesión. Inténtalo de nuevo o usa tu correo electrónico.",
  ja: "サインイン中に問題が発生しました。もう一度試すか、メールアドレスでサインインしてください。",
  'zh-Hans': "登录时出错。请重试或使用电子邮件登录。",
  hi: "साइन इन करते समय कुछ गलत हो गया। कृपया फिर से प्रयास करें या अपने ईमेल का उपयोग करें।",
  ur: "سائن ان کرتے وقت کچھ غلط ہو گیا۔ براہ کرم دوبارہ کوشش کریں یا اپنا ای میل استعمال کریں۔"
}

function catalog(locale: string): Record<OAuthAuthMessageKey, string> {
  const source = githubMessages(locale)
  const result = {} as Record<OAuthAuthMessageKey, string>
  for (const provider of OAUTH_PROVIDERS) {
    result[provider.labelKey] = source.continue.replaceAll('GitHub', provider.name)
    for (const code of OAUTH_ERROR_CODES) {
      const key = `github_${code}` as GithubAuthMessageKey
      result[`${provider.id}_${code}`] = source[key].replaceAll('GitHub', provider.name)
    }
  }
  result.oauth_failed = genericFailure[isSupportedWebLocale(locale) ? locale : 'en']
  return result
}

export function oauthMessages(locale: string): Record<OAuthAuthMessageKey, string> {
  return catalog(locale)
}

export function oauthErrorKey(code: unknown): OAuthAuthMessageKey {
  if (typeof code === 'string') {
    if (code === 'oauth_failed') return code
    for (const provider of OAUTH_PROVIDERS) {
      for (const error of OAUTH_ERROR_CODES) {
        if (code === `${provider.id}_${error}`) return `${provider.id}_${error}`
      }
    }
  }
  // Unknown errors retain the existing fallback so GitHub sign-in behaves as before.
  return 'github_failed'
}
