import type { WebLocale } from './locale'
import type { RulesYamlValidationCode } from './rules-yaml-validator'

export interface RulesRawYamlMessages {
  modeGroupLabel: string
  visualMode: string
  rawMode: string
  editorLabel: string
  editorHint: string
  validBadge: string
  invalidBadge: string
  validationErrorTitle: string
  validationMessages: Record<RulesYamlValidationCode, string>
  customPreservedTitle: string
  customPreservedBody: string
  keepEditingRaw: string
  replaceWithVisual: string
  appliedWorkspaceRules: string
  appliedRepoRules: string
}

const en: RulesRawYamlMessages = {
  modeGroupLabel: 'Rules editor mode',
  visualMode: 'Visual builder',
  rawMode: 'Raw YAML',
  editorLabel: 'Edit atlasmith.yml directly',
  editorHint: 'Edit layers, paths, allow/deny lists, or policies directly. Changes validate live in your browser.',
  validBadge: 'Valid atlasmith.yml',
  invalidBadge: 'Invalid atlasmith.yml',
  validationErrorTitle: 'Fix YAML before saving',
  validationMessages: {
    empty: 'Add an architecture section with at least one layer before saving.',
    syntax: 'YAML syntax error: {detail}',
    mapping: 'Top-level configuration must be a YAML mapping.',
    'missing-architecture': 'Include an architecture: section (or top-level layers:).',
    schema: 'Invalid schema: {detail}',
    'empty-layers': 'Declare at least one layer or module under architecture.',
    'duplicate-layer': 'Duplicate layer name: {detail}',
    'unknown-dependency': 'Unknown layer reference: {detail}'
  },
  customPreservedTitle: 'Custom YAML preserved',
  customPreservedBody: 'Your Raw YAML includes custom options that the Visual builder cannot represent losslessly. It will stay intact unless you replace it.',
  keepEditingRaw: 'Keep editing in Raw YAML',
  replaceWithVisual: 'Replace with visual builder',
  appliedWorkspaceRules: 'Applied workspace rules',
  appliedRepoRules: 'Applied repo atlasmith.yml'
}

const pt: RulesRawYamlMessages = {
  modeGroupLabel: 'Modo do editor de regras',
  visualMode: 'Construtor visual',
  rawMode: 'YAML bruto',
  editorLabel: 'Editar atlasmith.yml diretamente',
  editorHint: 'Edite camadas, caminhos, listas allow/deny ou políticas diretamente. As alterações são validadas em tempo real no navegador.',
  validBadge: 'atlasmith.yml válido',
  invalidBadge: 'atlasmith.yml inválido',
  validationErrorTitle: 'Corrija o YAML antes de guardar',
  validationMessages: {
    empty: 'Adicione uma secção architecture com pelo menos uma camada antes de guardar.',
    syntax: 'Erro de sintaxe YAML: {detail}',
    mapping: 'A configuração principal tem de ser um mapeamento YAML.',
    'missing-architecture': 'Inclua uma secção architecture: (ou layers: no topo).',
    schema: 'Esquema inválido: {detail}',
    'empty-layers': 'Declare pelo menos uma camada ou módulo em architecture.',
    'duplicate-layer': 'Nome de camada duplicado: {detail}',
    'unknown-dependency': 'Referência de camada desconhecida: {detail}'
  },
  customPreservedTitle: 'YAML personalizado preservado',
  customPreservedBody: 'O seu YAML bruto inclui opções personalizadas que o construtor visual não consegue representar sem perdas. Permanecerá intacto a menos que o substitua.',
  keepEditingRaw: 'Continuar no YAML bruto',
  replaceWithVisual: 'Substituir pelo construtor visual',
  appliedWorkspaceRules: 'Regras do espaço de trabalho aplicadas',
  appliedRepoRules: 'atlasmith.yml do repositório aplicado'
}

const it: RulesRawYamlMessages = {
  modeGroupLabel: 'Modalità editor regole',
  visualMode: 'Builder visuale',
  rawMode: 'YAML grezzo',
  editorLabel: 'Modifica atlasmith.yml direttamente',
  editorHint: 'Modifica direttamente layer, percorsi, elenchi allow/deny o policy. Le modifiche vengono validate in tempo reale nel browser.',
  validBadge: 'atlasmith.yml valido',
  invalidBadge: 'atlasmith.yml non valido',
  validationErrorTitle: 'Correggi il YAML prima di salvare',
  validationMessages: {
    empty: 'Aggiungi una sezione architecture con almeno un layer prima di salvare.',
    syntax: 'Errore di sintassi YAML: {detail}',
    mapping: 'La configurazione principale deve essere una mappatura YAML.',
    'missing-architecture': 'Includi una sezione architecture: (o layers: in alto).',
    schema: 'Schema non valido: {detail}',
    'empty-layers': 'Dichiara almeno un layer o modulo in architecture.',
    'duplicate-layer': 'Nome layer duplicato: {detail}',
    'unknown-dependency': 'Riferimento a layer sconosciuto: {detail}'
  },
  customPreservedTitle: 'YAML personalizzato preservato',
  customPreservedBody: 'Il tuo YAML grezzo include opzioni personalizzate che il builder visuale non può rappresentare senza perdite. Rimarrà intatto finché non lo sostituisci.',
  keepEditingRaw: 'Continua nel YAML grezzo',
  replaceWithVisual: 'Sostituisci con il builder visuale',
  appliedWorkspaceRules: 'Regole dell’area di lavoro applicate',
  appliedRepoRules: 'atlasmith.yml del repository applicato'
}

