import type { WebLocale } from './locale'

/** Strings for the deterministic "Suggested fix" disclosures on scan report findings. */
export interface ScanReportFixSuggestionMessages {
  fixSuggestionToggle: string
  fixSuggestionKindDrift: string
  fixSuggestionKindCycle: string
  fixSuggestionKindUnusedExport: string
  fixSuggestionKindUnusedFile: string
  fixSuggestionSteps: string
  fixSuggestionFiles: string
  fixSuggestionSnippet: string
  fixSuggestionCopySnippet: string
  fixSuggestionCopySteps: string
  fixSuggestionCopied: string
  fixSuggestionCopiedBody: string
  fixSuggestionCopyFailed: string
  fixSuggestionCopyFailedBody: string
  fixSuggestionOfflineNote: string
}

export const scanReportFixSuggestionEn: ScanReportFixSuggestionMessages = {
  fixSuggestionToggle: 'Suggested fix',
  fixSuggestionKindDrift: 'Architecture drift',
  fixSuggestionKindCycle: 'Import cycle',
  fixSuggestionKindUnusedExport: 'Unused export',
  fixSuggestionKindUnusedFile: 'Unused file',
  fixSuggestionSteps: 'Steps',
  fixSuggestionFiles: 'Affected files',
  fixSuggestionSnippet: 'Config snippet',
  fixSuggestionCopySnippet: 'Copy snippet',
  fixSuggestionCopySteps: 'Copy steps',
  fixSuggestionCopied: 'Copied suggested fix',
  fixSuggestionCopiedBody: 'The suggested fix is on your clipboard.',
  fixSuggestionCopyFailed: "Couldn't copy the suggested fix",
  fixSuggestionCopyFailedBody: 'Your browser blocked clipboard access. Select the text and copy it by hand.',
  fixSuggestionOfflineNote: 'Generated offline from this scan by fixed rules. Review before applying.'
}

