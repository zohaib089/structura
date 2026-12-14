import type { WebLocale } from './locale'
import { localScanEn } from './local-scan-en'
import { localScanLocaleOverrides } from './local-scan-locale-overrides'

export { localScanEn }

export type LocalScanMessages = { [K in keyof typeof localScanEn]: string }

export function localScanMessages(locale: WebLocale): LocalScanMessages {
  if (locale === 'en') return localScanEn
  return { ...localScanEn, ...localScanLocaleOverrides[locale] }
}

/** Fills {name} placeholders. */
export function fillLocalScanText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
