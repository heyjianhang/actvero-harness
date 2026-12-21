/** Exercise native MCP discovery, sandboxed actions, and offline result replay. */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser } from 'playwright'
import { expect, it } from 'vitest'
import { LlmAdapter, ToolCallId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import * as mcp from '@deepseek-ai/dsh-mcp-client'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { fixtureUserPrompts, launchWebScaffold, readPersistedEvents, recordFixture, watchConsole, webSnapshotMode } from './scaffold.ts'
import { connectFreshWorkspace, newEnglishPage } from './support.ts'

const fixture = fileURLToPath(new URL('../../../snapshots/web/actvero-mcp-apps/session.v4.jsonl', import.meta.url))
const provider = 'mcp-app-fixture'
const name = 'mcp__sample__report'

class AppAdapter extends LlmAdapter {
  private calls = 0
  override async listModels() { return [{ provider, id: 'fixture', name: 'Fixture' }] }
  override async *stream(): AsyncIterable<StreamChunk> {
    if (this.calls++ === 0) {
      const id = ToolCallId('report')
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: '{}' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: '{}' } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = '报表已生成。'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it.skipIf(webSnapshotMode() === 'record')('keeps the same App in full screen and restores its snapshot after disconnect', async () => {
  const existing = existsSync(fixture)
  if (!existing && webSnapshotMode() !== 'refresh') throw new Error('Missing MCP Apps recording')
  const prompt = existing ? fixtureUserPrompts(await readFile(fixture, 'utf8'))[0] : '打开示例报表。'
  if (!prompt) throw new Error('Missing recorded prompt')
  const scaffold = await launchWebScaffold(existing ? { replayFixture: fixture, replayProviders: [
    { id: provider, name: provider, models: [{ id: 'fixture', name: 'Fixture', contextWindow: 128_000 }] },
  ] } : {})
  let browser: Browser | undefined
  try {
    const plugin = scaffold.ctx.plugin(mcp, {
      transport: 'stdio', serverName: 'sample', command: 'node', cwd: '.',
      args: ['packages/actvero/connectors/tests/app-fixture.mjs'],
      failOnStartupError: true, reconnect: { enabled: false },
    })
    await plugin
    expect(scaffold.ctx.tools.get(name)).toBeDefined()
    expect(scaffold.ctx.tools.get('mcp__sample__detail')).toBeUndefined()
    if (!existing) scaffold.ctx.effect(() => scaffold.ctx.llm.registerAdapter([provider], new AppAdapter()))
    await scaffold.ctx.agentDefaultModel.saveSelection({ provider, model: 'fixture' })
    browser = await chromium.launch()
    const page = await newEnglishPage(browser)
    const errors = watchConsole(page)
    await page.goto(scaffold.authenticatedUrl, { waitUntil: 'load' })
    await connectFreshWorkspace(page, scaffold.workspaceCwd)
    const settled = scaffold.whenTurnSettled()
    const input = page.locator('[data-composer-input]').first()
    await input.fill(prompt)
    await input.press('Enter')
    const sessionId = await settled
    const agent = scaffold.ctx.agents.get(sessionId)!
    const event = agent.session.snapshotEvents().find(event => event.type === 'tool/result')
    expect(event?.data).toMatchObject({ meta: { mcpApp: { tool: 'report', server: 'sample' } } })
    expect(JSON.stringify(event)).not.toContain('private-label')
    expect(JSON.stringify(event)).not.toContain('<script>')
    await scaffold.ctx.sessions.flush(agent.session)
    expect(await readPersistedEvents(scaffold, sessionId)).toEqual(agent.session.snapshotEvents())
    const card = page.getByRole('article', { name: 'Interactive app' })
    const outer = card.frameLocator('iframe')
    const view = outer.frameLocator('iframe')
    await view.getByText('private-label 42').waitFor({ timeout: 8000 })
    expect(await card.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts')
    expect(await outer.locator('iframe').getAttribute('sandbox')).toBe('allow-scripts')
    const expand = card.getByRole('button', { name: 'Full screen', exact: true })
    const close = card.getByRole('button', { name: 'Exit full screen' })
    const frame = card.locator('iframe')
    expect((await card.innerText()).trim()).toBe('')
    await page.mouse.move(0, 0)
    await expect.poll(() => expand.evaluate(el => getComputedStyle(el).opacity)).toBe('0')
    await view.getByText('0', { exact: true }).click()
    await expect.poll(() => expand.evaluate(el => getComputedStyle(el).opacity)).toBe('1')
    const inline = (await frame.boundingBox())!
    expect((await expand.boundingBox())!.x).toBeGreaterThanOrEqual(inline.x + inline.width)
    await expand.click()
    await close.waitFor()
    const enlarged = (await frame.boundingBox())!
    expect(enlarged.width).toBeGreaterThan(inline.width)
    expect(enlarged.height).toBe(inline.height)
    const exit = (await close.boundingBox())!
    expect(exit.y + exit.height).toBeLessThanOrEqual(enlarged.y)
    await view.getByText('1', { exact: true }).click()
    await page.keyboard.press('Escape')
    await expand.waitFor({ timeout: 3000 })
    await view.getByText('2', { exact: true }).waitFor()
    await page.mouse.move(0, 0)
    await expand.focus()
    await page.keyboard.press('Enter')
    await close.waitFor()
    await view.getByText('Details', { exact: true }).click()
    const permission = page.getByRole('dialog', { name: 'Confirm app request' })
    await permission.waitFor()
    await page.keyboard.press('Escape')
    await permission.waitFor({ state: 'hidden' })
    await view.getByText('Unavailable').waitFor()
    await close.click()
    await view.getByText('2', { exact: true }).waitFor()
    for (const action of ['Cancel', 'Allow once']) {
      await view.getByText('Details', { exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: action }).click()
      await view.getByText(action === 'Cancel' ? 'Unavailable' : 'Details received').waitFor({ timeout: 5000 })
    }
    for (const [method, params] of [
      ['resources/read', { uri: 'ui://fixture/report' }],
      ['ui/update-model-context', { structuredContent: { selected: 42 } }],
    ] as const) {
      await view.locator('body').evaluate((body, request) => {
        body.removeAttribute('data-reply')
        const receive = (event: MessageEvent<{ id?: unknown; result?: unknown } | null>) => {
          if (event.data?.id !== 'action') return
          window.removeEventListener('message', receive)
          body.dataset.reply = JSON.stringify(event.data.result ?? null)
        }
        window.addEventListener('message', receive)
        window.parent.postMessage({ jsonrpc: '2.0', id: 'action', ...request }, '*')
      }, { method, params })
      await page.getByRole('dialog').getByRole('button', { name: 'Allow once' }).click()
      const result = await view.locator('body[data-reply]').getAttribute('data-reply', { timeout: 5000 })
      if (method === 'resources/read') expect(result).toContain('text/html;profile=mcp-app')
      else expect(result).toBe('{}')
    }
    await scaffold.ctx.sessions.flush(agent.session)
    expect(agent.session.snapshotEvents().at(-1)).toMatchObject({
      type: 'agent/inbox/spliced', data: { target: 'next-step' },
    })
    if (webSnapshotMode() === 'refresh') await recordFixture(scaffold, sessionId, fixture)
    await plugin.dispose()
    await page.reload({ waitUntil: 'load' })
    await page.setViewportSize({ width: 390, height: 844 })
    await view.getByText('private-label 42').waitFor({ timeout: 8000 })
    const narrow = (await expand.boundingBox())!
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(390)
    await expand.click()
    await close.waitFor()
    await page.mouse.click(5, 5)
    await expand.waitFor({ timeout: 3000 })
    await view.getByText('Details', { exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Allow once' }).click()
    await card.getByRole('alert').waitFor({ timeout: 5000 })
    expect(errors.pageErrors).toEqual([])
  } catch (error) {
    const page = browser?.contexts()[0]?.pages()[0]
    if (page) console.error((await page.locator('body').innerText()).slice(-1400))
    throw error
  } finally {
    try { await browser?.close() } finally { await scaffold.close() }
  }
})
