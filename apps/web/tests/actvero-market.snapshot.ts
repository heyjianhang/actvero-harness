/** A pending update leaves the installed skill visible and keeps app-only instructions private. */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createUserMessage, LlmAdapter, type StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import { expect, it } from 'vitest'
import { setupFixture } from '../../desktop/tests/ams-setup-fixture.ts'
import { fixtureUserPrompts, launchWebScaffold, recordFixture, webSnapshotMode } from './scaffold.ts'

const directory = fileURLToPath(new URL('../../../snapshots/web/actvero-market', import.meta.url))
const fixture = join(directory, 'session.v4.jsonl')
const provider = 'actvero-market-fixture'

class DirectoryAdapter extends LlmAdapter {
  override async listModels() { return [{ provider, id: 'fixture', name: 'Fixture' }] }
  override async *stream(): AsyncIterable<StreamChunk> {
    const text = '可以用 meeting-minutes 整理会议记录。'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

it.skipIf(webSnapshotMode() === 'record')('advertises the installed standalone skill without exposing private app commands', async () => {
  const existing = existsSync(fixture)
  if (!existing && webSnapshotMode() !== 'refresh') throw new Error('Missing market recording')
  const prompt = existing ? fixtureUserPrompts(await readFile(fixture, 'utf8'))[0] : '我可以用哪个技能整理会议记录？'
  if (!prompt) throw new Error('Missing recorded market input')
  const { market, item, config, first, source, begin, installSkill, publish, second, app } = await setupFixture()
  item.application!.optional_cli = [source]
  config.scope.items.push(first.skill)
  const wizard = await begin()
  await wizard.run(2, 'verify')
  await wizard.finish({ team: 'Snapshot team', region: '华东', token: 'snapshot-credential' }, [source])
  await installSkill()
  publish(second, second)
  const entry = await app()
  expect(entry.installation?.update).toBe(true)
  const send = Object.getOwnPropertyDescriptor(process, 'send')
  const connected = Object.getOwnPropertyDescriptor(process, 'connected')
  const request = (message: { type: string; id: string; action: string; input: Record<string, unknown> }) => {
    if (message.type === 'actvero:skills:request') {
      const result = message.action === 'list' ? market.hostList()
        : market.hostGet(String(message.input.id), String(message.input.versionId))
      void result.then(value => process.emit('message', { type: 'actvero:skills:result', id: message.id, value }, undefined))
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
    if (!existing) ctx.effect(() => ctx.llm.registerAdapter([provider], new DirectoryAdapter()))
    await ctx.agentDefaultModel.saveSelection({ provider, model: 'fixture' })
    const { sessionId } = await ctx.sessionController.create({ cwd: workspaceCwd })
    const agent = ctx.agents.get(sessionId)!
    agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } }))
    await agent.whenIdle()
    const reminders = JSON.stringify(agent.session.snapshotEvents().filter(event => event.type === 'user/message'))
    expect(reminders).toContain('meeting-minutes')
    expect(reminders).not.toContain(entry.skill)
    expect(reminders).not.toContain(source)
    expect(reminders).not.toContain('snapshot-credential')
    expect(reminders).not.toContain('Snapshot team')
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
