/**
 * Wording for Stripe checkout on the pricing page, the workspace billing panel and checkout return banners,
 * in all 10 web locales. Plan names (Free, Pro, Team) are product names and stay the same everywhere.
 */
import type { WebLocale } from './locale'

export type BillingStatusKey =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'incomplete'
  | 'incomplete_expired'
  | 'paused'

export interface BillingMessages {
  upgradeToPro: string
  upgradeToTeam: string
  signInToUpgrade: string
  currentPlan: string
  seatsLabel: string
  seatsHint: (max: string) => string
  adminOnly: string
  workspaceLabel: string
  opening: string
  checkoutError: string
  returnSuccess: string
  returnCanceled: string
  dismiss: string
  panelTitle: string
  planLabel: string
  statusLabel: string
  periodEndLabel: string
  usageLabel: string
  usageOf: (used: string, limit: string) => string
  usageNoLimit: (used: string) => string
  usageNotIncluded: string
  seatsInPlan: (seats: string) => string
  manageBilling: string
  upgrade: string
  plansTitle: string
  checkoutUnavailable: string
  loadError: string
  portalError: string
  noCustomer: string
  statusNone: string
  statusUnknown: string
  statuses: Record<BillingStatusKey, string>
}

const en: BillingMessages = {
  upgradeToPro: 'Upgrade to Pro',
  upgradeToTeam: 'Upgrade to Team',
  signInToUpgrade: 'Sign in to upgrade',
  currentPlan: 'Current plan',
  seatsLabel: 'Seats',
  seatsHint: (max) => 'Up to ' + max + ' seats',
  adminOnly: 'An owner or admin of this workspace manages billing.',
  workspaceLabel: 'Workspace',
  opening: 'Opening…',
  checkoutError: 'Checkout could not be started. Please try again.',
  returnSuccess: 'Thanks! Your payment went through. Your plan updates here in a moment.',
  returnCanceled: 'Checkout was canceled. Nothing was charged.',
  dismiss: 'Dismiss',
  panelTitle: 'Plan and billing',
  planLabel: 'Plan',
  statusLabel: 'Billing status',
  periodEndLabel: 'Current period ends',
  usageLabel: 'Server scans this month',
  usageOf: (used, limit) => used + ' of ' + limit + ' used',
  usageNoLimit: (used) => used + ' used',
  usageNotIncluded: 'Server scans are not included on Free.',
  seatsInPlan: (seats) => seats + ' seats',
  manageBilling: 'Manage billing',
  upgrade: 'Upgrade',
  plansTitle: 'Choose a plan',
  checkoutUnavailable: 'Online checkout is not set up on this server yet. Contact us to change plans.',
  loadError: 'Plan details could not be loaded.',
  portalError: 'Billing could not be opened. Please try again.',
  noCustomer: 'This workspace has no billing account yet.',
  statusNone: 'No subscription',
  statusUnknown: 'Unknown',
  statuses: {
    active: 'Active',
    trialing: 'Trial',
    past_due: 'Payment past due',
    canceled: 'Canceled',
    unpaid: 'Unpaid',
    incomplete: 'Payment not finished',
    incomplete_expired: 'Payment expired',
    paused: 'Paused'
  }
}

