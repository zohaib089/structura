import type { WebLocale } from './locale'

export type UnresolvedReasonCode =
  | 'config-outside-root'
  | 'non-literal-specifier'
  | 'not-found'
  | 'outside-root'
  | 'target-ignored'
  | 'unsupported-resolution'
  | 'unsupported-specifier'

/**
 * Plain-language text for strings the engine and analysers send as English only (no message code).
 * The scan report matches the known engine sentences and falls back to the raw text for anything else
 * (tool output, file names, user code).
 */
export interface EngineTextMessages {
  engineUnresolvedReasons: Record<UnresolvedReasonCode, string>
  engineAnalyserReasons: {
    notFound: (tool: string) => string
    timedOut: (tool: string) => string
    noLockfile: string
    uploadNoGit: string
    noGitDir: string
    npmOffline: string
    noPythonLockfile: string
    pipOffline: string
  }
  engineFindings: {
    largeFile: (lines: string) => string
    largeFunction: (kind: string, name: string, lines: string) => string
    godModule: (count: string) => string
    highFanIn: (count: string) => string
    importCycle: (list: string) => string
    unusedFile: string
    unusedDependency: (name: string) => string
    unusedExport: (kind: string, name: string) => string
    churnHotspot: (score: string) => string
  }
  engineImprovements: {
    splitFile: (file: string) => string
    extractHelpers: (file: string) => string
    reduceCoupling: (file: string) => string
    breakCycle: string
    removeUnusedFile: (file: string) => string
    removeUnusedExport: (file: string) => string
    removeUnusedDependency: (name: string) => string
    fixLinter: (tool: string, rule: string, file: string) => string
    reviewSecurity: (tool: string, file: string) => string
    reviewChurn: (file: string) => string
  }
  engineSymbolKinds: { function: string; method: string; class: string }
  engineToolGraphChecks: string
  engineLinkKinds: { imports: string; reexports: string; calls: string }
  engineArchitectureRules: { 'deny-list': string; 'allow-list': string; 'deny-undeclared': string }
  engineProvenance: { EXTRACTED: string; INFERRED: string }
  engineFindingLine: (line: string) => string
}

export const engineTextEn: EngineTextMessages = {
  engineUnresolvedReasons: {
    'config-outside-root': 'A settings file refers to something outside your project',
    'non-literal-specifier': 'The import name is built while the code runs, so it cannot be followed',
    'not-found': 'The imported file or package was not found',
    'outside-root': 'The import points outside your project',
    'target-ignored': 'The import points at a file your ignore rules skip',
    'unsupported-resolution': 'This way of looking up imports is not supported yet',
    'unsupported-specifier': 'This kind of import is not supported yet'
  },
  engineAnalyserReasons: {
    notFound: (tool) => `${tool} is not installed, so this check was skipped.`,
    timedOut: (tool) => `${tool} took too long and was stopped.`,
    noLockfile: 'There is no package-lock.json to check.',
    uploadNoGit: 'Uploaded projects have no Git history.',
    noGitDir: 'This project has no .git folder, so there is no history to read.',
    npmOffline: 'This check needs a network connection, which is switched off.',
    noPythonLockfile: 'No Python lockfile or requirements file was found.',
    pipOffline: 'This check is not available without a network connection.'
  },
  engineFindings: {
    largeFile: (lines) => `Large file (${lines} lines).`,
    largeFunction: (kind, name, lines) => `Large ${kind} "${name}" (about ${lines} lines).`,
    godModule: (count) => `Far too many files depend on this one (${count} incoming imports).`,
    highFanIn: (count) => `Many files depend on this one (${count} incoming imports).`,
    importCycle: (list) => `Import cycle: ${list}`,
    unusedFile: 'No other file imports this file.',
    unusedDependency: (name) => `"${name}" is listed as a dependency but never imported.`,
    unusedExport: (kind, name) => `Exported ${kind} "${name}" looks unused.`,
    churnHotspot: (score) => `Changes very often (score ${score}).`
  },
  engineImprovements: {
    splitFile: (file) => `Split ${file} into smaller files so it is easier to maintain.`,
    extractHelpers: (file) => `Pull helper functions out of the large functions in ${file}.`,
    reduceCoupling: (file) => `Make ${file} less central: many files depend on it. Move shared code elsewhere.`,
    breakCycle: 'Break the import cycle by adding a middle file or reversing one of the dependencies.',
    removeUnusedFile: (file) => `Remove the unused file ${file}, or connect it to the rest of the project.`,
    removeUnusedExport: (file) => `Remove or use the unused export in ${file}.`,
    removeUnusedDependency: (name) => `Remove the unused dependency "${name}" from your package files.`,
    fixLinter: (tool, rule, file) => `Fix ${tool} rule ${rule} in ${file}.`,
    reviewSecurity: (tool, file) => `Review the security finding (${tool}) in ${file}.`,
    reviewChurn: (file) => `Look at ${file}, which changes very often: add tests or tidy the unstable parts.`
  },
  engineSymbolKinds: { function: 'function', method: 'method', class: 'class' },
  engineToolGraphChecks: 'Atlasmith graph checks',
  engineLinkKinds: { imports: 'imports', reexports: 're-exports', calls: 'calls' },
  engineArchitectureRules: { 'deny-list': 'Blocked link', 'allow-list': 'Link not on the allowed list', 'deny-undeclared': 'Link not declared' },
  engineProvenance: { EXTRACTED: 'Found in the code', INFERRED: 'Likely' },
  engineFindingLine: (line) => `Line ${line}`
}

