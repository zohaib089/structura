import type { WebLocale } from './locale'

/** Plain-language text for the scan health trend strip. {name} marks a value filled in at run time. */
export type ScanTrendMessages = Record<'trendTitle' | 'trendFiles' | 'trendLinks' | 'trendLoops' | 'trendFindings' | 'trendLoading' | 'trendEmpty' | 'trendSingle' | 'trendError' | 'trendNoReport' | 'trendDelta' | 'trendSparkLabel', string>

export const scanTrendMessagesByLocale: Record<WebLocale, ScanTrendMessages> = {
  en: {
    trendTitle: "Scan health trend",
    trendFiles: "Files",
    trendLinks: "Links",
    trendLoops: "Loops",
    trendFindings: "Findings",
    trendLoading: "Loading trend…",
    trendEmpty: "No saved scans yet. The trend appears after your first scan.",
    trendSingle: "Only one scan so far. Run another scan to see a trend.",
    trendError: "Could not load the trend. The scan history below still works.",
    trendNoReport: "No report",
    trendDelta: "{delta} since the first of {n} scans",
    trendSparkLabel: "{metric} across the last {n} scans, latest {value}"
  },
  pt: {
    trendTitle: "Tendência da saúde das análises",
    trendFiles: "Ficheiros",
    trendLinks: "Ligações",
    trendLoops: "Ciclos",
    trendFindings: "Problemas",
    trendLoading: "A carregar tendência…",
    trendEmpty: "Ainda não há análises guardadas. A tendência aparece após a primeira análise.",
    trendSingle: "Só existe uma análise. Faça outra para ver a tendência.",
    trendError: "Não foi possível carregar a tendência. O histórico abaixo continua a funcionar.",
    trendNoReport: "Sem relatório",
    trendDelta: "{delta} desde a primeira de {n} análises",
    trendSparkLabel: "{metric} nas últimas {n} análises, atual {value}"
  },
  it: {
    trendTitle: "Andamento della salute delle scansioni",
    trendFiles: "File",
    trendLinks: "Collegamenti",
    trendLoops: "Cicli",
    trendFindings: "Problemi",
    trendLoading: "Caricamento andamento…",
    trendEmpty: "Nessuna scansione salvata. L'andamento appare dopo la prima scansione.",
    trendSingle: "Finora c'è una sola scansione. Esegui un'altra scansione per vedere l'andamento.",
    trendError: "Impossibile caricare l'andamento. La cronologia qui sotto funziona comunque.",
    trendNoReport: "Nessun report",
    trendDelta: "{delta} dalla prima di {n} scansioni",
    trendSparkLabel: "{metric} nelle ultime {n} scansioni, ultimo {value}"
  },
  fr: {
    trendTitle: "Évolution de la santé des analyses",
    trendFiles: "Fichiers",
    trendLinks: "Liens",
    trendLoops: "Boucles",
    trendFindings: "Problèmes",
    trendLoading: "Chargement de l'évolution…",
    trendEmpty: "Aucune analyse enregistrée. L'évolution apparaît après la première analyse.",
    trendSingle: "Une seule analyse pour l'instant. Lancez-en une autre pour voir l'évolution.",
    trendError: "Impossible de charger l'évolution. L'historique ci-dessous fonctionne toujours.",
    trendNoReport: "Pas de rapport",
    trendDelta: "{delta} depuis la première des {n} analyses",
    trendSparkLabel: "{metric} sur les {n} dernières analyses, dernière valeur {value}"
  },
  nl: {
    trendTitle: "Trend van scangezondheid",
    trendFiles: "Bestanden",
    trendLinks: "Koppelingen",
    trendLoops: "Lussen",
    trendFindings: "Bevindingen",
    trendLoading: "Trend laden…",
    trendEmpty: "Nog geen opgeslagen scans. De trend verschijnt na je eerste scan.",
    trendSingle: "Nog maar één scan. Voer nog een scan uit om een trend te zien.",
    trendError: "De trend kon niet worden geladen. De geschiedenis hieronder werkt nog.",
    trendNoReport: "Geen rapport",
    trendDelta: "{delta} sinds de eerste van {n} scans",
    trendSparkLabel: "{metric} over de laatste {n} scans, laatste {value}"
  },
  es: {
    trendTitle: "Tendencia de salud de los análisis",
    trendFiles: "Archivos",
    trendLinks: "Enlaces",
    trendLoops: "Bucles",
    trendFindings: "Problemas",
    trendLoading: "Cargando tendencia…",
    trendEmpty: "Aún no hay análisis guardados. La tendencia aparece tras tu primer análisis.",
    trendSingle: "Solo hay un análisis. Haz otro para ver la tendencia.",
    trendError: "No se pudo cargar la tendencia. El historial de abajo sigue funcionando.",
    trendNoReport: "Sin informe",
    trendDelta: "{delta} desde el primero de {n} análisis",
    trendSparkLabel: "{metric} en los últimos {n} análisis, último {value}"
  },
  ja: {
    trendTitle: "スキャンの健全性の推移",
    trendFiles: "ファイル",
    trendLinks: "リンク",
    trendLoops: "ループ",
    trendFindings: "指摘",
    trendLoading: "推移を読み込み中…",
    trendEmpty: "保存されたスキャンはまだありません。最初のスキャン後に推移が表示されます。",
    trendSingle: "スキャンはまだ1回だけです。もう一度スキャンすると推移が表示されます。",
    trendError: "推移を読み込めませんでした。下の履歴は引き続き使えます。",
    trendNoReport: "レポートなし",
    trendDelta: "{n} 回のうち最初から {delta}",
    trendSparkLabel: "直近 {n} 回の{metric}、最新 {value}"
  },
  'zh-Hans': {
    trendTitle: "扫描健康趋势",
    trendFiles: "文件",
    trendLinks: "链接",
    trendLoops: "循环",
    trendFindings: "问题",
    trendLoading: "正在加载趋势…",
    trendEmpty: "还没有保存的扫描。首次扫描后会显示趋势。",
    trendSingle: "目前只有一次扫描。再扫描一次即可看到趋势。",
    trendError: "无法加载趋势。下方的历史记录仍可使用。",
    trendNoReport: "无报告",
    trendDelta: "较 {n} 次扫描中的第一次 {delta}",
    trendSparkLabel: "最近 {n} 次扫描的{metric}，最新 {value}"
  },
  hi: {
    trendTitle: "स्कैन स्वास्थ्य रुझान",
    trendFiles: "फ़ाइलें",
    trendLinks: "लिंक",
    trendLoops: "लूप",
    trendFindings: "समस्याएँ",
    trendLoading: "रुझान लोड हो रहा है…",
    trendEmpty: "अभी कोई सहेजा गया स्कैन नहीं है। पहले स्कैन के बाद रुझान दिखेगा।",
    trendSingle: "अभी केवल एक स्कैन है। रुझान देखने के लिए एक और स्कैन चलाएँ।",
    trendError: "रुझान लोड नहीं हो सका। नीचे का इतिहास फिर भी काम करता है।",
    trendNoReport: "कोई रिपोर्ट नहीं",
    trendDelta: "{n} स्कैन में पहले से {delta}",
    trendSparkLabel: "पिछले {n} स्कैन में {metric}, नवीनतम {value}"
  },
  ur: {
    trendTitle: "اسکین کی صحت کا رجحان",
    trendFiles: "فائلیں",
    trendLinks: "روابط",
    trendLoops: "لوپ",
    trendFindings: "مسائل",
    trendLoading: "رجحان لوڈ ہو رہا ہے…",
    trendEmpty: "ابھی کوئی محفوظ اسکین نہیں۔ پہلے اسکین کے بعد رجحان نظر آئے گا۔",
    trendSingle: "ابھی صرف ایک اسکین ہے۔ رجحان دیکھنے کے لیے ایک اور اسکین چلائیں۔",
    trendError: "رجحان لوڈ نہیں ہو سکا۔ نیچے کی تاریخ اب بھی کام کرتی ہے۔",
    trendNoReport: "کوئی رپورٹ نہیں",
    trendDelta: "{n} اسکینز میں پہلے سے {delta}",
    trendSparkLabel: "پچھلے {n} اسکینز میں {metric}، تازہ ترین {value}"
  }
}

export function scanTrendMessages(locale: WebLocale): ScanTrendMessages {
  return scanTrendMessagesByLocale[locale] ?? scanTrendMessagesByLocale.en
}

export function fillTrendText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match))
}
