import type { WebLocale } from '../services/locale'

/** A sentence that changes with a count (one / other). Languages without plural forms repeat the same text. */
export interface TourPlural {
  one: string
  other: string
}

export interface TourMessages {
  button: string
  buttonTooltip: string
  unavailable: string
  cardLabel: string
  stepOf: string
  next: string
  back: string
  exit: string
  finish: string
  keysHint: string
  started: string
  titles: Record<'start' | 'hubStart' | 'hub' | 'connector' | 'leaf' | 'link' | 'risk' | 'wrap', string>
  captions: {
    start: TourPlural
    mostlyIn: string
    hubStart: TourPlural
    hub: TourPlural
    connector: TourPlural
    leaf: string
    link: string
    riskFindings: TourPlural
    riskHotspot: string
    direct: string
    depth: string
    wrap: string
  }
}

const same = (text: string): TourPlural => ({ one: text, other: text })

export const tourMessagesEn: TourMessages = {
  button: 'Take a tour',
  buttonTooltip: 'A short guided walk through the most important files, one step at a time',
  unavailable: 'There are no linked files to tour yet',
  cardLabel: 'Guided tour',
  stepOf: 'Step {n} of {total}',
  next: 'Next',
  back: 'Back',
  exit: 'Exit tour',
  finish: 'Finish',
  keysHint: 'Tip: use the arrow keys to move and Esc to leave.',
  started: 'Tour started. {total} steps.',
  titles: {
    start: 'Where it starts',
    hubStart: 'The most connected file',
    hub: 'A shared helper',
    connector: 'A connector',
    leaf: 'An end point',
    link: 'A link in the chain',
    risk: 'Needs care',
    wrap: 'That is the tour'
  },
  captions: {
    start: { one: '{name} starts the app. It uses {n} other file.', other: '{name} starts the app. It uses {n} other files.' },
    mostlyIn: 'Most of them are in the {folder} folder.',
    hubStart: {
      one: 'There is no obvious starting file, so we begin with the most connected one: {name}. It is linked to {n} other file.',
      other: 'There is no obvious starting file, so we begin with the most connected one: {name}. It is linked to {n} other files.'
    },
    hub: { one: '{name} is a shared helper: {n} other file uses it.', other: '{name} is a shared helper: {n} other files use it.' },
    connector: { one: '{name} passes work on to {n} other file.', other: '{name} passes work on to {n} other files.' },
    leaf: '{name} is an end point. It does not use any other files in this project.',
    link: '{name} passes work along to one other file.',
    riskFindings: { one: '{name} needs care. The scan found {n} issue here.', other: '{name} needs care. The scan found {n} issues here.' },
    riskHotspot: '{name} needs care. It is a hotspot, so changes here are risky.',
    direct: 'The first stop uses it directly.',
    depth: 'It is {n} steps from the first stop.',
    wrap: 'That is the main path: {shown} of {total} files. Click any file, or use search, to keep exploring.'
  }
}