const fr: RulesRawYamlMessages = {
  modeGroupLabel: 'Mode d’édition des règles',
  visualMode: 'Éditeur visuel',
  rawMode: 'YAML brut',
  editorLabel: 'Modifier atlasmith.yml directement',
  editorHint: 'Modifiez directement les couches, chemins, listes allow/deny ou politiques. La validation se fait en direct dans le navigateur.',
  validBadge: 'atlasmith.yml valide',
  invalidBadge: 'atlasmith.yml invalide',
  validationErrorTitle: 'Corrigez le YAML avant d’enregistrer',
  validationMessages: {
    empty: 'Ajoutez une section architecture avec au moins une couche avant d’enregistrer.',
    syntax: 'Erreur de syntaxe YAML : {detail}',
    mapping: 'La configuration racine doit être un mappage YAML.',
    'missing-architecture': 'Ajoutez une section architecture: (ou layers: à la racine).',
    schema: 'Schéma invalide : {detail}',
    'empty-layers': 'Déclarez au moins une couche ou un module sous architecture.',
    'duplicate-layer': 'Nom de couche en double : {detail}',
    'unknown-dependency': 'Référence de couche inconnue : {detail}'
  },
  customPreservedTitle: 'YAML personnalisé conservé',
  customPreservedBody: 'Votre YAML brut contient des options personnalisées que l’éditeur visuel ne peut pas représenter sans perte. Il reste intact tant que vous ne le remplacez pas.',
  keepEditingRaw: 'Continuer en YAML brut',
  replaceWithVisual: 'Remplacer par l’éditeur visuel',
  appliedWorkspaceRules: 'Règles de l’espace de travail appliquées',
  appliedRepoRules: 'atlasmith.yml du dépôt appliqué'
}

const nl: RulesRawYamlMessages = {
  modeGroupLabel: 'Regel-editormodus',
  visualMode: 'Visuele bouwer',
  rawMode: 'Ruwe YAML',
  editorLabel: 'atlasmith.yml rechtstreeks bewerken',
  editorHint: 'Bewerk lagen, paden, allow/deny-lijsten of beleid rechtstreeks. Wijzigingen worden live in je browser gevalideerd.',
  validBadge: 'Geldige atlasmith.yml',
  invalidBadge: 'Ongeldige atlasmith.yml',
  validationErrorTitle: 'Herstel de YAML voordat je opslaat',
  validationMessages: {
    empty: 'Voeg een architecture-sectie met minstens één laag toe voordat je opslaat.',
    syntax: 'YAML-syntaxisfout: {detail}',
    mapping: 'De hoofdconfiguratie moet een YAML-mapping zijn.',
    'missing-architecture': 'Voeg een architecture:-sectie (of layers: op topniveau) toe.',
    schema: 'Ongeldig schema: {detail}',
    'empty-layers': 'Declareer minstens één laag of module onder architecture.',
    'duplicate-layer': 'Dubbele laagnaam: {detail}',
    'unknown-dependency': 'Onbekende laagverwijzing: {detail}'
  },
  customPreservedTitle: 'Aangepaste YAML behouden',
  customPreservedBody: 'Je ruwe YAML bevat aangepaste opties die de visuele bouwer niet zonder verlies kan weergeven. Deze blijft behouden tenzij je hem vervangt.',
  keepEditingRaw: 'Verder in ruwe YAML',
  replaceWithVisual: 'Vervangen door visuele bouwer',
  appliedWorkspaceRules: 'Werkruimteregels toegepast',
  appliedRepoRules: 'atlasmith.yml van repo toegepast'
}

