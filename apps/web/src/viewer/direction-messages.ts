import type { WebLocale } from '../services/locale'

export interface DirectionMessages {
  /** Accessible name of the × button on the pinned legend. */
  clear: string
  /** Small tag shown on the pinned legend. */
  pinned: string
  /** Accessible description of the highlight. */
  description: (name: string, uses: string, usedBy: string) => string
  /** Links in the full graph that the current view does not draw; {n} is the number. */
  notShown: { one: string; other: string }
}

const copy: Record<WebLocale, DirectionMessages> = {
  en: { clear: 'Clear pinned highlight', pinned: 'Pinned', description: (n, u, b) => `${n}: uses ${u}, used by ${b}` , notShown: { one: "{n} link not shown here", other: "{n} links not shown here" } },
  pt: { clear: 'Limpar destaque fixado', pinned: 'Fixado', description: (n, u, b) => `${n}: usa ${u}, usado por ${b}` , notShown: { one: "{n} ligação não apresentada aqui", other: "{n} ligações não apresentadas aqui" } },
  it: { clear: 'Rimuovi evidenziazione fissata', pinned: 'Fissato', description: (n, u, b) => `${n}: usa ${u}, usato da ${b}` , notShown: { one: "{n} collegamento non mostrato qui", other: "{n} collegamenti non mostrati qui" } },
  fr: { clear: "Effacer la mise en évidence épinglée", pinned: 'Épinglé', description: (n, u, b) => `${n} : utilise ${u}, utilisé par ${b}` , notShown: { one: "{n} lien non affiché ici", other: "{n} liens non affichés ici" } },
  nl: { clear: 'Vastgezette markering wissen', pinned: 'Vastgezet', description: (n, u, b) => `${n}: gebruikt ${u}, gebruikt door ${b}` , notShown: { one: "{n} koppeling hier niet getoond", other: "{n} koppelingen hier niet getoond" } },
  es: { clear: 'Quitar resaltado fijado', pinned: 'Fijado', description: (n, u, b) => `${n}: usa ${u}, usado por ${b}` , notShown: { one: "{n} enlace no mostrado aquí", other: "{n} enlaces no mostrados aquí" } },
  ja: { clear: '固定したハイライトを解除', pinned: '固定中', description: (n, u, b) => `${n}: 使用先 ${u}、使用元 ${b}` , notShown: { one: "ここに表示されていないリンク: {n} 件", other: "ここに表示されていないリンク: {n} 件" } },
  'zh-Hans': { clear: '清除固定的高亮', pinned: '已固定', description: (n, u, b) => `${n}：使用 ${u}，被使用于 ${b}` , notShown: { one: "此处未显示 {n} 条关联", other: "此处未显示 {n} 条关联" } },
  hi: { clear: 'पिन किया गया हाइलाइट हटाएँ', pinned: 'पिन किया गया', description: (n, u, b) => `${n}: ${u} का उपयोग करती है, ${b} द्वारा उपयोग` , notShown: { one: "{n} लिंक यहाँ नहीं दिखाया गया है", other: "{n} लिंक यहाँ नहीं दिखाए गए हैं" } },
  ur: { clear: 'پن کیا گیا نمایاں حصہ ہٹائیں', pinned: 'پن کیا گیا', description: (n, u, b) => `${n}: ${u} استعمال کرتی ہے، ${b} کے ذریعے استعمال` , notShown: { one: "{n} لنک یہاں نہیں دکھایا گیا", other: "{n} لنکس یہاں نہیں دکھائے گئے" } }
}

export function directionMessages(locale: string | undefined): DirectionMessages {
  return (locale && copy[locale as WebLocale]) || copy.en
}

/** Split around {n} so the legend can render the number in its own <bdi>. */
export function directionNotShown(locale: string | undefined, count: number): [string, string] {
  const m = directionMessages(locale).notShown
  let one = count === 1
  try { one = new Intl.PluralRules(locale || 'en').select(count) === 'one' } catch { /* use English rules */ }
  const [before = '', after = ''] = (one ? m.one : m.other).split('{n}')
  return [before, after]
}
