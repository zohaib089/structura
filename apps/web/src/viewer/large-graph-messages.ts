import type { WebLocale } from '../services/locale'

interface Copy {
  capped: (shown: string, total: string) => string
  focused: string
  missing: string
}

const copy: Record<WebLocale, Copy> = {
  en: { capped: (s, t) => `Showing ${s} of ${t} links. Select a file to see its connections.`, focused: 'Focused on', missing: 'This file is not available on the map.' },
  ur: { capped: (s, t) => `${t} میں سے ${s} روابط دکھائے جا رہے ہیں۔ کسی فائل کے روابط دیکھنے کے لیے اسے منتخب کریں۔`, focused: 'منتخب فائل', missing: 'یہ فائل نقشے پر دستیاب نہیں ہے۔' },
  hi: { capped: (s, t) => `${t} में से ${s} लिंक दिखाए जा रहे हैं। किसी फ़ाइल के कनेक्शन देखने के लिए उसे चुनें।`, focused: 'चयनित फ़ाइल', missing: 'यह फ़ाइल मानचित्र पर उपलब्ध नहीं है।' },
  fr: { capped: (s, t) => `Affichage de ${s} liens sur ${t}. Sélectionnez un fichier pour voir ses connexions.`, focused: 'Fichier sélectionné', missing: "Ce fichier n'est pas disponible sur la carte." },
  es: { capped: (s, t) => `Mostrando ${s} de ${t} enlaces. Selecciona un archivo para ver sus conexiones.`, focused: 'Archivo seleccionado', missing: 'Este archivo no está disponible en el mapa.' },
  pt: { capped: (s, t) => `Mostrando ${s} de ${t} ligações. Selecione um arquivo para ver suas conexões.`, focused: 'Arquivo selecionado', missing: 'Este arquivo não está disponível no mapa.' },
  ja: { capped: (s, t) => `${t} 件中 ${s} 件のリンクを表示しています。ファイルを選択すると、その接続を確認できます。`, focused: '選択中のファイル', missing: 'このファイルはマップに表示されていません。' },
  nl: { capped: (s, t) => `${s} van ${t} koppelingen weergegeven. Selecteer een bestand om de verbindingen te zien.`, focused: 'Geselecteerd bestand', missing: 'Dit bestand is niet beschikbaar op de kaart.' },
  it: { capped: (s, t) => `Visualizzati ${s} collegamenti su ${t}. Seleziona un file per vedere le sue connessioni.`, focused: 'File selezionato', missing: 'Questo file non è disponibile nella mappa.' },
  'zh-Hans': { capped: (s, t) => `正在显示 ${t} 条连接中的 ${s} 条。选择文件可查看其连接。`, focused: '已选文件', missing: '此文件在地图上不可用。' }
}

export function largeGraphMessages(locale: WebLocale): Copy {
  return copy[locale] ?? copy.en
}
