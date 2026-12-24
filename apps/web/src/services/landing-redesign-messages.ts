import { isSupportedWebLocale, type WebLocale } from './locale'

export interface LandingRedesignMessages {
  eyebrow: string
  headlineLead: string
  headlineEmphasis: string
  lead: string
  steps: [
    { num: string; title: string; body: string },
    { num: string; title: string; body: string },
    { num: string; title: string; body: string }
  ]
  mapTitle: string
  mapStats: string
  legendFound: string
  legendLikely: string
  legendUnconfirmed: string
  calloutTitle: string
  calloutSeverity: string
  calloutDetail: string
  findingIndex: string
  findingSeverity: string
  findingTitle: string
  whyLabel: string
  whyBody: string
  fixLabel: string
  copyFix: string
  copiedFix: string
  copiedToast: string
  showOnMap: string
  fixFoot: string
  privacyTitle: string
  privacyBody: string
  privacyPills: [string, string, string]
  pricingEyebrow: string
  pricingLine1: string
  pricingLine2: string
  pricingBody: string
  tryViewer: string
  seePricing: string
}

const messages: Record<WebLocale, LandingRedesignMessages> = {
  en: {
    eyebrow: 'What Atlasmith does',
    headlineLead: 'Drop your code. See the map.',
    headlineEmphasis: 'Fix what’s breaking.',
    lead: 'One loop, start to finish. Atlasmith reads your project on your own machine and draws how it connects — then tells you, in plain English, what’s risky and how to fix it.',
    steps: [
      { num: '01', title: 'Drop a folder, zip, or repo', body: 'No setup and no account needed. Your code stays on your machine.' },
      { num: '02', title: 'See the Nucleus map', body: 'Your starting point sits in the middle; everything it uses spreads out in rings.' },
      { num: '03', title: 'Fix what’s breaking', body: 'Each problem comes with why it matters and a suggested fix you can copy.' }
    ],
    mapTitle: 'Nucleus map · shop-web',
    mapStats: '42 files · 78 links',
    legendFound: 'Found in the code',
    legendLikely: 'Likely',
    legendUnconfirmed: 'Couldn’t confirm',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'Critical',
    calloutDetail: 'Circular link, 2 steps from main.ts · Found in the code',
    findingIndex: 'Finding 1 of 6',
    findingSeverity: 'Critical',
    findingTitle: 'Your store and cart-api depend on each other',
    whyLabel: 'Why this matters',
    whyBody: 'stores/cart.ts reads cart-api.ts, and cart-api.ts reads it back. A change to either file can break the other, and neither can be tested or reused on its own.',
    fixLabel: 'Suggested fix · Move the shared type out',
    copyFix: 'Copy fix',
    copiedFix: 'Copied',
    copiedToast: 'Suggested fix copied to clipboard',
    showOnMap: 'Show on map',
    fixFoot: 'Breaks the loop in 1 line',
    privacyTitle: 'Your code never leaves your machine.',
    privacyBody: 'Scanning runs locally in your browser. Nothing is uploaded to see your map, and you stay in control of what you share.',
    privacyPills: ['Local-first', 'Zero code upload', 'No account to try'],
    pricingEyebrow: 'Pricing',
    pricingLine1: 'Free to explore.',
    pricingLine2: 'Pro for teams.',
    pricingBody: 'Try the map now. Upgrade when your team wants shared rules and history.',
    tryViewer: 'Try the viewer',
    seePricing: 'See pricing'
  },
  pt: {
    eyebrow: 'O que a Atlasmith faz',
    headlineLead: 'Largue o seu código. Veja o mapa.',
    headlineEmphasis: 'Corrija o que está a quebrar.',
    lead: 'Um ciclo completo, do início ao fim. A Atlasmith lê o seu projeto na sua máquina e desenha como se liga — depois explica, em linguagem clara, o que é arriscado e como corrigir.',
    steps: [
      { num: '01', title: 'Largue uma pasta, zip ou repositório', body: 'Sem configuração nem conta. O seu código permanece na sua máquina.' },
      { num: '02', title: 'Veja o mapa Nucleus', body: 'O ponto de entrada fica no centro; tudo o que utiliza espalha-se em anéis.' },
      { num: '03', title: 'Corrija o que está a quebrar', body: 'Cada problema explica por que importa e inclui uma correção pronta a copiar.' }
    ],
    mapTitle: 'Mapa Nucleus · shop-web',
    mapStats: '42 ficheiros · 78 ligações',
    legendFound: 'Encontrado no código',
    legendLikely: 'Provável',
    legendUnconfirmed: 'Não confirmado',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'Crítico',
    calloutDetail: 'Ligação circular, a 2 passos de main.ts · Encontrado no código',
    findingIndex: 'Ocorrência 1 de 6',
    findingSeverity: 'Crítico',
    findingTitle: 'store e cart-api dependem um do outro',
    whyLabel: 'Por que isto importa',
    whyBody: 'stores/cart.ts lê cart-api.ts e cart-api.ts lê de volta. Alterar um ficheiro pode partir o outro, e nenhum pode ser testado isoladamente.',
    fixLabel: 'Correção sugerida · Extrair o tipo partilhado',
    copyFix: 'Copiar correção',
    copiedFix: 'Copiado',
    copiedToast: 'Correção sugerida copiada',
    showOnMap: 'Mostrar no mapa',
    fixFoot: 'Quebra o ciclo em 1 linha',
    privacyTitle: 'O seu código nunca sai da sua máquina.',
    privacyBody: 'A análise corre localmente no navegador. Nada é carregado para ver o mapa e controla sempre o que partilha.',
    privacyPills: ['Local primeiro', 'Sem envio de código', 'Sem conta para testar'],
    pricingEyebrow: 'Preços',
    pricingLine1: 'Grátis para explorar.',
    pricingLine2: 'Pro para equipas.',
    pricingBody: 'Experimente o mapa agora. Atualize quando a sua equipa quiser regras partilhadas e histórico.',
    tryViewer: 'Experimentar o visualizador',
    seePricing: 'Ver preços'
  },
  it: {
    eyebrow: 'Cosa fa Atlasmith',
    headlineLead: 'Trascina il codice. Vedi la mappa.',
    headlineEmphasis: 'Risolvi ciò che si rompe.',
    lead: 'Un solo flusso, dall’inizio alla fine. Atlasmith legge il progetto sul tuo computer e disegna le connessioni — poi spiega in modo chiaro cosa è rischioso e come risolverlo.',
    steps: [
      { num: '01', title: 'Trascina una cartella, uno zip o un repo', body: 'Nessuna configurazione e nessun account. Il codice resta sulla tua macchina.' },
      { num: '02', title: 'Esplora la mappa Nucleus', body: 'Il punto di ingresso è al centro; tutto ciò che usa si dispone ad anelli.' },
      { num: '03', title: 'Risolvi ciò che si rompe', body: 'Ogni problema include il motivo e una correzione suggerita pronta da copiare.' }
    ],
    mapTitle: 'Mappa Nucleus · shop-web',
    mapStats: '42 file · 78 collegamenti',
    legendFound: 'Trovato nel codice',
    legendLikely: 'Probabile',
    legendUnconfirmed: 'Non confermato',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'Critico',
    calloutDetail: 'Ciclo, a 2 passi da main.ts · Trovato nel codice',
    findingIndex: 'Problema 1 di 6',
    findingSeverity: 'Critico',
    findingTitle: 'store e cart-api dipendono l’uno dall’altro',
    whyLabel: 'Perché è importante',
    whyBody: 'stores/cart.ts importa cart-api.ts e cart-api.ts lo reimporta. Una modifica può rompere l’altro file e nessuno dei due è testabile in isolamento.',
    fixLabel: 'Correzione suggerita · Estrai il tipo condiviso',
    copyFix: 'Copia correzione',
    copiedFix: 'Copiato',
    copiedToast: 'Correzione copiata negli appunti',
    showOnMap: 'Mostra sulla mappa',
    fixFoot: 'Interrompe il ciclo in 1 riga',
    privacyTitle: 'Il tuo codice non lascia mai la tua macchina.',
    privacyBody: 'La scansione gira localmente nel browser. Nulla viene caricato per vedere la mappa e decidi tu cosa condividere.',
    privacyPills: ['Local-first', 'Zero upload del codice', 'Nessun account richiesto'],
    pricingEyebrow: 'Prezzi',
    pricingLine1: 'Gratis per esplorare.',
    pricingLine2: 'Pro per i team.',
    pricingBody: 'Prova subito la mappa. Passa a Pro quando il team vuole regole condivise e cronologia.',
    tryViewer: 'Prova il visualizzatore',
    seePricing: 'Vedi prezzi'
  },
  fr: {
    eyebrow: 'Ce que fait Atlasmith',
    headlineLead: 'Déposez votre code. Voyez la carte.',
    headlineEmphasis: 'Corrigez ce qui casse.',
    lead: 'Une boucle simple, de bout en bout. Atlasmith lit votre projet sur votre machine et trace ses connexions — puis explique clairement ce qui est risqué et comment le corriger.',
    steps: [
      { num: '01', title: 'Déposez un dossier, un zip ou un dépôt', body: 'Sans configuration ni compte. Votre code reste sur votre machine.' },
      { num: '02', title: 'Explorez la carte Nucleus', body: 'Votre point d’entrée est au centre ; tout ce qu’il utilise s’organise en anneaux.' },
      { num: '03', title: 'Corrigez ce qui casse', body: 'Chaque problème explique pourquoi il compte et propose un correctif à copier.' }
    ],
    mapTitle: 'Carte Nucleus · shop-web',
    mapStats: '42 fichiers · 78 liens',
    legendFound: 'Trouvé dans le code',
    legendLikely: 'Probable',
    legendUnconfirmed: 'Non confirmé',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'Critique',
    calloutDetail: 'Lien circulaire, à 2 pas de main.ts · Trouvé dans le code',
    findingIndex: 'Constat 1 sur 6',
    findingSeverity: 'Critique',
    findingTitle: 'Votre store et cart-api dépendent l’un de l’autre',
    whyLabel: 'Pourquoi c’est important',
    whyBody: 'stores/cart.ts importe cart-api.ts, et cart-api.ts l’importe en retour. Modifier l’un peut casser l’autre, et aucun ne se teste isolément.',
    fixLabel: 'Correctif suggéré · Extraire le type partagé',
    copyFix: 'Copier le correctif',
    copiedFix: 'Copié',
    copiedToast: 'Correctif copié dans le presse-papiers',
    showOnMap: 'Voir sur la carte',
    fixFoot: 'Rompt la boucle en 1 ligne',
    privacyTitle: 'Votre code ne quitte jamais votre machine.',
    privacyBody: 'L’analyse s’exécute localement dans votre navigateur. Rien n’est envoyé pour voir votre carte et vous contrôlez ce que vous partagez.',
    privacyPills: ['Local d’abord', 'Aucun envoi de code', 'Sans compte pour essayer'],
    pricingEyebrow: 'Tarifs',
    pricingLine1: 'Gratuit pour explorer.',
    pricingLine2: 'Pro pour les équipes.',
    pricingBody: 'Essayez la carte maintenant. Passez à Pro quand votre équipe veut des règles partagées et un historique.',
    tryViewer: 'Essayer la visionneuse',
    seePricing: 'Voir les tarifs'
  },
  nl: {
    eyebrow: 'Wat Atlasmith doet',
    headlineLead: 'Sleep je code. Zie de kaart.',
    headlineEmphasis: 'Los op wat breekt.',
    lead: 'Eén lus, van begin tot eind. Atlasmith leest je project op je eigen machine en tekent hoe alles samenhangt — en legt in heldere taal uit wat risicovol is en hoe je het oplost.',
    steps: [
      { num: '01', title: 'Sleep een map, zip of repo', body: 'Geen installatie en geen account nodig. Je code blijft op je machine.' },
      { num: '02', title: 'Bekijk de Nucleus-kaart', body: 'Je startpunt staat in het midden; alles wat het gebruikt spreidt zich uit in ringen.' },
      { num: '03', title: 'Los op wat breekt', body: 'Elk probleem toont waarom het telt en een voorgestelde fix die je kunt kopiëren.' }
    ],
    mapTitle: 'Nucleus-kaart · shop-web',
    mapStats: '42 bestanden · 78 koppelingen',
    legendFound: 'Gevonden in de code',
    legendLikely: 'Waarschijnlijk',
    legendUnconfirmed: 'Niet bevestigd',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'Kritiek',
    calloutDetail: 'Circulaire koppeling, 2 stappen van main.ts · Gevonden in de code',
    findingIndex: 'Bevinding 1 van 6',
    findingSeverity: 'Kritiek',
    findingTitle: 'Je store en cart-api zijn van elkaar afhankelijk',
    whyLabel: 'Waarom dit telt',
    whyBody: 'stores/cart.ts leest cart-api.ts en cart-api.ts leest terug. Een wijziging kan het andere bestand breken en geen van beide is los te testen.',
    fixLabel: 'Voorgestelde fix · Verplaats het gedeelde type',
    copyFix: 'Fix kopiëren',
    copiedFix: 'Gekopieerd',
    copiedToast: 'Voorgestelde fix gekopieerd',
    showOnMap: 'Toon op kaart',
    fixFoot: 'Doorbreekt de lus in 1 regel',
    privacyTitle: 'Je code verlaat nooit je machine.',
    privacyBody: 'Scannen draait lokaal in je browser. Er wordt niets geüpload om je kaart te zien en jij bepaalt wat je deelt.',
    privacyPills: ['Lokaal eerst', 'Geen code-upload', 'Geen account nodig'],
    pricingEyebrow: 'Prijzen',
    pricingLine1: 'Gratis te verkennen.',
    pricingLine2: 'Pro voor teams.',
    pricingBody: 'Probeer de kaart nu. Upgrade wanneer je team gedeelde regels en geschiedenis wil.',
    tryViewer: 'Probeer de viewer',
    seePricing: 'Bekijk prijzen'
  },
  es: {
    eyebrow: 'Qué hace Atlasmith',
    headlineLead: 'Suelta tu código. Mira el mapa.',
    headlineEmphasis: 'Corrige lo que falla.',
    lead: 'Un solo ciclo, de principio a fin. Atlasmith lee tu proyecto en tu propia máquina y dibuja cómo se conecta — luego te explica en lenguaje claro qué es riesgoso y cómo arreglarlo.',
    steps: [
      { num: '01', title: 'Suelta una carpeta, zip o repo', body: 'Sin configuración ni cuenta. Tu código se queda en tu máquina.' },
      { num: '02', title: 'Ve el mapa Nucleus', body: 'Tu punto de entrada va al centro; todo lo que usa se distribuye en anillos.' },
      { num: '03', title: 'Corrige lo que falla', body: 'Cada hallazgo explica por qué importa e incluye una solución lista para copiar.' }
    ],
    mapTitle: 'Mapa Nucleus · shop-web',
    mapStats: '42 archivos · 78 enlaces',
    legendFound: 'Encontrado en el código',
    legendLikely: 'Probable',
    legendUnconfirmed: 'Sin confirmar',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'Crítico',
    calloutDetail: 'Enlace circular, a 2 pasos de main.ts · Encontrado en el código',
    findingIndex: 'Hallazgo 1 de 6',
    findingSeverity: 'Crítico',
    findingTitle: 'Tu store y cart-api dependen entre sí',
    whyLabel: 'Por qué importa',
    whyBody: 'stores/cart.ts importa cart-api.ts y cart-api.ts lo importa de vuelta. Un cambio en uno puede romper el otro y ninguno se puede probar por separado.',
    fixLabel: 'Solución sugerida · Extrae el tipo compartido',
    copyFix: 'Copiar solución',
    copiedFix: 'Copiado',
    copiedToast: 'Solución sugerida copiada',
    showOnMap: 'Ver en el mapa',
    fixFoot: 'Rompe el ciclo en 1 línea',
    privacyTitle: 'Tu código nunca sale de tu máquina.',
    privacyBody: 'El análisis se ejecuta localmente en tu navegador. No se sube nada para ver tu mapa y tú decides qué compartir.',
    privacyPills: ['Local primero', 'Cero subida de código', 'Sin cuenta para probar'],
    pricingEyebrow: 'Precios',
    pricingLine1: 'Gratis para explorar.',
    pricingLine2: 'Pro para equipos.',
    pricingBody: 'Prueba el mapa ahora. Actualiza cuando tu equipo quiera reglas compartidas e historial.',
    tryViewer: 'Probar el visor',
    seePricing: 'Ver precios'
  },
  ja: {
    eyebrow: 'Atlasmithのできること',
    headlineLead: 'コードを置く。マップを見る。',
    headlineEmphasis: '壊れている箇所を直す。',
    lead: '最初から最後までひとつの流れで。Atlasmithはお使いの端末上でプロジェクトを読み取り、依存関係を描画し、リスクと修正方法を分かりやすく伝えます。',
    steps: [
      { num: '01', title: 'フォルダ・ZIP・リポジトリをドロップ', body: '設定もアカウントも不要。コードは端末の外に出ません。' },
      { num: '02', title: 'Nucleusマップを見る', body: '起点が中央に配置され、参照先が同心円状に広がります。' },
      { num: '03', title: '壊れている箇所を直す', body: '各問題には理由と、そのままコピーできる修正案が付いています。' }
    ],
    mapTitle: 'Nucleusマップ · shop-web',
    mapStats: '42ファイル · 78リンク',
    legendFound: 'コードから検出',
    legendLikely: '推定',
    legendUnconfirmed: '未確認',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: '重大',
    calloutDetail: '循環リンク、main.tsから2ステップ · コードから検出',
    findingIndex: '検出 1 / 6',
    findingSeverity: '重大',
    findingTitle: 'store と cart-api が相互依存しています',
    whyLabel: '重要な理由',
    whyBody: 'stores/cart.ts が cart-api.ts を参照し、逆方向にも参照しています。片方の変更がもう片方を壊しやすく、単体テストも難しくなります。',
    fixLabel: '修正案 · 共有型を分離する',
    copyFix: '修正案をコピー',
    copiedFix: 'コピー済み',
    copiedToast: '修正案をクリップボードにコピーしました',
    showOnMap: 'マップで表示',
    fixFoot: '1行で循環を解消',
    privacyTitle: 'コードが端末の外に出ることはありません。',
    privacyBody: 'スキャンはブラウザ内でローカル実行されます。マップ表示のためにアップロードされるものはなく、共有範囲も自分で管理できます。',
    privacyPills: ['ローカル優先', 'コード送信ゼロ', 'アカウント不要で試用'],
    pricingEyebrow: '料金',
    pricingLine1: '無料で探索。',
    pricingLine2: 'チームにはPro。',
    pricingBody: 'まずはマップをお試しください。共有ルールや履歴が必要になったらアップグレードできます。',
    tryViewer: 'ビューアーを試す',
    seePricing: '料金を見る'
  },
  'zh-Hans': {
    eyebrow: 'Atlasmith 的作用',
    headlineLead: '拖入代码，查看地图。',
    headlineEmphasis: '修复正在出错的地方。',
    lead: '从头到尾的一体化闭环。Atlasmith 在您的本机读取项目并绘制依赖连接，再用通俗语言说明风险与修复方式。',
    steps: [
      { num: '01', title: '拖入文件夹、ZIP 或仓库', body: '无需配置，无需账号。您的代码始终留在本地。' },
      { num: '02', title: '查看 Nucleus 地图', body: '入口文件位于中心，它依赖的模块按层级环状展开。' },
      { num: '03', title: '修复正在出错的地方', body: '每个问题都附带原因说明与可直接复制的修复建议。' }
    ],
    mapTitle: 'Nucleus 地图 · shop-web',
    mapStats: '42 个文件 · 78 条连接',
    legendFound: '在代码中发现',
    legendLikely: '可能存在',
    legendUnconfirmed: '无法确认',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: '严重',
    calloutDetail: '循环依赖，距 main.ts 2 步 · 在代码中发现',
    findingIndex: '问题 1 / 6',
    findingSeverity: '严重',
    findingTitle: 'store 与 cart-api 互相依赖',
    whyLabel: '为何重要',
    whyBody: 'stores/cart.ts 引用了 cart-api.ts，而 cart-api.ts 又反向引用了它。修改任一文件都可能破坏另一方，且两者都难以单独测试。',
    fixLabel: '建议修复 · 抽离共享类型',
    copyFix: '复制修复代码',
    copiedFix: '已复制',
    copiedToast: '已复制建议修复到剪贴板',
    showOnMap: '在地图中定位',
    fixFoot: '1 行代码打破循环',
    privacyTitle: '您的代码绝不离开本机。',
    privacyBody: '扫描完全在浏览器本地运行。查看地图不会上传任何内容，分享范围完全由您掌控。',
    privacyPills: ['本地优先', '零代码上传', '免账号体验'],
    pricingEyebrow: '定价',
    pricingLine1: '免费探索。',
    pricingLine2: '团队选用 Pro。',
    pricingBody: '现在即可试用地图。需要团队共享规则与历史记录时再升级。',
    tryViewer: '试用查看器',
    seePricing: '查看定价'
  },
  hi: {
    eyebrow: 'Atlasmith क्या करता है',
    headlineLead: 'कोड डालें। मैप देखें।',
    headlineEmphasis: 'जो टूट रहा है उसे ठीक करें।',
    lead: 'शुरू से अंत तक एक सरल चक्र। Atlasmith आपके प्रोजेक्ट को आपकी ही मशीन पर पढ़ता है, कनेक्शन दिखाता है — और सरल भाषा में बताता है कि क्या जोखिम भरा है और कैसे ठीक करें।',
    steps: [
      { num: '01', title: 'फ़ोल्डर, ज़िप या रेपो डालें', body: 'कोई सेटअप या अकाउंट नहीं चाहिए। आपका कोड आपकी मशीन पर ही रहता है।' },
      { num: '02', title: 'Nucleus मैप देखें', body: 'आपका शुरुआती बिंदु केंद्र में होता है; बाकी सब कुछ घेरों में फैलता है।' },
      { num: '03', title: 'जो टूट रहा है उसे ठीक करें', body: 'हर समस्या के साथ उसका महत्व और कॉपी करने योग्य समाधान मिलता है।' }
    ],
    mapTitle: 'Nucleus मैप · shop-web',
    mapStats: '42 फ़ाइलें · 78 लिंक',
    legendFound: 'कोड में मिला',
    legendLikely: 'संभावित',
    legendUnconfirmed: 'पुष्टि नहीं हुई',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'गंभीर',
    calloutDetail: 'सर्कुलर लिंक, main.ts से 2 कदम · कोड में मिला',
    findingIndex: 'समस्या 1 / 6',
    findingSeverity: 'गंभीर',
    findingTitle: 'आपका store और cart-api एक-दूसरे पर निर्भर हैं',
    whyLabel: 'यह क्यों महत्वपूर्ण है',
    whyBody: 'stores/cart.ts, cart-api.ts को पढ़ता है और cart-api.ts वापस उसे पढ़ता है। किसी एक में बदलाव दूसरे को तोड़ सकता है।',
    fixLabel: 'सुझाया गया समाधान · साझा टाइप बाहर निकालें',
    copyFix: 'समाधान कॉपी करें',
    copiedFix: 'कॉपी किया गया',
    copiedToast: 'सुझाया गया समाधान कॉपी हो गया',
    showOnMap: 'मैप पर दिखाएं',
    fixFoot: '1 लाइन में लूप तोड़ता है',
    privacyTitle: 'आपका कोड कभी आपकी मशीन से बाहर नहीं जाता।',
    privacyBody: 'स्कैनिंग आपके ब्राउज़र में लोकल चलती है। मैप देखने के लिए कुछ अपलोड नहीं होता, और आप तय करते हैं कि क्या साझा करना है।',
    privacyPills: ['लोकल-फ़र्स्ट', 'शून्य कोड अपलोड', 'बिना अकाउंट आज़माएं'],
    pricingEyebrow: 'कीमतें',
    pricingLine1: 'खोजने के लिए मुफ़्त।',
    pricingLine2: 'टीमों के लिए Pro।',
    pricingBody: 'अभी मैप आज़माएं। जब आपकी टीम साझा नियम और इतिहास चाहे तब अपग्रेड करें।',
    tryViewer: 'व्यूअर आज़माएं',
    seePricing: 'कीमतें देखें'
  },
  ur: {
    eyebrow: 'Atlasmith کیا کرتا ہے',
    headlineLead: 'کوڈ ڈالیں۔ نقشہ دیکھیں۔',
    headlineEmphasis: 'جو ٹوٹ رہا ہے اسے ٹھیک کریں۔',
    lead: 'شروع سے آخر تک ایک سادہ دائرہ۔ Atlasmith آپ کے پروجیکٹ کو آپ کی اپنی مشین پر پڑھتا ہے اور روابط دکھاتا ہے — پھر سادہ زبان میں بتاتا ہے کہ کیا خطرناک ہے اور اسے کیسے ٹھیک کریں۔',
    steps: [
      { num: '01', title: 'فولڈر، زپ یا ریپو ڈالیں', body: 'کوئی سیٹ اپ یا اکاؤنٹ درکار نہیں۔ آپ کا کوڈ آپ کی مشین پر ہی رہتا ہے۔' },
      { num: '02', title: 'Nucleus نقشہ دیکھیں', body: 'آپ کا نقطہ آغاز مرکز میں ہوتا ہے؛ باقی سب کچھ دائروں میں پھیل جاتا ہے۔' },
      { num: '03', title: 'جو ٹوٹ رہا ہے اسے ٹھیک کریں', body: 'ہر مسئلے کے ساتھ اس کی اہمیت اور کاپی کرنے کے قابل تجویز کردہ حل ملتا ہے۔' }
    ],
    mapTitle: 'Nucleus نقشہ · shop-web',
    mapStats: '42 فائلیں · 78 روابط',
    legendFound: 'کوڈ میں ملا',
    legendLikely: 'ممکنہ',
    legendUnconfirmed: 'تصدیق نہ ہو سکی',
    calloutTitle: 'stores ↔ cart-api',
    calloutSeverity: 'شدید',
    calloutDetail: 'دائروی ربط، main.ts سے 2 قدم · کوڈ میں ملا',
    findingIndex: 'مسئلہ 1 از 6',
    findingSeverity: 'شدید',
    findingTitle: 'آپ کا store اور cart-api ایک دوسرے پر منحصر ہیں',
    whyLabel: 'یہ کیوں اہم ہے',
    whyBody: 'stores/cart.ts، cart-api.ts کو پڑھتا ہے اور cart-api.ts واپس اسے پڑھتا ہے۔ کسی ایک میں تبدیلی دوسرے کو توڑ سکتی ہے اور کوئی بھی الگ سے ٹیسٹ نہیں ہو سکتا۔',
    fixLabel: 'تجویز کردہ حل · مشترکہ قسم الگ کریں',
    copyFix: 'حل کاپی کریں',
    copiedFix: 'کاپی ہو گیا',
    copiedToast: 'تجویز کردہ حل کلپ بورڈ میں کاپی ہو گیا',
    showOnMap: 'نقشے پر دکھائیں',
    fixFoot: '1 سطر میں دائرہ توڑتا ہے',
    privacyTitle: 'آپ کا کوڈ کبھی آپ کی مشین سے باہر نہیں جاتا۔',
    privacyBody: 'اسکیننگ آپ کے براؤزر میں مقامی طور پر چلتی ہے۔ نقشہ دیکھنے کے لیے کچھ اپ لوڈ نہیں ہوتا اور آپ خود طے کرتے ہیں کہ کیا شیئر کرنا ہے۔',
    privacyPills: ['مقامی اول', 'صفر کوڈ اپ لوڈ', 'بغیر اکاؤنٹ آزمائیں'],
    pricingEyebrow: 'قیمتیں',
    pricingLine1: 'دریافت کے لیے مفت۔',
    pricingLine2: 'ٹیموں کے لیے Pro۔',
    pricingBody: 'ابھی نقشہ آزمائیں۔ جب آپ کی ٹیم مشترکہ اصول اور تاریخ چاہے تو اپ گریڈ کریں۔',
    tryViewer: 'ویوئر آزمائیں',
    seePricing: 'قیمتیں دیکھیں'
  }
}

export function landingRedesignMessages(locale?: string): LandingRedesignMessages {
  const fromDoc = typeof document !== 'undefined' ? document.documentElement.lang : ''
  const raw = locale || fromDoc || 'en'
  const tag = isSupportedWebLocale(raw) ? raw : 'en'
  return messages[tag]
}
