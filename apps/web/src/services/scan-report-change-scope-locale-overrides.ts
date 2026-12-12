import type { WebLocale } from './locale'
import type { ScanReportMessages } from './scan-report-messages'

/** Strings for the optional changeScope panel in the scan report (report.json 1.2.0+). */
export type ScanReportChangeScopeMessages = Pick<
  ScanReportMessages,
  'changeScopeTitle' | 'changeScopeHint' | 'changeScopeSourceRange' | 'changeScopeSourceDiff' |
  'changeScopeStatChanged' | 'changeScopeStatInPlan' | 'changeScopeStatOutOfPlan' | 'changeScopeStatUntouched' |
  'changeScopeOutTitle' | 'changeScopeOutEmpty' | 'changeScopeStatus' | 'changeScopeWas' |
  'changeScopeDependents' | 'changeScopeDirectLabel' | 'changeScopeTransitiveLabel' | 'changeScopeMore' |
  'changeScopeNoDependents' | 'changeScopeNotInGraph' | 'changeScopeRadiusFrom' |
  'changeScopeInPlanTitle' | 'changeScopeUntouchedTitle' | 'changeScopeUntouchedHint' |
  'changeScopeShowList' | 'changeScopeHideList' | 'changeScopeNone'
>

export const scanReportChangeScopeEn: ScanReportChangeScopeMessages = {
  changeScopeTitle: 'Change scope',
  changeScopeHint(depth) {
    return `Compares what changed with the plan. For each file outside the plan, shows how many other files import it, up to ${depth} import hops away.`
  },
  changeScopeSourceRange(range) {
    return `Compared with git range ${range}`
  },
  changeScopeSourceDiff: 'Compared with a diff file',
  changeScopeStatChanged: 'Files changed',
  changeScopeStatInPlan: 'In the plan',
  changeScopeStatOutOfPlan: 'Outside the plan',
  changeScopeStatUntouched: 'Plan entries not touched',
  changeScopeOutTitle: 'Changed outside the plan',
  changeScopeOutEmpty: 'Everything that changed was in the plan.',
  changeScopeStatus(status) {
    return { added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed' }[status]
  },
  changeScopeWas(oldPath) {
    return `was ${oldPath}`
  },
  changeScopeDependents(direct, transitive) {
    return `${direct} direct, ${transitive} transitive dependents`
  },
  changeScopeDirectLabel: 'Direct dependents',
  changeScopeTransitiveLabel: 'Transitive dependents',
  changeScopeMore(count) {
    return `and ${count} more`
  },
  changeScopeNoDependents: 'No other files depend on it.',
  changeScopeNotInGraph: 'Not in the graph, so its dependents are unknown.',
  changeScopeRadiusFrom(from) {
    return {
      head: 'Counted in the scanned graph',
      base: 'Counted in the graph from before the change',
      'head+base': 'Counted in the scanned graph and the graph from before the change'
    }[from]
  },
  changeScopeInPlanTitle: 'Changed files in the plan',
  changeScopeUntouchedTitle: 'Plan entries not touched',
  changeScopeUntouchedHint: 'Nothing changed under these entries. For information only.',
  changeScopeShowList(title) {
    return `Show: ${title}`
  },
  changeScopeHideList(title) {
    return `Hide: ${title}`
  },
  changeScopeNone: 'None'
}

export const scanReportChangeScopeMessages: Record<Exclude<WebLocale, 'en'>, ScanReportChangeScopeMessages> = {
  pt: {
    changeScopeTitle: 'Âmbito da alteração',
    changeScopeHint(depth) {
      return `Compara o que mudou com o plano. Para cada ficheiro fora do plano, mostra quantos outros ficheiros o importam, até ${depth} saltos de importação.`
    },
    changeScopeSourceRange(range) {
      return `Comparado com o intervalo git ${range}`
    },
    changeScopeSourceDiff: 'Comparado com um ficheiro de diferenças',
    changeScopeStatChanged: 'Ficheiros alterados',
    changeScopeStatInPlan: 'Dentro do plano',
    changeScopeStatOutOfPlan: 'Fora do plano',
    changeScopeStatUntouched: 'Entradas do plano sem alterações',
    changeScopeOutTitle: 'Alterado fora do plano',
    changeScopeOutEmpty: 'Tudo o que mudou estava no plano.',
    changeScopeStatus(status) {
      return { added: 'Adicionado', modified: 'Modificado', deleted: 'Eliminado', renamed: 'Renomeado' }[status]
    },
    changeScopeWas(oldPath) {
      return `era ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} dependentes diretos, ${transitive} transitivos`
    },
    changeScopeDirectLabel: 'Dependentes diretos',
    changeScopeTransitiveLabel: 'Dependentes transitivos',
    changeScopeMore(count) {
      return `e mais ${count}`
    },
    changeScopeNoDependents: 'Nenhum outro ficheiro depende dele.',
    changeScopeNotInGraph: 'Não está no grafo, por isso os dependentes são desconhecidos.',
    changeScopeRadiusFrom(from) {
      return {
        head: 'Contado no grafo analisado',
        base: 'Contado no grafo de antes da alteração',
        'head+base': 'Contado no grafo analisado e no grafo de antes da alteração'
      }[from]
    },
    changeScopeInPlanTitle: 'Ficheiros alterados dentro do plano',
    changeScopeUntouchedTitle: 'Entradas do plano sem alterações',
    changeScopeUntouchedHint: 'Nada mudou nestas entradas. Apenas para informação.',
    changeScopeShowList(title) {
      return `Mostrar: ${title}`
    },
    changeScopeHideList(title) {
      return `Ocultar: ${title}`
    },
    changeScopeNone: 'Nenhum'
  },
  it: {
    changeScopeTitle: 'Ambito della modifica',
    changeScopeHint(depth) {
      return `Confronta ciò che è cambiato con il piano. Per ogni file fuori dal piano mostra quanti altri file lo importano, fino a ${depth} passaggi di importazione.`
    },
    changeScopeSourceRange(range) {
      return `Confrontato con l'intervallo git ${range}`
    },
    changeScopeSourceDiff: 'Confrontato con un file diff',
    changeScopeStatChanged: 'File modificati',
    changeScopeStatInPlan: 'Nel piano',
    changeScopeStatOutOfPlan: 'Fuori dal piano',
    changeScopeStatUntouched: 'Voci del piano non toccate',
    changeScopeOutTitle: 'Modificati fuori dal piano',
    changeScopeOutEmpty: 'Tutto ciò che è cambiato era nel piano.',
    changeScopeStatus(status) {
      return { added: 'Aggiunto', modified: 'Modificato', deleted: 'Eliminato', renamed: 'Rinominato' }[status]
    },
    changeScopeWas(oldPath) {
      return `era ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} dipendenti diretti, ${transitive} transitivi`
    },
    changeScopeDirectLabel: 'Dipendenti diretti',
    changeScopeTransitiveLabel: 'Dipendenti transitivi',
    changeScopeMore(count) {
      return `e altri ${count}`
    },
    changeScopeNoDependents: 'Nessun altro file dipende da questo.',
    changeScopeNotInGraph: 'Non è nel grafo, quindi i dipendenti non sono noti.',
    changeScopeRadiusFrom(from) {
      return {
        head: 'Conteggio nel grafo analizzato',
        base: 'Conteggio nel grafo precedente alla modifica',
        'head+base': 'Conteggio nel grafo analizzato e in quello precedente alla modifica'
      }[from]
    },
    changeScopeInPlanTitle: 'File modificati nel piano',
    changeScopeUntouchedTitle: 'Voci del piano non toccate',
    changeScopeUntouchedHint: 'Nulla è cambiato sotto queste voci. Solo a titolo informativo.',
    changeScopeShowList(title) {
      return `Mostra: ${title}`
    },
    changeScopeHideList(title) {
      return `Nascondi: ${title}`
    },
    changeScopeNone: 'Nessuno'
  },
  fr: {
    changeScopeTitle: 'Périmètre du changement',
    changeScopeHint(depth) {
      return `Compare ce qui a changé avec le plan. Pour chaque fichier hors plan, indique combien d'autres fichiers l'importent, jusqu'à ${depth} niveaux d'import.`
    },
    changeScopeSourceRange(range) {
      return `Comparé à la plage git ${range}`
    },
    changeScopeSourceDiff: 'Comparé à un fichier diff',
    changeScopeStatChanged: 'Fichiers modifiés',
    changeScopeStatInPlan: 'Dans le plan',
    changeScopeStatOutOfPlan: 'Hors du plan',
    changeScopeStatUntouched: 'Entrées du plan non touchées',
    changeScopeOutTitle: 'Modifiés hors du plan',
    changeScopeOutEmpty: 'Tout ce qui a changé était dans le plan.',
    changeScopeStatus(status) {
      return { added: 'Ajouté', modified: 'Modifié', deleted: 'Supprimé', renamed: 'Renommé' }[status]
    },
    changeScopeWas(oldPath) {
      return `était ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} dépendants directs, ${transitive} transitifs`
    },
    changeScopeDirectLabel: 'Dépendants directs',
    changeScopeTransitiveLabel: 'Dépendants transitifs',
    changeScopeMore(count) {
      return `et ${count} de plus`
    },
    changeScopeNoDependents: "Aucun autre fichier n'en dépend.",
    changeScopeNotInGraph: 'Absent du graphe, ses dépendants sont donc inconnus.',
    changeScopeRadiusFrom(from) {
      return {
        head: 'Compté dans le graphe analysé',
        base: "Compté dans le graphe d'avant le changement",
        'head+base': "Compté dans le graphe analysé et dans celui d'avant le changement"
      }[from]
    },
    changeScopeInPlanTitle: 'Fichiers modifiés dans le plan',
    changeScopeUntouchedTitle: 'Entrées du plan non touchées',
    changeScopeUntouchedHint: "Rien n'a changé sous ces entrées. À titre indicatif.",
    changeScopeShowList(title) {
      return `Afficher : ${title}`
    },
    changeScopeHideList(title) {
      return `Masquer : ${title}`
    },
    changeScopeNone: 'Aucun'
  },
  nl: {
    changeScopeTitle: 'Reikwijdte van de wijziging',
    changeScopeHint(depth) {
      return `Vergelijkt wat er is veranderd met het plan. Voor elk bestand buiten het plan zie je hoeveel andere bestanden het importeren, tot ${depth} importstappen ver.`
    },
    changeScopeSourceRange(range) {
      return `Vergeleken met git-bereik ${range}`
    },
    changeScopeSourceDiff: 'Vergeleken met een diff-bestand',
    changeScopeStatChanged: 'Gewijzigde bestanden',
    changeScopeStatInPlan: 'In het plan',
    changeScopeStatOutOfPlan: 'Buiten het plan',
    changeScopeStatUntouched: 'Planonderdelen zonder wijziging',
    changeScopeOutTitle: 'Buiten het plan gewijzigd',
    changeScopeOutEmpty: 'Alles wat is veranderd stond in het plan.',
    changeScopeStatus(status) {
      return { added: 'Toegevoegd', modified: 'Gewijzigd', deleted: 'Verwijderd', renamed: 'Hernoemd' }[status]
    },
    changeScopeWas(oldPath) {
      return `eerder ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} directe, ${transitive} transitieve afhankelijke bestanden`
    },
    changeScopeDirectLabel: 'Directe afhankelijke bestanden',
    changeScopeTransitiveLabel: 'Transitieve afhankelijke bestanden',
    changeScopeMore(count) {
      return `en nog ${count}`
    },
    changeScopeNoDependents: 'Geen ander bestand is ervan afhankelijk.',
    changeScopeNotInGraph: 'Niet in de graaf, dus de afhankelijke bestanden zijn onbekend.',
    changeScopeRadiusFrom(from) {
      return {
        head: 'Geteld in de gescande graaf',
        base: 'Geteld in de graaf van vóór de wijziging',
        'head+base': 'Geteld in de gescande graaf en de graaf van vóór de wijziging'
      }[from]
    },
    changeScopeInPlanTitle: 'Gewijzigde bestanden in het plan',
    changeScopeUntouchedTitle: 'Planonderdelen zonder wijziging',
    changeScopeUntouchedHint: 'Onder deze onderdelen is niets veranderd. Alleen ter informatie.',
    changeScopeShowList(title) {
      return `Tonen: ${title}`
    },
    changeScopeHideList(title) {
      return `Verbergen: ${title}`
    },
    changeScopeNone: 'Geen'
  },
  es: {
    changeScopeTitle: 'Alcance del cambio',
    changeScopeHint(depth) {
      return `Compara lo que cambió con el plan. Para cada archivo fuera del plan, muestra cuántos otros archivos lo importan, hasta ${depth} saltos de importación.`
    },
    changeScopeSourceRange(range) {
      return `Comparado con el rango de git ${range}`
    },
    changeScopeSourceDiff: 'Comparado con un archivo diff',
    changeScopeStatChanged: 'Archivos modificados',
    changeScopeStatInPlan: 'En el plan',
    changeScopeStatOutOfPlan: 'Fuera del plan',
    changeScopeStatUntouched: 'Entradas del plan sin tocar',
    changeScopeOutTitle: 'Cambiados fuera del plan',
    changeScopeOutEmpty: 'Todo lo que cambió estaba en el plan.',
    changeScopeStatus(status) {
      return { added: 'Añadido', modified: 'Modificado', deleted: 'Eliminado', renamed: 'Renombrado' }[status]
    },
    changeScopeWas(oldPath) {
      return `era ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} dependientes directos, ${transitive} transitivos`
    },
    changeScopeDirectLabel: 'Dependientes directos',
    changeScopeTransitiveLabel: 'Dependientes transitivos',
    changeScopeMore(count) {
      return `y ${count} más`
    },
    changeScopeNoDependents: 'Ningún otro archivo depende de él.',
    changeScopeNotInGraph: 'No está en el grafo, así que se desconocen sus dependientes.',
    changeScopeRadiusFrom(from) {
      return {
        head: 'Contado en el grafo analizado',
        base: 'Contado en el grafo anterior al cambio',
        'head+base': 'Contado en el grafo analizado y en el anterior al cambio'
      }[from]
    },
    changeScopeInPlanTitle: 'Archivos modificados dentro del plan',
    changeScopeUntouchedTitle: 'Entradas del plan sin tocar',
    changeScopeUntouchedHint: 'No cambió nada bajo estas entradas. Solo informativo.',
    changeScopeShowList(title) {
      return `Mostrar: ${title}`
    },
    changeScopeHideList(title) {
      return `Ocultar: ${title}`
    },
    changeScopeNone: 'Ninguno'
  },
  ja: {
    changeScopeTitle: '変更の範囲',
    changeScopeHint(depth) {
      return `変更内容を計画と比較します。計画外の各ファイルについて、それをインポートしている他のファイルの数を、インポートの連鎖${depth}段まで表示します。`
    },
    changeScopeSourceRange(range) {
      return `gitの範囲 ${range} と比較`
    },
    changeScopeSourceDiff: '差分ファイルと比較',
    changeScopeStatChanged: '変更されたファイル',
    changeScopeStatInPlan: '計画内',
    changeScopeStatOutOfPlan: '計画外',
    changeScopeStatUntouched: '未変更の計画項目',
    changeScopeOutTitle: '計画外で変更',
    changeScopeOutEmpty: '変更はすべて計画内でした。',
    changeScopeStatus(status) {
      return { added: '追加', modified: '変更', deleted: '削除', renamed: '名前変更' }[status]
    },
    changeScopeWas(oldPath) {
      return `元: ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `直接の依存元 ${direct}件、間接の依存元 ${transitive}件`
    },
    changeScopeDirectLabel: '直接の依存元',
    changeScopeTransitiveLabel: '間接の依存元',
    changeScopeMore(count) {
      return `ほか${count}件`
    },
    changeScopeNoDependents: 'このファイルに依存する他のファイルはありません。',
    changeScopeNotInGraph: 'グラフにないため、依存元は不明です。',
    changeScopeRadiusFrom(from) {
      return {
        head: 'スキャンしたグラフで集計',
        base: '変更前のグラフで集計',
        'head+base': 'スキャンしたグラフと変更前のグラフで集計'
      }[from]
    },
    changeScopeInPlanTitle: '計画内で変更されたファイル',
    changeScopeUntouchedTitle: '未変更の計画項目',
    changeScopeUntouchedHint: 'これらの項目の配下に変更はありません。参考情報です。',
    changeScopeShowList(title) {
      return `表示: ${title}`
    },
    changeScopeHideList(title) {
      return `非表示: ${title}`
    },
    changeScopeNone: 'なし'
  },
  'zh-Hans': {
    changeScopeTitle: '变更范围',
    changeScopeHint(depth) {
      return `将实际改动与计划对比。对计划之外的每个文件，显示有多少其他文件导入了它，最多追溯 ${depth} 层导入。`
    },
    changeScopeSourceRange(range) {
      return `已与 git 范围 ${range} 对比`
    },
    changeScopeSourceDiff: '已与差异文件对比',
    changeScopeStatChanged: '已更改的文件',
    changeScopeStatInPlan: '计划内',
    changeScopeStatOutOfPlan: '计划外',
    changeScopeStatUntouched: '未触及的计划条目',
    changeScopeOutTitle: '计划外的更改',
    changeScopeOutEmpty: '所有改动都在计划之内。',
    changeScopeStatus(status) {
      return { added: '新增', modified: '修改', deleted: '删除', renamed: '重命名' }[status]
    },
    changeScopeWas(oldPath) {
      return `原为 ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} 个直接依赖方，${transitive} 个间接依赖方`
    },
    changeScopeDirectLabel: '直接依赖方',
    changeScopeTransitiveLabel: '间接依赖方',
    changeScopeMore(count) {
      return `另有 ${count} 个`
    },
    changeScopeNoDependents: '没有其他文件依赖它。',
    changeScopeNotInGraph: '不在依赖图中，因此依赖方未知。',
    changeScopeRadiusFrom(from) {
      return {
        head: '按扫描所得的图统计',
        base: '按改动前的图统计',
        'head+base': '按扫描所得的图和改动前的图统计'
      }[from]
    },
    changeScopeInPlanTitle: '计划内已更改的文件',
    changeScopeUntouchedTitle: '未触及的计划条目',
    changeScopeUntouchedHint: '这些条目下没有任何改动。仅供参考。',
    changeScopeShowList(title) {
      return `展开：${title}`
    },
    changeScopeHideList(title) {
      return `收起：${title}`
    },
    changeScopeNone: '无'
  },
  hi: {
    changeScopeTitle: 'बदलाव का दायरा',
    changeScopeHint(depth) {
      return `जो बदला उसकी योजना से तुलना करता है। योजना से बाहर की हर फ़ाइल के लिए दिखाता है कि कितनी अन्य फ़ाइलें उसे इम्पोर्ट करती हैं, अधिकतम ${depth} इम्पोर्ट चरण तक।`
    },
    changeScopeSourceRange(range) {
      return `git रेंज ${range} से तुलना की गई`
    },
    changeScopeSourceDiff: 'डिफ़ फ़ाइल से तुलना की गई',
    changeScopeStatChanged: 'बदली गई फ़ाइलें',
    changeScopeStatInPlan: 'योजना के भीतर',
    changeScopeStatOutOfPlan: 'योजना से बाहर',
    changeScopeStatUntouched: 'अछूती योजना प्रविष्टियाँ',
    changeScopeOutTitle: 'योजना से बाहर बदला गया',
    changeScopeOutEmpty: 'जो कुछ बदला वह सब योजना में था।',
    changeScopeStatus(status) {
      return { added: 'जोड़ी गई', modified: 'बदली गई', deleted: 'हटाई गई', renamed: 'नाम बदला गया' }[status]
    },
    changeScopeWas(oldPath) {
      return `पहले: ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} प्रत्यक्ष, ${transitive} परोक्ष निर्भर फ़ाइलें`
    },
    changeScopeDirectLabel: 'प्रत्यक्ष निर्भर फ़ाइलें',
    changeScopeTransitiveLabel: 'परोक्ष निर्भर फ़ाइलें',
    changeScopeMore(count) {
      return `और ${count}`
    },
    changeScopeNoDependents: 'कोई अन्य फ़ाइल इस पर निर्भर नहीं है।',
    changeScopeNotInGraph: 'ग्राफ़ में नहीं है, इसलिए निर्भर फ़ाइलें अज्ञात हैं।',
    changeScopeRadiusFrom(from) {
      return {
        head: 'स्कैन किए गए ग्राफ़ में गिना गया',
        base: 'बदलाव से पहले के ग्राफ़ में गिना गया',
        'head+base': 'स्कैन किए गए ग्राफ़ और बदलाव से पहले के ग्राफ़, दोनों में गिना गया'
      }[from]
    },
    changeScopeInPlanTitle: 'योजना के भीतर बदली गई फ़ाइलें',
    changeScopeUntouchedTitle: 'अछूती योजना प्रविष्टियाँ',
    changeScopeUntouchedHint: 'इन प्रविष्टियों के अंतर्गत कुछ नहीं बदला। केवल जानकारी के लिए।',
    changeScopeShowList(title) {
      return `दिखाएँ: ${title}`
    },
    changeScopeHideList(title) {
      return `छिपाएँ: ${title}`
    },
    changeScopeNone: 'कोई नहीं'
  },
  ur: {
    changeScopeTitle: 'تبدیلی کا دائرہ',
    changeScopeHint(depth) {
      return `جو بدلا اس کا منصوبے سے موازنہ کرتا ہے۔ منصوبے سے باہر ہر فائل کے لیے دکھاتا ہے کہ کتنی دوسری فائلیں اسے امپورٹ کرتی ہیں، زیادہ سے زیادہ ${depth} امپورٹ مراحل تک۔`
    },
    changeScopeSourceRange(range) {
      return `git رینج ${range} سے موازنہ کیا گیا`
    },
    changeScopeSourceDiff: 'ڈف فائل سے موازنہ کیا گیا',
    changeScopeStatChanged: 'تبدیل شدہ فائلیں',
    changeScopeStatInPlan: 'منصوبے کے اندر',
    changeScopeStatOutOfPlan: 'منصوبے سے باہر',
    changeScopeStatUntouched: 'غیر چھوئی گئی منصوبہ اندراجات',
    changeScopeOutTitle: 'منصوبے سے باہر تبدیل ہوئیں',
    changeScopeOutEmpty: 'جو کچھ بدلا وہ سب منصوبے میں شامل تھا۔',
    changeScopeStatus(status) {
      return { added: 'شامل کی گئی', modified: 'تبدیل شدہ', deleted: 'حذف شدہ', renamed: 'نام تبدیل شدہ' }[status]
    },
    changeScopeWas(oldPath) {
      return `پہلے: ${oldPath}`
    },
    changeScopeDependents(direct, transitive) {
      return `${direct} براہِ راست، ${transitive} بالواسطہ انحصار کرنے والی فائلیں`
    },
    changeScopeDirectLabel: 'براہِ راست انحصار کرنے والی فائلیں',
    changeScopeTransitiveLabel: 'بالواسطہ انحصار کرنے والی فائلیں',
    changeScopeMore(count) {
      return `اور ${count} مزید`
    },
    changeScopeNoDependents: 'کوئی اور فائل اس پر انحصار نہیں کرتی۔',
    changeScopeNotInGraph: 'گراف میں موجود نہیں، اس لیے اس پر انحصار کرنے والی فائلیں معلوم نہیں۔',
    changeScopeRadiusFrom(from) {
      return {
        head: 'اسکین کیے گئے گراف میں شمار کیا گیا',
        base: 'تبدیلی سے پہلے کے گراف میں شمار کیا گیا',
        'head+base': 'اسکین کیے گئے گراف اور تبدیلی سے پہلے کے گراف، دونوں میں شمار کیا گیا'
      }[from]
    },
    changeScopeInPlanTitle: 'منصوبے کے اندر تبدیل شدہ فائلیں',
    changeScopeUntouchedTitle: 'غیر چھوئی گئی منصوبہ اندراجات',
    changeScopeUntouchedHint: 'ان اندراجات کے تحت کچھ نہیں بدلا۔ صرف معلومات کے لیے۔',
    changeScopeShowList(title) {
      return `دکھائیں: ${title}`
    },
    changeScopeHideList(title) {
      return `چھپائیں: ${title}`
    },
    changeScopeNone: 'کوئی نہیں'
  }
}
