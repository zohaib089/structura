import type { WebLocale } from './locale'

/** Copy for saving, clearing and status of workspace architecture rules on the dashboard Rules page. */
export interface RulesPersistenceMessages {
  savedBadge: string
  lastUpdated: string
  unsavedChanges: string
  notSaved: string
  savedPreviewNote: string
  customPreviewNote: string
  saveToWorkspace: string
  saving: string
  clearSavedRules: string
  clearing: string
  confirmClearTitle: string
  confirmClearBody: string
  confirmClear: string
  cancel: string
  savedToast: string
  clearedToast: string
  invalidYamlTitle: string
  invalidYamlBody: string
  tooLargeBody: string
  forbiddenBody: string
  saveFailedBody: string
  clearFailedBody: string
  loadFailedBody: string
  readOnlyNotice: string
}

const en: RulesPersistenceMessages = {
  savedBadge: 'Saved to workspace',
  lastUpdated: 'Last updated {time}',
  unsavedChanges: 'Unsaved changes',
  notSaved: 'Not saved to workspace yet',
  savedPreviewNote: 'Showing the rules saved for this workspace. Edit a rule or pick a preset to start a new draft.',
  customPreviewNote: 'Showing the saved workspace rules exactly as stored. They use a structure the builder cannot edit, so changing a rule or picking a preset replaces them with a new draft.',
  saveToWorkspace: 'Save to workspace',
  saving: 'Saving…',
  clearSavedRules: 'Clear saved rules',
  clearing: 'Clearing…',
  confirmClearTitle: 'Clear the saved workspace rules?',
  confirmClearBody: 'Scans in this workspace will stop using these saved rules. You can save new rules at any time.',
  confirmClear: 'Yes, clear rules',
  cancel: 'Cancel',
  savedToast: 'Rules saved to workspace',
  clearedToast: 'Saved workspace rules cleared',
  invalidYamlTitle: 'These rules could not be saved',
  invalidYamlBody: 'The server rejected the rules as invalid. Adjust the layers or rules and try again.',
  tooLargeBody: 'These rules are too large to save. Remove some rules and try again.',
  forbiddenBody: 'Only workspace owners and admins can save rules for this workspace.',
  saveFailedBody: 'The rules could not be saved. Check your connection and try again.',
  clearFailedBody: 'The saved rules could not be cleared. Check your connection and try again.',
  loadFailedBody: 'Saved workspace rules could not be loaded. You can still edit and download rules.',
  readOnlyNotice: 'Only workspace owners and admins can save rules for this workspace.'
}

const pt: RulesPersistenceMessages = {
  savedBadge: 'Guardado no espaço de trabalho',
  lastUpdated: 'Última atualização: {time}',
  unsavedChanges: 'Alterações por guardar',
  notSaved: 'Ainda não guardado no espaço de trabalho',
  savedPreviewNote: 'A mostrar as regras guardadas deste espaço de trabalho. Edite uma regra ou escolha um modelo para começar um novo rascunho.',
  customPreviewNote: 'A mostrar as regras guardadas exatamente como estão armazenadas. Usam uma estrutura que o construtor não consegue editar, por isso alterar uma regra ou escolher um modelo substitui-as por um novo rascunho.',
  saveToWorkspace: 'Guardar no espaço de trabalho',
  saving: 'A guardar…',
  clearSavedRules: 'Limpar regras guardadas',
  clearing: 'A limpar…',
  confirmClearTitle: 'Limpar as regras guardadas do espaço de trabalho?',
  confirmClearBody: 'As análises deste espaço de trabalho deixarão de usar estas regras guardadas. Pode guardar novas regras a qualquer momento.',
  confirmClear: 'Sim, limpar regras',
  cancel: 'Cancelar',
  savedToast: 'Regras guardadas no espaço de trabalho',
  clearedToast: 'Regras guardadas do espaço de trabalho limpas',
  invalidYamlTitle: 'Não foi possível guardar estas regras',
  invalidYamlBody: 'O servidor rejeitou as regras por serem inválidas. Ajuste as camadas ou as regras e tente novamente.',
  tooLargeBody: 'Estas regras são demasiado grandes para guardar. Remova algumas regras e tente novamente.',
  forbiddenBody: 'Apenas proprietários e administradores do espaço de trabalho podem guardar regras.',
  saveFailedBody: 'Não foi possível guardar as regras. Verifique a ligação e tente novamente.',
  clearFailedBody: 'Não foi possível limpar as regras guardadas. Verifique a ligação e tente novamente.',
  loadFailedBody: 'Não foi possível carregar as regras guardadas. Ainda pode editar e descarregar regras.',
  readOnlyNotice: 'Apenas proprietários e administradores do espaço de trabalho podem guardar regras.'
}

