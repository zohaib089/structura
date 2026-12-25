import type { WebLocale } from './locale'

export interface WorkspaceUsageMessages {
  sectionTitle: string
  sectionSubtitle: string
  loading: string
  loadError: string
  seatsLabel: string
  projectsLabel: string
  savedBrowserScansLabel: string
  scansLast30DaysLabel: string
  apiTokensLabel: string
  shareLinksLabel: string
  unlimited: string
  activeStatus: string
  allTimeScans: (total: string) => string
  ofLimit: (limit: string) => string
  percentUsed: (percent: string) => string
}

const en: WorkspaceUsageMessages = {
  sectionTitle: 'Workspace usage',
  sectionSubtitle: 'Live resource counts for this workspace.',
  loading: 'Loading workspace usage…',
  loadError: 'Could not load workspace usage right now.',
  seatsLabel: 'Seats',
  projectsLabel: 'Projects',
  savedBrowserScansLabel: 'Saved browser scans',
  scansLast30DaysLabel: 'Scans (last 30 days)',
  apiTokensLabel: 'Active API tokens',
  shareLinksLabel: 'Active share links',
  unlimited: 'Unlimited',
  activeStatus: 'Active now',
  allTimeScans: (total) => `${total} all-time scans`,
  ofLimit: (limit) => `of ${limit}`,
  percentUsed: (percent) => `${percent}% used`
}

const pt: WorkspaceUsageMessages = {
  sectionTitle: 'Utilização do espaço de trabalho',
  sectionSubtitle: 'Contagens em tempo real dos recursos deste espaço de trabalho.',
  loading: 'A carregar a utilização do espaço de trabalho…',
  loadError: 'Não foi possível carregar a utilização agora.',
  seatsLabel: 'Lugares',
  projectsLabel: 'Projetos',
  savedBrowserScansLabel: 'Análises no navegador guardadas',
  scansLast30DaysLabel: 'Análises (últimos 30 dias)',
  apiTokensLabel: 'Tokens de API ativos',
  shareLinksLabel: 'Ligações partilhadas ativas',
  unlimited: 'Ilimitado',
  activeStatus: 'Ativos agora',
  allTimeScans: (total) => `${total} análises no total`,
  ofLimit: (limit) => `de ${limit}`,
  percentUsed: (percent) => `${percent}% usado`
}

const it: WorkspaceUsageMessages = {
  sectionTitle: 'Utilizzo dello spazio di lavoro',
  sectionSubtitle: 'Conteggi in tempo reale delle risorse di questo spazio di lavoro.',
  loading: 'Caricamento utilizzo in corso…',
  loadError: 'Impossibile caricare l’utilizzo in questo momento.',
  seatsLabel: 'Posti',
  projectsLabel: 'Progetti',
  savedBrowserScansLabel: 'Analisi browser salvate',
  scansLast30DaysLabel: 'Analisi (ultimi 30 giorni)',
  apiTokensLabel: 'Token API attivi',
  shareLinksLabel: 'Link condivisi attivi',
  unlimited: 'Illimitato',
  activeStatus: 'Attivi ora',
  allTimeScans: (total) => `${total} analisi totali`,
  ofLimit: (limit) => `di ${limit}`,
  percentUsed: (percent) => `${percent}% utilizzato`
}

const fr: WorkspaceUsageMessages = {
  sectionTitle: 'Utilisation de l’espace de travail',
  sectionSubtitle: 'Compteurs en direct des ressources de cet espace de travail.',
  loading: 'Chargement de l’utilisation…',
  loadError: 'Impossible de charger l’utilisation pour le moment.',
  seatsLabel: 'Sièges',
  projectsLabel: 'Projets',
  savedBrowserScansLabel: 'Analyses navigateur enregistrées',
  scansLast30DaysLabel: 'Analyses (30 derniers jours)',
  apiTokensLabel: 'Jetons API actifs',
  shareLinksLabel: 'Liens partagés actifs',
  unlimited: 'Illimité',
  activeStatus: 'Actifs actuellement',
  allTimeScans: (total) => `${total} analyses au total`,
  ofLimit: (limit) => `sur ${limit}`,
  percentUsed: (percent) => `${percent} % utilisé`
}

const nl: WorkspaceUsageMessages = {
  sectionTitle: 'Werkruimtegebruik',
  sectionSubtitle: 'Actuele aantallen van hulpbronnen in deze werkruimte.',
  loading: 'Werkruimtegebruik laden…',
  loadError: 'Het werkruimtegebruik kon nu niet worden geladen.',
  seatsLabel: 'Zetels',
  projectsLabel: 'Projecten',
  savedBrowserScansLabel: 'Opgeslagen browserscans',
  scansLast30DaysLabel: 'Scans (laatste 30 dagen)',
  apiTokensLabel: 'Actieve API-tokens',
  shareLinksLabel: 'Actieve deellinks',
  unlimited: 'Onbeperkt',
  activeStatus: 'Nu actief',
  allTimeScans: (total) => `${total} scans in totaal`,
  ofLimit: (limit) => `van ${limit}`,
  percentUsed: (percent) => `${percent}% gebruikt`
}