const es: RulesRawYamlMessages = {
  modeGroupLabel: 'Modo del editor de reglas',
  visualMode: 'Constructor visual',
  rawMode: 'YAML sin procesar',
  editorLabel: 'Editar atlasmith.yml directamente',
  editorHint: 'Edita capas, rutas, listas allow/deny o políticas directamente. Los cambios se validan en vivo en tu navegador.',
  validBadge: 'atlasmith.yml válido',
  invalidBadge: 'atlasmith.yml no válido',
  validationErrorTitle: 'Corrige el YAML antes de guardar',
  validationMessages: {
    empty: 'Agrega una sección architecture con al menos una capa antes de guardar.',
    syntax: 'Error de sintaxis YAML: {detail}',
    mapping: 'La configuración principal debe ser un mapa YAML.',
    'missing-architecture': 'Incluye una sección architecture: (o layers: en el nivel superior).',
    schema: 'Esquema no válido: {detail}',
    'empty-layers': 'Declara al menos una capa o módulo en architecture.',
    'duplicate-layer': 'Nombre de capa duplicado: {detail}',
    'unknown-dependency': 'Referencia de capa desconocida: {detail}'
  },
  customPreservedTitle: 'YAML personalizado conservado',
  customPreservedBody: 'Tu YAML sin procesar incluye opciones personalizadas que el constructor visual no puede representar sin pérdida. Seguirá intacto a menos que lo reemplaces.',
  keepEditingRaw: 'Seguir editando en YAML',
  replaceWithVisual: 'Reemplazar con constructor visual',
  appliedWorkspaceRules: 'Reglas del espacio de trabajo aplicadas',
  appliedRepoRules: 'atlasmith.yml del repositorio aplicado'
}

const ja: RulesRawYamlMessages = {
  modeGroupLabel: 'ルール編集モード',
  visualMode: 'ビジュアルビルダー',
  rawMode: 'Raw YAML',
  editorLabel: 'atlasmith.yml を直接編集',
  editorHint: 'レイヤー、パス、allow/deny リスト、ポリシーを直接編集できます。変更はブラウザー上でリアルタイムに検証されます。',
  validBadge: '有効な atlasmith.yml',
  invalidBadge: '無効な atlasmith.yml',
  validationErrorTitle: '保存前に YAML を修正してください',
  validationMessages: {
    empty: '保存する前に、少なくとも 1 つのレイヤーを含む architecture セクションを追加してください。',
    syntax: 'YAML 構文エラー: {detail}',
    mapping: 'トップレベルの設定は YAML マッピングである必要があります。',
    'missing-architecture': 'architecture: セクション（またはトップレベルの layers:）を含めてください。',
    schema: 'スキーマエラー: {detail}',
    'empty-layers': 'architecture 配下に少なくとも 1 つのレイヤーまたはモジュールを宣言してください。',
    'duplicate-layer': '重複したレイヤー名: {detail}',
    'unknown-dependency': '未定義のレイヤー参照: {detail}'
  },
  customPreservedTitle: 'カスタム YAML を保持しています',
  customPreservedBody: 'Raw YAML にはビジュアルビルダーで完全に表現できないカスタム設定が含まれています。置き換えない限りそのまま保持されます。',
  keepEditingRaw: 'Raw YAML で編集を続ける',
  replaceWithVisual: 'ビジュアルビルダーで置き換える',
  appliedWorkspaceRules: 'ワークスペースのルールを適用しました',
  appliedRepoRules: 'リポジトリの atlasmith.yml を適用しました'
}

const zhHans: RulesRawYamlMessages = {
  modeGroupLabel: '规则编辑模式',
  visualMode: '可视化构建器',
  rawMode: '原始 YAML',
  editorLabel: '直接编辑 atlasmith.yml',
  editorHint: '直接编辑分层、路径、allow/deny 列表或策略。更改会在浏览器中实时校验。',
  validBadge: '有效的 atlasmith.yml',
  invalidBadge: '无效的 atlasmith.yml',
  validationErrorTitle: '保存前请修复 YAML',
  validationMessages: {
    empty: '保存前请添加至少包含一个分层的 architecture 配置。',
    syntax: 'YAML 语法错误：{detail}',
    mapping: '顶层配置必须是 YAML 映射对象。',
    'missing-architecture': '请包含 architecture: 部分（或顶层 layers:）。',
    schema: '结构无效：{detail}',
    'empty-layers': '请在 architecture 下至少声明一个分层或模块。',
    'duplicate-layer': '重复的分层名称：{detail}',
    'unknown-dependency': '未知的分层引用：{detail}'
  },
  customPreservedTitle: '已保留自定义 YAML',
  customPreservedBody: '你的原始 YAML 包含可视化构建器无法无损表示的自定义选项。除非你选择替换，否则将保持原样。',
  keepEditingRaw: '继续在原始 YAML 中编辑',
  replaceWithVisual: '替换为可视化构建器',
  appliedWorkspaceRules: '已应用工作区规则',
  appliedRepoRules: '已应用仓库的 atlasmith.yml'
}