const it: RulesPersistenceMessages = {
  savedBadge: 'Salvato nell’area di lavoro',
  lastUpdated: 'Ultimo aggiornamento: {time}',
  unsavedChanges: 'Modifiche non salvate',
  notSaved: 'Non ancora salvato nell’area di lavoro',
  savedPreviewNote: 'Sono mostrate le regole salvate per questa area di lavoro. Modifica una regola o scegli un modello per iniziare una nuova bozza.',
  customPreviewNote: 'Sono mostrate le regole salvate esattamente come sono archiviate. Usano una struttura che il builder non può modificare, quindi cambiare una regola o scegliere un modello le sostituisce con una nuova bozza.',
  saveToWorkspace: 'Salva nell’area di lavoro',
  saving: 'Salvataggio…',
  clearSavedRules: 'Cancella regole salvate',
  clearing: 'Cancellazione…',
  confirmClearTitle: 'Cancellare le regole salvate dell’area di lavoro?',
  confirmClearBody: 'Le scansioni di questa area di lavoro non useranno più queste regole salvate. Puoi salvare nuove regole in qualsiasi momento.',
  confirmClear: 'Sì, cancella le regole',
  cancel: 'Annulla',
  savedToast: 'Regole salvate nell’area di lavoro',
  clearedToast: 'Regole salvate dell’area di lavoro cancellate',
  invalidYamlTitle: 'Impossibile salvare queste regole',
  invalidYamlBody: 'Il server ha rifiutato le regole perché non valide. Modifica i layer o le regole e riprova.',
  tooLargeBody: 'Queste regole sono troppo grandi per essere salvate. Rimuovi alcune regole e riprova.',
  forbiddenBody: 'Solo i proprietari e gli amministratori dell’area di lavoro possono salvare le regole.',
  saveFailedBody: 'Impossibile salvare le regole. Controlla la connessione e riprova.',
  clearFailedBody: 'Impossibile cancellare le regole salvate. Controlla la connessione e riprova.',
  loadFailedBody: 'Impossibile caricare le regole salvate. Puoi comunque modificare e scaricare le regole.',
  readOnlyNotice: 'Solo i proprietari e gli amministratori dell’area di lavoro possono salvare le regole.'
}

const fr: RulesPersistenceMessages = {
  savedBadge: 'Enregistré dans l’espace de travail',
  lastUpdated: 'Dernière mise à jour : {time}',
  unsavedChanges: 'Modifications non enregistrées',
  notSaved: 'Pas encore enregistré dans l’espace de travail',
  savedPreviewNote: 'Affichage des règles enregistrées pour cet espace de travail. Modifiez une règle ou choisissez un modèle pour commencer un nouveau brouillon.',
  customPreviewNote: 'Affichage des règles enregistrées exactement telles qu’elles sont stockées. Leur structure ne peut pas être modifiée dans le générateur : modifier une règle ou choisir un modèle les remplace par un nouveau brouillon.',
  saveToWorkspace: 'Enregistrer dans l’espace de travail',
  saving: 'Enregistrement…',
  clearSavedRules: 'Effacer les règles enregistrées',
  clearing: 'Effacement…',
  confirmClearTitle: 'Effacer les règles enregistrées de l’espace de travail ?',
  confirmClearBody: 'Les analyses de cet espace de travail n’utiliseront plus ces règles enregistrées. Vous pouvez enregistrer de nouvelles règles à tout moment.',
  confirmClear: 'Oui, effacer les règles',
  cancel: 'Annuler',
  savedToast: 'Règles enregistrées dans l’espace de travail',
  clearedToast: 'Règles enregistrées de l’espace de travail effacées',
  invalidYamlTitle: 'Impossible d’enregistrer ces règles',
  invalidYamlBody: 'Le serveur a rejeté les règles car elles sont invalides. Ajustez les couches ou les règles, puis réessayez.',
  tooLargeBody: 'Ces règles sont trop volumineuses pour être enregistrées. Supprimez quelques règles, puis réessayez.',
  forbiddenBody: 'Seuls les propriétaires et administrateurs de l’espace de travail peuvent enregistrer des règles.',
  saveFailedBody: 'Impossible d’enregistrer les règles. Vérifiez votre connexion, puis réessayez.',
  clearFailedBody: 'Impossible d’effacer les règles enregistrées. Vérifiez votre connexion, puis réessayez.',
  loadFailedBody: 'Impossible de charger les règles enregistrées. Vous pouvez toujours modifier et télécharger des règles.',
  readOnlyNotice: 'Seuls les propriétaires et administrateurs de l’espace de travail peuvent enregistrer des règles.'
}