export const tourMessagesLocales: Record<Exclude<WebLocale, 'en'>, TourMessages> = {
  pt: {
    button: 'Fazer um tour',
    buttonTooltip: 'Um passeio guiado e curto pelos arquivos mais importantes, passo a passo',
    unavailable: 'Ainda não há arquivos ligados para percorrer',
    cardLabel: 'Tour guiado',
    stepOf: 'Passo {n} de {total}',
    next: 'Próximo',
    back: 'Voltar',
    exit: 'Sair do tour',
    finish: 'Concluir',
    keysHint: 'Dica: use as setas para avançar e Esc para sair.',
    started: 'Tour iniciado. {total} passos.',
    titles: {
      start: 'Por onde começa',
      hubStart: 'O arquivo mais conectado',
      hub: 'Um auxiliar compartilhado',
      connector: 'Um conector',
      leaf: 'Um ponto final',
      link: 'Um elo da cadeia',
      risk: 'Pede cuidado',
      wrap: 'Fim do tour'
    },
    captions: {
      start: { one: '{name} inicia o app. Ele usa {n} outro arquivo.', other: '{name} inicia o app. Ele usa {n} outros arquivos.' },
      mostlyIn: 'A maioria está na pasta {folder}.',
      hubStart: {
        one: 'Não há um arquivo inicial óbvio, então começamos pelo mais conectado: {name}. Ele está ligado a {n} outro arquivo.',
        other: 'Não há um arquivo inicial óbvio, então começamos pelo mais conectado: {name}. Ele está ligado a {n} outros arquivos.'
      },
      hub: { one: '{name} é um auxiliar compartilhado: {n} outro arquivo o usa.', other: '{name} é um auxiliar compartilhado: {n} outros arquivos o usam.' },
      connector: { one: '{name} repassa o trabalho a {n} outro arquivo.', other: '{name} repassa o trabalho a {n} outros arquivos.' },
      leaf: '{name} é um ponto final. Ele não usa outros arquivos deste projeto.',
      link: '{name} repassa o trabalho a um outro arquivo.',
      riskFindings: { one: '{name} pede cuidado. A análise encontrou {n} problema aqui.', other: '{name} pede cuidado. A análise encontrou {n} problemas aqui.' },
      riskHotspot: '{name} pede cuidado. É um ponto de risco, então mudanças aqui são arriscadas.',
      direct: 'O primeiro ponto do tour o usa diretamente.',
      depth: 'Fica a {n} passos do primeiro ponto.',
      wrap: 'Esse é o caminho principal: {shown} de {total} arquivos. Clique em qualquer arquivo, ou use a busca, para continuar explorando.'
    }
  },
  it: {
    button: 'Fai un tour',
    buttonTooltip: 'Una breve visita guidata dei file più importanti, un passo alla volta',
    unavailable: 'Non ci sono ancora file collegati da visitare',
    cardLabel: 'Tour guidato',
    stepOf: 'Passo {n} di {total}',
    next: 'Avanti',
    back: 'Indietro',
    exit: 'Esci dal tour',
    finish: 'Fine',
    keysHint: 'Suggerimento: usa le frecce per spostarti e Esc per uscire.',
    started: 'Tour avviato. {total} passi.',
    titles: {
      start: 'Da dove parte',
      hubStart: 'Il file più collegato',
      hub: 'Un aiuto condiviso',
      connector: 'Un connettore',
      leaf: 'Un punto finale',
      link: 'Un anello della catena',
      risk: 'Richiede attenzione',
      wrap: 'Fine del tour'
    },
    captions: {
      start: { one: '{name} avvia l’app. Usa {n} altro file.', other: '{name} avvia l’app. Usa {n} altri file.' },
      mostlyIn: 'La maggior parte è nella cartella {folder}.',
      hubStart: {
        one: 'Non c’è un file di partenza evidente, quindi iniziamo dal più collegato: {name}. È collegato a {n} altro file.',
        other: 'Non c’è un file di partenza evidente, quindi iniziamo dal più collegato: {name}. È collegato a {n} altri file.'
      },
      hub: { one: '{name} è un aiuto condiviso: {n} altro file lo usa.', other: '{name} è un aiuto condiviso: {n} altri file lo usano.' },
      connector: { one: '{name} passa il lavoro a {n} altro file.', other: '{name} passa il lavoro a {n} altri file.' },
      leaf: '{name} è un punto finale. Non usa altri file di questo progetto.',
      link: '{name} passa il lavoro a un altro file.',
      riskFindings: { one: '{name} richiede attenzione. L’analisi ha trovato {n} problema qui.', other: '{name} richiede attenzione. L’analisi ha trovato {n} problemi qui.' },
      riskHotspot: '{name} richiede attenzione. È un punto a rischio, quindi cambiarlo è rischioso.',
      direct: 'Il primo punto del tour lo usa direttamente.',
      depth: 'È a {n} passi dal primo punto.',
      wrap: 'Questo è il percorso principale: {shown} file su {total}. Clicca su un file, o usa la ricerca, per continuare a esplorare.'
    }
  },
  fr: {
    button: 'Faire une visite',
    buttonTooltip: 'Une courte visite guidée des fichiers les plus importants, étape par étape',
    unavailable: 'Aucun fichier relié à visiter pour l’instant',
    cardLabel: 'Visite guidée',
    stepOf: 'Étape {n} sur {total}',
    next: 'Suivant',
    back: 'Retour',
    exit: 'Quitter la visite',
    finish: 'Terminer',
    keysHint: 'Astuce : utilisez les flèches pour avancer et Échap pour quitter.',
    started: 'Visite commencée. {total} étapes.',
    titles: {
      start: 'Là où tout commence',
      hubStart: 'Le fichier le plus relié',
      hub: 'Un utilitaire partagé',
      connector: 'Un connecteur',
      leaf: 'Un point d’arrivée',
      link: 'Un maillon de la chaîne',
      risk: 'À manier avec soin',
      wrap: 'Fin de la visite'
    },
    captions: {
      start: { one: '{name} démarre l’application. Il utilise {n} autre fichier.', other: '{name} démarre l’application. Il utilise {n} autres fichiers.' },
      mostlyIn: 'La plupart sont dans le dossier {folder}.',
      hubStart: {
        one: 'Il n’y a pas de fichier de départ évident, nous commençons donc par le plus relié : {name}. Il est lié à {n} autre fichier.',
        other: 'Il n’y a pas de fichier de départ évident, nous commençons donc par le plus relié : {name}. Il est lié à {n} autres fichiers.'
      },
      hub: { one: '{name} est un utilitaire partagé : {n} autre fichier l’utilise.', other: '{name} est un utilitaire partagé : {n} autres fichiers l’utilisent.' },
      connector: { one: '{name} transmet le travail à {n} autre fichier.', other: '{name} transmet le travail à {n} autres fichiers.' },
      leaf: '{name} est un point d’arrivée. Il n’utilise aucun autre fichier du projet.',
      link: '{name} transmet le travail à un autre fichier.',
      riskFindings: { one: '{name} demande de l’attention. L’analyse a trouvé {n} problème ici.', other: '{name} demande de l’attention. L’analyse a trouvé {n} problèmes ici.' },
      riskHotspot: '{name} demande de l’attention. C’est un point sensible : le modifier est risqué.',
      direct: 'La première étape de la visite l’utilise directement.',
      depth: 'Il est à {n} étapes de la première étape.',
      wrap: 'Voilà le chemin principal : {shown} fichiers sur {total}. Cliquez sur un fichier, ou utilisez la recherche, pour continuer à explorer.'
    }
  },
  nl: {
    button: 'Maak een rondleiding',
    buttonTooltip: 'Een korte rondleiding langs de belangrijkste bestanden, stap voor stap',
    unavailable: 'Er zijn nog geen gekoppelde bestanden om te bekijken',
    cardLabel: 'Rondleiding',
    stepOf: 'Stap {n} van {total}',
    next: 'Volgende',
    back: 'Terug',
    exit: 'Rondleiding verlaten',
    finish: 'Klaar',
    keysHint: 'Tip: gebruik de pijltjestoetsen om te bewegen en Esc om te stoppen.',
    started: 'Rondleiding gestart. {total} stappen.',
    titles: {
      start: 'Waar het begint',
      hubStart: 'Het meest verbonden bestand',
      hub: 'Een gedeelde helper',
      connector: 'Een verbinder',
      leaf: 'Een eindpunt',
      link: 'Een schakel in de keten',
      risk: 'Vraagt om zorg',
      wrap: 'Einde van de rondleiding'
    },
    captions: {
      start: { one: '{name} start de app. Het gebruikt {n} ander bestand.', other: '{name} start de app. Het gebruikt {n} andere bestanden.' },
      mostlyIn: 'De meeste staan in de map {folder}.',
      hubStart: {
        one: 'Er is geen duidelijk startbestand, dus we beginnen bij het meest verbonden bestand: {name}. Het is gekoppeld aan {n} ander bestand.',
        other: 'Er is geen duidelijk startbestand, dus we beginnen bij het meest verbonden bestand: {name}. Het is gekoppeld aan {n} andere bestanden.'
      },
      hub: { one: '{name} is een gedeelde helper: {n} ander bestand gebruikt het.', other: '{name} is een gedeelde helper: {n} andere bestanden gebruiken het.' },
      connector: { one: '{name} geeft het werk door aan {n} ander bestand.', other: '{name} geeft het werk door aan {n} andere bestanden.' },
      leaf: '{name} is een eindpunt. Het gebruikt geen andere bestanden van dit project.',
      link: '{name} geeft het werk door aan één ander bestand.',
      riskFindings: { one: '{name} vraagt om zorg. De scan vond hier {n} probleem.', other: '{name} vraagt om zorg. De scan vond hier {n} problemen.' },
      riskHotspot: '{name} vraagt om zorg. Het is een risicopunt, dus wijzigingen hier zijn riskant.',
      direct: 'De eerste stop van de rondleiding gebruikt het rechtstreeks.',
      depth: 'Het staat {n} stappen van de eerste stop.',
      wrap: 'Dat is het hoofdpad: {shown} van {total} bestanden. Klik op een bestand of gebruik zoeken om verder te verkennen.'
    }
  },
  es: {
    button: 'Hacer un recorrido',
    buttonTooltip: 'Un breve recorrido guiado por los archivos más importantes, paso a paso',
    unavailable: 'Aún no hay archivos conectados que recorrer',
    cardLabel: 'Recorrido guiado',
    stepOf: 'Paso {n} de {total}',
    next: 'Siguiente',
    back: 'Atrás',
    exit: 'Salir del recorrido',
    finish: 'Terminar',
    keysHint: 'Consejo: usa las flechas para moverte y Esc para salir.',
    started: 'Recorrido iniciado. {total} pasos.',
    titles: {
      start: 'Por dónde empieza',
      hubStart: 'El archivo más conectado',
      hub: 'Una utilidad compartida',
      connector: 'Un conector',
      leaf: 'Un punto final',
      link: 'Un eslabón de la cadena',
      risk: 'Requiere cuidado',
      wrap: 'Fin del recorrido'
    },
    captions: {
      start: { one: '{name} inicia la app. Usa {n} otro archivo.', other: '{name} inicia la app. Usa {n} otros archivos.' },
      mostlyIn: 'La mayoría está en la carpeta {folder}.',
      hubStart: {
        one: 'No hay un archivo de inicio evidente, así que empezamos por el más conectado: {name}. Está conectado con {n} otro archivo.',
        other: 'No hay un archivo de inicio evidente, así que empezamos por el más conectado: {name}. Está conectado con {n} otros archivos.'
      },
      hub: { one: '{name} es una utilidad compartida: {n} otro archivo la usa.', other: '{name} es una utilidad compartida: {n} otros archivos la usan.' },
      connector: { one: '{name} pasa el trabajo a {n} otro archivo.', other: '{name} pasa el trabajo a {n} otros archivos.' },
      leaf: '{name} es un punto final. No usa otros archivos de este proyecto.',
      link: '{name} pasa el trabajo a otro archivo.',
      riskFindings: { one: '{name} requiere cuidado. El análisis encontró {n} problema aquí.', other: '{name} requiere cuidado. El análisis encontró {n} problemas aquí.' },
      riskHotspot: '{name} requiere cuidado. Es un punto de riesgo, así que cambiarlo es arriesgado.',
      direct: 'La primera parada del recorrido lo usa directamente.',
      depth: 'Está a {n} pasos de la primera parada.',
      wrap: 'Ese es el camino principal: {shown} de {total} archivos. Haz clic en cualquier archivo, o usa la búsqueda, para seguir explorando.'
    }
  },
  ja: {
    button: 'ツアーを見る',
    buttonTooltip: '大事なファイルを一つずつ案内する短いツアーです',
    unavailable: 'まだ案内できるつながったファイルがありません',
    cardLabel: 'ガイドツアー',
    stepOf: 'ステップ {n} / {total}',
    next: '次へ',
    back: '戻る',
    exit: 'ツアーを終了',
    finish: '完了',
    keysHint: 'ヒント: 矢印キーで移動、Escで終了します。',
    started: 'ツアーを開始しました。全{total}ステップ。',
    titles: {
      start: 'ここから始まる',
      hubStart: '最もつながりが多いファイル',
      hub: '共有の部品',
      connector: '橋渡し役',
      leaf: '行き止まり',
      link: '流れの途中',
      risk: '注意が必要',
      wrap: 'ツアー終了'
    },
    captions: {
      start: same('{name} がアプリの起点です。他の{n}個のファイルを使っています。'),
      mostlyIn: 'その多くは {folder} フォルダにあります。',
      hubStart: same('明らかな起点がないため、最もつながりが多い {name} から始めます。他の{n}個のファイルとつながっています。'),
      hub: same('{name} は共有の部品で、他の{n}個のファイルが使っています。'),
      connector: same('{name} は作業を他の{n}個のファイルに渡します。'),
      leaf: '{name} は行き止まりです。このプロジェクトの他のファイルは使いません。',
      link: '{name} は作業を別の1個のファイルに渡します。',
      riskFindings: same('{name} は注意が必要です。スキャンでここに{n}件の問題が見つかりました。'),
      riskHotspot: '{name} は注意が必要です。変更のリスクが高いホットスポットです。',
      direct: 'ツアーの最初の場所が直接使っています。',
      depth: '最初の場所から{n}ステップ離れています。',
      wrap: 'これが主な流れです。{total}個中{shown}個のファイルを見ました。ファイルをクリックするか、検索でさらに探索できます。'
    }
  },
  'zh-Hans': {
    button: '开始导览',
    buttonTooltip: '按步骤带你快速浏览最重要的文件',
    unavailable: '暂时没有可导览的相连文件',
    cardLabel: '导览',
    stepOf: '第 {n} 步，共 {total} 步',
    next: '下一步',
    back: '上一步',
    exit: '退出导览',
    finish: '完成',
    keysHint: '提示：用方向键切换，按 Esc 退出。',
    started: '导览已开始，共 {total} 步。',
    titles: {
      start: '从这里开始',
      hubStart: '连接最多的文件',
      hub: '共用的辅助文件',
      connector: '连接枢纽',
      leaf: '终点',
      link: '链条中的一环',
      risk: '需要小心',
      wrap: '导览结束'
    },
    captions: {
      start: same('{name} 是应用的起点，它用到另外 {n} 个文件。'),
      mostlyIn: '其中大多数在 {folder} 文件夹里。',
      hubStart: same('这里没有明显的起点，所以从连接最多的文件开始：{name}。它与另外 {n} 个文件相连。'),
      hub: same('{name} 是共用的辅助文件，另外有 {n} 个文件用到它。'),
      connector: same('{name} 会把工作交给另外 {n} 个文件。'),
      leaf: '{name} 是终点，它不再用到本项目中的其他文件。',
      link: '{name} 会把工作交给另一个文件。',
      riskFindings: same('{name} 需要小心。扫描在这里发现了 {n} 个问题。'),
      riskHotspot: '{name} 需要小心。它是风险热点，改动有风险。',
      direct: '导览的第一站直接用到它。',
      depth: '它离第一站有 {n} 步。',
      wrap: '这就是主线：共 {total} 个文件，已看 {shown} 个。点击任意文件或使用搜索，继续探索。'
    }
  },
  hi: {
    button: 'टूर लें',
    buttonTooltip: 'सबसे ज़रूरी फ़ाइलों का एक छोटा, चरण-दर-चरण गाइडेड टूर',
    unavailable: 'अभी घूमने के लिए जुड़ी हुई फ़ाइलें नहीं हैं',
    cardLabel: 'गाइडेड टूर',
    stepOf: 'चरण {n} / {total}',
    next: 'आगे',
    back: 'पीछे',
    exit: 'टूर छोड़ें',
    finish: 'पूरा करें',
    keysHint: 'सुझाव: आगे-पीछे जाने के लिए ऐरो कीज़ और बाहर निकलने के लिए Esc दबाएँ।',
    started: 'टूर शुरू हुआ। कुल {total} चरण।',
    titles: {
      start: 'यहाँ से शुरुआत',
      hubStart: 'सबसे ज़्यादा जुड़ी फ़ाइल',
      hub: 'साझा सहायक',
      connector: 'जोड़ने वाली फ़ाइल',
      leaf: 'अंतिम पड़ाव',
      link: 'कड़ी का एक हिस्सा',
      risk: 'सावधानी ज़रूरी',
      wrap: 'टूर समाप्त'
    },
    captions: {
      start: { one: '{name} ऐप को शुरू करती है। यह {n} और फ़ाइल इस्तेमाल करती है।', other: '{name} ऐप को शुरू करती है। यह {n} और फ़ाइलें इस्तेमाल करती है।' },
      mostlyIn: 'इनमें से ज़्यादातर {folder} फ़ोल्डर में हैं।',
      hubStart: {
        one: 'कोई साफ़ शुरुआती फ़ाइल नहीं है, इसलिए हम सबसे ज़्यादा जुड़ी फ़ाइल {name} से शुरू करते हैं। यह {n} और फ़ाइल से जुड़ी है।',
        other: 'कोई साफ़ शुरुआती फ़ाइल नहीं है, इसलिए हम सबसे ज़्यादा जुड़ी फ़ाइल {name} से शुरू करते हैं। यह {n} और फ़ाइलों से जुड़ी है।'
      },
      hub: { one: '{name} एक साझा सहायक है: {n} और फ़ाइल इसे इस्तेमाल करती है।', other: '{name} एक साझा सहायक है: {n} और फ़ाइलें इसे इस्तेमाल करती हैं।' },
      connector: { one: '{name} काम {n} और फ़ाइल को सौंपती है।', other: '{name} काम {n} और फ़ाइलों को सौंपती है।' },
      leaf: '{name} अंतिम पड़ाव है। यह इस प्रोजेक्ट की किसी और फ़ाइल का इस्तेमाल नहीं करती।',
      link: '{name} काम एक और फ़ाइल को सौंपती है।',
      riskFindings: { one: '{name} में सावधानी ज़रूरी है। स्कैन में यहाँ {n} समस्या मिली।', other: '{name} में सावधानी ज़रूरी है। स्कैन में यहाँ {n} समस्याएँ मिलीं।' },
      riskHotspot: '{name} में सावधानी ज़रूरी है। यह जोखिम वाली जगह है, इसलिए बदलाव जोखिम भरे हैं।',
      direct: 'टूर का पहला पड़ाव इसे सीधे इस्तेमाल करता है।',
      depth: 'यह पहले पड़ाव से {n} कदम दूर है।',
      wrap: 'यही मुख्य रास्ता है: {total} में से {shown} फ़ाइलें। आगे देखने के लिए किसी फ़ाइल पर क्लिक करें या खोज इस्तेमाल करें।'
    }
  },
  ur: {
    button: 'ٹور لیں',
    buttonTooltip: 'اہم ترین فائلوں کا مختصر، مرحلہ وار گائیڈڈ ٹور',
    unavailable: 'ابھی گھومنے کے لیے جڑی ہوئی فائلیں نہیں ہیں',
    cardLabel: 'گائیڈڈ ٹور',
    stepOf: 'مرحلہ {n} از {total}',
    next: 'آگے',
    back: 'پیچھے',
    exit: 'ٹور سے باہر نکلیں',
    finish: 'مکمل کریں',
    keysHint: 'مشورہ: آگے پیچھے جانے کے لیے ایرو کیز اور باہر نکلنے کے لیے Esc دبائیں۔',
    started: 'ٹور شروع ہو گیا۔ کل {total} مراحل۔',
    titles: {
      start: 'یہاں سے آغاز',
      hubStart: 'سب سے زیادہ جڑی فائل',
      hub: 'مشترکہ مددگار',
      connector: 'جوڑنے والی فائل',
      leaf: 'آخری پڑاؤ',
      link: 'زنجیر کی ایک کڑی',
      risk: 'احتیاط ضروری',
      wrap: 'ٹور ختم'
    },
    captions: {
      start: { one: '{name} ایپ کو شروع کرتی ہے۔ یہ {n} اور فائل استعمال کرتی ہے۔', other: '{name} ایپ کو شروع کرتی ہے۔ یہ {n} اور فائلیں استعمال کرتی ہے۔' },
      mostlyIn: 'ان میں سے زیادہ تر {folder} فولڈر میں ہیں۔',
      hubStart: {
        one: 'کوئی واضح ابتدائی فائل نہیں ہے، اس لیے ہم سب سے زیادہ جڑی فائل {name} سے شروع کرتے ہیں۔ یہ {n} اور فائل سے جڑی ہے۔',
        other: 'کوئی واضح ابتدائی فائل نہیں ہے، اس لیے ہم سب سے زیادہ جڑی فائل {name} سے شروع کرتے ہیں۔ یہ {n} اور فائلوں سے جڑی ہے۔'
      },
      hub: { one: '{name} ایک مشترکہ مددگار ہے: {n} اور فائل اسے استعمال کرتی ہے۔', other: '{name} ایک مشترکہ مددگار ہے: {n} اور فائلیں اسے استعمال کرتی ہیں۔' },
      connector: { one: '{name} کام {n} اور فائل کو سونپتی ہے۔', other: '{name} کام {n} اور فائلوں کو سونپتی ہے۔' },
      leaf: '{name} آخری پڑاؤ ہے۔ یہ اس پروجیکٹ کی کوئی اور فائل استعمال نہیں کرتی۔',
      link: '{name} کام ایک اور فائل کو سونپتی ہے۔',
      riskFindings: { one: '{name} میں احتیاط ضروری ہے۔ اسکین میں یہاں {n} مسئلہ ملا۔', other: '{name} میں احتیاط ضروری ہے۔ اسکین میں یہاں {n} مسائل ملے۔' },
      riskHotspot: '{name} میں احتیاط ضروری ہے۔ یہ خطرے والی جگہ ہے، اس لیے تبدیلی خطرناک ہے۔',
      direct: 'ٹور کا پہلا پڑاؤ اسے براہِ راست استعمال کرتا ہے۔',
      depth: 'یہ پہلے پڑاؤ سے {n} قدم دور ہے۔',
      wrap: 'یہی مرکزی راستہ ہے: {total} میں سے {shown} فائلیں۔ مزید دیکھنے کے لیے کسی فائل پر کلک کریں یا تلاش استعمال کریں۔'
    }
  }
}
