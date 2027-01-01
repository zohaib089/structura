import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { CANARY_GRAPH_PATH } from '@atlasmith/engine'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const bin = join(here, '../src/bin.ts')
const tsxCli = require.resolve('tsx/cli')

test('stdio initialize, tools/list, and tools/call list_modules', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [tsxCli, bin, 'mcp', '--graph', CANARY_GRAPH_PATH],
    cwd: join(here, '..'),
    stderr: 'pipe'
  })
  const client = new Client({ name: 'mcp-stdio-test', version: '0.0.0' })
  await client.connect(transport)
  try {
    const tools = await client.listTools()
    const names = tools.tools.map(tool => tool.name).sort()
    assert.deepEqual(names, [
      'architecture_findings',
      'change_scope_check',
      'docs_status',
      'entry_points',
      'file_deps',
      'git_history',
      'impact_lite',
      'list_modules',
      'path_between',
      'plan_imports',
      'project_health',
      'propose_rules',
      'suggest_fixes',
      'symbol_lookup'
    ])
    const result = CallToolResultSchema.parse(
      await client.callTool({ name: 'list_modules', arguments: {} })
    )
    assert.equal(result.isError, undefined)
    const text = result.content[0]
    assert.equal(text?.type, 'text')
    const parsed = JSON.parse(text.type === 'text' ? text.text : '') as { modules: unknown[] }
    assert.ok(Array.isArray(parsed.modules))
    assert.equal(parsed.modules.length, 0)
    const scope = CallToolResultSchema.parse(
      await client.callTool({ name: 'change_scope_check', arguments: { plan: ['lib/**'], files: ['src/app.ts'] } })
    )
    assert.equal(scope.isError, undefined)
    const scopeText = scope.content[0]
    const checked = JSON.parse(scopeText?.type === 'text' ? scopeText.text : '') as { outOfPlan: { path: string }[]; untouchedPlan: string[] }
    assert.deepEqual(checked.outOfPlan.map(change => change.path), ['src/app.ts'])
    assert.deepEqual(checked.untouchedPlan, ['lib/**'])
    const planned = CallToolResultSchema.parse(
      await client.callTool({ name: 'plan_imports', arguments: { file: 'src/app.ts', imports: ['left-pad', './nope'] } })
    )
    assert.equal(planned.isError, undefined)
    const plannedText = planned.content[0]
    const plan = JSON.parse(plannedText?.type === 'text' ? plannedText.text : '') as {
      summary: { external: number; unresolved: number; ok: boolean }
    }
    assert.equal(plan.summary.external, 1)
    assert.equal(plan.summary.unresolved, 1)
    assert.equal(plan.summary.ok, false)
  } finally {
    await client.close()
  }
})