const nl: RulesPersistenceMessages = {
  savedBadge: 'Opgeslagen in werkruimte',
  lastUpdated: 'Laatst bijgewerkt: {time}',
  unsavedChanges: 'Niet-opgeslagen wijzigingen',
  notSaved: 'Nog niet opgeslagen in werkruimte',
  savedPreviewNote: 'De opgeslagen regels van deze werkruimte worden getoond. Bewerk een regel of kies een sjabloon om een nieuw concept te starten.',
  customPreviewNote: 'De opgeslagen regels worden precies getoond zoals ze zijn bewaard. Ze hebben een structuur die de bouwer niet kan bewerken, dus een regel wijzigen of een sjabloon kiezen vervangt ze door een nieuw concept.',
  saveToWorkspace: 'Opslaan in werkruimte',
  saving: 'Opslaan…',
  clearSavedRules: 'Opgeslagen regels wissen',
  clearing: 'Wissen…',
  confirmClearTitle: 'De opgeslagen werkruimteregels wissen?',
  confirmClearBody: 'Scans in deze werkruimte gebruiken deze opgeslagen regels dan niet meer. Je kunt altijd nieuwe regels opslaan.',
  confirmClear: 'Ja, regels wissen',
  cancel: 'Annuleren',
  savedToast: 'Regels opgeslagen in werkruimte',
  clearedToast: 'Opgeslagen werkruimteregels gewist',
  invalidYamlTitle: 'Deze regels konden niet worden opgeslagen',
  invalidYamlBody: 'De server heeft de regels als ongeldig afgewezen. Pas de lagen of regels aan en probeer het opnieuw.',
  tooLargeBody: 'Deze regels zijn te groot om op te slaan. Verwijder enkele regels en probeer het opnieuw.',
  forbiddenBody: 'Alleen eigenaren en beheerders van de werkruimte kunnen regels opslaan.',
  saveFailedBody: 'De regels konden niet worden opgeslagen. Controleer je verbinding en probeer het opnieuw.',
  clearFailedBody: 'De opgeslagen regels konden niet worden gewist. Controleer je verbinding en probeer het opnieuw.',
  loadFailedBody: 'De opgeslagen regels konden niet worden geladen. Je kunt regels nog steeds bewerken en downloaden.',
  readOnlyNotice: 'Alleen eigenaren en beheerders van de werkruimte kunnen regels opslaan.'
}

