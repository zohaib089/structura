import type { WebLocale } from './locale'
import type { PresetId } from './rules-builder'

export interface RulesBuilderMessages {
  presetsTitle: string
  presetsBody: string
  presetNames: Record<PresetId, string>
  presetBodies: Record<PresetId, string>
  layersLabel: string
  rulesTitle: string
  rulesBody: string
  ruleCount: string
  addTitle: string
  sourceLabel: string
  targetLabel: string
  actionLabel: string
  allow: string
  block: string
  addRule: string
  summaryAllow: string
  summaryBlock: string
  toggleToAllow: string
  toggleToBlock: string
  remove: string
  removeRule: string
  emptyRules: string
  sameLayerError: string
  duplicateUpdated: string
  yamlTitle: string
  yamlBody: string
  copyYaml: string
  copied: string
  downloadYaml: string
  downloaded: string
  validNote: string
}

const en: RulesBuilderMessages = {
  presetsTitle: 'Start from a preset',
  presetsBody: 'Pick the shape closest to your codebase, then adjust the rules below.',
  presetNames: { 'web-api': 'Web App + API', clean: 'Clean Architecture', monorepo: 'Monorepo Packages' },
  presetBodies: {
    'web-api': 'UI, API, shared, and database layers. The UI talks to the API, never straight to the database.',
    clean: 'Presentation, application, domain, and infrastructure. The domain stays pure.',
    monorepo: 'Apps, packages, core, and internal packages with clear workspace boundaries.'
  },
  layersLabel: 'Layers',
  rulesTitle: 'Layer rules',
  rulesBody: 'Allow or block imports from one layer to another. The YAML updates as you edit.',
  ruleCount: '{count} rules',
  addTitle: 'Add a rule',
  sourceLabel: 'From layer',
  targetLabel: 'To layer',
  actionLabel: 'Action',
  allow: 'Allow',
  block: 'Block',
  addRule: 'Add rule',
  summaryAllow: '{from} can import {to}',
  summaryBlock: '{from} cannot import {to}',
  toggleToAllow: 'Switch to Allow',
  toggleToBlock: 'Switch to Block',
  remove: 'Remove',
  removeRule: 'Remove rule',
  emptyRules: 'No rules yet. Add one above, or pick a preset.',
  sameLayerError: 'Pick two different layers.',
  duplicateUpdated: 'That pair already had a rule, so it was updated.',
  yamlTitle: 'Live atlasmith.yml',
  yamlBody: 'Save this file as atlasmith.yml at the root of your repository.',
  copyYaml: 'Copy YAML',
  copied: 'Copied',
  downloadYaml: 'Download atlasmith.yml',
  downloaded: 'Downloaded atlasmith.yml',
  validNote: 'Any import between layers that is not allowed here is reported as drift.'
}

const pt: RulesBuilderMessages = {
  presetsTitle: 'Comece por um modelo',
  presetsBody: 'Escolha o formato mais próximo do seu código e ajuste as regras abaixo.',
  presetNames: { 'web-api': 'Aplicação web + API', clean: 'Arquitetura limpa', monorepo: 'Pacotes de monorepo' },
  presetBodies: {
    'web-api': 'Camadas de UI, API, partilhado e base de dados. A UI fala com a API, nunca diretamente com a base de dados.',
    clean: 'Apresentação, aplicação, domínio e infraestrutura. O domínio mantém-se puro.',
    monorepo: 'Apps, pacotes, núcleo e pacotes internos com limites claros no espaço de trabalho.'
  },
  layersLabel: 'Camadas',
  rulesTitle: 'Regras de camadas',
  rulesBody: 'Permita ou bloqueie importações de uma camada para outra. O YAML atualiza-se enquanto edita.',
  ruleCount: '{count} regras',
  addTitle: 'Adicionar uma regra',
  sourceLabel: 'Da camada',
  targetLabel: 'Para a camada',
  actionLabel: 'Ação',
  allow: 'Permitir',
  block: 'Bloquear',
  addRule: 'Adicionar regra',
  summaryAllow: '{from} pode importar {to}',
  summaryBlock: '{from} não pode importar {to}',
  toggleToAllow: 'Mudar para Permitir',
  toggleToBlock: 'Mudar para Bloquear',
  remove: 'Remover',
  removeRule: 'Remover regra',
  emptyRules: 'Ainda não há regras. Adicione uma acima ou escolha um modelo.',
  sameLayerError: 'Escolha duas camadas diferentes.',
  duplicateUpdated: 'Esse par já tinha uma regra, por isso foi atualizada.',
  yamlTitle: 'atlasmith.yml em direto',
  yamlBody: 'Guarde este ficheiro como atlasmith.yml na raiz do repositório.',
  copyYaml: 'Copiar YAML',
  copied: 'Copiado',
  downloadYaml: 'Transferir atlasmith.yml',
  downloaded: 'atlasmith.yml transferido',
  validNote: 'Qualquer importação entre camadas que não esteja permitida aqui é assinalada como desvio.'
}