const es: WorkspaceUsageMessages = {
  sectionTitle: 'Uso del espacio de trabajo',
  sectionSubtitle: 'Recuento en vivo de los recursos de este espacio de trabajo.',
  loading: 'Cargando uso del espacio de trabajo…',
  loadError: 'No se pudo cargar el uso en este momento.',
  seatsLabel: 'Puestos',
  projectsLabel: 'Proyectos',
  savedBrowserScansLabel: 'Análisis de navegador guardados',
  scansLast30DaysLabel: 'Análisis (últimos 30 días)',
  apiTokensLabel: 'Tokens de API activos',
  shareLinksLabel: 'Enlaces compartidos activos',
  unlimited: 'Ilimitado',
  activeStatus: 'Activos ahora',
  allTimeScans: (total) => `${total} análisis en total`,
  ofLimit: (limit) => `de ${limit}`,
  percentUsed: (percent) => `${percent}% usado`
}

const ja: WorkspaceUsageMessages = {
  sectionTitle: 'ワークスペース使用状況',
  sectionSubtitle: 'このワークスペースの現在のリソース使用数です。',
  loading: '使用状況を読み込み中…',
  loadError: '現在、ワークスペースの使用状況を読み込めませんでした。',
  seatsLabel: 'シート数',
  projectsLabel: 'プロジェクト数',
  savedBrowserScansLabel: '保存済みブラウザー分析',
  scansLast30DaysLabel: '分析回数（過去30日間）',
  apiTokensLabel: '有効なAPIトークン',
  shareLinksLabel: '有効な共有リンク',
  unlimited: '無制限',
  activeStatus: '現在有効',
  allTimeScans: (total) => `累計 ${total} 件の分析`,
  ofLimit: (limit) => `上限 ${limit}`,
  percentUsed: (percent) => `${percent}% 使用中`
}

const zhHans: WorkspaceUsageMessages = {
  sectionTitle: '工作区用量',
  sectionSubtitle: '此工作区的实时资源计数。',
  loading: '正在加载工作区用量…',
  loadError: '暂时无法加载工作区用量。',
  seatsLabel: '席位',
  projectsLabel: '项目',
  savedBrowserScansLabel: '已保存的浏览器扫描',
  scansLast30DaysLabel: '扫描次数（近30天）',
  apiTokensLabel: '活跃 API 令牌',
  shareLinksLabel: '活跃分享链接',
  unlimited: '无限制',
  activeStatus: '当前有效',
  allTimeScans: (total) => `累计 ${total} 次扫描`,
  ofLimit: (limit) => `上限 ${limit}`,
  percentUsed: (percent) => `已用 ${percent}%`
}

const hi: WorkspaceUsageMessages = {
  sectionTitle: 'कार्यक्षेत्र उपयोग',
  sectionSubtitle: 'इस कार्यक्षेत्र के लाइव संसाधन आँकड़े।',
  loading: 'कार्यक्षेत्र उपयोग लोड हो रहा है…',
  loadError: 'इस समय कार्यक्षेत्र उपयोग लोड नहीं हो सका।',
  seatsLabel: 'सीटें',
  projectsLabel: 'प्रोजेक्ट',
  savedBrowserScansLabel: 'सहेजे गए ब्राउज़र स्कैन',
  scansLast30DaysLabel: 'स्कैन (पिछले 30 दिन)',
  apiTokensLabel: 'सक्रिय API टोकन',
  shareLinksLabel: 'सक्रिय साझा लिंक',
  unlimited: 'असीमित',
  activeStatus: 'अभी सक्रिय',
  allTimeScans: (total) => `कुल ${total} स्कैन`,
  ofLimit: (limit) => `${limit} में से`,
  percentUsed: (percent) => `${percent}% उपयोग`
}

const ur: WorkspaceUsageMessages = {
  sectionTitle: 'ورک اسپیس کا استعمال',
  sectionSubtitle: 'اس ورک اسپیس کے وسائل کی براہِ راست گنتی۔',
  loading: 'ورک اسپیس کا استعمال لوڈ ہو رہا ہے…',
  loadError: 'اس وقت ورک اسپیس کا استعمال لوڈ نہیں ہو سکا۔',
  seatsLabel: 'نشستیں',
  projectsLabel: 'پروجیکٹس',
  savedBrowserScansLabel: 'محفوظ شدہ براؤزر اسکینز',
  scansLast30DaysLabel: 'اسکینز (گزشتہ 30 دن)',
  apiTokensLabel: 'فعال اے پی آئی ٹوکنز',
  shareLinksLabel: 'فعال شیئر لنکس',
  unlimited: 'لامحدود',
  activeStatus: 'اس وقت فعال',
  allTimeScans: (total) => `کل ${total} اسکینز`,
  ofLimit: (limit) => `${limit} میں سے`,
  percentUsed: (percent) => `${percent}% استعمال`
}

const MESSAGES: Record<WebLocale, WorkspaceUsageMessages> = {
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

export function workspaceUsageMessages(locale: WebLocale): WorkspaceUsageMessages {
  return MESSAGES[locale] ?? en
}