const es: RulesPersistenceMessages = {
  savedBadge: 'Guardado en el espacio de trabajo',
  lastUpdated: 'Última actualización: {time}',
  unsavedChanges: 'Cambios sin guardar',
  notSaved: 'Aún no guardado en el espacio de trabajo',
  savedPreviewNote: 'Se muestran las reglas guardadas de este espacio de trabajo. Edita una regla o elige una plantilla para empezar un nuevo borrador.',
  customPreviewNote: 'Se muestran las reglas guardadas exactamente como están almacenadas. Usan una estructura que el editor no puede modificar, así que cambiar una regla o elegir una plantilla las sustituye por un nuevo borrador.',
  saveToWorkspace: 'Guardar en el espacio de trabajo',
  saving: 'Guardando…',
  clearSavedRules: 'Borrar reglas guardadas',
  clearing: 'Borrando…',
  confirmClearTitle: '¿Borrar las reglas guardadas del espacio de trabajo?',
  confirmClearBody: 'Los análisis de este espacio de trabajo dejarán de usar estas reglas guardadas. Puedes guardar reglas nuevas en cualquier momento.',
  confirmClear: 'Sí, borrar reglas',
  cancel: 'Cancelar',
  savedToast: 'Reglas guardadas en el espacio de trabajo',
  clearedToast: 'Reglas guardadas del espacio de trabajo borradas',
  invalidYamlTitle: 'No se pudieron guardar estas reglas',
  invalidYamlBody: 'El servidor rechazó las reglas por no ser válidas. Ajusta las capas o las reglas e inténtalo de nuevo.',
  tooLargeBody: 'Estas reglas son demasiado grandes para guardarlas. Elimina algunas reglas e inténtalo de nuevo.',
  forbiddenBody: 'Solo los propietarios y administradores del espacio de trabajo pueden guardar reglas.',
  saveFailedBody: 'No se pudieron guardar las reglas. Comprueba tu conexión e inténtalo de nuevo.',
  clearFailedBody: 'No se pudieron borrar las reglas guardadas. Comprueba tu conexión e inténtalo de nuevo.',
  loadFailedBody: 'No se pudieron cargar las reglas guardadas. Aún puedes editar y descargar reglas.',
  readOnlyNotice: 'Solo los propietarios y administradores del espacio de trabajo pueden guardar reglas.'
}

const ja: RulesPersistenceMessages = {
  savedBadge: 'ワークスペースに保存済み',
  lastUpdated: '最終更新: {time}',
  unsavedChanges: '未保存の変更',
  notSaved: 'ワークスペースにはまだ保存されていません',
  savedPreviewNote: 'このワークスペースに保存されたルールを表示しています。ルールを編集するかプリセットを選ぶと、新しい下書きを始められます。',
  customPreviewNote: '保存されたワークスペースのルールを、保存時のまま表示しています。ビルダーで編集できない構造のため、ルールの変更やプリセットの選択で新しい下書きに置き換わります。',
  saveToWorkspace: 'ワークスペースに保存',
  saving: '保存中…',
  clearSavedRules: '保存済みルールを消去',
  clearing: '消去中…',
  confirmClearTitle: '保存済みのワークスペースルールを消去しますか？',
  confirmClearBody: 'このワークスペースのスキャンは、保存されたルールを使わなくなります。新しいルールはいつでも保存できます。',
  confirmClear: 'はい、ルールを消去',
  cancel: 'キャンセル',
  savedToast: 'ルールをワークスペースに保存しました',
  clearedToast: '保存済みのワークスペースルールを消去しました',
  invalidYamlTitle: 'これらのルールを保存できませんでした',
  invalidYamlBody: 'ルールが無効なため、サーバーに拒否されました。レイヤーやルールを調整して、もう一度お試しください。',
  tooLargeBody: 'これらのルールは大きすぎて保存できません。ルールをいくつか削除して、もう一度お試しください。',
  forbiddenBody: 'ルールを保存できるのは、ワークスペースのオーナーと管理者だけです。',
  saveFailedBody: 'ルールを保存できませんでした。接続を確認して、もう一度お試しください。',
  clearFailedBody: '保存済みルールを消去できませんでした。接続を確認して、もう一度お試しください。',
  loadFailedBody: '保存済みのワークスペースルールを読み込めませんでした。ルールの編集とダウンロードは引き続き行えます。',
  readOnlyNotice: 'ルールを保存できるのは、ワークスペースのオーナーと管理者だけです。'
}

