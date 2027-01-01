import type { WebLocale } from './locale'

export interface ProjectRolesMessages {
  roleViewer: string
  roleEditor: string
  projectRoleLabel: (name: string) => string
  grantAccess: string
  grantAccessLabel: (name: string) => string
  removeAccess: string
  removeAccessLabel: (name: string) => string
  transferOwnership: string
  transferOwnershipLabel: (name: string) => string
  projectRolesHint: string
}

export const PROJECT_ROLES_MESSAGES: Record<WebLocale, ProjectRolesMessages> = {
  en: {
    roleViewer: 'Viewer',
    roleEditor: 'Editor',
    projectRoleLabel: (name) => `Project role for ${name}`,
    grantAccess: 'Grant access',
    grantAccessLabel: (name) => `Grant project access to ${name}`,
    removeAccess: 'Remove',
    removeAccessLabel: (name) => `Remove project access for ${name}`,
    transferOwnership: 'Transfer ownership',
    transferOwnershipLabel: (name) => `Transfer ownership to ${name}`,
    projectRolesHint: 'Viewers can open the project and its graph. Editors can also rescan and edit project rules.'
  },
  pt: {
    roleViewer: 'Leitor',
    roleEditor: 'Editor',
    projectRoleLabel: (name) => `Função no projeto para ${name}`,
    grantAccess: 'Conceder acesso',
    grantAccessLabel: (name) => `Conceder acesso ao projeto para ${name}`,
    removeAccess: 'Remover',
    removeAccessLabel: (name) => `Remover acesso ao projeto de ${name}`,
    transferOwnership: 'Transferir propriedade',
    transferOwnershipLabel: (name) => `Transferir propriedade para ${name}`,
    projectRolesHint: 'Leitores podem abrir o projeto e o grafo. Editores também podem reanalisar e editar regras do projeto.'
  },
  it: {
    roleViewer: 'Lettore',
    roleEditor: 'Editor',
    projectRoleLabel: (name) => `Ruolo nel progetto per ${name}`,
    grantAccess: 'Concedi accesso',
    grantAccessLabel: (name) => `Concedi accesso al progetto a ${name}`,
    removeAccess: 'Rimuovi',
    removeAccessLabel: (name) => `Rimuovi accesso al progetto per ${name}`,
    transferOwnership: 'Trasferisci proprietà',
    transferOwnershipLabel: (name) => `Trasferisci la proprietà a ${name}`,
    projectRolesHint: 'I lettori possono aprire il progetto e il grafo. Gli editor possono anche rieseguire le scansioni e modificare le regole.'
  },
  fr: {
    roleViewer: 'Lecteur',
    roleEditor: 'Éditeur',
    projectRoleLabel: (name) => `Rôle sur le projet pour ${name}`,
    grantAccess: 'Accorder l’accès',
    grantAccessLabel: (name) => `Accorder l’accès au projet à ${name}`,
    removeAccess: 'Retirer',
    removeAccessLabel: (name) => `Retirer l’accès au projet à ${name}`,
    transferOwnership: 'Transférer la propriété',
    transferOwnershipLabel: (name) => `Transférer la propriété à ${name}`,
    projectRolesHint: 'Les lecteurs peuvent consulter le projet et son graphe. Les éditeurs peuvent aussi relancer les analyses et modifier les règles.'
  },
  nl: {
    roleViewer: 'Kijker',
    roleEditor: 'Bewerker',
    projectRoleLabel: (name) => `Projectrol voor ${name}`,
    grantAccess: 'Toegang verlenen',
    grantAccessLabel: (name) => `Projecttoegang verlenen aan ${name}`,
    removeAccess: 'Verwijderen',
    removeAccessLabel: (name) => `Projecttoegang verwijderen voor ${name}`,
    transferOwnership: 'Eigendom overdragen',
    transferOwnershipLabel: (name) => `Eigendom overdragen aan ${name}`,
    projectRolesHint: 'Kijkers kunnen het project en de graaf openen. Bewerkers kunnen ook opnieuw scannen en projectregels aanpassen.'
  },
  es: {
    roleViewer: 'Lector',
    roleEditor: 'Editor',
    projectRoleLabel: (name) => `Rol en el proyecto para ${name}`,
    grantAccess: 'Dar acceso',
    grantAccessLabel: (name) => `Dar acceso al proyecto a ${name}`,
    removeAccess: 'Quitar',
    removeAccessLabel: (name) => `Quitar acceso al proyecto a ${name}`,
    transferOwnership: 'Transferir propiedad',
    transferOwnershipLabel: (name) => `Transferir propiedad a ${name}`,
    projectRolesHint: 'Los lectores pueden abrir el proyecto y su grafo. Los editores también pueden volver a escanear y editar reglas.'
  },
  ja: {
    roleViewer: '閲覧者',
    roleEditor: '編集者',
    projectRoleLabel: (name) => `${name}のプロジェクト権限`,
    grantAccess: 'アクセスを許可',
    grantAccessLabel: (name) => `${name}にプロジェクトへのアクセスを許可`,
    removeAccess: '削除',
    removeAccessLabel: (name) => `${name}のプロジェクトアクセスを削除`,
    transferOwnership: '所有権を移譲',
    transferOwnershipLabel: (name) => `${name}に所有権を移譲`,
    projectRolesHint: '閲覧者はプロジェクトとグラフを表示できます。編集者は再スキャンやルール編集も行えます。'
  },
  'zh-Hans': {
    roleViewer: '查看者',
    roleEditor: '编辑者',
    projectRoleLabel: (name) => `${name} 的项目角色`,
    grantAccess: '授予访问权限',
    grantAccessLabel: (name) => `授予 ${name} 项目访问权限`,
    removeAccess: '移除',
    removeAccessLabel: (name) => `移除 ${name} 的项目访问权限`,
    transferOwnership: '移交所有权',
    transferOwnershipLabel: (name) => `将所有权移交给 ${name}`,
    projectRolesHint: '查看者可以打开项目及其依赖图。编辑者还可以重新扫描并修改项目规则。'
  },
  hi: {
    roleViewer: 'दर्शक',
    roleEditor: 'संपादक',
    projectRoleLabel: (name) => `${name} के लिए प्रोजेक्ट भूमिका`,
    grantAccess: 'पहुँच दें',
    grantAccessLabel: (name) => `${name} को प्रोजेक्ट की पहुँच दें`,
    removeAccess: 'हटाएँ',
    removeAccessLabel: (name) => `${name} की प्रोजेक्ट पहुँच हटाएँ`,
    transferOwnership: 'स्वामित्व हस्तांतरित करें',
    transferOwnershipLabel: (name) => `${name} को स्वामित्व हस्तांतरित करें`,
    projectRolesHint: 'दर्शक प्रोजेक्ट और उसका ग्राफ़ देख सकते हैं। संपादक दोबारा स्कैन भी कर सकते हैं और प्रोजेक्ट नियम बदल सकते हैं।'
  },
  ur: {
    roleViewer: 'ناظر',
    roleEditor: 'مدیر',
    projectRoleLabel: (name) => `${name} کے لیے پروجیکٹ کردار`,
    grantAccess: 'رسائی دیں',
    grantAccessLabel: (name) => `${name} کو پروجیکٹ تک رسائی دیں`,
    removeAccess: 'ہٹائیں',
    removeAccessLabel: (name) => `${name} کی پروجیکٹ رسائی ہٹائیں`,
    transferOwnership: 'ملکیت منتقل کریں',
    transferOwnershipLabel: (name) => `${name} کو ملکیت منتقل کریں`,
    projectRolesHint: 'ناظرین پروجیکٹ اور اس کا گراف دیکھ سکتے ہیں۔ مدیران دوبارہ اسکین اور پروجیکٹ کے قواعد میں ترمیم بھی کر سکتے ہیں۔'
  }
}

export function projectRolesMessages(locale: WebLocale): ProjectRolesMessages {
  return PROJECT_ROLES_MESSAGES[locale] ?? PROJECT_ROLES_MESSAGES.en
}
