import { isSupportedWebLocale, type WebLocale } from './locale'

export interface AuthRedesignMessages {
  backToHome: string
  leftEyebrow: string
  leftTitleLead: string
  leftTitleEmphasis: string
  leftSubtitle: string
  values: [
    { title: string; body: string },
    { title: string; body: string },
    { title: string; body: string }
  ]
  noAccountViewer: string
}

const messages: Record<WebLocale, AuthRedesignMessages> = {
  en: {
    backToHome: 'Back to home',
    leftEyebrow: 'Atlasmith · Local-first',
    leftTitleLead: 'See how your code fits together — ',
    leftTitleEmphasis: 'and what’s risky.',
    leftSubtitle: 'Sign in to save projects, track architecture health over time, and share maps with your team.',
    values: [
      { title: 'Local-first, zero code upload', body: 'Your code is read on your machine. You choose what, if anything, gets saved.' },
      { title: 'Plain-English architecture findings', body: 'Every problem says what it is, why it matters, and how to fix it.' },
      { title: 'Instant interactive Nucleus map', body: 'Drop a folder, zip, or repo and see how everything connects in seconds.' }
    ],
    noAccountViewer: 'No account needed to try the viewer'
  },
  pt: {
    backToHome: 'Voltar ao início',
    leftEyebrow: 'Atlasmith · Local primeiro',
    leftTitleLead: 'Veja como o seu código se encaixa — ',
    leftTitleEmphasis: 'e o que é arriscado.',
    leftSubtitle: 'Inicie sessão para guardar projetos, acompanhar a saúde da arquitetura ao longo do tempo e partilhar mapas com a sua equipa.',
    values: [
      { title: 'Local primeiro, sem envio de código', body: 'O seu código é lido na sua máquina. Escolhe sempre o que guardar.' },
      { title: 'Diagnósticos de arquitetura em linguagem clara', body: 'Cada problema explica o que é, por que importa e como corrigir.' },
      { title: 'Mapa Nucleus interativo instantâneo', body: 'Largue uma pasta, zip ou repositório e veja todas as ligações em segundos.' }
    ],
    noAccountViewer: 'Não precisa de conta para experimentar o visualizador'
  },
  it: {
    backToHome: 'Torna alla home',
    leftEyebrow: 'Atlasmith · Local-first',
    leftTitleLead: 'Scopri come si collega il tuo codice — ',
    leftTitleEmphasis: 'e cosa è rischioso.',
    leftSubtitle: 'Accedi per salvare i progetti, monitorare la salute dell’architettura nel tempo e condividere le mappe con il team.',
    values: [
      { title: 'Local-first, zero upload del codice', body: 'Il codice viene letto sulla tua macchina. Scegli tu cosa salvare.' },
      { title: 'Analisi architetturali in linguaggio chiaro', body: 'Ogni problema spiega cos’è, perché conta e come risolverlo.' },
      { title: 'Mappa Nucleus interattiva immediata', body: 'Trascina una cartella, uno zip o un repo e visualizza tutto in pochi secondi.' }
    ],
    noAccountViewer: 'Nessun account richiesto per provare il visualizzatore'
  },
  fr: {
    backToHome: 'Retour à l’accueil',
    leftEyebrow: 'Atlasmith · Local d’abord',
    leftTitleLead: 'Voyez comment votre code s’assemble — ',
    leftTitleEmphasis: 'et ce qui est risqué.',
    leftSubtitle: 'Connectez-vous pour enregistrer vos projets, suivre la santé de votre architecture et partager vos cartes avec votre équipe.',
    values: [
      { title: 'Local d’abord, aucun envoi de code', body: 'Votre code est lu sur votre machine. Vous choisissez ce qui est enregistré.' },
      { title: 'Diagnostics d’architecture en langage clair', body: 'Chaque problème explique ce qu’il est, pourquoi il compte et comment le corriger.' },
      { title: 'Carte Nucleus interactive instantanée', body: 'Déposez un dossier, un zip ou un dépôt et voyez les liens en quelques secondes.' }
    ],
    noAccountViewer: 'Aucun compte requis pour essayer la visionneuse'
  },
  nl: {
    backToHome: 'Terug naar start',
    leftEyebrow: 'Atlasmith · Lokaal eerst',
    leftTitleLead: 'Zie hoe je code samenhangt — ',
    leftTitleEmphasis: 'en wat risicovol is.',
    leftSubtitle: 'Log in om projecten op te slaan, architectuurgezondheid te volgen en kaarten te delen met je team.',
    values: [
      { title: 'Lokaal eerst, geen code-upload', body: 'Je code wordt op je eigen machine gelezen. Jij bepaalt wat wordt opgeslagen.' },
      { title: 'Heldere architectuurbevindingen', body: 'Elk probleem legt uit wat het is, waarom het telt en hoe je het oplost.' },
      { title: 'Directe interactieve Nucleus-kaart', body: 'Sleep een map, zip of repo en zie binnen enkele seconden hoe alles verbindt.' }
    ],
    noAccountViewer: 'Geen account nodig om de viewer te proberen'
  },
  es: {
    backToHome: 'Volver al inicio',
    leftEyebrow: 'Atlasmith · Local primero',
    leftTitleLead: 'Mira cómo encaja tu código — ',
    leftTitleEmphasis: 'y qué es riesgoso.',
    leftSubtitle: 'Inicia sesión para guardar proyectos, seguir la salud de tu arquitectura y compartir mapas con tu equipo.',
    values: [
      { title: 'Local primero, cero subida de código', body: 'Tu código se lee en tu máquina. Tú decides qué se guarda.' },
      { title: 'Hallazgos de arquitectura en lenguaje claro', body: 'Cada problema explica qué es, por qué importa y cómo corregirlo.' },
      { title: 'Mapa Nucleus interactivo al instante', body: 'Suelta una carpeta, zip o repo y mira cómo se conecta todo en segundos.' }
    ],
    noAccountViewer: 'No necesitas cuenta para probar el visor'
  },
  ja: {
    backToHome: 'ホームに戻る',
    leftEyebrow: 'Atlasmith · ローカル優先',
    leftTitleLead: 'コードのつながりを見る — ',
    leftTitleEmphasis: 'そしてリスクを把握する。',
    leftSubtitle: 'サインインしてプロジェクトを保存し、アーキテクチャの健全性を追跡してチームとマップを共有しましょう。',
    values: [
      { title: 'ローカル優先、コード送信ゼロ', body: 'コードはお使いの端末上で解析されます。保存する内容も自分で選べます。' },
      { title: '分かりやすいアーキテクチャ診断', body: 'すべての問題に内容・理由・修正案が付いています。' },
      { title: '即座に使えるインタラクティブNucleusマップ', body: 'フォルダ・ZIP・リポジトリをドロップして数秒で全体像を把握。' }
    ],
    noAccountViewer: 'アカウント不要でビューアーを試せます'
  },
  'zh-Hans': {
    backToHome: '返回首页',
    leftEyebrow: 'Atlasmith · 本地优先',
    leftTitleLead: '看清代码的连接方式 — ',
    leftTitleEmphasis: '以及潜在风险。',
    leftSubtitle: '登录以保存项目、持续追踪架构健康度，并与团队共享关系图。',
    values: [
      { title: '本地优先，零代码上传', body: '代码仅在您的本机读取，由您决定是否保存任何内容。' },
      { title: '通俗易懂的架构诊断', body: '每个问题都会说明是什么、为何重要以及如何修复。' },
      { title: '即时可交互的 Nucleus 地图', body: '拖入文件夹、ZIP 或仓库，几秒内看清所有依赖关系。' }
    ],
    noAccountViewer: '无需账号即可试用查看器'
  },
  hi: {
    backToHome: 'होम पर वापस जाएं',
    leftEyebrow: 'Atlasmith · लोकल-फ़र्स्ट',
    leftTitleLead: 'देखें आपका कोड कैसे जुड़ता है — ',
    leftTitleEmphasis: 'और क्या जोखिम भरा है।',
    leftSubtitle: 'प्रोजेक्ट सेव करने, आर्किटेक्चर स्वास्थ्य ट्रैक करने और टीम के साथ मैप साझा करने के लिए साइन इन करें।',
    values: [
      { title: 'लोकल-फ़र्स्ट, शून्य कोड अपलोड', body: 'आपका कोड आपकी मशीन पर पढ़ा जाता है। क्या सेव करना है, आप तय करते हैं।' },
      { title: 'सरल भाषा में आर्किटेक्चर निष्कर्ष', body: 'हर समस्या बताती है कि यह क्या है, क्यों महत्वपूर्ण है और कैसे ठीक करें।' },
      { title: 'तुरंत इंटरैक्टिव Nucleus मैप', body: 'फ़ोल्डर, ज़िप या रेपो डालें और सेकंडों में सारे कनेक्शन देखें।' }
    ],
    noAccountViewer: 'व्यूअर आज़माने के लिए अकाउंट की ज़रूरत नहीं'
  },
  ur: {
    backToHome: 'ہوم پر واپس جائیں',
    leftEyebrow: 'Atlasmith · مقامی اول',
    leftTitleLead: 'دیکھیں آپ کا کوڈ کیسے جڑتا ہے — ',
    leftTitleEmphasis: 'اور کیا خطرناک ہے۔',
    leftSubtitle: 'پروجیکٹس محفوظ کرنے، وقت کے ساتھ آرکیٹیکچر کی صحت دیکھنے اور اپنی ٹیم کے ساتھ نقشے شیئر کرنے کے لیے سائن ان کریں۔',
    values: [
      { title: 'مقامی اول، صفر کوڈ اپ لوڈ', body: 'آپ کا کوڈ آپ کی مشین پر پڑھا جاتا ہے۔ آپ خود طے کرتے ہیں کہ کیا محفوظ ہو۔' },
      { title: 'سادہ زبان میں آرکیٹیکچر نتائج', body: 'ہر مسئلہ بتاتا ہے کہ یہ کیا ہے، کیوں اہم ہے اور اسے کیسے ٹھیک کیا جائے۔' },
      { title: 'فوری انٹرایکٹو Nucleus نقشہ', body: 'فولڈر، زپ یا ریپو ڈالیں اور سیکنڈوں میں تمام روابط دیکھیں۔' }
    ],
    noAccountViewer: 'ویوئر آزمانے کے لیے اکاؤنٹ کی ضرورت نہیں'
  }
}

export function authRedesignMessages(locale?: string): AuthRedesignMessages {
  const fromDoc = typeof document !== 'undefined' ? document.documentElement.lang : ''
  const raw = locale || fromDoc || 'en'
  const tag = isSupportedWebLocale(raw) ? raw : 'en'
  return messages[tag]
}
