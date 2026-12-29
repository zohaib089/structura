import { isSupportedWebLocale, type WebLocale } from './locale'

type GithubAuthMessages = Record<'continue' | 'github_state' | 'github_denied' | 'github_unverified_email' | 'github_exchange_failed' | 'github_profile_failed' | 'github_account_conflict' | 'github_failed', string>
export type GithubAuthMessageKey = keyof GithubAuthMessages

const messages: Record<WebLocale, GithubAuthMessages> = {
  'en': {
    continue: "Continue with GitHub",
    github_state: "Your GitHub sign-in expired or could not be verified. Please try again.",
    github_denied: "GitHub sign-in was cancelled. You can try again or use your email.",
    github_unverified_email: "Your GitHub account needs a verified primary email address to sign in to Atlasmith.",
    github_exchange_failed: "We could not complete your GitHub sign-in. Please try again.",
    github_profile_failed: "We could not read your GitHub profile. Please try again.",
    github_account_conflict: "This GitHub account conflicts with an existing Atlasmith account. Sign in with your email or use another GitHub account.",
    github_failed: "Something went wrong while signing in with GitHub. Please try again."
  },
  'pt': {
    continue: "Continuar com GitHub",
    github_state: "O início de sessão com GitHub expirou ou não pôde ser verificado. Tente novamente.",
    github_denied: "O início de sessão com GitHub foi cancelado. Tente novamente ou use o seu e-mail.",
    github_unverified_email: "A sua conta GitHub precisa de um endereço de e-mail principal verificado para iniciar sessão no Atlasmith.",
    github_exchange_failed: "Não foi possível concluir o início de sessão com GitHub. Tente novamente.",
    github_profile_failed: "Não foi possível ler o seu perfil do GitHub. Tente novamente.",
    github_account_conflict: "Esta conta GitHub entra em conflito com uma conta Atlasmith existente. Inicie sessão com o seu e-mail ou use outra conta GitHub.",
    github_failed: "Ocorreu um erro ao iniciar sessão com GitHub. Tente novamente."
  },
  'it': {
    continue: "Continua con GitHub",
    github_state: "L'accesso con GitHub è scaduto o non è stato possibile verificarlo. Riprova.",
    github_denied: "L'accesso con GitHub è stato annullato. Riprova oppure usa la tua email.",
    github_unverified_email: "Il tuo account GitHub deve avere un indirizzo email principale verificato per accedere ad Atlasmith.",
    github_exchange_failed: "Non è stato possibile completare l'accesso con GitHub. Riprova.",
    github_profile_failed: "Non è stato possibile leggere il tuo profilo GitHub. Riprova.",
    github_account_conflict: "Questo account GitHub è in conflitto con un account Atlasmith esistente. Accedi con la tua email o usa un altro account GitHub.",
    github_failed: "Si è verificato un errore durante l'accesso con GitHub. Riprova."
  },
  'fr': {
    continue: "Continuer avec GitHub",
    github_state: "Votre connexion avec GitHub a expiré ou n'a pas pu être vérifiée. Veuillez réessayer.",
    github_denied: "La connexion avec GitHub a été annulée. Réessayez ou utilisez votre adresse e-mail.",
    github_unverified_email: "Votre compte GitHub doit avoir une adresse e-mail principale vérifiée pour vous connecter à Atlasmith.",
    github_exchange_failed: "Impossible de terminer votre connexion avec GitHub. Veuillez réessayer.",
    github_profile_failed: "Impossible de lire votre profil GitHub. Veuillez réessayer.",
    github_account_conflict: "Ce compte GitHub est en conflit avec un compte Atlasmith existant. Connectez-vous avec votre adresse e-mail ou utilisez un autre compte GitHub.",
    github_failed: "Une erreur s'est produite lors de la connexion avec GitHub. Veuillez réessayer."
  },
  'nl': {
    continue: "Doorgaan met GitHub",
    github_state: "Je aanmelding met GitHub is verlopen of kon niet worden geverifieerd. Probeer het opnieuw.",
    github_denied: "Aanmelden met GitHub is geannuleerd. Probeer het opnieuw of gebruik je e-mailadres.",
    github_unverified_email: "Je GitHub-account heeft een geverifieerd primair e-mailadres nodig om je aan te melden bij Atlasmith.",
    github_exchange_failed: "We konden je aanmelding met GitHub niet voltooien. Probeer het opnieuw.",
    github_profile_failed: "We konden je GitHub-profiel niet lezen. Probeer het opnieuw.",
    github_account_conflict: "Dit GitHub-account conflicteert met een bestaand Atlasmith-account. Meld je aan met je e-mailadres of gebruik een ander GitHub-account.",
    github_failed: "Er ging iets mis bij het aanmelden met GitHub. Probeer het opnieuw."
  },
  'es': {
    continue: "Continuar con GitHub",
    github_state: "Tu inicio de sesión con GitHub ha caducado o no se pudo verificar. Inténtalo de nuevo.",
    github_denied: "Se canceló el inicio de sesión con GitHub. Inténtalo de nuevo o usa tu correo electrónico.",
    github_unverified_email: "Tu cuenta de GitHub necesita un correo electrónico principal verificado para iniciar sesión en Atlasmith.",
    github_exchange_failed: "No pudimos completar tu inicio de sesión con GitHub. Inténtalo de nuevo.",
    github_profile_failed: "No pudimos leer tu perfil de GitHub. Inténtalo de nuevo.",
    github_account_conflict: "Esta cuenta de GitHub entra en conflicto con una cuenta de Atlasmith existente. Inicia sesión con tu correo electrónico o usa otra cuenta de GitHub.",
    github_failed: "Se produjo un error al iniciar sesión con GitHub. Inténtalo de nuevo."
  },
  'ja': {
    continue: "GitHubで続ける",
    github_state: "GitHub でのサインインの有効期限が切れたか、確認できませんでした。もう一度お試しください。",
    github_denied: "GitHub でのサインインがキャンセルされました。もう一度試すか、メールアドレスでサインインしてください。",
    github_unverified_email: "Atlasmith にサインインするには、GitHub アカウントのメインのメールアドレスを確認済みにする必要があります。",
    github_exchange_failed: "GitHub でのサインインを完了できませんでした。もう一度お試しください。",
    github_profile_failed: "GitHub のプロフィールを取得できませんでした。もう一度お試しください。",
    github_account_conflict: "この GitHub アカウントは既存の Atlasmith アカウントと競合しています。メールアドレスでサインインするか、別の GitHub アカウントを使用してください。",
    github_failed: "GitHub でのサインイン中に問題が発生しました。もう一度お試しください。"
  },
  'zh-Hans': {
    continue: "使用 GitHub 继续",
    github_state: "GitHub 登录已过期或无法验证。请重试。",
    github_denied: "已取消 GitHub 登录。你可以重试或使用电子邮件登录。",
    github_unverified_email: "你的 GitHub 账号需要已验证的主电子邮件地址才能登录 Atlasmith。",
    github_exchange_failed: "无法完成 GitHub 登录。请重试。",
    github_profile_failed: "无法读取你的 GitHub 个人资料。请重试。",
    github_account_conflict: "此 GitHub 账号与现有的 Atlasmith 账号冲突。请使用电子邮件登录，或使用其他 GitHub 账号。",
    github_failed: "使用 GitHub 登录时出错。请重试。"
  },
  'hi': {
    continue: "GitHub के साथ जारी रखें",
    github_state: "GitHub साइन इन की समय-सीमा समाप्त हो गई है या इसे सत्यापित नहीं किया जा सका। कृपया फिर से प्रयास करें।",
    github_denied: "GitHub साइन इन रद्द कर दिया गया। आप फिर से प्रयास कर सकते हैं या अपने ईमेल का उपयोग कर सकते हैं।",
    github_unverified_email: "Atlasmith में साइन इन करने के लिए आपके GitHub खाते में सत्यापित प्राथमिक ईमेल पता होना चाहिए।",
    github_exchange_failed: "हम आपका GitHub साइन इन पूरा नहीं कर सके। कृपया फिर से प्रयास करें।",
    github_profile_failed: "हम आपकी GitHub प्रोफ़ाइल प्राप्त नहीं कर सके। कृपया फिर से प्रयास करें।",
    github_account_conflict: "यह GitHub खाता किसी मौजूदा Atlasmith खाते से टकरा रहा है। अपने ईमेल से साइन इन करें या किसी अन्य GitHub खाते का उपयोग करें।",
    github_failed: "GitHub से साइन इन करते समय कुछ गलत हो गया। कृपया फिर से प्रयास करें।"
  },
  'ur': {
    continue: "GitHub کے ساتھ جاری رکھیں",
    github_state: "GitHub سے سائن ان کی میعاد ختم ہو گئی ہے یا اس کی تصدیق نہیں ہو سکی۔ براہ کرم دوبارہ کوشش کریں۔",
    github_denied: "GitHub سے سائن ان منسوخ کر دیا گیا۔ آپ دوبارہ کوشش کر سکتے ہیں یا اپنا ای میل استعمال کر سکتے ہیں۔",
    github_unverified_email: "Atlasmith میں سائن ان کرنے کے لیے آپ کے GitHub اکاؤنٹ میں تصدیق شدہ بنیادی ای میل ایڈریس ہونا ضروری ہے۔",
    github_exchange_failed: "ہم آپ کا GitHub سائن ان مکمل نہیں کر سکے۔ براہ کرم دوبارہ کوشش کریں۔",
    github_profile_failed: "ہم آپ کی GitHub پروفائل حاصل نہیں کر سکے۔ براہ کرم دوبارہ کوشش کریں۔",
    github_account_conflict: "یہ GitHub اکاؤنٹ موجودہ Atlasmith اکاؤنٹ سے متصادم ہے۔ اپنے ای میل سے سائن ان کریں یا کوئی دوسرا GitHub اکاؤنٹ استعمال کریں۔",
    github_failed: "GitHub سے سائن ان کرتے وقت کچھ غلط ہو گیا۔ براہ کرم دوبارہ کوشش کریں۔"
  }
}

export function githubMessages(locale: string): GithubAuthMessages {
  return messages[isSupportedWebLocale(locale) ? locale : 'en']
}

export function githubErrorKey(code: unknown): GithubAuthMessageKey {
  if (
    typeof code === 'string' &&
    code !== 'continue' &&
    Object.prototype.hasOwnProperty.call(messages.en, code)
  ) {
    return code as GithubAuthMessageKey
  }
  return 'github_failed'
}