const zhHans: RulesPersistenceMessages = {
  savedBadge: '已保存到工作区',
  lastUpdated: '最后更新：{time}',
  unsavedChanges: '有未保存的更改',
  notSaved: '尚未保存到工作区',
  savedPreviewNote: '正在显示此工作区已保存的规则。编辑规则或选择预设即可开始新的草稿。',
  customPreviewNote: '正在按存储时的原样显示已保存的工作区规则。其结构无法在构建器中编辑，因此修改规则或选择预设会用新的草稿替换它们。',
  saveToWorkspace: '保存到工作区',
  saving: '正在保存…',
  clearSavedRules: '清除已保存的规则',
  clearing: '正在清除…',
  confirmClearTitle: '要清除已保存的工作区规则吗？',
  confirmClearBody: '此工作区中的扫描将不再使用这些已保存的规则。你可以随时保存新的规则。',
  confirmClear: '是的，清除规则',
  cancel: '取消',
  savedToast: '规则已保存到工作区',
  clearedToast: '已清除保存的工作区规则',
  invalidYamlTitle: '无法保存这些规则',
  invalidYamlBody: '服务器认为这些规则无效并拒绝了它们。请调整层级或规则后重试。',
  tooLargeBody: '这些规则太大，无法保存。请删除部分规则后重试。',
  forbiddenBody: '只有工作区所有者和管理员才能保存此工作区的规则。',
  saveFailedBody: '无法保存规则。请检查网络连接后重试。',
  clearFailedBody: '无法清除已保存的规则。请检查网络连接后重试。',
  loadFailedBody: '无法加载已保存的工作区规则。你仍然可以编辑和下载规则。',
  readOnlyNotice: '只有工作区所有者和管理员才能保存此工作区的规则。'
}

const hi: RulesPersistenceMessages = {
  savedBadge: 'वर्कस्पेस में सहेजा गया',
  lastUpdated: 'अंतिम अपडेट: {time}',
  unsavedChanges: 'बिना सहेजे बदलाव',
  notSaved: 'अभी वर्कस्पेस में नहीं सहेजा गया',
  savedPreviewNote: 'इस वर्कस्पेस के लिए सहेजे गए नियम दिखाए जा रहे हैं। नया ड्राफ़्ट शुरू करने के लिए कोई नियम संपादित करें या प्रीसेट चुनें।',
  customPreviewNote: 'सहेजे गए वर्कस्पेस नियम ठीक वैसे ही दिखाए जा रहे हैं जैसे वे संग्रहीत हैं। उनकी संरचना बिल्डर में संपादित नहीं हो सकती, इसलिए कोई नियम बदलने या प्रीसेट चुनने पर वे नए ड्राफ़्ट से बदल जाएँगे।',
  saveToWorkspace: 'वर्कस्पेस में सहेजें',
  saving: 'सहेजा जा रहा है…',
  clearSavedRules: 'सहेजे गए नियम हटाएँ',
  clearing: 'हटाया जा रहा है…',
  confirmClearTitle: 'सहेजे गए वर्कस्पेस नियम हटाएँ?',
  confirmClearBody: 'इस वर्कस्पेस के स्कैन इन सहेजे गए नियमों का उपयोग करना बंद कर देंगे। आप कभी भी नए नियम सहेज सकते हैं।',
  confirmClear: 'हाँ, नियम हटाएँ',
  cancel: 'रद्द करें',
  savedToast: 'नियम वर्कस्पेस में सहेजे गए',
  clearedToast: 'सहेजे गए वर्कस्पेस नियम हटा दिए गए',
  invalidYamlTitle: 'ये नियम सहेजे नहीं जा सके',
  invalidYamlBody: 'सर्वर ने इन नियमों को अमान्य मानकर अस्वीकार कर दिया। परतें या नियम ठीक करके फिर से कोशिश करें।',
  tooLargeBody: 'ये नियम सहेजने के लिए बहुत बड़े हैं। कुछ नियम हटाकर फिर से कोशिश करें।',
  forbiddenBody: 'इस वर्कस्पेस के लिए नियम केवल वर्कस्पेस के मालिक और एडमिन ही सहेज सकते हैं।',
  saveFailedBody: 'नियम सहेजे नहीं जा सके। अपना कनेक्शन जाँचें और फिर से कोशिश करें।',
  clearFailedBody: 'सहेजे गए नियम हटाए नहीं जा सके। अपना कनेक्शन जाँचें और फिर से कोशिश करें।',
  loadFailedBody: 'सहेजे गए वर्कस्पेस नियम लोड नहीं हो सके। आप फिर भी नियम संपादित और डाउनलोड कर सकते हैं।',
  readOnlyNotice: 'इस वर्कस्पेस के लिए नियम केवल वर्कस्पेस के मालिक और एडमिन ही सहेज सकते हैं।'
}

