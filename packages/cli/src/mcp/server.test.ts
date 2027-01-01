import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { readGraph } from '@atlasmith/engine'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGraphMcpServer } from './server.js'

test('MCP server registers entry_points and the upgraded tools as read-only', async () => {
  const graph = readGraph(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../engine/schema-fixtures/v1.0.0.graph.json'), 'utf8')).graph
  const server = createGraphMcpServer(graph)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '0.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  try {
    const { tools } = await client.listTools()
    const byName = new Map(tools.map(tool => [tool.name, tool]))
    assert.equal(byName.get('entry_points')?.annotations?.readOnlyHint, true)
    assert.ok(byName.get('symbol_lookup')?.inputSchema.properties?.['symbols'])
    assert.ok(byName.get('symbol_lookup')?.inputSchema.properties?.['match'])
    const entries = await client.callTool({ name: 'entry_points', arguments: { limit: 5 } })
    const text = (entries.content as Array<{ text: string }>)[0]?.text ?? ''
    const parsed = JSON.parse(text) as { limit: number; entries: unknown[] }
    assert.equal(parsed.limit, 5)
    assert.ok(Array.isArray(parsed.entries))
    const batch = await client.callTool({ name: 'symbol_lookup', arguments: { symbols: ['main'], match: 'substring' } })
    const batchParsed = JSON.parse((batch.content as Array<{ text: string }>)[0]?.text ?? '') as Array<{ query: string }>
    assert.equal(batchParsed[0]?.query, 'main')
    const pb = await client.callTool({ name: 'path_between', arguments: { from: 'src/app.ts', to: 'src/app.ts' } })
    const pbParsed = JSON.parse((pb.content as Array<{ text: string }>)[0]?.text ?? '') as { reachable: boolean; shortestHops: number }
    assert.deepEqual([pbParsed.reachable, pbParsed.shortestHops], [true, 0])
    assert.equal(byName.get('path_between')?.annotations?.readOnlyHint, true)
    assert.equal(byName.get('project_health')?.annotations?.readOnlyHint, true)
    const health = await client.callTool({ name: 'project_health', arguments: { limit: 2 } })
    const healthParsed = JSON.parse((health.content as Array<{ text: string }>)[0]?.text ?? '') as { limit: number; topHubs: unknown[] }
    assert.equal(healthParsed.limit, 2)
    assert.ok(healthParsed.topHubs.length <= 2)
    const badHealth = await client.callTool({ name: 'project_health', arguments: { limit: 21 } })
    assert.equal(badHealth.isError, true)
    assert.equal(byName.get('git_history')?.annotations?.readOnlyHint, true)
    const history = await client.callTool({ name: 'git_history', arguments: { limit: 3 } })
    const historyParsed = JSON.parse((history.content as Array<{ text: string }>)[0]?.text ?? '') as { schemaVersion: string; warnings: unknown[]; churn: unknown[] }
    assert.equal(historyParsed.schemaVersion, '1.0.0')
    assert.ok(Array.isArray(historyParsed.warnings) && Array.isArray(historyParsed.churn))
    const badHistory = await client.callTool({ name: 'git_history', arguments: { limit: 0 } })
    assert.equal(badHistory.isError, true)
    const bad = await client.callTool({ name: 'symbol_lookup', arguments: {} })
    assert.equal(bad.isError, true)
  } finally {
    await client.close()
    await server.close()
  }
})

test('MCP impact_lite returns an impactedTests section', async () => {
  const graph = readGraph(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../engine/schema-fixtures/v1.0.0.graph.json'), 'utf8')).graph
  const file = graph.nodes.find(node => node.kind === 'file')
  assert.ok(file && file.kind === 'file')
  const server = createGraphMcpServer(graph)
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'impacted-tests', version: '0.0.0' })
  await Promise.all([server.connect(a), client.connect(b)])
  try {
    const response = await client.callTool({ name: 'impact_lite', arguments: { file: file.path } })
    const parsed = JSON.parse((response.content as Array<{ text: string }>)[0]?.text ?? '') as { impactedTests: { schemaVersion: string; tests: unknown[] } }
    assert.equal(parsed.impactedTests.schemaVersion, '1.0.0')
    assert.ok(Array.isArray(parsed.impactedTests.tests))
  } finally {
    await client.close()
    await server.close()
  }
})