const it: RulesBuilderMessages = {
  presetsTitle: 'Parti da un modello',
  presetsBody: 'Scegli la struttura più vicina al tuo codice, poi modifica le regole qui sotto.',
  presetNames: { 'web-api': 'App web + API', clean: 'Clean Architecture', monorepo: 'Pacchetti monorepo' },
  presetBodies: {
    'web-api': 'Layer UI, API, condiviso e database. La UI parla con l’API, mai direttamente con il database.',
    clean: 'Presentazione, applicazione, dominio e infrastruttura. Il dominio resta puro.',
    monorepo: 'App, pacchetti, core e pacchetti interni con confini chiari nel workspace.'
  },
  layersLabel: 'Layer',
  rulesTitle: 'Regole dei layer',
  rulesBody: 'Consenti o blocca gli import da un layer a un altro. Lo YAML si aggiorna mentre modifichi.',
  ruleCount: '{count} regole',
  addTitle: 'Aggiungi una regola',
  sourceLabel: 'Dal layer',
  targetLabel: 'Al layer',
  actionLabel: 'Azione',
  allow: 'Consenti',
  block: 'Blocca',
  addRule: 'Aggiungi regola',
  summaryAllow: '{from} può importare {to}',
  summaryBlock: '{from} non può importare {to}',
  toggleToAllow: 'Passa a Consenti',
  toggleToBlock: 'Passa a Blocca',
  remove: 'Rimuovi',
  removeRule: 'Rimuovi regola',
  emptyRules: 'Nessuna regola. Aggiungine una sopra o scegli un modello.',
  sameLayerError: 'Scegli due layer diversi.',
  duplicateUpdated: 'Questa coppia aveva già una regola, quindi è stata aggiornata.',
  yamlTitle: 'atlasmith.yml in tempo reale',
  yamlBody: 'Salva questo file come atlasmith.yml nella radice del repository.',
  copyYaml: 'Copia YAML',
  copied: 'Copiato',
  downloadYaml: 'Scarica atlasmith.yml',
  downloaded: 'atlasmith.yml scaricato',
  validNote: 'Ogni import tra layer non consentito qui viene segnalato come deviazione.'
}