export const scanReportFixSuggestionMessages: Record<Exclude<WebLocale, 'en'>, ScanReportFixSuggestionMessages> = {
  pt: {
    fixSuggestionToggle: 'Correção sugerida',
    fixSuggestionKindDrift: 'Desvio da arquitetura',
    fixSuggestionKindCycle: 'Ciclo de importações',
    fixSuggestionKindUnusedExport: 'Exportação não utilizada',
    fixSuggestionKindUnusedFile: 'Ficheiro não utilizado',
    fixSuggestionSteps: 'Passos',
    fixSuggestionFiles: 'Ficheiros afetados',
    fixSuggestionSnippet: 'Excerto de configuração',
    fixSuggestionCopySnippet: 'Copiar excerto',
    fixSuggestionCopySteps: 'Copiar passos',
    fixSuggestionCopied: 'Correção sugerida copiada',
    fixSuggestionCopiedBody: 'A correção sugerida está na área de transferência.',
    fixSuggestionCopyFailed: 'Não foi possível copiar a correção sugerida',
    fixSuggestionCopyFailedBody: 'O navegador bloqueou o acesso à área de transferência. Selecione o texto e copie-o manualmente.',
    fixSuggestionOfflineNote: 'Gerada offline a partir desta análise por regras fixas. Reveja antes de aplicar.'
  },
  it: {
    fixSuggestionToggle: 'Correzione suggerita',
    fixSuggestionKindDrift: 'Deriva dell’architettura',
    fixSuggestionKindCycle: 'Ciclo di importazioni',
    fixSuggestionKindUnusedExport: 'Export inutilizzato',
    fixSuggestionKindUnusedFile: 'File inutilizzato',
    fixSuggestionSteps: 'Passaggi',
    fixSuggestionFiles: 'File interessati',
    fixSuggestionSnippet: 'Frammento di configurazione',
    fixSuggestionCopySnippet: 'Copia frammento',
    fixSuggestionCopySteps: 'Copia passaggi',
    fixSuggestionCopied: 'Correzione suggerita copiata',
    fixSuggestionCopiedBody: 'La correzione suggerita è negli appunti.',
    fixSuggestionCopyFailed: 'Impossibile copiare la correzione suggerita',
    fixSuggestionCopyFailedBody: 'Il browser ha bloccato l’accesso agli appunti. Seleziona il testo e copialo manualmente.',
    fixSuggestionOfflineNote: 'Generata offline da questa scansione con regole fisse. Controlla prima di applicarla.'
  },
  fr: {
    fixSuggestionToggle: 'Correctif suggéré',
    fixSuggestionKindDrift: 'Écart d’architecture',
    fixSuggestionKindCycle: 'Cycle d’imports',
    fixSuggestionKindUnusedExport: 'Export inutilisé',
    fixSuggestionKindUnusedFile: 'Fichier inutilisé',
    fixSuggestionSteps: 'Étapes',
    fixSuggestionFiles: 'Fichiers concernés',
    fixSuggestionSnippet: 'Extrait de configuration',
    fixSuggestionCopySnippet: 'Copier l’extrait',
    fixSuggestionCopySteps: 'Copier les étapes',
    fixSuggestionCopied: 'Correctif suggéré copié',
    fixSuggestionCopiedBody: 'Le correctif suggéré est dans votre presse-papiers.',
    fixSuggestionCopyFailed: 'Impossible de copier le correctif suggéré',
    fixSuggestionCopyFailedBody: 'Votre navigateur a bloqué l’accès au presse-papiers. Sélectionnez le texte et copiez-le manuellement.',
    fixSuggestionOfflineNote: 'Généré hors ligne à partir de cette analyse par des règles fixes. Vérifiez avant d’appliquer.'
  },
  nl: {
    fixSuggestionToggle: 'Voorgestelde oplossing',
    fixSuggestionKindDrift: 'Architectuurafwijking',
    fixSuggestionKindCycle: 'Importcyclus',
    fixSuggestionKindUnusedExport: 'Ongebruikte export',
    fixSuggestionKindUnusedFile: 'Ongebruikt bestand',
    fixSuggestionSteps: 'Stappen',
    fixSuggestionFiles: 'Betrokken bestanden',
    fixSuggestionSnippet: 'Configuratiefragment',
    fixSuggestionCopySnippet: 'Fragment kopiëren',
    fixSuggestionCopySteps: 'Stappen kopiëren',
    fixSuggestionCopied: 'Voorgestelde oplossing gekopieerd',
    fixSuggestionCopiedBody: 'De voorgestelde oplossing staat op je klembord.',
    fixSuggestionCopyFailed: 'Kan de voorgestelde oplossing niet kopiëren',
    fixSuggestionCopyFailedBody: 'Je browser blokkeerde toegang tot het klembord. Selecteer de tekst en kopieer deze handmatig.',
    fixSuggestionOfflineNote: 'Offline gegenereerd uit deze scan met vaste regels. Controleer voordat je dit toepast.'
  },
  es: {
    fixSuggestionToggle: 'Corrección sugerida',
    fixSuggestionKindDrift: 'Desviación de arquitectura',
    fixSuggestionKindCycle: 'Ciclo de importaciones',
    fixSuggestionKindUnusedExport: 'Exportación sin usar',
    fixSuggestionKindUnusedFile: 'Archivo sin usar',
    fixSuggestionSteps: 'Pasos',
    fixSuggestionFiles: 'Archivos afectados',
    fixSuggestionSnippet: 'Fragmento de configuración',
    fixSuggestionCopySnippet: 'Copiar fragmento',
    fixSuggestionCopySteps: 'Copiar pasos',
    fixSuggestionCopied: 'Corrección sugerida copiada',
    fixSuggestionCopiedBody: 'La corrección sugerida está en el portapapeles.',
    fixSuggestionCopyFailed: 'No se pudo copiar la corrección sugerida',
    fixSuggestionCopyFailedBody: 'El navegador bloqueó el acceso al portapapeles. Selecciona el texto y cópialo manualmente.',
    fixSuggestionOfflineNote: 'Generada sin conexión a partir de este análisis con reglas fijas. Revísala antes de aplicarla.'
  },
  ja: {
    fixSuggestionToggle: '修正案',
    fixSuggestionKindDrift: 'アーキテクチャの逸脱',
    fixSuggestionKindCycle: 'インポートの循環',
    fixSuggestionKindUnusedExport: '未使用のエクスポート',
    fixSuggestionKindUnusedFile: '未使用のファイル',
    fixSuggestionSteps: '手順',
    fixSuggestionFiles: '対象ファイル',
    fixSuggestionSnippet: '設定スニペット',
    fixSuggestionCopySnippet: 'スニペットをコピー',
    fixSuggestionCopySteps: '手順をコピー',
    fixSuggestionCopied: '修正案をコピーしました',
    fixSuggestionCopiedBody: '修正案をクリップボードにコピーしました。',
    fixSuggestionCopyFailed: '修正案をコピーできませんでした',
    fixSuggestionCopyFailedBody: 'ブラウザーがクリップボードへのアクセスをブロックしました。テキストを選択して手動でコピーしてください。',
    fixSuggestionOfflineNote: 'このスキャンから固定ルールでオフライン生成されました。適用する前に内容を確認してください。'
  },
  'zh-Hans': {
    fixSuggestionToggle: '建议修复',
    fixSuggestionKindDrift: '架构偏离',
    fixSuggestionKindCycle: '导入循环',
    fixSuggestionKindUnusedExport: '未使用的导出',
    fixSuggestionKindUnusedFile: '未使用的文件',
    fixSuggestionSteps: '步骤',
    fixSuggestionFiles: '受影响的文件',
    fixSuggestionSnippet: '配置片段',
    fixSuggestionCopySnippet: '复制片段',
    fixSuggestionCopySteps: '复制步骤',
    fixSuggestionCopied: '已复制建议修复',
    fixSuggestionCopiedBody: '建议修复已复制到剪贴板。',
    fixSuggestionCopyFailed: '无法复制建议修复',
    fixSuggestionCopyFailedBody: '浏览器阻止了剪贴板访问。请选中文本并手动复制。',
    fixSuggestionOfflineNote: '由固定规则根据本次扫描离线生成。应用前请先检查。'
  },
  hi: {
    fixSuggestionToggle: 'सुझाया गया समाधान',
    fixSuggestionKindDrift: 'आर्किटेक्चर विचलन',
    fixSuggestionKindCycle: 'इम्पोर्ट चक्र',
    fixSuggestionKindUnusedExport: 'अप्रयुक्त एक्सपोर्ट',
    fixSuggestionKindUnusedFile: 'अप्रयुक्त फ़ाइल',
    fixSuggestionSteps: 'चरण',
    fixSuggestionFiles: 'प्रभावित फ़ाइलें',
    fixSuggestionSnippet: 'कॉन्फ़िग स्निपेट',
    fixSuggestionCopySnippet: 'स्निपेट कॉपी करें',
    fixSuggestionCopySteps: 'चरण कॉपी करें',
    fixSuggestionCopied: 'सुझाया गया समाधान कॉपी हो गया',
    fixSuggestionCopiedBody: 'सुझाया गया समाधान आपके क्लिपबोर्ड पर है।',
    fixSuggestionCopyFailed: 'सुझाया गया समाधान कॉपी नहीं हो सका',
    fixSuggestionCopyFailedBody: 'आपके ब्राउज़र ने क्लिपबोर्ड एक्सेस रोक दिया। टेक्स्ट चुनें और उसे मैन्युअल रूप से कॉपी करें।',
    fixSuggestionOfflineNote: 'इस स्कैन से निश्चित नियमों द्वारा ऑफ़लाइन बनाया गया। लागू करने से पहले जाँच लें।'
  },
  ur: {
    fixSuggestionToggle: 'تجویز کردہ حل',
    fixSuggestionKindDrift: 'آرکیٹیکچر سے انحراف',
    fixSuggestionKindCycle: 'امپورٹ کا چکر',
    fixSuggestionKindUnusedExport: 'غیر استعمال شدہ ایکسپورٹ',
    fixSuggestionKindUnusedFile: 'غیر استعمال شدہ فائل',
    fixSuggestionSteps: 'مراحل',
    fixSuggestionFiles: 'متاثرہ فائلیں',
    fixSuggestionSnippet: 'کنفیگ کا حصہ',
    fixSuggestionCopySnippet: 'حصہ کاپی کریں',
    fixSuggestionCopySteps: 'مراحل کاپی کریں',
    fixSuggestionCopied: 'تجویز کردہ حل کاپی ہو گیا',
    fixSuggestionCopiedBody: 'تجویز کردہ حل آپ کے کلپ بورڈ پر ہے۔',
    fixSuggestionCopyFailed: 'تجویز کردہ حل کاپی نہیں ہو سکا',
    fixSuggestionCopyFailedBody: 'آپ کے براؤزر نے کلپ بورڈ تک رسائی روک دی۔ متن منتخب کریں اور خود کاپی کریں۔',
    fixSuggestionOfflineNote: 'اس اسکین سے مقررہ اصولوں کے ذریعے آف لائن بنایا گیا۔ لاگو کرنے سے پہلے جائزہ لیں۔'
  }
}
