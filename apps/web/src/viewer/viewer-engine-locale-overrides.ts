import type { WebLocale } from '../services/locale'
import type { ViewerMessages } from './messages'

/** Plain-language names for the kinds, roles and link types the graph file reports in English. */
export interface ViewerEngineMessages {
  engineNodeKinds: { symbol: string; external: string; unresolved: string }
  engineClusterLabels: { symbol: string; external: string; unresolved: string }
  engineLanguageUnknown: string
  engineRoleBoth: string
  engineRolePackage: string
  engineRoleEcosystemPackage: (ecosystem: string) => string
  engineEdgeKinds: { contains: string; bundle: string }
  engineImportKinds: { static: string; dynamic: string; require: string; mixed: string }
  engineTypeOnly: { true: string; false: string; mixed: string }
}

export type ViewerEngineOverrides = ViewerEngineMessages &
  Pick<
    ViewerMessages,
    | 'usesCaption'
    | 'usedByCaption'
    | 'kindTagFolder'
    | 'kindTagFile'
    | 'symbolLine'
    | 'detailsKind'
    | 'detailsImportKind'
    | 'detailsTypeOnly'
    | 'symbolKindLabels'
    | 'symbolKindCountLabels'
    | 'stateKindLabels'
  >

export const viewerEngineEn: ViewerEngineMessages = {
  engineNodeKinds: { symbol: 'Symbol', external: 'External package', unresolved: 'Unresolved' },
  engineClusterLabels: { symbol: 'Symbols', external: 'External packages', unresolved: 'Unresolved imports' },
  engineLanguageUnknown: 'Other language',
  engineRoleBoth: 'uses and used by',
  engineRolePackage: 'package',
  engineRoleEcosystemPackage: (ecosystem) => `${ecosystem} package`,
  engineEdgeKinds: { contains: 'Folder contents', bundle: 'Grouped links' },
  engineImportKinds: { static: 'Regular', dynamic: 'On demand (dynamic)', require: 'require() call', mixed: 'Mixed' },
  engineTypeOnly: { true: 'Yes', false: 'No', mixed: 'Mixed' }
}