const fr: RulesBuilderMessages = {
  presetsTitle: 'Partez d’un modèle',
  presetsBody: 'Choisissez la forme la plus proche de votre code, puis ajustez les règles ci-dessous.',
  presetNames: { 'web-api': 'Application web + API', clean: 'Architecture propre', monorepo: 'Paquets monorepo' },
  presetBodies: {
    'web-api': 'Couches UI, API, partagée et base de données. L’UI parle à l’API, jamais directement à la base de données.',
    clean: 'Présentation, application, domaine et infrastructure. Le domaine reste pur.',
    monorepo: 'Apps, paquets, cœur et paquets internes avec des frontières claires.'
  },
  layersLabel: 'Couches',
  rulesTitle: 'Règles de couches',
  rulesBody: 'Autorisez ou bloquez les imports d’une couche vers une autre. Le YAML se met à jour pendant vos modifications.',
  ruleCount: '{count} règles',
  addTitle: 'Ajouter une règle',
  sourceLabel: 'Depuis la couche',
  targetLabel: 'Vers la couche',
  actionLabel: 'Action',
  allow: 'Autoriser',
  block: 'Bloquer',
  addRule: 'Ajouter la règle',
  summaryAllow: '{from} peut importer {to}',
  summaryBlock: '{from} ne peut pas importer {to}',
  toggleToAllow: 'Passer à Autoriser',
  toggleToBlock: 'Passer à Bloquer',
  remove: 'Retirer',
  removeRule: 'Retirer la règle',
  emptyRules: 'Aucune règle pour l’instant. Ajoutez-en une ci-dessus ou choisissez un modèle.',
  sameLayerError: 'Choisissez deux couches différentes.',
  duplicateUpdated: 'Cette paire avait déjà une règle, elle a donc été mise à jour.',
  yamlTitle: 'atlasmith.yml en direct',
  yamlBody: 'Enregistrez ce fichier sous le nom atlasmith.yml à la racine de votre dépôt.',
  copyYaml: 'Copier le YAML',
  copied: 'Copié',
  downloadYaml: 'Télécharger atlasmith.yml',
  downloaded: 'atlasmith.yml téléchargé',
  validNote: 'Tout import entre couches qui n’est pas autorisé ici est signalé comme écart.'
}

const nl: RulesBuilderMessages = {
  presetsTitle: 'Begin met een sjabloon',
  presetsBody: 'Kies de vorm die het dichtst bij je codebase ligt en pas daarna de regels aan.',
  presetNames: { 'web-api': 'Webapp + API', clean: 'Clean Architecture', monorepo: 'Monorepo-pakketten' },
  presetBodies: {
    'web-api': 'UI-, API-, gedeelde en databaselaag. De UI praat met de API, nooit rechtstreeks met de database.',
    clean: 'Presentatie, applicatie, domein en infrastructuur. Het domein blijft puur.',
    monorepo: 'Apps, pakketten, core en interne pakketten met duidelijke werkruimtegrenzen.'
  },
  layersLabel: 'Lagen',
  rulesTitle: 'Laagregels',
  rulesBody: 'Sta imports van de ene laag naar de andere toe of blokkeer ze. De YAML wordt direct bijgewerkt.',
  ruleCount: '{count} regels',
  addTitle: 'Regel toevoegen',
  sourceLabel: 'Van laag',
  targetLabel: 'Naar laag',
  actionLabel: 'Actie',
  allow: 'Toestaan',
  block: 'Blokkeren',
  addRule: 'Regel toevoegen',
  summaryAllow: '{from} mag {to} importeren',
  summaryBlock: '{from} mag {to} niet importeren',
  toggleToAllow: 'Wijzig naar Toestaan',
  toggleToBlock: 'Wijzig naar Blokkeren',
  remove: 'Verwijderen',
  removeRule: 'Regel verwijderen',
  emptyRules: 'Nog geen regels. Voeg er hierboven een toe of kies een sjabloon.',
  sameLayerError: 'Kies twee verschillende lagen.',
  duplicateUpdated: 'Dit paar had al een regel, dus die is bijgewerkt.',
  yamlTitle: 'Live atlasmith.yml',
  yamlBody: 'Sla dit bestand op als atlasmith.yml in de hoofdmap van je repository.',
  copyYaml: 'YAML kopiëren',
  copied: 'Gekopieerd',
  downloadYaml: 'atlasmith.yml downloaden',
  downloaded: 'atlasmith.yml gedownload',
  validNote: 'Elke import tussen lagen die hier niet is toegestaan, wordt als afwijking gemeld.'
}