const pt: BillingMessages = {
  upgradeToPro: 'Mudar para o Pro',
  upgradeToTeam: 'Mudar para o Team',
  signInToUpgrade: 'Inicie sessão para mudar de plano',
  currentPlan: 'Plano atual',
  seatsLabel: 'Lugares',
  seatsHint: (max) => 'Até ' + max + ' lugares',
  adminOnly: 'Um proprietário ou administrador deste espaço de trabalho gere a faturação.',
  workspaceLabel: 'Espaço de trabalho',
  opening: 'A abrir…',
  checkoutError: 'Não foi possível iniciar o pagamento. Tente novamente.',
  returnSuccess: 'Obrigado! O pagamento foi concluído. O seu plano será atualizado aqui dentro de instantes.',
  returnCanceled: 'O pagamento foi cancelado. Não foi cobrado nada.',
  dismiss: 'Fechar',
  panelTitle: 'Plano e faturação',
  planLabel: 'Plano',
  statusLabel: 'Estado da faturação',
  periodEndLabel: 'O período atual termina',
  usageLabel: 'Análises no servidor este mês',
  usageOf: (used, limit) => used + ' de ' + limit + ' usadas',
  usageNoLimit: (used) => used + ' usadas',
  usageNotIncluded: 'As análises no servidor não estão incluídas no Free.',
  seatsInPlan: (seats) => seats + ' lugares',
  manageBilling: 'Gerir faturação',
  upgrade: 'Mudar de plano',
  plansTitle: 'Escolha um plano',
  checkoutUnavailable: 'O pagamento online ainda não está configurado neste servidor. Contacte-nos para mudar de plano.',
  loadError: 'Não foi possível carregar os detalhes do plano.',
  portalError: 'Não foi possível abrir a faturação. Tente novamente.',
  noCustomer: 'Este espaço de trabalho ainda não tem conta de faturação.',
  statusNone: 'Sem subscrição',
  statusUnknown: 'Desconhecido',
  statuses: {
    active: 'Ativa',
    trialing: 'Período de teste',
    past_due: 'Pagamento em atraso',
    canceled: 'Cancelada',
    unpaid: 'Por pagar',
    incomplete: 'Pagamento não concluído',
    incomplete_expired: 'Pagamento expirado',
    paused: 'Em pausa'
  }
}

const it: BillingMessages = {
  upgradeToPro: 'Passa a Pro',
  upgradeToTeam: 'Passa a Team',
  signInToUpgrade: 'Accedi per cambiare piano',
  currentPlan: 'Piano attuale',
  seatsLabel: 'Posti',
  seatsHint: (max) => 'Fino a ' + max + ' posti',
  adminOnly: 'La fatturazione è gestita da un proprietario o amministratore di questo spazio di lavoro.',
  workspaceLabel: 'Spazio di lavoro',
  opening: 'Apertura…',
  checkoutError: 'Non è stato possibile avviare il pagamento. Riprova.',
  returnSuccess: 'Grazie! Il pagamento è andato a buon fine. Il piano verrà aggiornato qui a breve.',
  returnCanceled: 'Il pagamento è stato annullato. Non è stato addebitato nulla.',
  dismiss: 'Chiudi',
  panelTitle: 'Piano e fatturazione',
  planLabel: 'Piano',
  statusLabel: 'Stato della fatturazione',
  periodEndLabel: 'Il periodo attuale termina',
  usageLabel: 'Analisi sul server questo mese',
  usageOf: (used, limit) => used + ' di ' + limit + ' usate',
  usageNoLimit: (used) => used + ' usate',
  usageNotIncluded: 'Le analisi sul server non sono incluse in Free.',
  seatsInPlan: (seats) => seats + ' posti',
  manageBilling: 'Gestisci fatturazione',
  upgrade: 'Cambia piano',
  plansTitle: 'Scegli un piano',
  checkoutUnavailable: 'Il pagamento online non è ancora configurato su questo server. Contattaci per cambiare piano.',
  loadError: 'Non è stato possibile caricare i dettagli del piano.',
  portalError: 'Non è stato possibile aprire la fatturazione. Riprova.',
  noCustomer: 'Questo spazio di lavoro non ha ancora un account di fatturazione.',
  statusNone: 'Nessun abbonamento',
  statusUnknown: 'Sconosciuto',
  statuses: {
    active: 'Attivo',
    trialing: 'Prova',
    past_due: 'Pagamento scaduto',
    canceled: 'Annullato',
    unpaid: 'Non pagato',
    incomplete: 'Pagamento non completato',
    incomplete_expired: 'Pagamento scaduto',
    paused: 'In pausa'
  }
}