export const viewerEngineMessages: Record<Exclude<WebLocale, 'en'>, ViewerEngineOverrides> = {
  pt: {
    engineNodeKinds: { symbol: "Símbolo", external: "Pacote externo", unresolved: "Não resolvido" },
    engineClusterLabels: { symbol: "Símbolos", external: "Pacotes externos", unresolved: "Importações não resolvidas" },
    engineLanguageUnknown: "Outra linguagem",
    engineRoleBoth: "usa e é usado por",
    engineRolePackage: "pacote",
    engineRoleEcosystemPackage: (ecosystem) => `pacote ${ecosystem}`,
    engineEdgeKinds: { contains: "Conteúdo da pasta", bundle: "Ligações agrupadas" },
    engineImportKinds: { static: "Comum", dynamic: "Sob demanda (dinâmica)", require: "Chamada require()", mixed: "Misto" },
    engineTypeOnly: { true: "Sim", false: "Não", mixed: "Misto" },
    usesCaption: "usa",
    usedByCaption: "usado por",
    kindTagFolder: "Pasta",
    kindTagFile: "Arquivo",
    symbolLine: "linha {line}",
    detailsKind: "Tipo",
    detailsImportKind: "Tipo de importação",
    detailsTypeOnly: "Só tipos",
    symbolKindLabels: { function: "Função", class: "Classe", interface: "Interface", type: "Tipo", enum: "Enumeração", namespace: "Espaço de nomes", variable: "Variável", default: "Exportação padrão", other: "Outro" },
    symbolKindCountLabels: { function: { one: "função", other: "funções" }, class: { one: "classe", other: "classes" }, interface: { one: "interface", other: "interfaces" }, type: { one: "tipo", other: "tipos" }, enum: { one: "enumeração", other: "enumerações" }, namespace: { one: "espaço de nomes", other: "espaços de nomes" }, variable: { one: "variável", other: "variáveis" }, default: { one: "exportação padrão", other: "exportações padrão" }, other: { one: "outro", other: "outros" } },
    stateKindLabels: { binding: "valor comum", ref: "valor reativo (ref)", reactive: "objeto reativo", computed: "valor derivado", prop: "entrada vinda do pai", store: "store partilhado", provide: "partilhado com os filhos", inject: "recebido do pai" }
  },
  it: {
    engineNodeKinds: { symbol: "Simbolo", external: "Pacchetto esterno", unresolved: "Non risolto" },
    engineClusterLabels: { symbol: "Simboli", external: "Pacchetti esterni", unresolved: "Importazioni non risolte" },
    engineLanguageUnknown: "Altro linguaggio",
    engineRoleBoth: "usa ed è usato da",
    engineRolePackage: "pacchetto",
    engineRoleEcosystemPackage: (ecosystem) => `pacchetto ${ecosystem}`,
    engineEdgeKinds: { contains: "Contenuto della cartella", bundle: "Collegamenti raggruppati" },
    engineImportKinds: { static: "Normale", dynamic: "Su richiesta (dinamica)", require: "Chiamata require()", mixed: "Misto" },
    engineTypeOnly: { true: "Sì", false: "No", mixed: "Misto" },
    usesCaption: "usa",
    usedByCaption: "usato da",
    kindTagFolder: "Cartella",
    kindTagFile: "File",
    symbolLine: "riga {line}",
    detailsKind: "Tipo",
    detailsImportKind: "Tipo di importazione",
    detailsTypeOnly: "Solo tipi",
    symbolKindLabels: { function: "Funzione", class: "Classe", interface: "Interfaccia", type: "Tipo", enum: "Enumerazione", namespace: "Spazio dei nomi", variable: "Variabile", default: "Esportazione predefinita", other: "Altro" },
    symbolKindCountLabels: { function: { one: "funzione", other: "funzioni" }, class: { one: "classe", other: "classi" }, interface: { one: "interfaccia", other: "interfacce" }, type: { one: "tipo", other: "tipi" }, enum: { one: "enumerazione", other: "enumerazioni" }, namespace: { one: "spazio dei nomi", other: "spazi dei nomi" }, variable: { one: "variabile", other: "variabili" }, default: { one: "esportazione predefinita", other: "esportazioni predefinite" }, other: { one: "altro", other: "altri" } },
    stateKindLabels: { binding: "valore semplice", ref: "valore reattivo (ref)", reactive: "oggetto reattivo", computed: "valore derivato", prop: "input da un genitore", store: "store condiviso", provide: "condiviso con i figli", inject: "ricevuto da un genitore" }
  },
  fr: {
    engineNodeKinds: { symbol: "Symbole", external: "Paquet externe", unresolved: "Non résolu" },
    engineClusterLabels: { symbol: "Symboles", external: "Paquets externes", unresolved: "Imports non résolus" },
    engineLanguageUnknown: "Autre langage",
    engineRoleBoth: "utilise et est utilisé par",
    engineRolePackage: "paquet",
    engineRoleEcosystemPackage: (ecosystem) => `paquet ${ecosystem}`,
    engineEdgeKinds: { contains: "Contenu du dossier", bundle: "Liens regroupés" },
    engineImportKinds: { static: "Classique", dynamic: "À la demande (dynamique)", require: "Appel require()", mixed: "Mixte" },
    engineTypeOnly: { true: "Oui", false: "Non", mixed: "Mixte" },
    usesCaption: "utilise",
    usedByCaption: "utilisé par",
    kindTagFolder: "Dossier",
    kindTagFile: "Fichier",
    symbolLine: "ligne {line}",
    detailsKind: "Type",
    detailsImportKind: "Type d’import",
    detailsTypeOnly: "Type seulement",
    symbolKindLabels: { function: "Fonction", class: "Classe", interface: "Interface", type: "Type", enum: "Énumération", namespace: "Espace de noms", variable: "Variable", default: "Export par défaut", other: "Autre" },
    symbolKindCountLabels: { function: { one: "fonction", other: "fonctions" }, class: { one: "classe", other: "classes" }, interface: { one: "interface", other: "interfaces" }, type: { one: "type", other: "types" }, enum: { one: "énumération", other: "énumérations" }, namespace: { one: "espace de noms", other: "espaces de noms" }, variable: { one: "variable", other: "variables" }, default: { one: "export par défaut", other: "exports par défaut" }, other: { one: "autre", other: "autres" } },
    stateKindLabels: { binding: "valeur ordinaire", ref: "valeur réactive (ref)", reactive: "objet réactif", computed: "valeur dérivée", prop: "entrée d’un parent", store: "store partagé", provide: "partagé avec les enfants", inject: "reçu d’un parent" }
  },
  nl: {
    engineNodeKinds: { symbol: "Symbool", external: "Extern pakket", unresolved: "Niet opgelost" },
    engineClusterLabels: { symbol: "Symbolen", external: "Externe pakketten", unresolved: "Niet-opgeloste imports" },
    engineLanguageUnknown: "Andere taal",
    engineRoleBoth: "gebruikt en wordt gebruikt door",
    engineRolePackage: "pakket",
    engineRoleEcosystemPackage: (ecosystem) => `${ecosystem}-pakket`,
    engineEdgeKinds: { contains: "Mapinhoud", bundle: "Gegroepeerde koppelingen" },
    engineImportKinds: { static: "Gewoon", dynamic: "Op aanvraag (dynamisch)", require: "require()-aanroep", mixed: "Gemengd" },
    engineTypeOnly: { true: "Ja", false: "Nee", mixed: "Gemengd" },
    usesCaption: "gebruikt",
    usedByCaption: "gebruikt door",
    kindTagFolder: "Map",
    kindTagFile: "Bestand",
    symbolLine: "regel {line}",
    detailsKind: "Soort",
    detailsImportKind: "Importsoort",
    detailsTypeOnly: "Alleen type",
    symbolKindLabels: { function: "Functie", class: "Klasse", interface: "Interface", type: "Type", enum: "Enum", namespace: "Naamruimte", variable: "Variabele", default: "Standaardexport", other: "Overig" },
    symbolKindCountLabels: { function: { one: "functie", other: "functies" }, class: { one: "klasse", other: "klassen" }, interface: { one: "interface", other: "interfaces" }, type: { one: "type", other: "types" }, enum: { one: "enum", other: "enums" }, namespace: { one: "naamruimte", other: "naamruimten" }, variable: { one: "variabele", other: "variabelen" }, default: { one: "standaardexport", other: "standaardexports" }, other: { one: "overig", other: "overige" } },
    stateKindLabels: { binding: "gewone waarde", ref: "reactieve waarde (ref)", reactive: "reactief object", computed: "afgeleide waarde", prop: "invoer van een bovenliggend onderdeel", store: "gedeelde store", provide: "doorgegeven aan onderliggende onderdelen", inject: "ontvangen van een bovenliggend onderdeel" }
  },
  es: {
    engineNodeKinds: { symbol: "Símbolo", external: "Paquete externo", unresolved: "Sin resolver" },
    engineClusterLabels: { symbol: "Símbolos", external: "Paquetes externos", unresolved: "Importaciones sin resolver" },
    engineLanguageUnknown: "Otro lenguaje",
    engineRoleBoth: "usa y es usado por",
    engineRolePackage: "paquete",
    engineRoleEcosystemPackage: (ecosystem) => `paquete ${ecosystem}`,
    engineEdgeKinds: { contains: "Contenido de la carpeta", bundle: "Enlaces agrupados" },
    engineImportKinds: { static: "Normal", dynamic: "Bajo demanda (dinámica)", require: "Llamada require()", mixed: "Mixto" },
    engineTypeOnly: { true: "Sí", false: "No", mixed: "Mixto" },
    usesCaption: "usa",
    usedByCaption: "usado por",
    kindTagFolder: "Carpeta",
    kindTagFile: "Archivo",
    symbolLine: "línea {line}",
    detailsKind: "Tipo",
    detailsImportKind: "Tipo de importación",
    detailsTypeOnly: "Solo tipos",
    symbolKindLabels: { function: "Función", class: "Clase", interface: "Interfaz", type: "Tipo", enum: "Enumeración", namespace: "Espacio de nombres", variable: "Variable", default: "Exportación predeterminada", other: "Otro" },
    symbolKindCountLabels: { function: { one: "función", other: "funciones" }, class: { one: "clase", other: "clases" }, interface: { one: "interfaz", other: "interfaces" }, type: { one: "tipo", other: "tipos" }, enum: { one: "enumeración", other: "enumeraciones" }, namespace: { one: "espacio de nombres", other: "espacios de nombres" }, variable: { one: "variable", other: "variables" }, default: { one: "exportación predeterminada", other: "exportaciones predeterminadas" }, other: { one: "otro", other: "otros" } },
    stateKindLabels: { binding: "valor normal", ref: "valor reactivo (ref)", reactive: "objeto reactivo", computed: "valor derivado", prop: "entrada de un padre", store: "almacén compartido", provide: "compartido con los hijos", inject: "recibido de un padre" }
  },
  ja: {
    engineNodeKinds: { symbol: "シンボル", external: "外部パッケージ", unresolved: "未解決" },
    engineClusterLabels: { symbol: "シンボル", external: "外部パッケージ", unresolved: "未解決のインポート" },
    engineLanguageUnknown: "その他の言語",
    engineRoleBoth: "使う側・使われる側",
    engineRolePackage: "パッケージ",
    engineRoleEcosystemPackage: (ecosystem) => `${ecosystem} パッケージ`,
    engineEdgeKinds: { contains: "フォルダーの内容", bundle: "まとめたリンク" },
    engineImportKinds: { static: "通常", dynamic: "必要時に読み込み（動的）", require: "require() 呼び出し", mixed: "混在" },
    engineTypeOnly: { true: "はい", false: "いいえ", mixed: "混在" },
    usesCaption: "使用先",
    usedByCaption: "使用元",
    kindTagFolder: "フォルダー",
    kindTagFile: "ファイル",
    symbolLine: "{line} 行目",
    detailsKind: "種類",
    detailsImportKind: "インポートの種類",
    detailsTypeOnly: "型のみ",
    symbolKindLabels: { function: "関数", class: "クラス", interface: "インターフェース", type: "型", enum: "列挙型", namespace: "名前空間", variable: "変数", default: "デフォルトエクスポート", other: "その他" },
    symbolKindCountLabels: { function: { one: "関数", other: "関数" }, class: { one: "クラス", other: "クラス" }, interface: { one: "インターフェース", other: "インターフェース" }, type: { one: "型", other: "型" }, enum: { one: "列挙型", other: "列挙型" }, namespace: { one: "名前空間", other: "名前空間" }, variable: { one: "変数", other: "変数" }, default: { one: "デフォルトエクスポート", other: "デフォルトエクスポート" }, other: { one: "その他", other: "その他" } },
    stateKindLabels: { binding: "通常の値", ref: "リアクティブな値（ref）", reactive: "リアクティブなオブジェクト", computed: "算出値", prop: "親からの入力", store: "共有ストア", provide: "子へ共有", inject: "親から受け取り" }
  },
  'zh-Hans': {
    engineNodeKinds: { symbol: "符号", external: "外部包", unresolved: "未解决" },
    engineClusterLabels: { symbol: "符号", external: "外部包", unresolved: "未解决的导入" },
    engineLanguageUnknown: "其他语言",
    engineRoleBoth: "使用并被使用",
    engineRolePackage: "包",
    engineRoleEcosystemPackage: (ecosystem) => `${ecosystem} 包`,
    engineEdgeKinds: { contains: "文件夹内容", bundle: "合并的链接" },
    engineImportKinds: { static: "常规", dynamic: "按需（动态）", require: "require() 调用", mixed: "混合" },
    engineTypeOnly: { true: "是", false: "否", mixed: "混合" },
    usesCaption: "使用",
    usedByCaption: "被使用于",
    kindTagFolder: "文件夹",
    kindTagFile: "文件",
    symbolLine: "第 {line} 行",
    detailsKind: "种类",
    detailsImportKind: "导入方式",
    detailsTypeOnly: "仅类型",
    symbolKindLabels: { function: "函数", class: "类", interface: "接口", type: "类型", enum: "枚举", namespace: "命名空间", variable: "变量", default: "默认导出", other: "其他" },
    symbolKindCountLabels: { function: { one: "函数", other: "函数" }, class: { one: "类", other: "类" }, interface: { one: "接口", other: "接口" }, type: { one: "类型", other: "类型" }, enum: { one: "枚举", other: "枚举" }, namespace: { one: "命名空间", other: "命名空间" }, variable: { one: "变量", other: "变量" }, default: { one: "默认导出", other: "默认导出" }, other: { one: "其他", other: "其他" } },
    stateKindLabels: { binding: "普通值", ref: "响应式值（ref）", reactive: "响应式对象", computed: "派生值", prop: "来自父级的输入", store: "共享存储", provide: "向子级共享", inject: "从父级接收" }
  },
  hi: {
    engineNodeKinds: { symbol: "सिंबल", external: "बाहरी पैकेज", unresolved: "अनसुलझा" },
    engineClusterLabels: { symbol: "सिंबल", external: "बाहरी पैकेज", unresolved: "अनसुलझे इम्पोर्ट" },
    engineLanguageUnknown: "अन्य भाषा",
    engineRoleBoth: "उपयोग करता है और उपयोग होता है",
    engineRolePackage: "पैकेज",
    engineRoleEcosystemPackage: (ecosystem) => `${ecosystem} पैकेज`,
    engineEdgeKinds: { contains: "फ़ोल्डर की सामग्री", bundle: "समूहित लिंक" },
    engineImportKinds: { static: "सामान्य", dynamic: "ज़रूरत पर (डायनामिक)", require: "require() कॉल", mixed: "मिश्रित" },
    engineTypeOnly: { true: "हाँ", false: "नहीं", mixed: "मिश्रित" },
    usesCaption: "उपयोग करता है",
    usedByCaption: "इसके द्वारा उपयोग",
    kindTagFolder: "फ़ोल्डर",
    kindTagFile: "फ़ाइल",
    symbolLine: "पंक्ति {line}",
    detailsKind: "प्रकार",
    detailsImportKind: "इम्पोर्ट का प्रकार",
    detailsTypeOnly: "केवल टाइप",
    symbolKindLabels: { function: "फ़ंक्शन", class: "क्लास", interface: "इंटरफ़ेस", type: "टाइप", enum: "एनम", namespace: "नेमस्पेस", variable: "वेरिएबल", default: "डिफ़ॉल्ट एक्सपोर्ट", other: "अन्य" },
    symbolKindCountLabels: { function: { one: "फ़ंक्शन", other: "फ़ंक्शन" }, class: { one: "क्लास", other: "क्लास" }, interface: { one: "इंटरफ़ेस", other: "इंटरफ़ेस" }, type: { one: "टाइप", other: "टाइप" }, enum: { one: "एनम", other: "एनम" }, namespace: { one: "नेमस्पेस", other: "नेमस्पेस" }, variable: { one: "वेरिएबल", other: "वेरिएबल" }, default: { one: "डिफ़ॉल्ट एक्सपोर्ट", other: "डिफ़ॉल्ट एक्सपोर्ट" }, other: { one: "अन्य", other: "अन्य" } },
    stateKindLabels: { binding: "सामान्य मान", ref: "रिएक्टिव मान (ref)", reactive: "रिएक्टिव ऑब्जेक्ट", computed: "व्युत्पन्न मान", prop: "पैरेंट से इनपुट", store: "साझा स्टोर", provide: "बच्चों को साझा", inject: "पैरेंट से प्राप्त" }
  },
  ur: {
    engineNodeKinds: { symbol: "علامت", external: "بیرونی پیکیج", unresolved: "حل نہ شدہ" },
    engineClusterLabels: { symbol: "علامتیں", external: "بیرونی پیکیج", unresolved: "حل نہ ہونے والی امپورٹس" },
    engineLanguageUnknown: "دوسری زبان",
    engineRoleBoth: "استعمال کرتا ہے اور استعمال ہوتا ہے",
    engineRolePackage: "پیکیج",
    engineRoleEcosystemPackage: (ecosystem) => `${ecosystem} پیکیج`,
    engineEdgeKinds: { contains: "فولڈر کا مواد", bundle: "گروپ کیے گئے لنک" },
    engineImportKinds: { static: "عام", dynamic: "ضرورت پر (ڈائنامک)", require: "require() کال", mixed: "ملا جلا" },
    engineTypeOnly: { true: "ہاں", false: "نہیں", mixed: "ملا جلا" },
    usesCaption: "استعمال کرتا ہے",
    usedByCaption: "جس کے ذریعے استعمال",
    kindTagFolder: "فولڈر",
    kindTagFile: "فائل",
    symbolLine: "سطر {line}",
    detailsKind: "قسم",
    detailsImportKind: "امپورٹ کی قسم",
    detailsTypeOnly: "صرف ٹائپ",
    symbolKindLabels: { function: "فنکشن", class: "کلاس", interface: "انٹرفیس", type: "ٹائپ", enum: "اینم", namespace: "نیم اسپیس", variable: "ویری ایبل", default: "ڈیفالٹ ایکسپورٹ", other: "دیگر" },
    symbolKindCountLabels: { function: { one: "فنکشن", other: "فنکشنز" }, class: { one: "کلاس", other: "کلاسز" }, interface: { one: "انٹرفیس", other: "انٹرفیسز" }, type: { one: "ٹائپ", other: "ٹائپس" }, enum: { one: "اینم", other: "اینمز" }, namespace: { one: "نیم اسپیس", other: "نیم اسپیسز" }, variable: { one: "ویری ایبل", other: "ویری ایبلز" }, default: { one: "ڈیفالٹ ایکسپورٹ", other: "ڈیفالٹ ایکسپورٹس" }, other: { one: "دیگر", other: "دیگر" } },
    stateKindLabels: { binding: "عام قدر", ref: "ری ایکٹو قدر (ref)", reactive: "ری ایکٹو آبجیکٹ", computed: "اخذ شدہ قدر", prop: "والد سے ان پٹ", store: "مشترک اسٹور", provide: "بچوں کے ساتھ مشترک", inject: "والد سے موصول" }
  }
}
