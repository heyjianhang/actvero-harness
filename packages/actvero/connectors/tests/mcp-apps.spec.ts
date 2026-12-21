/** Desktop MCP discovery and endpoint binding. */
import { test } from 'vitest'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { LocalConnectors } from '../src/local-mcp.ts'

const stdio = {
  name: 'Acceptance', transport: 'stdio', command: process.execPath,
  args: [fileURLToPath(new URL('./mcp-fixture.mjs', import.meta.url)), '--stdio'],
}
test('App discovery retains visibility and a replaced endpoint cannot receive old resource calls', async () => {
  let saved: unknown
  const local = new LocalConnectors({
    load: async () => saved,
    save: async (value) => { saved = structuredClone(value) },
    openExternal: async () => {},
  }, () => {})
  try {
    const row = await local.save({ ...stdio, args: [fileURLToPath(new URL('./app-fixture.mjs', import.meta.url))] })
    const [entry] = await local.snapshot(['app-session'])
    assert.ok(entry)
    const uri = 'ui://fixture/report'
    assert.deepEqual(entry.inventory.tools[0]?._meta, { ui: { resourceUri: uri } })
    assert.deepEqual(entry.inventory.tools[1]?._meta, { ui: { visibility: ['app'] } })
    const result = await local.call(row.id, 'app-session', 'resources/read', { uri }, undefined, entry.binding)
    assert.ok(JSON.stringify(result).includes('text/html;profile=mcp-app'))
    await local.save(stdio, row.id)
    await assert.rejects(local.call(row.id, 'app-session', 'resources/read', { uri }, undefined, entry.binding), /connector_not_enabled/)
  } finally { await local.dispose() }
})
