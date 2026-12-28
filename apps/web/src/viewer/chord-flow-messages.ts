import type { WebLocale } from '../services/locale'

export const CHORD_FLOW_MESSAGES: Record<WebLocale, {
  chord: string
  chordDesc: string
  flow: string
  flowDesc: string
  flowStep: string
  flowEntry: string
  flowExternal: string
}> = {
  "en": {
    "chord": "Circular / Chord",
    "chordDesc": "Directory sectors connected by dependency chords",
    "flow": "Flow / Sequence",
    "flowDesc": "Dependency steps from entry point to leaf targets",
    "flowStep": "Step {n}",
    "flowEntry": "Step 0 · Entry",
    "flowExternal": "Step {n} · External"
  },
  "pt": {
    "chord": "Circular / Acordes",
    "chordDesc": "Setores de diretórios ligados por acordes de dependências",
    "flow": "Fluxo / Sequência",
    "flowDesc": "Etapas de dependências do ponto de entrada aos destinos finais",
    "flowStep": "Etapa {n}",
    "flowEntry": "Etapa 0 · Entrada",
    "flowExternal": "Etapa {n} · Externas"
  },
  "it": {
    "chord": "Circolare / Corde",
    "chordDesc": "Settori di directory collegati da corde di dipendenza",
    "flow": "Flusso / Sequenza",
    "flowDesc": "Passaggi di dipendenza dal punto di ingresso alle destinazioni finali",
    "flowStep": "Passaggio {n}",
    "flowEntry": "Passaggio 0 · Ingresso",
    "flowExternal": "Passaggio {n} · Esterne"
  },
  "fr": {
    "chord": "Circulaire / Accords",
    "chordDesc": "Secteurs de répertoires reliés par des accords de dépendances",
    "flow": "Flux / Séquence",
    "flowDesc": "Étapes des dépendances du point d’entrée aux cibles finales",
    "flowStep": "Étape {n}",
    "flowEntry": "Étape 0 · Entrée",
    "flowExternal": "Étape {n} · Externes"
  },
  "nl": {
    "chord": "Circulair / Akkoorden",
    "chordDesc": "Directorysectoren verbonden door afhankelijkheidslijnen",
    "flow": "Stroom / Reeks",
    "flowDesc": "Afhankelijkheidsstappen van beginpunt tot einddoelen",
    "flowStep": "Stap {n}",
    "flowEntry": "Stap 0 · Begin",
    "flowExternal": "Stap {n} · Extern"
  },
  "es": {
    "chord": "Circular / Acordes",
    "chordDesc": "Sectores de directorios conectados por acordes de dependencias",
    "flow": "Flujo / Secuencia",
    "flowDesc": "Pasos de dependencias desde el punto de entrada hasta los destinos finales",
    "flowStep": "Paso {n}",
    "flowEntry": "Paso 0 · Entrada",
    "flowExternal": "Paso {n} · Externas"
  },
  "ja": {
    "chord": "円形 / コード",
    "chordDesc": "依存関係のコードで結んだディレクトリ別セクター",
    "flow": "フロー / シーケンス",
    "flowDesc": "エントリーポイントから末端までの依存ステップ",
    "flowStep": "ステップ {n}",
    "flowEntry": "ステップ 0 · エントリー",
    "flowExternal": "ステップ {n} · 外部"
  },
  "zh-Hans": {
    "chord": "环形 / 和弦",
    "chordDesc": "通过依赖弦连接的目录扇区",
    "flow": "流程 / 顺序",
    "flowDesc": "从入口点到最终目标的依赖步骤",
    "flowStep": "步骤 {n}",
    "flowEntry": "步骤 0 · 入口",
    "flowExternal": "步骤 {n} · 外部"
  },
  "hi": {
    "chord": "वृत्ताकार / कॉर्ड",
    "chordDesc": "निर्भरता कॉर्ड से जुड़े निर्देशिका क्षेत्र",
    "flow": "प्रवाह / अनुक्रम",
    "flowDesc": "प्रवेश बिंदु से अंतिम लक्ष्यों तक निर्भरता के चरण",
    "flowStep": "चरण {n}",
    "flowEntry": "चरण 0 · प्रवेश",
    "flowExternal": "चरण {n} · बाहरी"
  },
  "ur": {
    "chord": "دائرہ نما / کمانیں",
    "chordDesc": "انحصار کی کمانوں سے جڑے ڈائریکٹری کے حصے",
    "flow": "بہاؤ / ترتیب",
    "flowDesc": "ابتدائی نقطے سے آخری اہداف تک انحصار کے مراحل",
    "flowStep": "مرحلہ {n}",
    "flowEntry": "مرحلہ 0 · آغاز",
    "flowExternal": "مرحلہ {n} · بیرونی"
  }
}
