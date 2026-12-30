import type { WebLocale } from '../services/locale'

export interface DirectionMessages {
  /** Accessible name of the × button on the pinned legend. */
  clear: string
  /** Small tag shown on the pinned legend. */
  pinned: string
  /** Accessible description of the highlight. */
  description: (name: string, uses: string, usedBy: string) => string
}

const copy: Record<WebLocale, DirectionMessages> = {
  en: { clear: 'Clear pinned highlight', pinned: 'Pinned', description: (n, u, b) => `${n}: uses ${u}, used by ${b}` },
  pt: { clear: 'Limpar destaque fixado', pinned: 'Fixado', description: (n, u, b) => `${n}: usa ${u}, usado por ${b}` },
  it: { clear: 'Rimuovi evidenziazione fissata', pinned: 'Fissato', description: (n, u, b) => `${n}: usa ${u}, usato da ${b}` },
  fr: { clear: "Effacer la mise en évidence épinglée", pinned: 'Épinglé', description: (n, u, b) => `${n} : utilise ${u}, utilisé par ${b}` },
  nl: { clear: 'Vastgezette markering wissen', pinned: 'Vastgezet', description: (n, u, b) => `${n}: gebruikt ${u}, gebruikt door ${b}` },
  es: { clear: 'Quitar resaltado fijado', pinned: 'Fijado', description: (n, u, b) => `${n}: usa ${u}, usado por ${b}` },
  ja: { clear: '固定したハイライトを解除', pinned: '固定中', description: (n, u, b) => `${n}: 使用先 ${u}、使用元 ${b}` },
  'zh-Hans': { clear: '清除固定的高亮', pinned: '已固定', description: (n, u, b) => `${n}：使用 ${u}，被使用于 ${b}` },
  hi: { clear: 'पिन किया गया हाइलाइट हटाएँ', pinned: 'पिन किया गया', description: (n, u, b) => `${n}: ${u} का उपयोग करती है, ${b} द्वारा उपयोग` },
  ur: { clear: 'پن کیا گیا نمایاں حصہ ہٹائیں', pinned: 'پن کیا گیا', description: (n, u, b) => `${n}: ${u} استعمال کرتی ہے، ${b} کے ذریعے استعمال` }
}

export function directionMessages(locale: string | undefined): DirectionMessages {
  return (locale && copy[locale as WebLocale]) || copy.en
}