const fr: BillingMessages = {
  upgradeToPro: 'Passer à Pro',
  upgradeToTeam: 'Passer à Team',
  signInToUpgrade: 'Connectez-vous pour changer de forfait',
  currentPlan: 'Forfait actuel',
  seatsLabel: 'Sièges',
  seatsHint: (max) => "Jusqu'à " + max + ' sièges',
  adminOnly: "Un propriétaire ou un administrateur de cet espace de travail gère la facturation.",
  workspaceLabel: 'Espace de travail',
  opening: 'Ouverture…',
  checkoutError: "Le paiement n'a pas pu être lancé. Veuillez réessayer.",
  returnSuccess: 'Merci ! Votre paiement a été accepté. Votre forfait sera mis à jour ici dans un instant.',
  returnCanceled: "Le paiement a été annulé. Rien n'a été débité.",
  dismiss: 'Fermer',
  panelTitle: 'Forfait et facturation',
  planLabel: 'Forfait',
  statusLabel: 'État de la facturation',
  periodEndLabel: 'La période en cours se termine',
  usageLabel: 'Analyses sur le serveur ce mois-ci',
  usageOf: (used, limit) => used + ' sur ' + limit + ' utilisées',
  usageNoLimit: (used) => used + ' utilisées',
  usageNotIncluded: 'Les analyses sur le serveur ne sont pas incluses dans Free.',
  seatsInPlan: (seats) => seats + ' sièges',
  manageBilling: 'Gérer la facturation',
  upgrade: 'Changer de forfait',
  plansTitle: 'Choisir un forfait',
  checkoutUnavailable: "Le paiement en ligne n'est pas encore configuré sur ce serveur. Contactez-nous pour changer de forfait.",
  loadError: "Les détails du forfait n'ont pas pu être chargés.",
  portalError: "La facturation n'a pas pu être ouverte. Veuillez réessayer.",
  noCustomer: "Cet espace de travail n'a pas encore de compte de facturation.",
  statusNone: 'Aucun abonnement',
  statusUnknown: 'Inconnu',
  statuses: {
    active: 'Actif',
    trialing: "Période d'essai",
    past_due: 'Paiement en retard',
    canceled: 'Annulé',
    unpaid: 'Impayé',
    incomplete: 'Paiement non terminé',
    incomplete_expired: 'Paiement expiré',
    paused: 'En pause'
  }
}

const nl: BillingMessages = {
  upgradeToPro: 'Upgraden naar Pro',
  upgradeToTeam: 'Upgraden naar Team',
  signInToUpgrade: 'Log in om te upgraden',
  currentPlan: 'Huidig abonnement',
  seatsLabel: 'Plaatsen',
  seatsHint: (max) => 'Maximaal ' + max + ' plaatsen',
  adminOnly: 'Een eigenaar of beheerder van deze werkruimte beheert de facturering.',
  workspaceLabel: 'Werkruimte',
  opening: 'Openen…',
  checkoutError: 'Het afrekenen kon niet worden gestart. Probeer het opnieuw.',
  returnSuccess: 'Bedankt! Je betaling is gelukt. Je abonnement wordt hier zo bijgewerkt.',
  returnCanceled: 'Het afrekenen is geannuleerd. Er is niets in rekening gebracht.',
  dismiss: 'Sluiten',
  panelTitle: 'Abonnement en facturering',
  planLabel: 'Abonnement',
  statusLabel: 'Factureringsstatus',
  periodEndLabel: 'Huidige periode eindigt',
  usageLabel: 'Serverscans deze maand',
  usageOf: (used, limit) => used + ' van ' + limit + ' gebruikt',
  usageNoLimit: (used) => used + ' gebruikt',
  usageNotIncluded: 'Serverscans zijn niet inbegrepen bij Free.',
  seatsInPlan: (seats) => seats + ' plaatsen',
  manageBilling: 'Facturering beheren',
  upgrade: 'Upgraden',
  plansTitle: 'Kies een abonnement',
  checkoutUnavailable: 'Online afrekenen is op deze server nog niet ingesteld. Neem contact op om van abonnement te wisselen.',
  loadError: 'De abonnementsgegevens konden niet worden geladen.',
  portalError: 'De facturering kon niet worden geopend. Probeer het opnieuw.',
  noCustomer: 'Deze werkruimte heeft nog geen factureringsaccount.',
  statusNone: 'Geen abonnement',
  statusUnknown: 'Onbekend',
  statuses: {
    active: 'Actief',
    trialing: 'Proefperiode',
    past_due: 'Betaling achterstallig',
    canceled: 'Geannuleerd',
    unpaid: 'Onbetaald',
    incomplete: 'Betaling niet afgerond',
    incomplete_expired: 'Betaling verlopen',
    paused: 'Gepauzeerd'
  }
}