const hi: RulesRawYamlMessages = {
  modeGroupLabel: 'नियम संपादक मोड',
  visualMode: 'विज़ुअल बिल्डर',
  rawMode: 'रॉ YAML',
  editorLabel: 'atlasmith.yml को सीधे संपादित करें',
  editorHint: 'लेयर, पथ, allow/deny सूचियां या नीतियां सीधे संपादित करें। बदलाव ब्राउज़र में तुरंत जांचे जाते हैं।',
  validBadge: 'मान्य atlasmith.yml',
  invalidBadge: 'अमान्य atlasmith.yml',
  validationErrorTitle: 'सहेजने से पहले YAML ठीक करें',
  validationMessages: {
    empty: 'सहेजने से पहले कम से कम एक लेयर के साथ architecture अनुभाग जोड़ें।',
    syntax: 'YAML सिंटैक्स त्रुटि: {detail}',
    mapping: 'शीर्ष-स्तरीय कॉन्फ़िगरेशन एक YAML मैपिंग होना चाहिए।',
    'missing-architecture': 'कृपया architecture: अनुभाग (या शीर्ष-स्तरीय layers:) शामिल करें।',
    schema: 'अमान्य स्कीमा: {detail}',
    'empty-layers': 'architecture के अंतर्गत कम से कम एक लेयर या मॉड्यूल घोषित करें।',
    'duplicate-layer': 'डुप्लिकेट लेयर नाम: {detail}',
    'unknown-dependency': 'अज्ञात लेयर संदर्भ: {detail}'
  },
  customPreservedTitle: 'कस्टम YAML सुरक्षित रखा गया',
  customPreservedBody: 'आपके रॉ YAML में ऐसे कस्टम विकल्प हैं जिन्हें विज़ुअल बिल्डर बिना डेटा खोए नहीं दिखा सकता। जब तक आप इसे बदलते नहीं, यह सुरक्षित रहेगा।',
  keepEditingRaw: 'रॉ YAML में संपादन जारी रखें',
  replaceWithVisual: 'विज़ुअल बिल्डर से बदलें',
  appliedWorkspaceRules: 'वर्कस्पेस नियम लागू किए गए',
  appliedRepoRules: 'रेपो का atlasmith.yml लागू किया गया'
}

const ur: RulesRawYamlMessages = {
  modeGroupLabel: 'قواعد ایڈیٹر موڈ',
  visualMode: 'بصری بلڈر',
  rawMode: 'خام YAML',
  editorLabel: 'براہِ راست atlasmith.yml ترمیم کریں',
  editorHint: 'تہوں، راستوں، allow/deny فہرستوں یا پالیسیوں میں براہِ راست ترمیم کریں۔ تبدیلیاں براؤزر میں فوری طور پر جانچی جاتی ہیں۔',
  validBadge: 'درست atlasmith.yml',
  invalidBadge: 'غلط atlasmith.yml',
  validationErrorTitle: 'محفوظ کرنے سے پہلے YAML درست کریں',
  validationMessages: {
    empty: 'محفوظ کرنے سے پہلے کم از کم ایک تہہ کے ساتھ architecture سیکشن شامل کریں۔',
    syntax: 'YAML نحو کی خرابی: {detail}',
    mapping: 'اوپری سطح کی ترتیب YAML میپنگ ہونی چاہیے۔',
    'missing-architecture': 'براہِ کرم architecture: سیکشن (یا اوپری سطح پر layers:) شامل کریں۔',
    schema: 'غلط اسکیما: {detail}',
    'empty-layers': 'architecture کے تحت کم از کم ایک تہہ یا ماڈیول شامل کریں۔',
    'duplicate-layer': 'تہہ کا نام دہرایا گیا ہے: {detail}',
    'unknown-dependency': 'نامعلوم تہہ کا حوالہ: {detail}'
  },
  customPreservedTitle: 'حسبِ منشاء YAML محفوظ ہے',
  customPreservedBody: 'آپ کے خام YAML میں ایسے خاص اختیارات ہیں جنہیں بصری بلڈر بغیر نقصان کے نہیں دکھا سکتا۔ جب تک آپ اسے تبدیل نہ کریں یہ محفوظ رہے گا۔',
  keepEditingRaw: 'خام YAML میں ترمیم جاری رکھیں',
  replaceWithVisual: 'بصری بلڈر سے تبدیل کریں',
  appliedWorkspaceRules: 'ورک اسپیس کے قواعد لاگو ہو گئے',
  appliedRepoRules: 'ریپو کی atlasmith.yml لاگو ہو گئی'
}

const TABLE: Record<WebLocale, RulesRawYamlMessages> = {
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

export function rulesRawYamlMessages(locale: WebLocale): RulesRawYamlMessages {
  return TABLE[locale] ?? en
}