const es: RulesBuilderMessages = {
  presetsTitle: 'Empieza con una plantilla',
  presetsBody: 'Elige la forma más cercana a tu código y luego ajusta las reglas de abajo.',
  presetNames: { 'web-api': 'Aplicación web + API', clean: 'Arquitectura limpia', monorepo: 'Paquetes de monorepo' },
  presetBodies: {
    'web-api': 'Capas de UI, API, compartida y base de datos. La UI habla con la API, nunca directamente con la base de datos.',
    clean: 'Presentación, aplicación, dominio e infraestructura. El dominio se mantiene puro.',
    monorepo: 'Apps, paquetes, núcleo y paquetes internos con límites claros del espacio de trabajo.'
  },
  layersLabel: 'Capas',
  rulesTitle: 'Reglas de capas',
  rulesBody: 'Permite o bloquea importaciones de una capa a otra. El YAML se actualiza mientras editas.',
  ruleCount: '{count} reglas',
  addTitle: 'Añadir una regla',
  sourceLabel: 'Desde la capa',
  targetLabel: 'Hacia la capa',
  actionLabel: 'Acción',
  allow: 'Permitir',
  block: 'Bloquear',
  addRule: 'Añadir regla',
  summaryAllow: '{from} puede importar {to}',
  summaryBlock: '{from} no puede importar {to}',
  toggleToAllow: 'Cambiar a Permitir',
  toggleToBlock: 'Cambiar a Bloquear',
  remove: 'Quitar',
  removeRule: 'Quitar regla',
  emptyRules: 'Aún no hay reglas. Añade una arriba o elige una plantilla.',
  sameLayerError: 'Elige dos capas diferentes.',
  duplicateUpdated: 'Ese par ya tenía una regla, así que se actualizó.',
  yamlTitle: 'atlasmith.yml en vivo',
  yamlBody: 'Guarda este archivo como atlasmith.yml en la raíz de tu repositorio.',
  copyYaml: 'Copiar YAML',
  copied: 'Copiado',
  downloadYaml: 'Descargar atlasmith.yml',
  downloaded: 'atlasmith.yml descargado',
  validNote: 'Cualquier importación entre capas que no esté permitida aquí se informa como desviación.'
}

const ja: RulesBuilderMessages = {
  presetsTitle: 'プリセットから始める',
  presetsBody: 'コードベースに近い構成を選び、下のルールを調整してください。',
  presetNames: { 'web-api': 'Web アプリ + API', clean: 'クリーンアーキテクチャ', monorepo: 'モノレポのパッケージ' },
  presetBodies: {
    'web-api': 'UI、API、共有、データベースのレイヤー。UI は API を呼び、データベースを直接参照しません。',
    clean: 'プレゼンテーション、アプリケーション、ドメイン、インフラストラクチャ。ドメインは純粋なまま保ちます。',
    monorepo: 'アプリ、パッケージ、コア、内部パッケージの境界を明確にします。'
  },
  layersLabel: 'レイヤー',
  rulesTitle: 'レイヤールール',
  rulesBody: 'あるレイヤーから別のレイヤーへのインポートを許可または禁止します。編集すると YAML がすぐに更新されます。',
  ruleCount: '{count} 件のルール',
  addTitle: 'ルールを追加',
  sourceLabel: '参照元レイヤー',
  targetLabel: '参照先レイヤー',
  actionLabel: 'アクション',
  allow: '許可',
  block: '禁止',
  addRule: 'ルールを追加',
  summaryAllow: '{from} は {to} をインポートできます',
  summaryBlock: '{from} は {to} をインポートできません',
  toggleToAllow: '許可に切り替える',
  toggleToBlock: '禁止に切り替える',
  remove: '削除',
  removeRule: 'ルールを削除',
  emptyRules: 'ルールはまだありません。上で追加するか、プリセットを選んでください。',
  sameLayerError: '異なる 2 つのレイヤーを選んでください。',
  duplicateUpdated: 'この組み合わせには既にルールがあったため、更新しました。',
  yamlTitle: 'ライブ atlasmith.yml',
  yamlBody: 'このファイルを atlasmith.yml としてリポジトリのルートに保存してください。',
  copyYaml: 'YAML をコピー',
  copied: 'コピーしました',
  downloadYaml: 'atlasmith.yml をダウンロード',
  downloaded: 'atlasmith.yml をダウンロードしました',
  validNote: 'ここで許可されていないレイヤー間のインポートは、ずれとして報告されます。'
}