const es: BillingMessages = {
  upgradeToPro: 'Pasar a Pro',
  upgradeToTeam: 'Pasar a Team',
  signInToUpgrade: 'Inicia sesión para cambiar de plan',
  currentPlan: 'Plan actual',
  seatsLabel: 'Puestos',
  seatsHint: (max) => 'Hasta ' + max + ' puestos',
  adminOnly: 'Un propietario o administrador de este espacio de trabajo gestiona la facturación.',
  workspaceLabel: 'Espacio de trabajo',
  opening: 'Abriendo…',
  checkoutError: 'No se pudo iniciar el pago. Inténtalo de nuevo.',
  returnSuccess: '¡Gracias! Tu pago se ha realizado. Tu plan se actualizará aquí en un momento.',
  returnCanceled: 'El pago se canceló. No se ha cobrado nada.',
  dismiss: 'Cerrar',
  panelTitle: 'Plan y facturación',
  planLabel: 'Plan',
  statusLabel: 'Estado de facturación',
  periodEndLabel: 'El periodo actual termina',
  usageLabel: 'Análisis en el servidor este mes',
  usageOf: (used, limit) => used + ' de ' + limit + ' usados',
  usageNoLimit: (used) => used + ' usados',
  usageNotIncluded: 'Los análisis en el servidor no están incluidos en Free.',
  seatsInPlan: (seats) => seats + ' puestos',
  manageBilling: 'Gestionar facturación',
  upgrade: 'Cambiar de plan',
  plansTitle: 'Elige un plan',
  checkoutUnavailable: 'El pago en línea aún no está configurado en este servidor. Contáctanos para cambiar de plan.',
  loadError: 'No se pudieron cargar los detalles del plan.',
  portalError: 'No se pudo abrir la facturación. Inténtalo de nuevo.',
  noCustomer: 'Este espacio de trabajo aún no tiene cuenta de facturación.',
  statusNone: 'Sin suscripción',
  statusUnknown: 'Desconocido',
  statuses: {
    active: 'Activa',
    trialing: 'Prueba',
    past_due: 'Pago atrasado',
    canceled: 'Cancelada',
    unpaid: 'Sin pagar',
    incomplete: 'Pago sin terminar',
    incomplete_expired: 'Pago caducado',
    paused: 'En pausa'
  }
}

const ja: BillingMessages = {
  upgradeToPro: 'Pro にアップグレード',
  upgradeToTeam: 'Team にアップグレード',
  signInToUpgrade: 'ログインしてアップグレード',
  currentPlan: '現在のプラン',
  seatsLabel: 'シート数',
  seatsHint: (max) => '最大 ' + max + ' シート',
  adminOnly: '請求は、このワークスペースのオーナーまたは管理者が管理します。',
  workspaceLabel: 'ワークスペース',
  opening: '開いています…',
  checkoutError: '決済を開始できませんでした。もう一度お試しください。',
  returnSuccess: 'ありがとうございます。お支払いが完了しました。まもなくここにプランが反映されます。',
  returnCanceled: '決済はキャンセルされました。料金は請求されていません。',
  dismiss: '閉じる',
  panelTitle: 'プランと請求',
  planLabel: 'プラン',
  statusLabel: '請求の状態',
  periodEndLabel: '現在の期間の終了日',
  usageLabel: '今月のサーバースキャン',
  usageOf: (used, limit) => limit + ' 回中 ' + used + ' 回使用',
  usageNoLimit: (used) => used + ' 回使用',
  usageNotIncluded: 'Free にはサーバースキャンは含まれていません。',
  seatsInPlan: (seats) => seats + ' シート',
  manageBilling: '請求を管理',
  upgrade: 'アップグレード',
  plansTitle: 'プランを選択',
  checkoutUnavailable: 'このサーバーではオンライン決済がまだ設定されていません。プラン変更はお問い合わせください。',
  loadError: 'プランの詳細を読み込めませんでした。',
  portalError: '請求ページを開けませんでした。もう一度お試しください。',
  noCustomer: 'このワークスペースにはまだ請求アカウントがありません。',
  statusNone: 'サブスクリプションなし',
  statusUnknown: '不明',
  statuses: {
    active: '有効',
    trialing: 'トライアル中',
    past_due: '支払い期限超過',
    canceled: 'キャンセル済み',
    unpaid: '未払い',
    incomplete: '支払い未完了',
    incomplete_expired: '支払い期限切れ',
    paused: '一時停止中'
  }
}

