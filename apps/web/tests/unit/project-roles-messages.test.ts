import { describe, expect, it } from 'vitest'
import { WEB_LOCALES } from '../../src/services/locale'
import { PROJECT_ROLES_MESSAGES, projectRolesMessages } from '../../src/services/project-roles-messages'

describe('project roles messages locale parity', () => {
  it('covers all 10 supported locales with non-empty strings and matching keys', () => {
    const enKeys = Object.keys(PROJECT_ROLES_MESSAGES.en).sort()
    expect(WEB_LOCALES).toHaveLength(10)
    for (const { tag: locale } of WEB_LOCALES) {
      const entry = projectRolesMessages(locale)
      expect(Object.keys(entry).sort()).toEqual(enKeys)
      expect(entry.roleViewer.trim().length).toBeGreaterThan(0)
      expect(entry.roleEditor.trim().length).toBeGreaterThan(0)
      expect(entry.grantAccess.trim().length).toBeGreaterThan(0)
      expect(entry.removeAccess.trim().length).toBeGreaterThan(0)
      expect(entry.transferOwnership.trim().length).toBeGreaterThan(0)
      expect(entry.projectRolesHint.trim().length).toBeGreaterThan(0)
      expect(entry.projectRoleLabel('Sam')).toContain('Sam')
      expect(entry.grantAccessLabel('Sam')).toContain('Sam')
      expect(entry.removeAccessLabel('Sam')).toContain('Sam')
      expect(entry.transferOwnershipLabel('Sam')).toContain('Sam')
    }
  })
})
