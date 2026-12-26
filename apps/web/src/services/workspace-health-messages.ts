import type { WebLocale } from './locale'

const CATALOG = {
  "en": {
    "title": "Workspace overview",
    "totalProjects": "Total projects",
    "projectsWithScans": "Projects with scans",
    "totalScans": "Total scans",
    "latestScan": "Latest scan",
    "noScans": "No scans yet"
  },
  "pt": {
    "title": "Visão geral do espaço de trabalho",
    "totalProjects": "Total de projetos",
    "projectsWithScans": "Projetos com análises",
    "totalScans": "Total de análises",
    "latestScan": "Última análise",
    "noScans": "Ainda não há análises"
  },
  "it": {
    "title": "Panoramica dello spazio di lavoro",
    "totalProjects": "Progetti totali",
    "projectsWithScans": "Progetti con analisi",
    "totalScans": "Analisi totali",
    "latestScan": "Ultima analisi",
    "noScans": "Nessuna analisi"
  },
  "fr": {
    "title": "Vue d’ensemble de l’espace de travail",
    "totalProjects": "Total des projets",
    "projectsWithScans": "Projets avec analyses",
    "totalScans": "Total des analyses",
    "latestScan": "Dernière analyse",
    "noScans": "Aucune analyse"
  },
  "nl": {
    "title": "Overzicht van de werkruimte",
    "totalProjects": "Totaal aantal projecten",
    "projectsWithScans": "Projecten met scans",
    "totalScans": "Totaal aantal scans",
    "latestScan": "Laatste scan",
    "noScans": "Nog geen scans"
  },
  "es": {
    "title": "Resumen del espacio de trabajo",
    "totalProjects": "Total de proyectos",
    "projectsWithScans": "Proyectos con análisis",
    "totalScans": "Total de análisis",
    "latestScan": "Último análisis",
    "noScans": "Aún no hay análisis"
  },
  "ja": {
    "title": "ワークスペースの概要",
    "totalProjects": "プロジェクト総数",
    "projectsWithScans": "スキャン済みプロジェクト",
    "totalScans": "スキャン総数",
    "latestScan": "最新のスキャン",
    "noScans": "スキャンはまだありません"
  },
  "zh-Hans": {
    "title": "工作区概览",
    "totalProjects": "项目总数",
    "projectsWithScans": "已扫描项目",
    "totalScans": "扫描总数",
    "latestScan": "最近一次扫描",
    "noScans": "暂无扫描"
  },
  "hi": {
    "title": "वर्कस्पेस का अवलोकन",
    "totalProjects": "कुल प्रोजेक्ट",
    "projectsWithScans": "स्कैन वाले प्रोजेक्ट",
    "totalScans": "कुल स्कैन",
    "latestScan": "नवीनतम स्कैन",
    "noScans": "अभी तक कोई स्कैन नहीं"
  },
  "ur": {
    "title": "ورک اسپیس کا جائزہ",
    "totalProjects": "کل پروجیکٹس",
    "projectsWithScans": "اسکین والے پروجیکٹس",
    "totalScans": "کل اسکین",
    "latestScan": "تازہ ترین اسکین",
    "noScans": "ابھی تک کوئی اسکین نہیں"
  }
} as const satisfies Record<WebLocale, Record<string, string>>

export function workspaceHealthMessages(locale: WebLocale): Record<keyof typeof CATALOG.en, string> {
  return CATALOG[locale] ?? CATALOG.en
}