const zhHans: BillingMessages = {
  upgradeToPro: '升级到 Pro',
  upgradeToTeam: '升级到 Team',
  signInToUpgrade: '登录后升级',
  currentPlan: '当前方案',
  seatsLabel: '席位数',
  seatsHint: (max) => '最多 ' + max + ' 个席位',
  adminOnly: '此工作区的所有者或管理员负责管理账单。',
  workspaceLabel: '工作区',
  opening: '正在打开…',
  checkoutError: '无法开始结账，请重试。',
  returnSuccess: '谢谢！付款已完成。你的方案稍后会在这里更新。',
  returnCanceled: '结账已取消，未收取任何费用。',
  dismiss: '关闭',
  panelTitle: '方案与账单',
  planLabel: '方案',
  statusLabel: '账单状态',
  periodEndLabel: '当前周期结束',
  usageLabel: '本月服务器扫描次数',
  usageOf: (used, limit) => '已用 ' + used + ' 次，共 ' + limit + ' 次',
  usageNoLimit: (used) => '已用 ' + used + ' 次',
  usageNotIncluded: 'Free 不包含服务器扫描。',
  seatsInPlan: (seats) => seats + ' 个席位',
  manageBilling: '管理账单',
  upgrade: '升级',
  plansTitle: '选择方案',
  checkoutUnavailable: '此服务器尚未设置在线结账。如需更改方案，请联系我们。',
  loadError: '无法加载方案详情。',
  portalError: '无法打开账单页面，请重试。',
  noCustomer: '此工作区还没有账单账户。',
  statusNone: '无订阅',
  statusUnknown: '未知',
  statuses: {
    active: '有效',
    trialing: '试用中',
    past_due: '付款逾期',
    canceled: '已取消',
    unpaid: '未付款',
    incomplete: '付款未完成',
    incomplete_expired: '付款已过期',
    paused: '已暂停'
  }
}

const hi: BillingMessages = {
  upgradeToPro: 'Pro में अपग्रेड करें',
  upgradeToTeam: 'Team में अपग्रेड करें',
  signInToUpgrade: 'अपग्रेड करने के लिए साइन इन करें',
  currentPlan: 'मौजूदा प्लान',
  seatsLabel: 'सीटें',
  seatsHint: (max) => max + ' सीटों तक',
  adminOnly: 'इस वर्कस्पेस का मालिक या एडमिन बिलिंग संभालता है।',
  workspaceLabel: 'वर्कस्पेस',
  opening: 'खुल रहा है…',
  checkoutError: 'चेकआउट शुरू नहीं हो सका। कृपया फिर से कोशिश करें।',
  returnSuccess: 'धन्यवाद! आपका भुगतान हो गया है। आपका प्लान थोड़ी देर में यहाँ अपडेट हो जाएगा।',
  returnCanceled: 'चेकआउट रद्द कर दिया गया। कोई शुल्क नहीं लिया गया।',
  dismiss: 'बंद करें',
  panelTitle: 'प्लान और बिलिंग',
  planLabel: 'प्लान',
  statusLabel: 'बिलिंग स्थिति',
  periodEndLabel: 'मौजूदा अवधि समाप्त होगी',
  usageLabel: 'इस महीने सर्वर स्कैन',
  usageOf: (used, limit) => limit + ' में से ' + used + ' उपयोग हुए',
  usageNoLimit: (used) => used + ' उपयोग हुए',
  usageNotIncluded: 'Free में सर्वर स्कैन शामिल नहीं हैं।',
  seatsInPlan: (seats) => seats + ' सीटें',
  manageBilling: 'बिलिंग प्रबंधित करें',
  upgrade: 'अपग्रेड करें',
  plansTitle: 'प्लान चुनें',
  checkoutUnavailable: 'इस सर्वर पर ऑनलाइन चेकआउट अभी सेट नहीं है। प्लान बदलने के लिए हमसे संपर्क करें।',
  loadError: 'प्लान की जानकारी लोड नहीं हो सकी।',
  portalError: 'बिलिंग नहीं खुल सकी। कृपया फिर से कोशिश करें।',
  noCustomer: 'इस वर्कस्पेस का अभी कोई बिलिंग खाता नहीं है।',
  statusNone: 'कोई सदस्यता नहीं',
  statusUnknown: 'अज्ञात',
  statuses: {
    active: 'सक्रिय',
    trialing: 'ट्रायल',
    past_due: 'भुगतान बाकी',
    canceled: 'रद्द',
    unpaid: 'अवैतनिक',
    incomplete: 'भुगतान अधूरा',
    incomplete_expired: 'भुगतान की समय-सीमा समाप्त',
    paused: 'रोका गया'
  }
}