const zhHans: RulesBuilderMessages = {
  presetsTitle: '从预设开始',
  presetsBody: '选择最接近你代码库的结构，然后在下方调整规则。',
  presetNames: { 'web-api': 'Web 应用 + API', clean: '整洁架构', monorepo: 'Monorepo 包' },
  presetBodies: {
    'web-api': 'UI、API、共享和数据库层。UI 只调用 API，绝不直接访问数据库。',
    clean: '表现层、应用层、领域层和基础设施层。领域层保持纯净。',
    monorepo: '应用、包、核心包和内部包，工作区边界清晰。'
  },
  layersLabel: '层',
  rulesTitle: '分层规则',
  rulesBody: '允许或阻止从一层到另一层的导入。编辑时 YAML 会实时更新。',
  ruleCount: '{count} 条规则',
  addTitle: '添加规则',
  sourceLabel: '来源层',
  targetLabel: '目标层',
  actionLabel: '操作',
  allow: '允许',
  block: '阻止',
  addRule: '添加规则',
  summaryAllow: '{from} 可以导入 {to}',
  summaryBlock: '{from} 不能导入 {to}',
  toggleToAllow: '切换为允许',
  toggleToBlock: '切换为阻止',
  remove: '移除',
  removeRule: '移除规则',
  emptyRules: '还没有规则。请在上方添加，或选择一个预设。',
  sameLayerError: '请选择两个不同的层。',
  duplicateUpdated: '该组合已有规则，已为你更新。',
  yamlTitle: '实时 atlasmith.yml',
  yamlBody: '将此文件以 atlasmith.yml 保存到仓库根目录。',
  copyYaml: '复制 YAML',
  copied: '已复制',
  downloadYaml: '下载 atlasmith.yml',
  downloaded: '已下载 atlasmith.yml',
  validNote: '此处未允许的任何跨层导入都会被报告为偏离。'
}

const hi: RulesBuilderMessages = {
  presetsTitle: 'किसी प्रीसेट से शुरू करें',
  presetsBody: 'अपने कोडबेस के सबसे करीब संरचना चुनें, फिर नीचे नियम बदलें।',
  presetNames: { 'web-api': 'वेब ऐप + API', clean: 'क्लीन आर्किटेक्चर', monorepo: 'मोनोरिपो पैकेज' },
  presetBodies: {
    'web-api': 'UI, API, साझा और डेटाबेस परतें। UI, API से बात करता है, सीधे डेटाबेस से कभी नहीं।',
    clean: 'प्रेज़ेंटेशन, एप्लिकेशन, डोमेन और इंफ्रास्ट्रक्चर। डोमेन शुद्ध रहता है।',
    monorepo: 'ऐप्स, पैकेज, कोर और आंतरिक पैकेज, साफ़ वर्कस्पेस सीमाओं के साथ।'
  },
  layersLabel: 'परतें',
  rulesTitle: 'परत नियम',
  rulesBody: 'एक परत से दूसरी परत के इम्पोर्ट की अनुमति दें या रोकें। संपादन के साथ YAML तुरंत बदलता है।',
  ruleCount: '{count} नियम',
  addTitle: 'नियम जोड़ें',
  sourceLabel: 'किस परत से',
  targetLabel: 'किस परत तक',
  actionLabel: 'कार्रवाई',
  allow: 'अनुमति दें',
  block: 'रोकें',
  addRule: 'नियम जोड़ें',
  summaryAllow: '{from} {to} को इम्पोर्ट कर सकता है',
  summaryBlock: '{from} {to} को इम्पोर्ट नहीं कर सकता',
  toggleToAllow: 'अनुमति दें पर बदलें',
  toggleToBlock: 'रोकें पर बदलें',
  remove: 'हटाएँ',
  removeRule: 'नियम हटाएँ',
  emptyRules: 'अभी कोई नियम नहीं है। ऊपर से जोड़ें या कोई प्रीसेट चुनें।',
  sameLayerError: 'दो अलग परतें चुनें।',
  duplicateUpdated: 'इस जोड़ी का नियम पहले से था, इसलिए उसे अपडेट किया गया।',
  yamlTitle: 'लाइव atlasmith.yml',
  yamlBody: 'इस फ़ाइल को अपने रिपॉज़िटरी के रूट में atlasmith.yml नाम से सहेजें।',
  copyYaml: 'YAML कॉपी करें',
  copied: 'कॉपी हो गया',
  downloadYaml: 'atlasmith.yml डाउनलोड करें',
  downloaded: 'atlasmith.yml डाउनलोड हो गया',
  validNote: 'यहाँ अनुमति न मिली परतों के बीच का कोई भी इम्पोर्ट विचलन के रूप में बताया जाता है।'
}

