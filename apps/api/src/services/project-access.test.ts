import assert from 'node:assert/strict'
import test from 'node:test'
import { canAccessProjectScan, canEditProject, effectiveProjectRole, hasProjectAccess, isProjectRole, isTruthyFlag } from './project-access.js'

test('hasProjectAccess grants owners and admins even when a project is restricted', () => {
  assert.equal(hasProjectAccess('owner', true, false), true)
  assert.equal(hasProjectAccess('admin', true, false), true)
  assert.equal(hasProjectAccess('member', true, false), false)
})

test('hasProjectAccess leaves unrestricted projects open to every member', () => {
  assert.equal(hasProjectAccess('member', false, false), true)
  assert.equal(hasProjectAccess('member', 'false', false), true)
  assert.equal(hasProjectAccess('member', true, true), true)
  assert.equal(hasProjectAccess('member', 't', 't'), true)
})

test('isTruthyFlag accepts boolean and common driver string forms', () => {
  assert.equal(isTruthyFlag(true), true)
  assert.equal(isTruthyFlag('t'), true)
  assert.equal(isTruthyFlag('true'), true)
  assert.equal(isTruthyFlag(false), false)
  assert.equal(isTruthyFlag('f'), false)
  assert.equal(isTruthyFlag(null), false)
})

test('canAccessProjectScan keeps scans with no project visible to workspace members', () => {
  assert.equal(canAccessProjectScan('member', null, true, false), true)
  assert.equal(canAccessProjectScan('member', undefined, true, false), true)
  assert.equal(canAccessProjectScan('member', '', true, false), true)
  assert.equal(canAccessProjectScan('member', 'project-1', true, false), false)
  assert.equal(canAccessProjectScan('member', 'project-1', true, true), true)
  assert.equal(canAccessProjectScan('owner', 'project-1', true, false), true)
})

test('isProjectRole accepts only viewer and editor', () => {
  assert.equal(isProjectRole('viewer'), true)
  assert.equal(isProjectRole('editor'), true)
  assert.equal(isProjectRole('admin'), false)
  assert.equal(isProjectRole(null), false)
})

test('effectiveProjectRole and canEditProject enforce viewer vs editor on top of workspace roles', () => {
  assert.equal(effectiveProjectRole('owner', true, null), 'owner')
  assert.equal(effectiveProjectRole('admin', true, 'viewer'), 'admin')
  assert.equal(canEditProject('owner', true, null), true)
  assert.equal(canEditProject('admin', true, 'viewer'), true)

  assert.equal(effectiveProjectRole('member', true, 'editor'), 'editor')
  assert.equal(canEditProject('member', true, 'editor'), true)

  assert.equal(effectiveProjectRole('member', true, 'viewer'), 'viewer')
  assert.equal(canEditProject('member', true, 'viewer'), false)

  assert.equal(effectiveProjectRole('member', true, null), null)
  assert.equal(canEditProject('member', true, null), false)

  // Backward compatibility: unrestricted project with no explicit grant defaults to editor.
  assert.equal(effectiveProjectRole('member', false, null), 'editor')
  assert.equal(canEditProject('member', false, null), true)
  // Explicit viewer grant on an unrestricted project still restricts editing.
  assert.equal(effectiveProjectRole('member', false, 'viewer'), 'viewer')
  assert.equal(canEditProject('member', false, 'viewer'), false)
})
