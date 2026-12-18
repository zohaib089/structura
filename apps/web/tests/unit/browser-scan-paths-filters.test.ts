import { describe, expect, it } from 'vitest'
import { DEFAULT_IGNORE_PATTERNS, HARD_EXCLUDED_NAMES as ENGINE_HARD_EXCLUDES } from '../../../../packages/engine/src/walker/ignore-rules'
import { isSensitiveFileName as engineIsSensitive } from '../../../../packages/engine/src/walker/sensitive'
import {
  DEFAULT_IGNORED_DIRECTORIES,
  DEFAULT_IGNORED_DIRECTORY_SUFFIXES,
  DEFAULT_IGNORED_FILE_NAMES,
  DEFAULT_IGNORED_PREFIXES,
  DEFAULT_IGNORED_SUFFIXES,
  HARD_EXCLUDED_NAMES,
  isIgnoredDirectoryName,
  isSensitiveFileName,
  skipReason
} from '../../src/browser-scan/filters'
import { checkEntryPath } from '../../src/browser-scan/paths'

describe('checkEntryPath', () => {
  it('accepts and cleans relative paths', () => {
    expect(checkEntryPath('src/app.ts')).toEqual({ ok: true, path: 'src/app.ts' })
    expect(checkEntryPath('./src//app.ts')).toEqual({ ok: true, path: 'src/app.ts' })
    expect(checkEntryPath('src\\win\\app.ts')).toEqual({ ok: true, path: 'src/win/app.ts' })
    expect(checkEntryPath('docs/..notes/a..b.md')).toEqual({ ok: true, path: 'docs/..notes/a..b.md' })
  })

  it.each([
    ['/etc/passwd', 'absolute'],
    ['//server/share/a.ts', 'absolute'],
    ['\\\\server\\share\\a.ts', 'absolute'],
    ['C:\\Users\\me\\a.ts', 'drive-letter'],
    ['c:/a.ts', 'drive-letter'],
    ['C:a.ts', 'drive-letter'],
    ['../outside.ts', 'traversal'],
    ['src/../../outside.ts', 'traversal'],
    ['src\\..\\..\\outside.ts', 'traversal'],
    ['a/b/..', 'traversal'],
    ['a\u0000b.ts', 'control-character'],
    ['a\nb.ts', 'control-character'],
    ['', 'empty'],
    ['./', 'empty']
  ])('rejects %j as %s', (raw, reason) => {
    expect(checkEntryPath(raw)).toEqual({ ok: false, reason })
  })

  it('rejects very long and very deep paths', () => {
    expect(checkEntryPath('a/'.repeat(65) + 'f.ts')).toEqual({ ok: false, reason: 'too-deep' })
    expect(checkEntryPath('a'.repeat(1100))).toEqual({ ok: false, reason: 'too-long' })
  })
})

describe('skipReason', () => {
  it('skips folders that are never scanned, at any depth', () => {
    expect(skipReason('.git/config')).toBe('excluded-folder')
    expect(skipReason('packages/a/.git/HEAD')).toBe('excluded-folder')
    expect(skipReason('node_modules/react/index.js')).toBe('default-ignore')
    expect(skipReason('apps/web/dist/main.js')).toBe('default-ignore')
    expect(skipReason('src/__pycache__/a.pyc')).toBe('default-ignore')
  })

  it('skips default-ignored files and keeps similar names', () => {
    expect(skipReason('package-lock.json')).toBe('default-ignore')
    expect(skipReason('vendor/lib.min.js')).toBe('default-ignore')
    expect(skipReason('bundle.js.map')).toBe('default-ignore')
    expect(skipReason('src/build.ts')).toBeNull()
    expect(skipReason('src/distance.ts')).toBeNull()
    expect(skipReason('src/node_modules_notes.md')).toBeNull()
  })

  it('never reads files that may hold secrets', () => {
    for (const name of ['.env', '.env.local', '.env.example', 'server.pem', 'tls.key', 'id_rsa', 'id_ed25519.pub', 'store.p12', 'app.jks', '.npmrc', 'credentials.json', 'SECRETS.JSON', 'vault.kdbx']) {
      expect(skipReason('config/' + name), name).toBe('sensitive-file')
    }
    expect(skipReason('src/environment.ts')).toBeNull()
    expect(skipReason('src/keyboard.ts')).toBeNull()
  })
})

