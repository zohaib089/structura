import type { WebLocale } from '../services/locale'
import { CLUSTER_MATRIX_MESSAGES } from './cluster-matrix-messages'
import { CHORD_FLOW_MESSAGES } from './chord-flow-messages'

export interface GraphStyleMessages {
  chord: string
  chordDesc: string
  flow: string
  flowDesc: string
  flowStep: string
  flowEntry: string
  flowExternal: string
  cluster: string
  clusterDesc: string
  matrix: string
  matrixDesc: string
  title: string
  radialDesc: string
  linearDesc: string
  layered: string
  layeredDesc: string
  tree: string
  treeDesc: string
  entry: string
  tier: string
  unassigned: string
  external: string
  root: string
  files: string
  ruleBreaks: string
  reverse: string
  status: string
}

const BASE_GRAPH_STYLE_MESSAGES: Record<WebLocale, Omit<GraphStyleMessages, 'cluster' | 'clusterDesc' | 'matrix' | 'matrixDesc' | keyof typeof CHORD_FLOW_MESSAGES.en>> = {
  "en": {
    "title": "Graph style",
    "radialDesc": "Nucleus and surrounding dependency rings",
    "linearDesc": "Used by on one side, uses on the other",
    "layered": "Layered",
    "layeredDesc": "Architecture tiers from top to bottom",
    "tree": "Folder Tree",
    "treeDesc": "Files grouped by directory",
    "entry": "Entry tier",
    "tier": "Tier {n}",
    "unassigned": "Unassigned",
    "external": "External dependencies",
    "root": "Repository",
    "files": "Files: {n}",
    "ruleBreaks": "Rule breaks: {n}",
    "reverse": "Reverse dependency",
    "status": "{style} · {groups}"
  },
  "pt": {
    "title": "Estilo do gráfico",
    "radialDesc": "Núcleo e anéis de dependências",
    "linearDesc": "Quem utiliza de um lado, o que é utilizado do outro",
    "layered": "Em camadas",
    "layeredDesc": "Camadas da arquitetura de cima para baixo",
    "tree": "Árvore de pastas",
    "treeDesc": "Ficheiros agrupados por diretório",
    "entry": "Camada de entrada",
    "tier": "Camada {n}",
    "unassigned": "Sem atribuição",
    "external": "Dependências externas",
    "root": "Repositório",
    "files": "Ficheiros: {n}",
    "ruleBreaks": "Violações de regras: {n}",
    "reverse": "Dependência inversa",
    "status": "{style} · {groups}"
  },
  "it": {
    "title": "Stile del grafo",
    "radialDesc": "Nucleo e anelli di dipendenze",
    "linearDesc": "Chi utilizza da un lato, ciò che è utilizzato dall'altro",
    "layered": "A livelli",
    "layeredDesc": "Livelli dell'architettura dall'alto verso il basso",
    "tree": "Albero delle cartelle",
    "treeDesc": "File raggruppati per directory",
    "entry": "Livello iniziale",
    "tier": "Livello {n}",
    "unassigned": "Non assegnati",
    "external": "Dipendenze esterne",
    "root": "Repository",
    "files": "File: {n}",
    "ruleBreaks": "Violazioni delle regole: {n}",
    "reverse": "Dipendenza inversa",
    "status": "{style} · {groups}"
  },
  "fr": {
    "title": "Style du graphe",
    "radialDesc": "Noyau et anneaux de dépendances",
    "linearDesc": "Utilisé par d’un côté, utilise de l’autre",
    "layered": "Par couches",
    "layeredDesc": "Couches d’architecture de haut en bas",
    "tree": "Arborescence des dossiers",
    "treeDesc": "Fichiers regroupés par répertoire",
    "entry": "Couche d’entrée",
    "tier": "Couche {n}",
    "unassigned": "Non attribués",
    "external": "Dépendances externes",
    "root": "Dépôt",
    "files": "Fichiers : {n}",
    "ruleBreaks": "Infractions aux règles : {n}",
    "reverse": "Dépendance inverse",
    "status": "{style} · {groups}"
  },
  "nl": {
    "title": "Grafiekstijl",
    "radialDesc": "Kern met omringende afhankelijkheidsringen",
    "linearDesc": "Gebruikt door aan de ene kant, gebruikt aan de andere",
    "layered": "Gelaagd",
    "layeredDesc": "Architectuurlagen van boven naar beneden",
    "tree": "Mappenstructuur",
    "treeDesc": "Bestanden gegroepeerd per map",
    "entry": "Instaplaag",
    "tier": "Laag {n}",
    "unassigned": "Niet toegewezen",
    "external": "Externe afhankelijkheden",
    "root": "Repository",
    "files": "Bestanden: {n}",
    "ruleBreaks": "Regelschendingen: {n}",
    "reverse": "Omgekeerde afhankelijkheid",
    "status": "{style} · {groups}"
  },
  "es": {
    "title": "Estilo del grafo",
    "radialDesc": "Núcleo y anillos de dependencias",
    "linearDesc": "Usado por a un lado, usa al otro",
    "layered": "Por capas",
    "layeredDesc": "Capas de arquitectura de arriba abajo",
    "tree": "Árbol de carpetas",
    "treeDesc": "Archivos agrupados por directorio",
    "entry": "Capa de entrada",
    "tier": "Capa {n}",
    "unassigned": "Sin asignar",
    "external": "Dependencias externas",
    "root": "Repositorio",
    "files": "Archivos: {n}",
    "ruleBreaks": "Incumplimientos de reglas: {n}",
    "reverse": "Dependencia inversa",
    "status": "{style} · {groups}"
  },
  "ja": {
    "title": "グラフのスタイル",
    "radialDesc": "中心と周囲の依存関係リング",
    "linearDesc": "片側に利用元、もう片側に利用先",
    "layered": "レイヤー",
    "layeredDesc": "アーキテクチャの階層を上から下へ表示",
    "tree": "フォルダーツリー",
    "treeDesc": "ディレクトリごとにファイルを分類",
    "entry": "エントリー層",
    "tier": "階層 {n}",
    "unassigned": "未割り当て",
    "external": "外部依存関係",
    "root": "リポジトリ",
    "files": "ファイル: {n}",
    "ruleBreaks": "ルール違反: {n}",
    "reverse": "逆方向の依存関係",
    "status": "{style} · {groups}"
  },
  "zh-Hans": {
    "title": "图谱样式",
    "radialDesc": "核心及周围的依赖环",
    "linearDesc": "一侧显示使用者，另一侧显示所使用项",
    "layered": "分层",
    "layeredDesc": "从上到下显示架构层级",
    "tree": "文件夹树",
    "treeDesc": "按目录分组的文件",
    "entry": "入口层",
    "tier": "第 {n} 层",
    "unassigned": "未分配",
    "external": "外部依赖",
    "root": "代码仓库",
    "files": "文件：{n}",
    "ruleBreaks": "规则违规：{n}",
    "reverse": "反向依赖",
    "status": "{style} · {groups}"
  },
  "hi": {
    "title": "ग्राफ़ शैली",
    "radialDesc": "केंद्र और उसके चारों ओर निर्भरता के छल्ले",
    "linearDesc": "एक ओर उपयोग करने वाली फ़ाइलें, दूसरी ओर उपयोग की गई फ़ाइलें",
    "layered": "स्तरीय",
    "layeredDesc": "आर्किटेक्चर के स्तर ऊपर से नीचे",
    "tree": "फ़ोल्डर ट्री",
    "treeDesc": "निर्देशिका के अनुसार समूहीकृत फ़ाइलें",
    "entry": "प्रवेश स्तर",
    "tier": "स्तर {n}",
    "unassigned": "अनिर्धारित",
    "external": "बाहरी निर्भरताएँ",
    "root": "रिपॉज़िटरी",
    "files": "फ़ाइलें: {n}",
    "ruleBreaks": "नियम उल्लंघन: {n}",
    "reverse": "विपरीत निर्भरता",
    "status": "{style} · {groups}"
  },
  "ur": {
    "title": "گراف کا انداز",
    "radialDesc": "مرکز اور اس کے گرد انحصار کے حلقے",
    "linearDesc": "ایک طرف استعمال کرنے والی فائلیں، دوسری طرف استعمال ہونے والی فائلیں",
    "layered": "تہہ دار",
    "layeredDesc": "آرکیٹیکچر کی تہیں اوپر سے نیچے",
    "tree": "فولڈر درخت",
    "treeDesc": "ڈائریکٹری کے لحاظ سے گروپ کی گئی فائلیں",
    "entry": "ابتدائی تہہ",
    "tier": "تہہ {n}",
    "unassigned": "غیر تفویض شدہ",
    "external": "بیرونی انحصارات",
    "root": "ریپوزٹری",
    "files": "فائلیں: {n}",
    "ruleBreaks": "قواعد کی خلاف ورزیاں: {n}",
    "reverse": "الٹا انحصار",
    "status": "{style} · {groups}"
  }
}

export const GRAPH_STYLE_MESSAGES = Object.fromEntries(
  (Object.keys(BASE_GRAPH_STYLE_MESSAGES) as WebLocale[]).map((locale) => {
    const extra = CLUSTER_MATRIX_MESSAGES[locale]
    return [locale, {
      ...BASE_GRAPH_STYLE_MESSAGES[locale],
      cluster: extra.cluster, clusterDesc: extra.clusterDesc,
      matrix: extra.matrix, matrixDesc: extra.matrixDesc,
      ...CHORD_FLOW_MESSAGES[locale]
    }]
  })
) as Record<WebLocale, GraphStyleMessages>

export function graphStyleMessages(locale: WebLocale): GraphStyleMessages {
  return GRAPH_STYLE_MESSAGES[locale] ?? GRAPH_STYLE_MESSAGES.en
}
