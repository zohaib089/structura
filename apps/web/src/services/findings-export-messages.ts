/** Copy for the Findings (CSV / SARIF 2.1.0) items in the Scan Report Export menu. */
import type { WebLocale } from './locale'

export interface FindingsExportMessages {
  group: string
  csvLabel: string
  csvHint: string
  sarifLabel: string
  sarifHint: string
  downloading: string
  successTitle: string
  errorTitle: string
  errorBody: string
}

const en: FindingsExportMessages = {
  group: 'Findings',
  csvLabel: 'Findings (CSV)',
  csvHint: 'All findings as a spreadsheet',
  sarifLabel: 'Findings (SARIF 2.1.0)',
  sarifHint: 'For code scanning tools',
  downloading: 'Downloading…',
  successTitle: 'Download started',
  errorTitle: 'Could not download findings',
  errorBody: 'Atlasmith could not get the file. Try again in a moment.'
}

export const findingsExportMessagesByLocale: Record<WebLocale, FindingsExportMessages> = {
  en,
  pt: { group: 'Achados', csvLabel: 'Achados (CSV)', csvHint: 'Todos os achados como folha de cálculo', sarifLabel: 'Achados (SARIF 2.1.0)', sarifHint: 'Para ferramentas de análise de código', downloading: 'A transferir…', successTitle: 'Transferência iniciada', errorTitle: 'Não foi possível transferir os achados', errorBody: 'O Atlasmith não conseguiu obter o ficheiro. Tente novamente daqui a pouco.' },
  it: { group: 'Risultati', csvLabel: 'Risultati (CSV)', csvHint: 'Tutti i risultati come foglio di calcolo', sarifLabel: 'Risultati (SARIF 2.1.0)', sarifHint: 'Per strumenti di analisi del codice', downloading: 'Download in corso…', successTitle: 'Download avviato', errorTitle: 'Impossibile scaricare i risultati', errorBody: 'Atlasmith non è riuscito a ottenere il file. Riprova tra poco.' },
  fr: { group: 'Constats', csvLabel: 'Constats (CSV)', csvHint: 'Tous les constats sous forme de tableur', sarifLabel: 'Constats (SARIF 2.1.0)', sarifHint: "Pour les outils d'analyse de code", downloading: 'Téléchargement…', successTitle: 'Téléchargement lancé', errorTitle: 'Impossible de télécharger les constats', errorBody: "Atlasmith n'a pas pu récupérer le fichier. Réessayez dans un instant." },
  nl: { group: 'Bevindingen', csvLabel: 'Bevindingen (CSV)', csvHint: 'Alle bevindingen als spreadsheet', sarifLabel: 'Bevindingen (SARIF 2.1.0)', sarifHint: 'Voor codescanningtools', downloading: 'Bezig met downloaden…', successTitle: 'Download gestart', errorTitle: 'Bevindingen downloaden mislukt', errorBody: 'Atlasmith kon het bestand niet ophalen. Probeer het zo opnieuw.' },
  es: { group: 'Hallazgos', csvLabel: 'Hallazgos (CSV)', csvHint: 'Todos los hallazgos como hoja de cálculo', sarifLabel: 'Hallazgos (SARIF 2.1.0)', sarifHint: 'Para herramientas de análisis de código', downloading: 'Descargando…', successTitle: 'Descarga iniciada', errorTitle: 'No se pudieron descargar los hallazgos', errorBody: 'Atlasmith no pudo obtener el archivo. Inténtalo de nuevo en un momento.' },
  ja: { group: '検出結果', csvLabel: '検出結果 (CSV)', csvHint: 'すべての検出結果をスプレッドシート形式で', sarifLabel: '検出結果 (SARIF 2.1.0)', sarifHint: 'コードスキャンツール向け', downloading: 'ダウンロード中…', successTitle: 'ダウンロードを開始しました', errorTitle: '検出結果をダウンロードできませんでした', errorBody: 'Atlasmith がファイルを取得できませんでした。しばらくしてからもう一度お試しください。' },
  'zh-Hans': { group: '发现项', csvLabel: '发现项 (CSV)', csvHint: '以电子表格导出所有发现项', sarifLabel: '发现项 (SARIF 2.1.0)', sarifHint: '用于代码扫描工具', downloading: '正在下载…', successTitle: '已开始下载', errorTitle: '无法下载发现项', errorBody: 'Atlasmith 无法获取该文件。请稍后重试。' },
  hi: { group: 'निष्कर्ष', csvLabel: 'निष्कर्ष (CSV)', csvHint: 'सभी निष्कर्ष स्प्रेडशीट के रूप में', sarifLabel: 'निष्कर्ष (SARIF 2.1.0)', sarifHint: 'कोड स्कैनिंग टूल के लिए', downloading: 'डाउनलोड हो रहा है…', successTitle: 'डाउनलोड शुरू हुआ', errorTitle: 'निष्कर्ष डाउनलोड नहीं हो सके', errorBody: 'Atlasmith फ़ाइल नहीं ला सका। थोड़ी देर बाद फिर कोशिश करें।' },
  ur: { group: 'نتائج', csvLabel: 'نتائج (CSV)', csvHint: 'تمام نتائج اسپریڈشیٹ کی صورت میں', sarifLabel: 'نتائج (SARIF 2.1.0)', sarifHint: 'کوڈ اسکیننگ ٹولز کے لیے', downloading: 'ڈاؤن لوڈ ہو رہا ہے…', successTitle: 'ڈاؤن لوڈ شروع ہو گیا', errorTitle: 'نتائج ڈاؤن لوڈ نہیں ہو سکے', errorBody: 'Atlasmith فائل حاصل نہیں کر سکا۔ تھوڑی دیر بعد دوبارہ کوشش کریں۔' }
}

export function findingsExportMessages(locale: WebLocale): FindingsExportMessages {
  return findingsExportMessagesByLocale[locale] ?? en
}
