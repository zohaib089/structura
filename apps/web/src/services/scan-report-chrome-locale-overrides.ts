import type { WebLocale } from './locale'
import type { ScanReportMessages } from './scan-report-messages'
import type { ReportGitInsight } from '../api/scan-report-types'

export type ScanReportChromeMessages = Pick<
  ScanReportMessages,
  'treeExpandFolder' | 'treeCollapseFolder' | 'historyHotspotsHint' | 'historyChurnHint' |
  'gitInsightTitle' | 'gitInsightFolders' | 'gitInsightFiles' | 'gitInsightTruncated' |
  'gitInsightUnavailable' | 'gitInsightSummary' | 'gitInsightRowStats' | 'gitInsightBusFactor'
>

export const scanReportChromeMessages: Record<Exclude<WebLocale, 'en'>, ScanReportChromeMessages> = {
  pt: {
    treeExpandFolder: 'Expandir pasta',
    treeCollapseFolder: 'Recolher pasta',
    historyHotspotsHint: 'Ficheiros que mudam com frequência. É neles que os problemas costumam aparecer.',
    historyChurnHint: 'Quantas linhas foram adicionadas e removidas em cada ficheiro.',
    gitInsightTitle: 'Propriedade e fator de autocarro',
    gitInsightFolders: 'Pastas mais movimentadas',
    gitInsightFiles: 'Ficheiros mais movimentados',
    gitInsightTruncated: 'Só foram lidos os commits mais recentes, por isso as alterações mais antigas no período não são contadas.',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'A propriedade precisa de um repositório git. Esta análise não tem histórico git.',
          'shallow-clone': 'A propriedade precisa do histórico git completo, mas este é um clone superficial.',
          'git-unavailable': 'Não foi possível calcular a propriedade porque o git não está disponível.',
          failed: 'Não foi possível calcular a propriedade a partir do histórico git.'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` Fator de autocarro: ${busFactor}.`
      return `${commits} commits nos últimos ${days} dias.` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} commits · ${lines} linhas alteradas`
    },
    gitInsightBusFactor(count) {
      return `fator de autocarro ${count}`
    }
  },
  it: {
    treeExpandFolder: 'Espandi cartella',
    treeCollapseFolder: 'Comprimi cartella',
    historyHotspotsHint: 'File che cambiano spesso. È lì che di solito compaiono i problemi.',
    historyChurnHint: 'Quante righe sono state aggiunte e rimosse in ciascun file.',
    gitInsightTitle: 'Proprietà e bus factor',
    gitInsightFolders: 'Cartelle più attive',
    gitInsightFiles: 'File più attivi',
    gitInsightTruncated: 'Sono stati letti solo i commit più recenti, quindi le modifiche più vecchie nel periodo non vengono conteggiate.',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'La proprietà richiede un repository git. Questa analisi non ha una cronologia git.',
          'shallow-clone': 'La proprietà richiede la cronologia git completa, ma questo è un clone superficiale.',
          'git-unavailable': 'Non è stato possibile calcolare la proprietà perché git non è disponibile.',
          failed: 'Non è stato possibile calcolare la proprietà dalla cronologia git.'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` Fattore di bus: ${busFactor}.`
      return `${commits} commit negli ultimi ${days} giorni.` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} commit · ${lines} righe modificate`
    },
    gitInsightBusFactor(count) {
      return `fattore di bus ${count}`
    }
  },
  fr: {
    treeExpandFolder: 'Développer le dossier',
    treeCollapseFolder: 'Réduire le dossier',
    historyHotspotsHint: 'Fichiers qui changent souvent. C’est là que les problèmes ont tendance à apparaître.',
    historyChurnHint: 'Combien de lignes ont été ajoutées et retirées dans chaque fichier.',
    gitInsightTitle: 'Propriété et facteur de bus',
    gitInsightFolders: 'Dossiers les plus actifs',
    gitInsightFiles: 'Fichiers les plus actifs',
    gitInsightTruncated: 'Seuls les commits les plus récents ont été lus ; les changements plus anciens de la période ne sont donc pas comptés.',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'La propriété nécessite un dépôt git. Cette analyse n\'a pas d\'historique git.',
          'shallow-clone': 'La propriété nécessite l\'historique git complet, mais il s\'agit d\'un clone superficiel.',
          'git-unavailable': 'La propriété n\'a pas pu être calculée car git n\'est pas disponible.',
          failed: 'La propriété n\'a pas pu être calculée à partir de l\'historique git.'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` Facteur de bus : ${busFactor}.`
      return `${commits} commits au cours des ${days} derniers jours.` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} commits · ${lines} lignes modifiées`
    },
    gitInsightBusFactor(count) {
      return `facteur de bus ${count}`
    }
  },
  nl: {
    treeExpandFolder: 'Map uitklappen',
    treeCollapseFolder: 'Map inklappen',
    historyHotspotsHint: 'Bestanden die vaak veranderen. Daar duiken problemen meestal op.',
    historyChurnHint: 'Hoeveel regels in elk bestand zijn toegevoegd en verwijderd.',
    gitInsightTitle: 'Eigenaarschap en busfactor',
    gitInsightFolders: 'Drukste mappen',
    gitInsightFiles: 'Drukste bestanden',
    gitInsightTruncated: 'Alleen de meest recente commits zijn gelezen, dus oudere wijzigingen in de periode worden niet meegeteld.',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'Eigenaarschap vereist een git-repository. Deze scan heeft geen git-geschiedenis.',
          'shallow-clone': 'Eigenaarschap vereist de volledige git-geschiedenis, maar dit is een ondiepe kloon.',
          'git-unavailable': 'Eigenaarschap kon niet worden berekend omdat git niet beschikbaar is.',
          failed: 'Eigenaarschap kon niet worden berekend uit de git-geschiedenis.'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` Busfactor: ${busFactor}.`
      return `${commits} commits in de afgelopen ${days} dagen.` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} commits · ${lines} regels gewijzigd`
    },
    gitInsightBusFactor(count) {
      return `busfactor ${count}`
    }
  },
  es: {
    treeExpandFolder: 'Expandir carpeta',
    treeCollapseFolder: 'Contraer carpeta',
    historyHotspotsHint: 'Archivos que cambian a menudo. Ahí suelen aparecer los problemas.',
    historyChurnHint: 'Cuántas líneas se añadieron y se quitaron en cada archivo.',
    gitInsightTitle: 'Propiedad y factor de autobús',
    gitInsightFolders: 'Carpetas más activas',
    gitInsightFiles: 'Archivos más activos',
    gitInsightTruncated: 'Solo se leyeron los commits más recientes, así que los cambios más antiguos del periodo no se cuentan.',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'La propiedad necesita un repositorio git. Este análisis no tiene historial git.',
          'shallow-clone': 'La propiedad necesita el historial git completo, pero este es un clon superficial.',
          'git-unavailable': 'No se pudo calcular la propiedad porque git no está disponible.',
          failed: 'No se pudo calcular la propiedad a partir del historial git.'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` Factor de autobús: ${busFactor}.`
      return `${commits} commits en los últimos ${days} días.` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} commits · ${lines} líneas cambiadas`
    },
    gitInsightBusFactor(count) {
      return `factor de autobús ${count}`
    }
  },
  ja: {
    treeExpandFolder: 'フォルダーを展開',
    treeCollapseFolder: 'フォルダーを折りたたむ',
    historyHotspotsHint: 'よく変更されるファイルです。問題が出やすい場所です。',
    historyChurnHint: '各ファイルで追加・削除された行数です。',
    gitInsightTitle: '所有状況とバス係数',
    gitInsightFolders: '最も変更の多いフォルダー',
    gitInsightFiles: '最も変更の多いファイル',
    gitInsightTruncated: '最新のコミットのみを読み込んだため、期間内の古い変更は集計されていません。',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': '所有状況の計算には git リポジトリが必要です。このスキャンには git の履歴がありません。',
          'shallow-clone': '所有状況の計算には完全な git 履歴が必要ですが、これはシャロークローンです。',
          'git-unavailable': 'git が利用できないため、所有状況を計算できませんでした。',
          failed: 'git 履歴から所有状況を計算できませんでした。'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : `バス係数: ${busFactor}。`
      return `過去 ${days} 日間のコミット数: ${commits}。` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `コミット ${commits} 件 · 変更 ${lines} 行`
    },
    gitInsightBusFactor(count) {
      return `バス係数 ${count}`
    }
  },
  'zh-Hans': {
    treeExpandFolder: '展开文件夹',
    treeCollapseFolder: '折叠文件夹',
    historyHotspotsHint: '经常改动的文件。问题往往出现在这里。',
    historyChurnHint: '每个文件中新增和删除了多少行。',
    gitInsightTitle: '所有权与巴士系数',
    gitInsightFolders: '改动最频繁的文件夹',
    gitInsightFiles: '改动最频繁的文件',
    gitInsightTruncated: '只读取了最近的提交，因此时间段内较早的改动未计入。',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': '计算所有权需要 git 仓库。此次扫描没有 git 历史记录。',
          'shallow-clone': '计算所有权需要完整的 git 历史记录，但这是一个浅克隆。',
          'git-unavailable': '由于 git 不可用，无法计算所有权。',
          failed: '无法根据 git 历史记录计算所有权。'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : `巴士系数：${busFactor}。`
      return `最近 ${days} 天内有 ${commits} 次提交。` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} 次提交 · 改动 ${lines} 行`
    },
    gitInsightBusFactor(count) {
      return `巴士系数 ${count}`
    }
  },
  hi: {
    treeExpandFolder: 'फ़ोल्डर फैलाएँ',
    treeCollapseFolder: 'फ़ोल्डर सिकोड़ें',
    historyHotspotsHint: 'जो फ़ाइलें अक्सर बदलती हैं। समस्याएँ यहीं दिखने लगती हैं।',
    historyChurnHint: 'हर फ़ाइल में कितनी पंक्तियाँ जोड़ी और हटाई गईं।',
    gitInsightTitle: 'स्वामित्व और बस फ़ैक्टर',
    gitInsightFolders: 'सबसे व्यस्त फ़ोल्डर',
    gitInsightFiles: 'सबसे व्यस्त फ़ाइलें',
    gitInsightTruncated: 'केवल सबसे हाल के कमिट पढ़े गए, इसलिए अवधि के पुराने बदलाव नहीं गिने गए।',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'स्वामित्व के लिए git रिपॉज़िटरी चाहिए। इस स्कैन में git इतिहास नहीं है।',
          'shallow-clone': 'स्वामित्व के लिए पूरा git इतिहास चाहिए, लेकिन यह एक शैलो क्लोन है।',
          'git-unavailable': 'git उपलब्ध न होने के कारण स्वामित्व की गणना नहीं हो सकी।',
          failed: 'git इतिहास से स्वामित्व की गणना नहीं हो सकी।'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` बस फ़ैक्टर: ${busFactor}।`
      return `पिछले ${days} दिनों में ${commits} कमिट।` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} कमिट · ${lines} पंक्तियाँ बदलीं`
    },
    gitInsightBusFactor(count) {
      return `बस फ़ैक्टर ${count}`
    }
  },
  ur: {
    treeExpandFolder: 'فولڈر پھیلائیں',
    treeCollapseFolder: 'فولڈر سکیڑیں',
    historyHotspotsHint: 'وہ فائلیں جو اکثر بدلتی ہیں۔ مسائل عموماً یہیں نظر آتے ہیں۔',
    historyChurnHint: 'ہر فائل میں کتنی سطریں شامل کی گئیں اور ہٹائی گئیں۔',
    gitInsightTitle: 'ملکیت اور بس فیکٹر',
    gitInsightFolders: 'سب سے مصروف فولڈرز',
    gitInsightFiles: 'سب سے مصروف فائلیں',
    gitInsightTruncated: 'صرف حالیہ کمٹس پڑھے گئے، اس لیے مدت کے پرانے تبدیلیاں شمار نہیں کیے گئے۔',
    gitInsightUnavailable(reason) {
      return (
        {
          'not-a-git-repo': 'ملکیت کے لیے git ریپوزٹری درکار ہے۔ اس اسکین میں git کی تاریخ موجود نہیں۔',
          'shallow-clone': 'ملکیت کے لیے مکمل git تاریخ درکار ہے، لیکن یہ ایک سطحی کلون ہے۔',
          'git-unavailable': 'git دستیاب نہ ہونے کی وجہ سے ملکیت کا حساب نہیں لگایا جا سکا۔',
          failed: 'git کی تاریخ سے ملکیت کا حساب نہیں لگایا جا سکا۔'
        } satisfies Record<NonNullable<ReportGitInsight['reason']>, string>
      )[reason ?? 'failed']
    },
    gitInsightSummary(commits, days, busFactor) {
      const bus = busFactor === null ? '' : ` بس فیکٹر: ${busFactor}۔`
      return `پچھلے ${days} دنوں میں ${commits} کمٹس۔` + bus
    },
    gitInsightRowStats(commits, lines) {
      return `${commits} کمٹس · ${lines} سطریں تبدیل ہوئیں`
    },
    gitInsightBusFactor(count) {
      return `بس فیکٹر ${count}`
    }
  }
}