const ur: BillingMessages = {
  upgradeToPro: 'Pro میں اپ گریڈ کریں',
  upgradeToTeam: 'Team میں اپ گریڈ کریں',
  signInToUpgrade: 'اپ گریڈ کے لیے سائن ان کریں',
  currentPlan: 'موجودہ پلان',
  seatsLabel: 'نشستیں',
  seatsHint: (max) => max + ' نشستوں تک',
  adminOnly: 'اس ورک اسپیس کا مالک یا ایڈمن بلنگ کا انتظام کرتا ہے۔',
  workspaceLabel: 'ورک اسپیس',
  opening: 'کھل رہا ہے…',
  checkoutError: 'چیک آؤٹ شروع نہیں ہو سکا۔ براہ کرم دوبارہ کوشش کریں۔',
  returnSuccess: 'شکریہ! آپ کی ادائیگی ہو گئی ہے۔ آپ کا پلان تھوڑی دیر میں یہاں اپ ڈیٹ ہو جائے گا۔',
  returnCanceled: 'چیک آؤٹ منسوخ کر دیا گیا۔ کوئی رقم نہیں کاٹی گئی۔',
  dismiss: 'بند کریں',
  panelTitle: 'پلان اور بلنگ',
  planLabel: 'پلان',
  statusLabel: 'بلنگ کی حالت',
  periodEndLabel: 'موجودہ مدت ختم ہوگی',
  usageLabel: 'اس ماہ سرور اسکین',
  usageOf: (used, limit) => limit + ' میں سے ' + used + ' استعمال ہوئے',
  usageNoLimit: (used) => used + ' استعمال ہوئے',
  usageNotIncluded: 'Free میں سرور اسکین شامل نہیں ہیں۔',
  seatsInPlan: (seats) => seats + ' نشستیں',
  manageBilling: 'بلنگ کا انتظام کریں',
  upgrade: 'اپ گریڈ کریں',
  plansTitle: 'پلان منتخب کریں',
  checkoutUnavailable: 'اس سرور پر آن لائن چیک آؤٹ ابھی سیٹ نہیں ہے۔ پلان بدلنے کے لیے ہم سے رابطہ کریں۔',
  loadError: 'پلان کی تفصیلات لوڈ نہیں ہو سکیں۔',
  portalError: 'بلنگ نہیں کھل سکی۔ براہ کرم دوبارہ کوشش کریں۔',
  noCustomer: 'اس ورک اسپیس کا ابھی کوئی بلنگ اکاؤنٹ نہیں ہے۔',
  statusNone: 'کوئی سبسکرپشن نہیں',
  statusUnknown: 'نامعلوم',
  statuses: {
    active: 'فعال',
    trialing: 'آزمائشی',
    past_due: 'ادائیگی واجب الادا',
    canceled: 'منسوخ',
    unpaid: 'غیر ادا شدہ',
    incomplete: 'ادائیگی نامکمل',
    incomplete_expired: 'ادائیگی کی میعاد ختم',
    paused: 'روکا گیا'
  }
}

const catalogs: Record<WebLocale, BillingMessages> = { en, pt, it, fr, nl, es, ja, 'zh-Hans': zhHans, hi, ur }

export function billingMessages(locale: WebLocale): BillingMessages {
  return catalogs[locale] ?? en
}

export function billingStatusText(messages: BillingMessages, status: string | null): string {
  if (!status) return messages.statusNone
  return (messages.statuses as Record<string, string>)[status] ?? messages.statusUnknown
}
