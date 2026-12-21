import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadArchitectureFromYaml } from '@atlasmith/engine'
import { INIT_CONFIG_EXISTS_EXIT, runInitConfig } from './init-config-command.js'

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'init-config-'))
  const files: Record<string, string> = {
    'package.json': '{"name":"fixture","type":"module"}',
    'apps/web/src/main.ts': "import { api } from '../../../packages/core/src/api.js'\nexport const run = () => api()\n",
    'packages/core/src/api.ts': "import { log } from '../../util/src/log.js'\nexport const api = () => log('x')\n",
    'packages/util/src/log.ts': 'export const log = (m: string) => m\n',
    'scripts/build.ts': "import { api } from '../packages/core/src/api.js'\napi()\n",
    'index.ts': 'export {}\n'
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

function io(cwd: string) {
  const out: string[] = []
  const err: string[] = []
  return { io: { cwd, stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t) }, out, err }
}

test('init-config --stdout prints a valid, deterministic starter config', async () => {
  const root = fixture()
  try {
    const first = io(root)
    assert.equal(await runInitConfig(['--stdout'], first.io), 0)
    const yaml = first.out.join('')
    assert.ok(yaml.includes('defaultPolicy: deny-undeclared'))
    const arch = loadArchitectureFromYaml(yaml, 'atlasmith.yml')
    assert.ok(arch)
    const names = arch.modules.map(m => m.name)
    assert.deepEqual(names, ['core', 'scripts', 'util', 'web'])
    assert.deepEqual(arch.modules.find(m => m.name === 'web')?.allow, ['core'])
    assert.deepEqual(arch.modules.find(m => m.name === 'core')?.allow, ['util'])
    assert.equal(existsSync(join(root, 'atlasmith.yml')), false)
    const second = io(root)
    await runInitConfig(['.', '--stdout'], second.io)
    assert.equal(second.out.join(''), yaml)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('init-config writes atlasmith.yml, honours --out, refuses to overwrite without --force', async () => {
  const root = fixture()
  const cwd = mkdtempSync(join(tmpdir(), 'init-config-cwd-'))
  try {
    assert.equal(await runInitConfig([root], io(cwd).io), 0)
    const written = readFileSync(join(root, 'atlasmith.yml'), 'utf8')
    assert.ok(loadArchitectureFromYaml(written, 'atlasmith.yml'))
    const again = io(cwd)
    assert.equal(await runInitConfig([root], again.io), INIT_CONFIG_EXISTS_EXIT)
    assert.match(again.err.join(''), /already exists/)
    writeFileSync(join(root, 'atlasmith.yml'), '# old\n' + written)
    assert.equal(await runInitConfig([root, '--force'], io(cwd).io), 0)
    assert.equal(readFileSync(join(root, 'atlasmith.yml'), 'utf8'), written)
    assert.equal(await runInitConfig([root, '--out', 'arch.yml'], io(cwd).io), 0)
    assert.equal(readFileSync(join(cwd, 'arch.yml'), 'utf8'), written)
  } finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cwd, { recursive: true, force: true })
  }
})