const ur: RulesPersistenceMessages = {
  savedBadge: 'ورک اسپیس میں محفوظ',
  lastUpdated: 'آخری اپ ڈیٹ: {time}',
  unsavedChanges: 'غیر محفوظ تبدیلیاں',
  notSaved: 'ابھی ورک اسپیس میں محفوظ نہیں',
  savedPreviewNote: 'اس ورک اسپیس کے لیے محفوظ قواعد دکھائے جا رہے ہیں۔ نیا مسودہ شروع کرنے کے لیے کوئی قاعدہ ترمیم کریں یا پری سیٹ چنیں۔',
  customPreviewNote: 'محفوظ شدہ ورک اسپیس قواعد بالکل ویسے ہی دکھائے جا رہے ہیں جیسے محفوظ ہیں۔ ان کی ساخت بلڈر میں ترمیم نہیں ہو سکتی، اس لیے کوئی قاعدہ بدلنے یا پری سیٹ چننے پر وہ نئے مسودے سے بدل جائیں گے۔',
  saveToWorkspace: 'ورک اسپیس میں محفوظ کریں',
  saving: 'محفوظ ہو رہا ہے…',
  clearSavedRules: 'محفوظ قواعد صاف کریں',
  clearing: 'صاف ہو رہا ہے…',
  confirmClearTitle: 'محفوظ شدہ ورک اسپیس قواعد صاف کریں؟',
  confirmClearBody: 'اس ورک اسپیس کے اسکین ان محفوظ قواعد کا استعمال بند کر دیں گے۔ آپ کسی بھی وقت نئے قواعد محفوظ کر سکتے ہیں۔',
  confirmClear: 'ہاں، قواعد صاف کریں',
  cancel: 'منسوخ کریں',
  savedToast: 'قواعد ورک اسپیس میں محفوظ ہو گئے',
  clearedToast: 'محفوظ شدہ ورک اسپیس قواعد صاف ہو گئے',
  invalidYamlTitle: 'یہ قواعد محفوظ نہیں ہو سکے',
  invalidYamlBody: 'سرور نے ان قواعد کو غلط قرار دے کر مسترد کر دیا۔ تہیں یا قواعد درست کر کے دوبارہ کوشش کریں۔',
  tooLargeBody: 'یہ قواعد محفوظ کرنے کے لیے بہت بڑے ہیں۔ کچھ قواعد ہٹا کر دوبارہ کوشش کریں۔',
  forbiddenBody: 'اس ورک اسپیس کے قواعد صرف ورک اسپیس کے مالک اور ایڈمن ہی محفوظ کر سکتے ہیں۔',
  saveFailedBody: 'قواعد محفوظ نہیں ہو سکے۔ اپنا کنکشن چیک کریں اور دوبارہ کوشش کریں۔',
  clearFailedBody: 'محفوظ قواعد صاف نہیں ہو سکے۔ اپنا کنکشن چیک کریں اور دوبارہ کوشش کریں۔',
  loadFailedBody: 'محفوظ شدہ ورک اسپیس قواعد لوڈ نہیں ہو سکے۔ آپ پھر بھی قواعد میں ترمیم اور ڈاؤن لوڈ کر سکتے ہیں۔',
  readOnlyNotice: 'اس ورک اسپیس کے قواعد صرف ورک اسپیس کے مالک اور ایڈمن ہی محفوظ کر سکتے ہیں۔'
}

const MESSAGES: Record<WebLocale, RulesPersistenceMessages> = {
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

export function rulesPersistenceMessages(locale: WebLocale): RulesPersistenceMessages {
  return MESSAGES[locale] ?? en
}
