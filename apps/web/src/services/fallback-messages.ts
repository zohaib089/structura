import { isSupportedWebLocale, type WebLocale } from './locale'

export interface FallbackMessages {
  notFoundEyebrow: string
  notFoundCode: string
  notFoundTitle: string
  notFoundDescription: string
  backToHome: string
  goToWorkspace: string
  tryViewer: string
  errorEyebrow: string
  errorTitle: string
  errorDescription: string
  retry: string
}

const messages: Record<WebLocale, FallbackMessages> = {
  en: {
    notFoundEyebrow: 'Page not found',
    notFoundCode: '404',
    notFoundTitle: 'This route is off the map.',
    notFoundDescription: 'The page you requested does not exist or may have moved. Head back home or jump straight into the viewer.',
    backToHome: 'Back to home',
    goToWorkspace: 'Go to workspace',
    tryViewer: 'Try the viewer',
    errorEyebrow: 'Something went wrong',
    errorTitle: 'We couldn’t load this view.',
    errorDescription: 'An unexpected error interrupted loading. Try again, or return to the home page.',
    retry: 'Try again'
  },
  pt: {
    notFoundEyebrow: 'Página não encontrada',
    notFoundCode: '404',
    notFoundTitle: 'Esta rota está fora do mapa.',
    notFoundDescription: 'A página que procura não existe ou foi movida. Volte ao início ou abra diretamente o visualizador.',
    backToHome: 'Voltar ao início',
    goToWorkspace: 'Ir para o espaço de trabalho',
    tryViewer: 'Experimentar o visualizador',
    errorEyebrow: 'Algo correu mal',
    errorTitle: 'Não foi possível carregar esta vista.',
    errorDescription: 'Um erro inesperado interrompeu o carregamento. Tente novamente ou regresse à página inicial.',
    retry: 'Tentar novamente'
  },
  it: {
    notFoundEyebrow: 'Pagina non trovata',
    notFoundCode: '404',
    notFoundTitle: 'Questa rotta è fuori dalla mappa.',
    notFoundDescription: 'La pagina richiesta non esiste o potrebbe essere stata spostata. Torna alla home o apri subito il visualizzatore.',
    backToHome: 'Torna alla home',
    goToWorkspace: 'Vai allo spazio di lavoro',
    tryViewer: 'Prova il visualizzatore',
    errorEyebrow: 'Qualcosa è andato storto',
    errorTitle: 'Impossibile caricare questa vista.',
    errorDescription: 'Un errore imprevisto ha interrotto il caricamento. Riprova o torna alla pagina iniziale.',
    retry: 'Riprova'
  },
  fr: {
    notFoundEyebrow: 'Page introuvable',
    notFoundCode: '404',
    notFoundTitle: 'Cette route est hors de la carte.',
    notFoundDescription: 'La page demandée n’existe pas ou a été déplacée. Revenez à l’accueil ou ouvrez directement la visionneuse.',
    backToHome: 'Retour à l’accueil',
    goToWorkspace: 'Aller à l’espace de travail',
    tryViewer: 'Essayer la visionneuse',
    errorEyebrow: 'Un problème est survenu',
    errorTitle: 'Impossible de charger cette vue.',
    errorDescription: 'Une erreur inattendue a interrompu le chargement. Réessayez ou revenez à la page d’accueil.',
    retry: 'Réessayer'
  },
  nl: {
    notFoundEyebrow: 'Pagina niet gevonden',
    notFoundCode: '404',
    notFoundTitle: 'Deze route staat niet op de kaart.',
    notFoundDescription: 'De opgevraagde pagina bestaat niet of is verplaatst. Ga terug naar start of open meteen de viewer.',
    backToHome: 'Terug naar start',
    goToWorkspace: 'Naar werkruimte',
    tryViewer: 'Probeer de viewer',
    errorEyebrow: 'Er ging iets mis',
    errorTitle: 'We konden deze weergave niet laden.',
    errorDescription: 'Een onverwachte fout onderbrak het laden. Probeer het opnieuw of ga terug naar de startpagina.',
    retry: 'Opnieuw proberen'
  },
  es: {
    notFoundEyebrow: 'Página no encontrada',
    notFoundCode: '404',
    notFoundTitle: 'Esta ruta está fuera del mapa.',
    notFoundDescription: 'La página que buscas no existe o se ha movido. Vuelve al inicio o abre directamente el visor.',
    backToHome: 'Volver al inicio',
    goToWorkspace: 'Ir al espacio de trabajo',
    tryViewer: 'Probar el visor',
    errorEyebrow: 'Algo salió mal',
    errorTitle: 'No pudimos cargar esta vista.',
    errorDescription: 'Un error inesperado interrumpió la carga. Inténtalo de nuevo o vuelve a la página principal.',
    retry: 'Intentar de nuevo'
  },
  ja: {
    notFoundEyebrow: 'ページが見つかりません',
    notFoundCode: '404',
    notFoundTitle: 'このルートはマップ上にありません。',
    notFoundDescription: '指定されたページは存在しないか、移動された可能性があります。ホームに戻るか、ビューアーを直接開いてください。',
    backToHome: 'ホームに戻る',
    goToWorkspace: 'ワークスペースへ',
    tryViewer: 'ビューアーを試す',
    errorEyebrow: 'エラーが発生しました',
    errorTitle: 'この画面を読み込めませんでした。',
    errorDescription: '予期しないエラーにより読み込みが中断されました。再試行するか、ホームに戻ってください。',
    retry: '再試行'
  },
  'zh-Hans': {
    notFoundEyebrow: '未找到页面',
    notFoundCode: '404',
    notFoundTitle: '此路由不在地图中。',
    notFoundDescription: '您请求的页面不存在或已被移动。请返回首页，或直接打开查看器。',
    backToHome: '返回首页',
    goToWorkspace: '前往工作区',
    tryViewer: '试用查看器',
    errorEyebrow: '出现了一些问题',
    errorTitle: '无法加载此视图。',
    errorDescription: '加载因意外错误而中断。请重试，或返回首页。',
    retry: '重试'
  },
  hi: {
    notFoundEyebrow: 'पेज नहीं मिला',
    notFoundCode: '404',
    notFoundTitle: 'यह रूट मैप पर नहीं है।',
    notFoundDescription: 'आपने जो पेज खोला है वह मौजूद नहीं है या स्थानांतरित हो गया है। होम पर वापस जाएं या सीधे व्यूअर खोलें।',
    backToHome: 'होम पर वापस जाएं',
    goToWorkspace: 'वर्कस्पेस पर जाएं',
    tryViewer: 'व्यूअर आज़माएं',
    errorEyebrow: 'कुछ गड़बड़ हो गई',
    errorTitle: 'हम यह व्यू लोड नहीं कर सके।',
    errorDescription: 'अप्रत्याशित त्रुटि के कारण लोडिंग रुक गई। फिर से प्रयास करें या होम पेज पर लौटें।',
    retry: 'फिर से प्रयास करें'
  },
  ur: {
    notFoundEyebrow: 'صفحہ نہیں ملا',
    notFoundCode: '404',
    notFoundTitle: 'یہ راستہ نقشے پر موجود نہیں ہے۔',
    notFoundDescription: 'آپ کا مطلوبہ صفحہ موجود نہیں ہے یا منتقل ہو چکا ہے۔ ہوم پر واپس جائیں یا براہ راست ویوئر کھولیں۔',
    backToHome: 'ہوم پر واپس جائیں',
    goToWorkspace: 'ورک اسپیس پر جائیں',
    tryViewer: 'ویوئر آزمائیں',
    errorEyebrow: 'کچھ غلط ہو گیا',
    errorTitle: 'ہم یہ منظر لوڈ نہیں کر سکے۔',
    errorDescription: 'ایک غیر متوقع خرابی کے باعث لوڈنگ رک گئی۔ دوبارہ کوشش کریں یا ہوم پیج پر واپس جائیں۔',
    retry: 'دوبارہ کوشش کریں'
  }
}

export function fallbackMessages(locale?: string): FallbackMessages {
  const fromDoc = typeof document !== 'undefined' ? document.documentElement.lang : ''
  const raw = locale || fromDoc || 'en'
  const tag = isSupportedWebLocale(raw) ? raw : 'en'
  return messages[tag]
}
