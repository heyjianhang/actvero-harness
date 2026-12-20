/** Local MCP launch settings stay on the device and resolve only for the selected server. */
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'vitest'
import { normalizeConfig, parseConfigurations } from '../src/local-config.ts'
import { LocalConnectors } from '../src/local-mcp.ts'

test('only explicitly selected host variable names survive a local save and values are resolved at launch', async () => {
  let saved: unknown
  const local = new LocalConnectors({
    load: async () => saved,
    save: async (value) => { saved = structuredClone(value) },
    openExternal: async () => {},
  }, () => {})
  const before = process.env.ACCEPTANCE_LABEL
  const icon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGNwrDhHU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAMOnHFvmx7iTAAAAAElFTkSuQmCC'
  const config = {
    name: 'Acceptance', transport: 'stdio', command: process.execPath,
    args: [fileURLToPath(new URL('./mcp-fixture.mjs', import.meta.url)), '--stdio'],
    env: { ACCEPTANCE_ICON: icon }, envPassthrough: ['ACCEPTANCE_LABEL'],
  }
  try {
    process.env.ACCEPTANCE_LABEL = 'first-launch'
    const row = await local.save(config)
    assert.equal(row.status, 'connected')
    assert.equal((await local.detail(row.id)).icon, icon)
    assert.deepEqual(row.envPassthrough, ['ACCEPTANCE_LABEL'])
    assert.ok(!JSON.stringify(saved).includes('first-launch'))
    const echo = async () => {
      await local.state('conversation')
      const result = await local.call(row.id, 'conversation', 'tools/call', { name: 'echo' }) as { content: { text: string }[] }
      return result.content[0]?.text
    }
    assert.equal(await echo(), 'first-launch')
    await local.enable(row.id, false)
    process.env.ACCEPTANCE_LABEL = 'second-launch'
    await local.enable(row.id, true)
    assert.equal(await echo(), 'second-launch')
    assert.ok(!JSON.stringify(await local.list()).includes('second-launch'))
    const { revision } = await local.authorDetails(row.id)
    await assert.rejects(local.authorSave({ id: row.id, revision, patch: { command: 'other' } }), /credential_review_required/)
    await assert.rejects(local.authorSave({ config }), /unsupported_config_fields/)
    assert.throws(() => parseConfigurations(JSON.stringify(config)), /unsupported_config_fields/)
    for (const keys of [['bad name'], ['__proto__'], ['A', 'a'], 'HOME', ['ACCEPTANCE_ICON']]) {
      assert.throws(() => normalizeConfig({ ...config, envPassthrough: keys }), /invalid_configuration/)
    }
    assert.equal(normalizeConfig({ ...config, transport: 'http', url: 'https://example.test' }).envPassthrough, undefined)
  } finally {
    if (before === undefined) delete process.env.ACCEPTANCE_LABEL
    else process.env.ACCEPTANCE_LABEL = before
    await local.dispose()
  }
})
