/** A member enables one approved enterprise tool and receives its gateway result. */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUserMessage, LlmAdapter, ToolCallId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@actvero/dsh-connectors'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { expect, it } from 'vitest'
import { mcpFixture } from '../../desktop/tests/ams-mcp-fixture.ts'
import { fixtureUserPrompts, launchWebScaffold, recordFixture, webSnapshotMode } from './scaffold.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/actvero-ams-mcp', import.meta.url))
const fixture = join(directory, 'session.v4.jsonl')
const provider = 'actvero-ams-mcp-fixture'

class StockAdapter extends LlmAdapter {
  constructor(private readonly tool: () => string) { super() }
  private calls = 0
  override async listModels() { return [{ provider, id: 'fixture', name: 'Fixture' }] }
  override async *stream(): AsyncIterable<StreamChunk> {
    if (this.calls++ === 0) {
      const id = ToolCallId('stock-check')
      const args = '{"sku":"A42"}'
      yield { type: 'block-start', index: 0, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index: 0, id, name: this.tool(), argumentsDelta: args }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name: this.tool(), arguments: args } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    const text = 'A42 的库存为 32 件。'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it.skipIf(webSnapshotMode() === 'record')('exposes only the employee tool enabled in this conversation', async () => {
  const existing = existsSync(fixture)
  if (!existing && webSnapshotMode() !== 'refresh') throw new Error('Missing enterprise MCP recording')
  const prompt = existing ? fixtureUserPrompts(await readFile(fixture, 'utf8'))[0] : '@库存查询 帮我查一下 A42 的库存。'
  if (!prompt) throw new Error('Missing recorded enterprise MCP input')

  const send = Object.getOwnPropertyDescriptor(process, 'send')
  const connected = Object.getOwnPropertyDescriptor(process, 'connected')
  const { market, install, select, gateway } = await mcpFixture()
  const id = await install()
  // Give the recording a stable installation ID across fresh temporary stores.
  const stableId = 'ams-mcp-inventory'
  const request = (message: { type: string; id: string; action: string; input: Record<string, unknown> }) => {
    if (message.type !== 'actvero:mcp:request') return true
    const reply = (value: unknown) => process.emit('message', { type: 'actvero:mcp:result', id: message.id, value }, undefined)
    const input = message.input
    if (message.action === 'snapshot') {
      const rows = market.mcp.snapshot(input.sessions as string[])
      reply(rows.map(row => ({ ...row, id: stableId })))
    } else if (message.action === 'call' && input.id === stableId) {
      void market.mcp.call(id, String(input.sessionId), String(input.method), input.params,
        new AbortController().signal, String(input.binding)).then(reply)
    }
    return true
  }
  Object.defineProperty(process, 'send', { value: request, configurable: true })
  Object.defineProperty(process, 'connected', { value: true, configurable: true })
  let scaffold: Awaited<ReturnType<typeof launchWebScaffold>> | undefined
  try {
    scaffold = await launchWebScaffold({ extraOverlayPath: join(directory, 'cordis.patch.yml'),
      ...(existing ? { replayFixture: fixture, replayProviders: [{ id: provider, name: provider,
        models: [{ id: 'fixture', name: 'Fixture', contextWindow: 128_000 }] }] } : {}),
    })
    const { ctx, workspaceCwd } = scaffold
    let tool = ''
    if (!existing) ctx.effect(() => ctx.llm.registerAdapter([provider], new StockAdapter(() => tool)))
    await ctx.agentDefaultModel.saveSelection({ provider, model: 'fixture' })
    const { sessionId } = await ctx.sessionController.create({ cwd: workspaceCwd })
    const agent = ctx.agents.get(sessionId)!
    await select(id, sessionId)
    await ctx.actveroMcp.refresh()
    const names = ctx.actveroMcp.names(sessionId)
    expect(names).toHaveLength(1)
    tool = names[0]!
    expect(tool).toMatch(/_stock$/)
    agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
    await agent.whenIdle()
    const result = agent.session.snapshotEvents().find(event => event.type === 'tool/result')
    expect(JSON.stringify(result)).toContain('库存 32 件')
    expect(JSON.stringify(result)).not.toContain('never-forward')
    expect(gateway.call).toHaveBeenCalledOnce()
    await ctx.sessions.flush(agent.session)
    if (!existing && webSnapshotMode() === 'refresh') await recordFixture(scaffold, sessionId, fixture)
  } finally {
    try { await scaffold?.close() } finally {
      if (send) Object.defineProperty(process, 'send', send)
      else Reflect.deleteProperty(process, 'send')
      if (connected) Object.defineProperty(process, 'connected', connected)
      else Reflect.deleteProperty(process, 'connected')
    }
  }
})
