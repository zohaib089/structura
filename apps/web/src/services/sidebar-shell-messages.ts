import type { WebLocale } from './locale'

export interface SidebarShellMessages {
  work: string
  manage: string
  scanCodebase: string
  yourAccount: string
  localFirst: string
  privacy: string
}

const messages: Record<WebLocale, SidebarShellMessages> = {
  "en": { work: "Work", manage: "Manage", scanCodebase: "Scan codebase", yourAccount: "Your account", localFirst: "Local-first", privacy: "Your code never leaves your machine." },
  "pt": { work: "Trabalho", manage: "Gestão", scanCodebase: "Analisar código", yourAccount: "A sua conta", localFirst: "Prioridade local", privacy: "O seu código nunca sai do seu computador." },
  "it": { work: "Lavoro", manage: "Gestione", scanCodebase: "Scansiona codice", yourAccount: "Il tuo account", localFirst: "Prima in locale", privacy: "Il tuo codice non lascia mai il tuo dispositivo." },
  "fr": { work: "Travail", manage: "Gestion", scanCodebase: "Analyser un dépôt", yourAccount: "Votre compte", localFirst: "Local d’abord", privacy: "Votre code ne quitte jamais votre machine." },
  "nl": { work: "Werk", manage: "Beheer", scanCodebase: "Codebase scannen", yourAccount: "Je account", localFirst: "Lokaal eerst", privacy: "Je code verlaat je apparaat nooit." },
  "es": { work: "Trabajo", manage: "Gestión", scanCodebase: "Analizar código", yourAccount: "Tu cuenta", localFirst: "Prioridad local", privacy: "Tu código nunca sale de tu dispositivo." },
  "ja": { work: "ワーク", manage: "管理", scanCodebase: "コードベースをスキャン", yourAccount: "あなたのアカウント", localFirst: "ローカル優先", privacy: "コードがお使いの端末から出ることはありません。" },
  "zh-Hans": { work: "工作", manage: "管理", scanCodebase: "扫描代码库", yourAccount: "你的账户", localFirst: "本地优先", privacy: "你的代码绝不会离开你的设备。" },
  "hi": { work: "कार्य", manage: "प्रबंधन", scanCodebase: "कोडबेस स्कैन करें", yourAccount: "आपका खाता", localFirst: "लोकल-फ़र्स्ट", privacy: "आपका कोड कभी आपके डिवाइस से बाहर नहीं जाता।" },
  "ur": { work: "کام", manage: "انتظام", scanCodebase: "کوڈ بیس اسکین کریں", yourAccount: "آپ کا اکاؤنٹ", localFirst: "لوکل فرسٹ", privacy: "آپ کا کوڈ کبھی آپ کے آلے سے باہر نہیں جاتا۔" },
}

export function sidebarShellMessages(locale: WebLocale): SidebarShellMessages {
  return messages[locale]
}