const ur: RulesBuilderMessages = {
  presetsTitle: 'کسی پری سیٹ سے شروع کریں',
  presetsBody: 'اپنے کوڈ بیس کے سب سے قریب ساخت چنیں، پھر نیچے قواعد بدلیں۔',
  presetNames: { 'web-api': 'ویب ایپ + API', clean: 'کلین آرکیٹیکچر', monorepo: 'مونو ریپو پیکجز' },
  presetBodies: {
    'web-api': 'UI، API، مشترکہ اور ڈیٹا بیس کی تہیں۔ UI صرف API سے بات کرتی ہے، براہِ راست ڈیٹا بیس سے کبھی نہیں۔',
    clean: 'پریزنٹیشن، ایپلیکیشن، ڈومین اور انفراسٹرکچر۔ ڈومین خالص رہتا ہے۔',
    monorepo: 'ایپس، پیکجز، کور اور اندرونی پیکجز، واضح ورک اسپیس حدود کے ساتھ۔'
  },
  layersLabel: 'تہیں',
  rulesTitle: 'تہوں کے قواعد',
  rulesBody: 'ایک تہ سے دوسری تہ کے امپورٹ کی اجازت دیں یا روکیں۔ ترمیم کے ساتھ YAML فوراً بدلتا ہے۔',
  ruleCount: '{count} قواعد',
  addTitle: 'قاعدہ شامل کریں',
  sourceLabel: 'کس تہ سے',
  targetLabel: 'کس تہ تک',
  actionLabel: 'عمل',
  allow: 'اجازت دیں',
  block: 'روکیں',
  addRule: 'قاعدہ شامل کریں',
  summaryAllow: '{from} ، {to} کو امپورٹ کر سکتا ہے',
  summaryBlock: '{from} ، {to} کو امپورٹ نہیں کر سکتا',
  toggleToAllow: 'اجازت دیں پر بدلیں',
  toggleToBlock: 'روکیں پر بدلیں',
  remove: 'ہٹائیں',
  removeRule: 'قاعدہ ہٹائیں',
  emptyRules: 'ابھی کوئی قاعدہ نہیں۔ اوپر سے شامل کریں یا کوئی پری سیٹ چنیں۔',
  sameLayerError: 'دو مختلف تہیں چنیں۔',
  duplicateUpdated: 'اس جوڑی کا قاعدہ پہلے سے موجود تھا، اس لیے اسے اپ ڈیٹ کر دیا گیا۔',
  yamlTitle: 'لائیو atlasmith.yml',
  yamlBody: 'اس فائل کو اپنی ریپوزٹری کے روٹ میں atlasmith.yml کے نام سے محفوظ کریں۔',
  copyYaml: 'YAML کاپی کریں',
  copied: 'کاپی ہو گیا',
  downloadYaml: 'atlasmith.yml ڈاؤن لوڈ کریں',
  downloaded: 'atlasmith.yml ڈاؤن لوڈ ہو گیا',
  validNote: 'یہاں اجازت نہ دی گئی تہوں کے درمیان کوئی بھی امپورٹ انحراف کے طور پر بتایا جاتا ہے۔'
}

const MESSAGES: Record<WebLocale, RulesBuilderMessages> = {
  en,
  pt,
  it,
  fr,
  nl,
  es,
  ja,
  'zh-Hans': zhHans,
  hi,
  ur
}

export function rulesBuilderMessages(locale: WebLocale): RulesBuilderMessages {
  return MESSAGES[locale] ?? en
}
