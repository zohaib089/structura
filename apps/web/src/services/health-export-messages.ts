/** Copy for the Workspace Health and Project Health History export controls (CSV / JSON). */
import type { WebLocale } from './locale'

export interface HealthExportMessages {
  export: string
  workspaceMenu: string
  projectMenu: string
  csv: string
  csvHint: string
  json: string
  jsonHint: string
  downloading: string
  workspaceError: string
  projectError: string
  workspaceEmpty: string
  projectEmpty: string
}

const en: HealthExportMessages = {
  export: 'Export',
  workspaceMenu: 'Export workspace health',
  projectMenu: 'Export health history',
  csv: 'CSV',
  csvHint: 'Spreadsheet file',
  json: 'JSON',
  jsonHint: 'Structured data file',
  downloading: 'Preparing download…',
  workspaceError: 'Could not export workspace health. Try again.',
  projectError: 'Could not export health history. Try again.',
  workspaceEmpty: 'Add a project to export workspace health',
  projectEmpty: 'No health history to export yet'
}

export const healthExportMessagesByLocale: Record<WebLocale, HealthExportMessages> = {
  en,
  pt: { export: 'Exportar', workspaceMenu: 'Exportar a saúde do espaço de trabalho', projectMenu: 'Exportar o histórico de saúde', csv: 'CSV', csvHint: 'Ficheiro de folha de cálculo', json: 'JSON', jsonHint: 'Ficheiro de dados estruturados', downloading: 'A preparar a transferência…', workspaceError: 'Não foi possível exportar a saúde do espaço de trabalho. Tente novamente.', projectError: 'Não foi possível exportar o histórico de saúde. Tente novamente.', workspaceEmpty: 'Adicione um projeto para exportar a saúde do espaço de trabalho', projectEmpty: 'Ainda não há histórico de saúde para exportar' },
  it: { export: 'Esporta', workspaceMenu: 'Esporta lo stato dello spazio di lavoro', projectMenu: 'Esporta la cronologia dello stato', csv: 'CSV', csvHint: 'File foglio di calcolo', json: 'JSON', jsonHint: 'File di dati strutturati', downloading: 'Preparazione del download…', workspaceError: 'Impossibile esportare lo stato dello spazio di lavoro. Riprova.', projectError: 'Impossibile esportare la cronologia dello stato. Riprova.', workspaceEmpty: 'Aggiungi un progetto per esportare lo stato dello spazio di lavoro', projectEmpty: 'Nessuna cronologia dello stato da esportare' },
  fr: { export: 'Exporter', workspaceMenu: 'Exporter la santé de l’espace de travail', projectMenu: 'Exporter l’historique de santé', csv: 'CSV', csvHint: 'Fichier tableur', json: 'JSON', jsonHint: 'Fichier de données structurées', downloading: 'Préparation du téléchargement…', workspaceError: 'Impossible d’exporter la santé de l’espace de travail. Réessayez.', projectError: 'Impossible d’exporter l’historique de santé. Réessayez.', workspaceEmpty: 'Ajoutez un projet pour exporter la santé de l’espace de travail', projectEmpty: 'Aucun historique de santé à exporter pour le moment' },
  nl: { export: 'Exporteren', workspaceMenu: 'Werkruimtegezondheid exporteren', projectMenu: 'Gezondheidsgeschiedenis exporteren', csv: 'CSV', csvHint: 'Spreadsheetbestand', json: 'JSON', jsonHint: 'Gestructureerd gegevensbestand', downloading: 'Download voorbereiden…', workspaceError: 'Werkruimtegezondheid exporteren mislukt. Probeer het opnieuw.', projectError: 'Gezondheidsgeschiedenis exporteren mislukt. Probeer het opnieuw.', workspaceEmpty: 'Voeg een project toe om de werkruimtegezondheid te exporteren', projectEmpty: 'Nog geen gezondheidsgeschiedenis om te exporteren' },
  es: { export: 'Exportar', workspaceMenu: 'Exportar la salud del espacio de trabajo', projectMenu: 'Exportar el historial de salud', csv: 'CSV', csvHint: 'Archivo de hoja de cálculo', json: 'JSON', jsonHint: 'Archivo de datos estructurados', downloading: 'Preparando la descarga…', workspaceError: 'No se pudo exportar la salud del espacio de trabajo. Inténtalo de nuevo.', projectError: 'No se pudo exportar el historial de salud. Inténtalo de nuevo.', workspaceEmpty: 'Añade un proyecto para exportar la salud del espacio de trabajo', projectEmpty: 'Todavía no hay historial de salud para exportar' },
  ja: { export: 'エクスポート', workspaceMenu: 'ワークスペースの健全性をエクスポート', projectMenu: '健全性の履歴をエクスポート', csv: 'CSV', csvHint: 'スプレッドシートファイル', json: 'JSON', jsonHint: '構造化データファイル', downloading: 'ダウンロードを準備中…', workspaceError: 'ワークスペースの健全性をエクスポートできませんでした。もう一度お試しください。', projectError: '健全性の履歴をエクスポートできませんでした。もう一度お試しください。', workspaceEmpty: 'ワークスペースの健全性をエクスポートするにはプロジェクトを追加してください', projectEmpty: 'エクスポートできる健全性の履歴はまだありません' },
  'zh-Hans': { export: '导出', workspaceMenu: '导出工作区健康状况', projectMenu: '导出健康趋势历史', csv: 'CSV', csvHint: '电子表格文件', json: 'JSON', jsonHint: '结构化数据文件', downloading: '正在准备下载…', workspaceError: '无法导出工作区健康状况。请重试。', projectError: '无法导出健康趋势历史。请重试。', workspaceEmpty: '添加项目后即可导出工作区健康状况', projectEmpty: '暂无可导出的健康趋势历史' },
  hi: { export: 'निर्यात', workspaceMenu: 'वर्कस्पेस स्वास्थ्य निर्यात करें', projectMenu: 'स्वास्थ्य इतिहास निर्यात करें', csv: 'CSV', csvHint: 'स्प्रेडशीट फ़ाइल', json: 'JSON', jsonHint: 'संरचित डेटा फ़ाइल', downloading: 'डाउनलोड तैयार हो रहा है…', workspaceError: 'वर्कस्पेस स्वास्थ्य निर्यात नहीं हो सका। फिर कोशिश करें।', projectError: 'स्वास्थ्य इतिहास निर्यात नहीं हो सका। फिर कोशिश करें।', workspaceEmpty: 'वर्कस्पेस स्वास्थ्य निर्यात करने के लिए कोई प्रोजेक्ट जोड़ें', projectEmpty: 'निर्यात के लिए अभी कोई स्वास्थ्य इतिहास नहीं है' },
  ur: { export: 'برآمد', workspaceMenu: 'ورک اسپیس کی صحت برآمد کریں', projectMenu: 'صحت کی تاریخ برآمد کریں', csv: 'CSV', csvHint: 'اسپریڈشیٹ فائل', json: 'JSON', jsonHint: 'منظم ڈیٹا فائل', downloading: 'ڈاؤن لوڈ تیار ہو رہا ہے…', workspaceError: 'ورک اسپیس کی صحت برآمد نہیں ہو سکی۔ دوبارہ کوشش کریں۔', projectError: 'صحت کی تاریخ برآمد نہیں ہو سکی۔ دوبارہ کوشش کریں۔', workspaceEmpty: 'ورک اسپیس کی صحت برآمد کرنے کے لیے کوئی پروجیکٹ شامل کریں', projectEmpty: 'برآمد کے لیے ابھی صحت کی کوئی تاریخ نہیں ہے' }
}

export function healthExportMessages(locale: WebLocale): HealthExportMessages {
  return healthExportMessagesByLocale[locale] ?? en
}
