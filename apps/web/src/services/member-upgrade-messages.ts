import type { WebLocale } from './locale'

const copy: Record<WebLocale, { adminRoles: string; upgrade: string }> = {
  "en": { adminRoles: "Admin roles are on {plan}.", upgrade: "Upgrade" },
  "pt": { adminRoles: "As funções de administrador estão disponíveis no plano {plan}.", upgrade: "Fazer upgrade" },
  "it": { adminRoles: "I ruoli di amministratore sono disponibili con il piano {plan}.", upgrade: "Aggiorna il piano" },
  "fr": { adminRoles: "Les rôles d’administrateur sont disponibles avec le forfait {plan}.", upgrade: "Changer de forfait" },
  "nl": { adminRoles: "Beheerdersrollen zijn beschikbaar in het {plan}-abonnement.", upgrade: "Upgraden" },
  "es": { adminRoles: "Los roles de administrador están disponibles en el plan {plan}.", upgrade: "Mejorar plan" },
  "ja": { adminRoles: "管理者ロールは {plan} プランで利用できます。", upgrade: "アップグレード" },
  "zh-Hans": { adminRoles: "管理员角色仅适用于 {plan} 套餐。", upgrade: "升级" },
  "hi": { adminRoles: "एडमिन की भूमिकाएँ {plan} प्लान में उपलब्ध हैं।", upgrade: "प्लान अपग्रेड करें" },
  "ur": { adminRoles: "ایڈمن کے کردار {plan} پلان میں دستیاب ہیں۔", upgrade: "پلان اپ گریڈ کریں" }
}

export function memberUpgradeMessages(locale: WebLocale) {
  return copy[locale] ?? copy.en
}