describe('the lists match the engine', () => {
  it('has the same default ignore patterns', () => {
    const fromEngine = new Set(DEFAULT_IGNORE_PATTERNS)
    const ours = new Set([
      ...DEFAULT_IGNORED_DIRECTORIES.map(name => name + '/'),
      '/vendor/',
      ...DEFAULT_IGNORED_DIRECTORY_SUFFIXES.map(suffix => '*' + suffix + '/'),
      ...DEFAULT_IGNORED_FILE_NAMES,
      ...DEFAULT_IGNORED_PREFIXES.map(prefix => prefix + '*'),
      ...DEFAULT_IGNORED_SUFFIXES.map(suffix => '*' + suffix)
    ])
    expect([...ours].sort()).toEqual([...fromEngine].sort())
  })

  it('has the same hard excludes', () => {
    expect([...HARD_EXCLUDED_NAMES]).toEqual([...ENGINE_HARD_EXCLUDES])
    expect(isIgnoredDirectoryName('.git')).toBe(true)
  })

  it('agrees with the engine on sensitive names', () => {
    const names = ['.env', '.env.production', '.envrc', 'env', 'a.pem', 'a.PEM', 'x.key', 'monkey', 'keyboard.ts', 'id_rsa', 'id_rsa.pub', 'id_ed25519', 'credentials', 'credentials.json', 'secrets.json', 'service-account.json', '.npmrc', '.netrc', 'cert.p12', 'a.pfx', 'a.keystore', 'a.jks', 'a.ppk', 'a.kdbx', 'readme.md', 'main.ts', 'package.json']
    for (const name of names) expect(isSensitiveFileName(name), name).toBe(engineIsSensitive(name))
  })

  it('never enters installed-library folders, and drops secret files', () => {
    for (const path of ['lib/python3.12/site-packages/flask/app.py', 'dist-packages/a.py', '__pypackages__/3.12/lib/a.py', '.eggs/a.egg/a.py', 'src/pkg.egg-info/PKG-INFO', 'bower_components/jquery/jquery.js', 'jspm_packages/a.js', '.pnpm-store/v3/files/a', '.yarn/cache/a.zip', 'vendor/github.com/x/y.go', 'ios/Pods/Lib/a.swift', 'Carthage/Build/a', '.bundle/config', '.gradle/caches/a', '.m2/repository/a', '.cargo/registry/a', 'elm-stuff/a', '.dart_tool/package_config.json', '.pub-cache/a', '.stack-work/a', '_build/dev/lib/a/ebin/a.beam']) {
      expect(skipReason(path), path).toBe('default-ignore')
    }
    expect(isIgnoredDirectoryName('my-pkg.egg-info')).toBe(true)
    expect(isIgnoredDirectoryName('.egg-info')).toBe(false)
    for (const path of ['site-packages.ts', 'src/vendor.ts', 'src/deps/a.ex', 'env/a.py']) expect(skipReason(path), path).toBe(null)
    for (const path of ['.env', 'config/.env.production', 'keys/id_rsa', 'certs/server.pem']) expect(skipReason(path), path).toBe('sensitive-file')
  })

  it('skips macOS __MACOSX folders and AppleDouble ._* files', () => {
    expect(isIgnoredDirectoryName('__MACOSX')).toBe(true)
    expect(skipReason('__MACOSX/frontend/src/a.ts')).toBe('default-ignore')
    expect(skipReason('nested/__MACOSX/x.ts')).toBe('default-ignore')
    expect(skipReason('._index.ts')).toBe('default-ignore')
    expect(skipReason('src/._App.vue')).toBe('default-ignore')
    expect(skipReason('.gitignore')).toBe(null)
    expect(skipReason('src/app.ts')).toBe(null)
  })
})
