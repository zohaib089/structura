/** Landing navbar action labels, in all 10 web locales. */
import type { WebLocale } from './locale'

export interface LandingNavMessages {
  tryScan: string
  logIn: string
  dashboard: string
}

const MESSAGES: Record<WebLocale, LandingNavMessages> = {
  en: { tryScan: 'Try the scan', logIn: 'Log in', dashboard: 'Dashboard' },
  pt: { tryScan: 'Experimentar a análise', logIn: 'Entrar', dashboard: 'Painel' },
  it: { tryScan: 'Prova la scansione', logIn: 'Accedi', dashboard: 'Dashboard' },
  fr: { tryScan: 'Essayer l’analyse', logIn: 'Se connecter', dashboard: 'Tableau de bord' },
  nl: { tryScan: 'Probeer de scan', logIn: 'Inloggen', dashboard: 'Dashboard' },
  es: { tryScan: 'Probar el análisis', logIn: 'Iniciar sesión', dashboard: 'Panel' },
  ja: { tryScan: 'スキャンを試す', logIn: 'ログイン', dashboard: 'ダッシュボード' },
  'zh-Hans': { tryScan: '试用扫描', logIn: '登录', dashboard: '控制台' },
  hi: { tryScan: 'स्कैन आज़माएँ', logIn: 'लॉग इन', dashboard: 'डैशबोर्ड' },
  ur: { tryScan: 'اسکین آزمائیں', logIn: 'لاگ ان', dashboard: 'ڈیش بورڈ' }
}

export function landingNavMessages(locale: WebLocale): LandingNavMessages {
  return MESSAGES[locale] ?? MESSAGES.en
}