export const scanReportEngineMessages: Record<Exclude<WebLocale, 'en'>, EngineTextMessages> = {
  pt: {
    engineUnresolvedReasons: {
      'config-outside-root': "Um ficheiro de definições refere algo fora do seu projeto",
      'non-literal-specifier': "O nome da importação é construído durante a execução, por isso não pode ser seguido",
      'not-found': "O ficheiro ou pacote importado não foi encontrado",
      'outside-root': "A importação aponta para fora do seu projeto",
      'target-ignored': "A importação aponta para um ficheiro que as suas regras de exclusão ignoram",
      'unsupported-resolution': "Esta forma de procurar importações ainda não é suportada",
      'unsupported-specifier': "Este tipo de importação ainda não é suportado"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} não está instalado, por isso esta verificação foi ignorada.`,
      timedOut: (tool) => `${tool} demorou demasiado e foi interrompido.`,
      noLockfile: "Não há package-lock.json para verificar.",
      uploadNoGit: "Os projetos enviados não têm histórico do Git.",
      noGitDir: "Este projeto não tem pasta .git, por isso não há histórico para ler.",
      npmOffline: "Esta verificação precisa de ligação à rede, que está desligada.",
      noPythonLockfile: "Não foi encontrado nenhum ficheiro de bloqueio Python nem de requisitos.",
      pipOffline: "Esta verificação não está disponível sem ligação à rede."
    },
    engineFindings: {
      largeFile: (lines) => `Ficheiro grande (${lines} linhas).`,
      largeFunction: (kind, name, lines) => `${kind} grande "${name}" (cerca de ${lines} linhas).`,
      godModule: (count) => `Ficheiros demais dependem deste (${count} importações recebidas).`,
      highFanIn: (count) => `Muitos ficheiros dependem deste (${count} importações recebidas).`,
      importCycle: (list) => `Ciclo de importações: ${list}`,
      unusedFile: "Nenhum outro ficheiro importa este ficheiro.",
      unusedDependency: (name) => `"${name}" está listado como dependência, mas nunca é importado.`,
      unusedExport: (kind, name) => `Exportação "${name}" (${kind}) parece não ser usada.`,
      churnHotspot: (score) => `Muda com muita frequência (pontuação ${score}).`
    },
    engineImprovements: {
      splitFile: (file) => `Divida ${file} em ficheiros mais pequenos para ser mais fácil de manter.`,
      extractHelpers: (file) => `Retire funções auxiliares das funções grandes em ${file}.`,
      reduceCoupling: (file) => `Torne ${file} menos central: muitos ficheiros dependem dele. Mova o código partilhado para outro lugar.`,
      breakCycle: "Quebre o ciclo de importações com um ficheiro intermédio ou invertendo uma das dependências.",
      removeUnusedFile: (file) => `Remova o ficheiro não usado ${file} ou ligue-o ao resto do projeto.`,
      removeUnusedExport: (file) => `Remova ou use a exportação não usada em ${file}.`,
      removeUnusedDependency: (name) => `Remova a dependência não usada "${name}" dos seus ficheiros de pacotes.`,
      fixLinter: (tool, rule, file) => `Corrija a regra ${rule} de ${tool} em ${file}.`,
      reviewSecurity: (tool, file) => `Reveja o problema de segurança (${tool}) em ${file}.`,
      reviewChurn: (file) => `Veja ${file}, que muda com muita frequência: adicione testes ou arrume as partes instáveis.`
    },
    engineSymbolKinds: { function: "função", method: "método", class: "classe" },
    engineToolGraphChecks: "Verificações do grafo do Atlasmith",
    engineLinkKinds: { imports: "importa", reexports: "reexporta", calls: "chama" },
    engineArchitectureRules: { 'deny-list': "Ligação bloqueada", 'allow-list': "Ligação fora da lista permitida", 'deny-undeclared': "Ligação não declarada" },
    engineProvenance: { EXTRACTED: "Encontrado no código", INFERRED: "Provável" },
    engineFindingLine: (line) => `Linha ${line}`
  },
  it: {
    engineUnresolvedReasons: {
      'config-outside-root': "Un file di impostazioni rimanda a qualcosa fuori dal progetto",
      'non-literal-specifier': "Il nome dell’importazione si costruisce durante l’esecuzione, quindi non si può seguire",
      'not-found': "Il file o il pacchetto importato non è stato trovato",
      'outside-root': "L’importazione punta fuori dal progetto",
      'target-ignored': "L’importazione punta a un file che le regole di esclusione saltano",
      'unsupported-resolution': "Questo modo di cercare le importazioni non è ancora supportato",
      'unsupported-specifier': "Questo tipo di importazione non è ancora supportato"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} non è installato, quindi questo controllo è stato saltato.`,
      timedOut: (tool) => `${tool} ha impiegato troppo tempo ed è stato fermato.`,
      noLockfile: "Non c’è nessun package-lock.json da controllare.",
      uploadNoGit: "I progetti caricati non hanno cronologia Git.",
      noGitDir: "Questo progetto non ha una cartella .git, quindi non c’è cronologia da leggere.",
      npmOffline: "Questo controllo richiede una connessione di rete, che è disattivata.",
      noPythonLockfile: "Non è stato trovato alcun lockfile Python né file dei requisiti.",
      pipOffline: "Questo controllo non è disponibile senza connessione di rete."
    },
    engineFindings: {
      largeFile: (lines) => `File grande (${lines} righe).`,
      largeFunction: (kind, name, lines) => `${kind} grande "${name}" (circa ${lines} righe).`,
      godModule: (count) => `Troppi file dipendono da questo (${count} importazioni in entrata).`,
      highFanIn: (count) => `Molti file dipendono da questo (${count} importazioni in entrata).`,
      importCycle: (list) => `Ciclo di importazioni: ${list}`,
      unusedFile: "Nessun altro file importa questo file.",
      unusedDependency: (name) => `"${name}" è elencato come dipendenza ma non viene mai importato.`,
      unusedExport: (kind, name) => `Esportazione "${name}" (${kind}) sembra inutilizzata.`,
      churnHotspot: (score) => `Cambia molto spesso (punteggio ${score}).`
    },
    engineImprovements: {
      splitFile: (file) => `Dividi ${file} in file più piccoli per mantenerlo più facilmente.`,
      extractHelpers: (file) => `Estrai le funzioni di supporto dalle funzioni grandi in ${file}.`,
      reduceCoupling: (file) => `Rendi ${file} meno centrale: molti file dipendono da lui. Sposta altrove il codice condiviso.`,
      breakCycle: "Spezza il ciclo di importazioni aggiungendo un file intermedio o invertendo una dipendenza.",
      removeUnusedFile: (file) => `Rimuovi il file inutilizzato ${file} oppure collegalo al resto del progetto.`,
      removeUnusedExport: (file) => `Rimuovi o usa l’esportazione inutilizzata in ${file}.`,
      removeUnusedDependency: (name) => `Rimuovi la dipendenza inutilizzata "${name}" dai file del pacchetto.`,
      fixLinter: (tool, rule, file) => `Correggi la regola ${rule} di ${tool} in ${file}.`,
      reviewSecurity: (tool, file) => `Controlla il problema di sicurezza (${tool}) in ${file}.`,
      reviewChurn: (file) => `Guarda ${file}, che cambia molto spesso: aggiungi test o sistema le parti instabili.`
    },
    engineSymbolKinds: { function: "funzione", method: "metodo", class: "classe" },
    engineToolGraphChecks: "Controlli del grafo di Atlasmith",
    engineLinkKinds: { imports: "importa", reexports: "riesporta", calls: "chiama" },
    engineArchitectureRules: { 'deny-list': "Collegamento bloccato", 'allow-list': "Collegamento non nell’elenco consentito", 'deny-undeclared': "Collegamento non dichiarato" },
    engineProvenance: { EXTRACTED: "Trovato nel codice", INFERRED: "Probabile" },
    engineFindingLine: (line) => `Riga ${line}`
  },
  fr: {
    engineUnresolvedReasons: {
      'config-outside-root': "Un fichier de réglages renvoie à quelque chose hors de votre projet",
      'non-literal-specifier': "Le nom de l’import est construit pendant l’exécution, on ne peut donc pas le suivre",
      'not-found': "Le fichier ou le paquet importé est introuvable",
      'outside-root': "L’import pointe hors de votre projet",
      'target-ignored': "L’import pointe vers un fichier que vos règles d’exclusion ignorent",
      'unsupported-resolution': "Cette façon de chercher les imports n’est pas encore prise en charge",
      'unsupported-specifier': "Ce type d’import n’est pas encore pris en charge"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} n’est pas installé : cette vérification a été ignorée.`,
      timedOut: (tool) => `${tool} a pris trop de temps et a été arrêté.`,
      noLockfile: "Il n’y a pas de package-lock.json à vérifier.",
      uploadNoGit: "Les projets envoyés n’ont pas d’historique Git.",
      noGitDir: "Ce projet n’a pas de dossier .git : il n’y a pas d’historique à lire.",
      npmOffline: "Cette vérification demande une connexion réseau, qui est désactivée.",
      noPythonLockfile: "Aucun fichier de verrouillage ni fichier d’exigences Python n’a été trouvé.",
      pipOffline: "Cette vérification n’est pas disponible sans connexion réseau."
    },
    engineFindings: {
      largeFile: (lines) => `Fichier volumineux (${lines} lignes).`,
      largeFunction: (kind, name, lines) => `${kind} volumineuse « ${name} » (environ ${lines} lignes).`,
      godModule: (count) => `Beaucoup trop de fichiers dépendent de celui-ci (${count} imports entrants).`,
      highFanIn: (count) => `Beaucoup de fichiers dépendent de celui-ci (${count} imports entrants).`,
      importCycle: (list) => `Cycle d’imports : ${list}`,
      unusedFile: "Aucun autre fichier n’importe ce fichier.",
      unusedDependency: (name) => `« ${name} » est déclaré comme dépendance mais n’est jamais importé.`,
      unusedExport: (kind, name) => `Export « ${name} » (${kind}) semble inutilisé.`,
      churnHotspot: (score) => `Change très souvent (score ${score}).`
    },
    engineImprovements: {
      splitFile: (file) => `Découpez ${file} en fichiers plus petits pour le maintenir plus facilement.`,
      extractHelpers: (file) => `Sortez les fonctions utilitaires des grandes fonctions de ${file}.`,
      reduceCoupling: (file) => `Rendez ${file} moins central : beaucoup de fichiers en dépendent. Déplacez le code partagé ailleurs.`,
      breakCycle: "Cassez le cycle d’imports avec un fichier intermédiaire ou en inversant une dépendance.",
      removeUnusedFile: (file) => `Supprimez le fichier inutilisé ${file} ou reliez-le au reste du projet.`,
      removeUnusedExport: (file) => `Supprimez ou utilisez l’export inutilisé dans ${file}.`,
      removeUnusedDependency: (name) => `Supprimez la dépendance inutilisée « ${name} » de vos fichiers de paquets.`,
      fixLinter: (tool, rule, file) => `Corrigez la règle ${rule} de ${tool} dans ${file}.`,
      reviewSecurity: (tool, file) => `Examinez le problème de sécurité (${tool}) dans ${file}.`,
      reviewChurn: (file) => `Regardez ${file}, qui change très souvent : ajoutez des tests ou rangez les parties instables.`
    },
    engineSymbolKinds: { function: "fonction", method: "méthode", class: "classe" },
    engineToolGraphChecks: "Vérifications du graphe Atlasmith",
    engineLinkKinds: { imports: "importe", reexports: "réexporte", calls: "appelle" },
    engineArchitectureRules: { 'deny-list': "Lien bloqué", 'allow-list': "Lien absent de la liste autorisée", 'deny-undeclared': "Lien non déclaré" },
    engineProvenance: { EXTRACTED: "Trouvé dans le code", INFERRED: "Probable" },
    engineFindingLine: (line) => `Ligne ${line}`
  },
  nl: {
    engineUnresolvedReasons: {
      'config-outside-root': "Een instellingenbestand verwijst naar iets buiten je project",
      'non-literal-specifier': "De naam van de import wordt pas tijdens het uitvoeren opgebouwd, dus die is niet te volgen",
      'not-found': "Het geïmporteerde bestand of pakket is niet gevonden",
      'outside-root': "De import wijst naar iets buiten je project",
      'target-ignored': "De import wijst naar een bestand dat je uitsluitregels overslaan",
      'unsupported-resolution': "Deze manier van imports opzoeken wordt nog niet ondersteund",
      'unsupported-specifier': "Dit soort import wordt nog niet ondersteund"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} is niet geïnstalleerd, dus deze controle is overgeslagen.`,
      timedOut: (tool) => `${tool} deed er te lang over en is gestopt.`,
      noLockfile: "Er is geen package-lock.json om te controleren.",
      uploadNoGit: "Geüploade projecten hebben geen Git-geschiedenis.",
      noGitDir: "Dit project heeft geen .git-map, dus er is geen geschiedenis om te lezen.",
      npmOffline: "Voor deze controle is een netwerkverbinding nodig, en die staat uit.",
      noPythonLockfile: "Er is geen Python-lockbestand of requirements-bestand gevonden.",
      pipOffline: "Deze controle is niet beschikbaar zonder netwerkverbinding."
    },
    engineFindings: {
      largeFile: (lines) => `Groot bestand (${lines} regels).`,
      largeFunction: (kind, name, lines) => `Grote ${kind} "${name}" (ongeveer ${lines} regels).`,
      godModule: (count) => `Veel te veel bestanden hangen van dit bestand af (${count} binnenkomende imports).`,
      highFanIn: (count) => `Veel bestanden hangen van dit bestand af (${count} binnenkomende imports).`,
      importCycle: (list) => `Importcyclus: ${list}`,
      unusedFile: "Geen enkel ander bestand importeert dit bestand.",
      unusedDependency: (name) => `"${name}" staat als afhankelijkheid vermeld maar wordt nergens geïmporteerd.`,
      unusedExport: (kind, name) => `Export "${name}" (${kind}) lijkt ongebruikt.`,
      churnHotspot: (score) => `Verandert zeer vaak (score ${score}).`
    },
    engineImprovements: {
      splitFile: (file) => `Splits ${file} op in kleinere bestanden zodat het makkelijker te onderhouden is.`,
      extractHelpers: (file) => `Haal hulpfuncties uit de grote functies in ${file}.`,
      reduceCoupling: (file) => `Maak ${file} minder centraal: veel bestanden hangen ervan af. Verplaats gedeelde code elders.`,
      breakCycle: "Doorbreek de importcyclus met een tussenbestand of door een afhankelijkheid om te draaien.",
      removeUnusedFile: (file) => `Verwijder het ongebruikte bestand ${file} of koppel het aan de rest van het project.`,
      removeUnusedExport: (file) => `Verwijder of gebruik de ongebruikte export in ${file}.`,
      removeUnusedDependency: (name) => `Verwijder de ongebruikte afhankelijkheid "${name}" uit je pakketbestanden.`,
      fixLinter: (tool, rule, file) => `Los de ${tool}-regel ${rule} op in ${file}.`,
      reviewSecurity: (tool, file) => `Bekijk de beveiligingsmelding (${tool}) in ${file}.`,
      reviewChurn: (file) => `Kijk naar ${file}, dat zeer vaak verandert: voeg tests toe of ruim de instabiele delen op.`
    },
    engineSymbolKinds: { function: "functie", method: "methode", class: "klasse" },
    engineToolGraphChecks: "Atlasmith-grafiekcontroles",
    engineLinkKinds: { imports: "importeert", reexports: "exporteert opnieuw", calls: "roept aan" },
    engineArchitectureRules: { 'deny-list': "Geblokkeerde koppeling", 'allow-list': "Koppeling staat niet op de toegestane lijst", 'deny-undeclared': "Niet-gedeclareerde koppeling" },
    engineProvenance: { EXTRACTED: "Gevonden in de code", INFERRED: "Waarschijnlijk" },
    engineFindingLine: (line) => `Regel ${line}`
  },
  es: {
    engineUnresolvedReasons: {
      'config-outside-root': "Un archivo de ajustes apunta a algo fuera de tu proyecto",
      'non-literal-specifier': "El nombre de la importación se construye al ejecutar el código, así que no se puede seguir",
      'not-found': "No se encontró el archivo o paquete importado",
      'outside-root': "La importación apunta fuera de tu proyecto",
      'target-ignored': "La importación apunta a un archivo que tus reglas de exclusión omiten",
      'unsupported-resolution': "Esta forma de buscar importaciones aún no es compatible",
      'unsupported-specifier': "Este tipo de importación aún no es compatible"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} no está instalado, así que se omitió esta comprobación.`,
      timedOut: (tool) => `${tool} tardó demasiado y se detuvo.`,
      noLockfile: "No hay ningún package-lock.json que comprobar.",
      uploadNoGit: "Los proyectos subidos no tienen historial de Git.",
      noGitDir: "Este proyecto no tiene carpeta .git, así que no hay historial que leer.",
      npmOffline: "Esta comprobación necesita conexión de red, que está desactivada.",
      noPythonLockfile: "No se encontró ningún archivo de bloqueo ni de requisitos de Python.",
      pipOffline: "Esta comprobación no está disponible sin conexión de red."
    },
    engineFindings: {
      largeFile: (lines) => `Archivo grande (${lines} líneas).`,
      largeFunction: (kind, name, lines) => `${kind} grande "${name}" (unas ${lines} líneas).`,
      godModule: (count) => `Demasiados archivos dependen de este (${count} importaciones entrantes).`,
      highFanIn: (count) => `Muchos archivos dependen de este (${count} importaciones entrantes).`,
      importCycle: (list) => `Ciclo de importaciones: ${list}`,
      unusedFile: "Ningún otro archivo importa este archivo.",
      unusedDependency: (name) => `"${name}" figura como dependencia pero nunca se importa.`,
      unusedExport: (kind, name) => `Exportación "${name}" (${kind}) parece no usarse.`,
      churnHotspot: (score) => `Cambia con mucha frecuencia (puntuación ${score}).`
    },
    engineImprovements: {
      splitFile: (file) => `Divide ${file} en archivos más pequeños para que sea más fácil de mantener.`,
      extractHelpers: (file) => `Saca las funciones auxiliares de las funciones grandes de ${file}.`,
      reduceCoupling: (file) => `Haz que ${file} sea menos central: muchos archivos dependen de él. Mueve el código compartido a otro sitio.`,
      breakCycle: "Rompe el ciclo de importaciones con un archivo intermedio o invirtiendo una dependencia.",
      removeUnusedFile: (file) => `Elimina el archivo sin usar ${file} o conéctalo con el resto del proyecto.`,
      removeUnusedExport: (file) => `Elimina o usa la exportación sin usar en ${file}.`,
      removeUnusedDependency: (name) => `Elimina la dependencia sin usar "${name}" de tus archivos de paquetes.`,
      fixLinter: (tool, rule, file) => `Corrige la regla ${rule} de ${tool} en ${file}.`,
      reviewSecurity: (tool, file) => `Revisa el hallazgo de seguridad (${tool}) en ${file}.`,
      reviewChurn: (file) => `Mira ${file}, que cambia con mucha frecuencia: añade pruebas u ordena las partes inestables.`
    },
    engineSymbolKinds: { function: "función", method: "método", class: "clase" },
    engineToolGraphChecks: "Comprobaciones del grafo de Atlasmith",
    engineLinkKinds: { imports: "importa", reexports: "reexporta", calls: "llama a" },
    engineArchitectureRules: { 'deny-list': "Enlace bloqueado", 'allow-list': "Enlace fuera de la lista permitida", 'deny-undeclared': "Enlace no declarado" },
    engineProvenance: { EXTRACTED: "Encontrado en el código", INFERRED: "Probable" },
    engineFindingLine: (line) => `Línea ${line}`
  },
  ja: {
    engineUnresolvedReasons: {
      'config-outside-root': "設定ファイルがプロジェクトの外を指しています",
      'non-literal-specifier': "インポート名が実行時に作られるため、たどれません",
      'not-found': "インポートされたファイルまたはパッケージが見つかりません",
      'outside-root': "インポートがプロジェクトの外を指しています",
      'target-ignored': "インポート先が除外ルールの対象のファイルです",
      'unsupported-resolution': "この方法でのインポート解決はまだ対応していません",
      'unsupported-specifier': "この種類のインポートはまだ対応していません"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} がインストールされていないため、このチェックはスキップされました。`,
      timedOut: (tool) => `${tool} に時間がかかりすぎたため、停止しました。`,
      noLockfile: "確認する package-lock.json がありません。",
      uploadNoGit: "アップロードしたプロジェクトには Git の履歴がありません。",
      noGitDir: "このプロジェクトには .git フォルダーがないため、読み取れる履歴がありません。",
      npmOffline: "このチェックにはネットワーク接続が必要ですが、オフになっています。",
      noPythonLockfile: "Python のロックファイルも requirements ファイルも見つかりませんでした。",
      pipOffline: "このチェックはネットワーク接続がないと使えません。"
    },
    engineFindings: {
      largeFile: (lines) => `大きなファイルです（${lines} 行）。`,
      largeFunction: (kind, name, lines) => `大きな${kind}「${name}」です（約 ${lines} 行）。`,
      godModule: (count) => `このファイルに依存しているファイルが多すぎます（受け取るインポート ${count} 件）。`,
      highFanIn: (count) => `このファイルに依存しているファイルが多くあります（受け取るインポート ${count} 件）。`,
      importCycle: (list) => `インポートの循環：${list}`,
      unusedFile: "このファイルをインポートしている他のファイルはありません。",
      unusedDependency: (name) => `「${name}」は依存関係に載っていますが、一度もインポートされていません。`,
      unusedExport: (kind, name) => `エクスポートされた${kind}「${name}」は使われていないようです。`,
      churnHotspot: (score) => `とても頻繁に変更されています（スコア ${score}）。`
    },
    engineImprovements: {
      splitFile: (file) => `${file} を小さなファイルに分けると、保守しやすくなります。`,
      extractHelpers: (file) => `${file} の大きな関数から補助関数を取り出してください。`,
      reduceCoupling: (file) => `${file} を中心的な存在から外しましょう。多くのファイルが依存しています。共有コードは別の場所へ移してください。`,
      breakCycle: "中間のファイルを挟むか、依存の向きを逆にして、インポートの循環を断ち切ってください。",
      removeUnusedFile: (file) => `使われていないファイル ${file} を削除するか、プロジェクトの他の部分とつなげてください。`,
      removeUnusedExport: (file) => `${file} の使われていないエクスポートを削除するか、使ってください。`,
      removeUnusedDependency: (name) => `パッケージのファイルから、使われていない依存関係「${name}」を削除してください。`,
      fixLinter: (tool, rule, file) => `${file} の ${tool} ルール ${rule} を修正してください。`,
      reviewSecurity: (tool, file) => `${file} のセキュリティ上の指摘（${tool}）を確認してください。`,
      reviewChurn: (file) => `${file} はとても頻繁に変更されています。テストを追加するか、不安定な部分を整理してください。`
    },
    engineSymbolKinds: { function: "関数", method: "メソッド", class: "クラス" },
    engineToolGraphChecks: "Atlasmith のグラフチェック",
    engineLinkKinds: { imports: "インポート", reexports: "再エクスポート", calls: "呼び出し" },
    engineArchitectureRules: { 'deny-list': "ブロックされたリンク", 'allow-list': "許可リストにないリンク", 'deny-undeclared': "宣言されていないリンク" },
    engineProvenance: { EXTRACTED: "コード内で確認", INFERRED: "おそらく" },
    engineFindingLine: (line) => `${line} 行目`
  },
  'zh-Hans': {
    engineUnresolvedReasons: {
      'config-outside-root': "某个设置文件指向了项目之外的内容",
      'non-literal-specifier': "导入名称是在运行时生成的，无法追踪",
      'not-found': "找不到被导入的文件或包",
      'outside-root': "该导入指向项目之外",
      'target-ignored': "该导入指向一个被忽略规则跳过的文件",
      'unsupported-resolution': "暂不支持这种导入查找方式",
      'unsupported-specifier': "暂不支持这种导入"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `未安装 ${tool}，因此跳过了这项检查。`,
      timedOut: (tool) => `${tool} 耗时过长，已被停止。`,
      noLockfile: "没有可检查的 package-lock.json。",
      uploadNoGit: "上传的项目没有 Git 历史。",
      noGitDir: "此项目没有 .git 文件夹，因此没有可读取的历史。",
      npmOffline: "这项检查需要网络连接，但网络已关闭。",
      noPythonLockfile: "没有找到 Python 锁定文件或依赖需求文件。",
      pipOffline: "没有网络连接时无法进行这项检查。"
    },
    engineFindings: {
      largeFile: (lines) => `大文件（${lines} 行）。`,
      largeFunction: (kind, name, lines) => `较大的${kind}“${name}”（约 ${lines} 行）。`,
      godModule: (count) => `依赖此文件的文件太多了（${count} 个传入导入）。`,
      highFanIn: (count) => `有很多文件依赖此文件（${count} 个传入导入）。`,
      importCycle: (list) => `导入循环：${list}`,
      unusedFile: "没有其他文件导入此文件。",
      unusedDependency: (name) => `“${name}”被列为依赖，但从未被导入。`,
      unusedExport: (kind, name) => `已导出的${kind}“${name}”似乎没有被使用。`,
      churnHotspot: (score) => `改动非常频繁（得分 ${score}）。`
    },
    engineImprovements: {
      splitFile: (file) => `把 ${file} 拆分成更小的文件，更便于维护。`,
      extractHelpers: (file) => `把 ${file} 中大函数里的辅助函数提取出来。`,
      reduceCoupling: (file) => `让 ${file} 不再那么核心：很多文件依赖它。请把共享代码移到别处。`,
      breakCycle: "加入一个中间文件，或反转其中一个依赖，来打破导入循环。",
      removeUnusedFile: (file) => `删除未使用的文件 ${file}，或把它接入项目的其余部分。`,
      removeUnusedExport: (file) => `删除或使用 ${file} 中未使用的导出。`,
      removeUnusedDependency: (name) => `从包文件中删除未使用的依赖“${name}”。`,
      fixLinter: (tool, rule, file) => `修复 ${file} 中 ${tool} 的规则 ${rule}。`,
      reviewSecurity: (tool, file) => `查看 ${file} 中的安全问题（${tool}）。`,
      reviewChurn: (file) => `看看 ${file}：它改动非常频繁，请补充测试或整理不稳定的部分。`
    },
    engineSymbolKinds: { function: "函数", method: "方法", class: "类" },
    engineToolGraphChecks: "Atlasmith 图谱检查",
    engineLinkKinds: { imports: "导入", reexports: "重新导出", calls: "调用" },
    engineArchitectureRules: { 'deny-list': "被阻止的链接", 'allow-list': "不在允许列表中的链接", 'deny-undeclared': "未声明的链接" },
    engineProvenance: { EXTRACTED: "在代码中找到", INFERRED: "可能" },
    engineFindingLine: (line) => `第 ${line} 行`
  },
  hi: {
    engineUnresolvedReasons: {
      'config-outside-root': "एक सेटिंग फ़ाइल आपके प्रोजेक्ट के बाहर की किसी चीज़ की ओर इशारा करती है",
      'non-literal-specifier': "इम्पोर्ट का नाम कोड चलते समय बनता है, इसलिए उसे ट्रैक नहीं किया जा सकता",
      'not-found': "इम्पोर्ट की गई फ़ाइल या पैकेज नहीं मिला",
      'outside-root': "इम्पोर्ट आपके प्रोजेक्ट के बाहर की ओर जाता है",
      'target-ignored': "इम्पोर्ट ऐसी फ़ाइल की ओर जाता है जिसे आपके इग्नोर नियम छोड़ देते हैं",
      'unsupported-resolution': "इम्पोर्ट खोजने का यह तरीक़ा अभी समर्थित नहीं है",
      'unsupported-specifier': "इस तरह का इम्पोर्ट अभी समर्थित नहीं है"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} इंस्टॉल नहीं है, इसलिए यह जाँच छोड़ दी गई।`,
      timedOut: (tool) => `${tool} ने बहुत ज़्यादा समय लिया और उसे रोक दिया गया।`,
      noLockfile: "जाँचने के लिए कोई package-lock.json नहीं है।",
      uploadNoGit: "अपलोड किए गए प्रोजेक्ट में Git इतिहास नहीं होता।",
      noGitDir: "इस प्रोजेक्ट में .git फ़ोल्डर नहीं है, इसलिए पढ़ने के लिए कोई इतिहास नहीं है।",
      npmOffline: "इस जाँच के लिए नेटवर्क कनेक्शन चाहिए, जो बंद है।",
      noPythonLockfile: "कोई Python लॉकफ़ाइल या requirements फ़ाइल नहीं मिली।",
      pipOffline: "नेटवर्क कनेक्शन के बिना यह जाँच उपलब्ध नहीं है।"
    },
    engineFindings: {
      largeFile: (lines) => `बड़ी फ़ाइल (${lines} पंक्तियाँ)।`,
      largeFunction: (kind, name, lines) => `बड़ा ${kind} "${name}" (लगभग ${lines} पंक्तियाँ)।`,
      godModule: (count) => `बहुत ज़्यादा फ़ाइलें इस पर निर्भर हैं (${count} आने वाले इम्पोर्ट)।`,
      highFanIn: (count) => `कई फ़ाइलें इस पर निर्भर हैं (${count} आने वाले इम्पोर्ट)।`,
      importCycle: (list) => `इम्पोर्ट चक्र: ${list}`,
      unusedFile: "कोई दूसरी फ़ाइल इस फ़ाइल को इम्पोर्ट नहीं करती।",
      unusedDependency: (name) => `"${name}" निर्भरता के रूप में दर्ज है, लेकिन कभी इम्पोर्ट नहीं होता।`,
      unusedExport: (kind, name) => `एक्सपोर्ट किया गया ${kind} "${name}" अप्रयुक्त लगता है।`,
      churnHotspot: (score) => `बहुत बार बदलती है (स्कोर ${score})।`
    },
    engineImprovements: {
      splitFile: (file) => `${file} को छोटी फ़ाइलों में बाँटें ताकि उसे सँभालना आसान हो।`,
      extractHelpers: (file) => `${file} के बड़े फ़ंक्शन से सहायक फ़ंक्शन अलग निकालें।`,
      reduceCoupling: (file) => `${file} को कम केंद्रीय बनाएँ: कई फ़ाइलें इस पर निर्भर हैं। साझा कोड को कहीं और ले जाएँ।`,
      breakCycle: "बीच में एक फ़ाइल जोड़कर या किसी निर्भरता को उलटकर इम्पोर्ट चक्र तोड़ें।",
      removeUnusedFile: (file) => `अप्रयुक्त फ़ाइल ${file} हटाएँ या उसे प्रोजेक्ट के बाक़ी हिस्से से जोड़ें।`,
      removeUnusedExport: (file) => `${file} में अप्रयुक्त एक्सपोर्ट को हटाएँ या उपयोग में लाएँ।`,
      removeUnusedDependency: (name) => `अपनी पैकेज फ़ाइलों से अप्रयुक्त निर्भरता "${name}" हटाएँ।`,
      fixLinter: (tool, rule, file) => `${file} में ${tool} का नियम ${rule} ठीक करें।`,
      reviewSecurity: (tool, file) => `${file} में सुरक्षा संबंधी निष्कर्ष (${tool}) की समीक्षा करें।`,
      reviewChurn: (file) => `${file} देखें, जो बहुत बार बदलती है: टेस्ट जोड़ें या अस्थिर हिस्सों को साफ़ करें।`
    },
    engineSymbolKinds: { function: "फ़ंक्शन", method: "मेथड", class: "क्लास" },
    engineToolGraphChecks: "Atlasmith ग्राफ़ जाँच",
    engineLinkKinds: { imports: "इम्पोर्ट करता है", reexports: "दोबारा एक्सपोर्ट करता है", calls: "कॉल करता है" },
    engineArchitectureRules: { 'deny-list': "अवरुद्ध लिंक", 'allow-list': "अनुमत सूची में न होने वाला लिंक", 'deny-undeclared': "घोषित न किया गया लिंक" },
    engineProvenance: { EXTRACTED: "कोड में मिला", INFERRED: "संभावित" },
    engineFindingLine: (line) => `पंक्ति ${line}`
  },
  ur: {
    engineUnresolvedReasons: {
      'config-outside-root': "ایک سیٹنگز فائل آپ کے پروجیکٹ سے باہر کسی چیز کی طرف اشارہ کرتی ہے",
      'non-literal-specifier': "امپورٹ کا نام کوڈ چلتے وقت بنتا ہے، اس لیے اس کا پیچھا نہیں کیا جا سکتا",
      'not-found': "امپورٹ کی گئی فائل یا پیکیج نہیں ملا",
      'outside-root': "امپورٹ آپ کے پروجیکٹ سے باہر کی طرف جاتی ہے",
      'target-ignored': "امپورٹ ایسی فائل کی طرف جاتی ہے جسے آپ کے نظرانداز کے اصول چھوڑ دیتے ہیں",
      'unsupported-resolution': "امپورٹ تلاش کرنے کا یہ طریقہ ابھی تعاون یافتہ نہیں ہے",
      'unsupported-specifier': "اس قسم کی امپورٹ ابھی تعاون یافتہ نہیں ہے"
    },
    engineAnalyserReasons: {
      notFound: (tool) => `${tool} انسٹال نہیں ہے، اس لیے یہ جانچ چھوڑ دی گئی۔`,
      timedOut: (tool) => `${tool} نے بہت زیادہ وقت لیا اور اسے روک دیا گیا۔`,
      noLockfile: "جانچنے کے لیے کوئی package-lock.json موجود نہیں۔",
      uploadNoGit: "اپ لوڈ کیے گئے پروجیکٹس میں Git کی تاریخ نہیں ہوتی۔",
      noGitDir: "اس پروجیکٹ میں .git فولڈر نہیں ہے، اس لیے پڑھنے کے لیے کوئی تاریخ نہیں۔",
      npmOffline: "اس جانچ کے لیے نیٹ ورک کنکشن چاہیے، جو بند ہے۔",
      noPythonLockfile: "کوئی Python لاک فائل یا requirements فائل نہیں ملی۔",
      pipOffline: "نیٹ ورک کنکشن کے بغیر یہ جانچ دستیاب نہیں۔"
    },
    engineFindings: {
      largeFile: (lines) => `بڑی فائل (${lines} سطریں)۔`,
      largeFunction: (kind, name, lines) => `بڑا ${kind} "${name}" (تقریباً ${lines} سطریں)۔`,
      godModule: (count) => `بہت زیادہ فائلیں اس پر منحصر ہیں (${count} آنے والی امپورٹس)۔`,
      highFanIn: (count) => `کئی فائلیں اس پر منحصر ہیں (${count} آنے والی امپورٹس)۔`,
      importCycle: (list) => `امپورٹ کا چکر: ${list}`,
      unusedFile: "کوئی اور فائل اس فائل کو امپورٹ نہیں کرتی۔",
      unusedDependency: (name) => `"${name}" انحصار کے طور پر درج ہے، لیکن کبھی امپورٹ نہیں ہوتا۔`,
      unusedExport: (kind, name) => `ایکسپورٹ کیا گیا ${kind} "${name}" غیر استعمال شدہ لگتا ہے۔`,
      churnHotspot: (score) => `بہت کثرت سے بدلتی ہے (سکور ${score})۔`
    },
    engineImprovements: {
      splitFile: (file) => `${file} کو چھوٹی فائلوں میں بانٹیں تاکہ اسے سنبھالنا آسان ہو۔`,
      extractHelpers: (file) => `${file} کے بڑے فنکشنز میں سے مددگار فنکشنز الگ کریں۔`,
      reduceCoupling: (file) => `${file} کو کم مرکزی بنائیں: کئی فائلیں اس پر منحصر ہیں۔ مشترک کوڈ کہیں اور منتقل کریں۔`,
      breakCycle: "بیچ میں ایک فائل شامل کر کے یا کسی انحصار کو الٹ کر امپورٹ کا چکر توڑیں۔",
      removeUnusedFile: (file) => `غیر استعمال شدہ فائل ${file} ہٹائیں یا اسے پروجیکٹ کے باقی حصے سے جوڑیں۔`,
      removeUnusedExport: (file) => `${file} میں غیر استعمال شدہ ایکسپورٹ ہٹائیں یا استعمال کریں۔`,
      removeUnusedDependency: (name) => `اپنی پیکیج فائلوں سے غیر استعمال شدہ انحصار "${name}" ہٹائیں۔`,
      fixLinter: (tool, rule, file) => `${file} میں ${tool} کا اصول ${rule} ٹھیک کریں۔`,
      reviewSecurity: (tool, file) => `${file} میں سکیورٹی کے مسئلے (${tool}) کا جائزہ لیں۔`,
      reviewChurn: (file) => `${file} دیکھیں، جو بہت کثرت سے بدلتی ہے: ٹیسٹ شامل کریں یا غیر مستحکم حصے صاف کریں۔`
    },
    engineSymbolKinds: { function: "فنکشن", method: "میتھڈ", class: "کلاس" },
    engineToolGraphChecks: "Atlasmith گراف کی جانچ",
    engineLinkKinds: { imports: "امپورٹ کرتا ہے", reexports: "دوبارہ ایکسپورٹ کرتا ہے", calls: "کال کرتا ہے" },
    engineArchitectureRules: { 'deny-list': "بلاک کیا گیا لنک", 'allow-list': "اجازت شدہ فہرست میں نہ ہونے والا لنک", 'deny-undeclared': "غیر اعلان شدہ لنک" },
    engineProvenance: { EXTRACTED: "کوڈ میں ملا", INFERRED: "ممکنہ" },
    engineFindingLine: (line) => `سطر ${line}`
  }
}
