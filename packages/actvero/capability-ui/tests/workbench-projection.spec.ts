/** Replay preserves the selected object independently of installed providers and rejects unsupported records. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { createLiveSession, MemorySessionDataService, restoreCheckpoint } from '@deepseek-ai/dsh-agent-loop-testkit'
import Projections from '@deepseek-ai/dsh-session-projection'
import { expect, it, onTestFinished } from 'vitest'
import { workbenchProjection } from '../src/workbench-projection.ts'
import type { WorkbenchId, WorkbenchInstanceId } from '../src/types.ts'
import type { WorkbenchObjectId } from '../src/workbench-reference.ts'

const selection = { id: 'test:documents' as WorkbenchId, instanceId: 'f0000000-0000-4000-8000-000000000001' as WorkbenchInstanceId,
  name: '文档', version: '1', expert: null }

async function fixture() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections)
  await ctx.sessionProjections.register(workbenchProjection)
  const session = await createLiveSession(ctx, { id: SessionId('object-replay') })
  return { ctx, session }
}

it('replays legacy selections, object bindings and detach records, retaining object identity in forks', async () => {
  const { ctx, session } = await fixture()
  session.append('actvero/workbench', { schemaVersion: 1, selection })
  expect(ctx.sessionProjections.stateOf(session, 'actveroWorkbench')).toEqual(selection)
  const bound = { ...selection, object: { id: 'document-a' as WorkbenchObjectId, label: '文档 A' } }
  session.append('actvero/workbench', { schemaVersion: 2, selection: bound })
  const restored = restoreCheckpoint(ctx, {}, { events: session.snapshotEvents(), header: session.header, inheritedEventCount: session.inheritedEventCount, eventState: 'detached' })
  expect(restored.checkpoint.actveroWorkbench?.val).toEqual(bound)
  const fork = await createLiveSession(ctx, { id: SessionId('inherited'), seed: session.snapshotEvents(),
    inheritedEventCount: SessionLogOffset(session.snapshotEvents().length), meta: { isSeeded: true } })
  session.append('actvero/workbench', { schemaVersion: 1, selection: null })
  expect(ctx.sessionProjections.stateOf(session, 'actveroWorkbench')).toBeNull()
  expect(ctx.sessionProjections.stateOf(fork, 'actveroWorkbench')).toEqual(bound)
})

it.each([
  { schemaVersion: 3, selection },
  { schemaVersion: 2, selection },
  { schemaVersion: 2, selection: { ...selection, object: { id: '', label: '无效' } } },
  { schemaVersion: 1, selection: { ...selection, object: { id: 'a', label: 'A' } } },
])('refuses unsupported or incomplete persisted bindings: $schemaVersion', async (data) => {
  const { ctx, session } = await fixture()
  session.append('actvero/workbench', { schemaVersion: 1, selection })
  const event = { ...session.snapshotEvents().find(entry => entry.type === 'actvero/workbench')! }
  // Model corrupt JSONL data without weakening the production event union.
  Object.assign(event, { data })
  const { snapshot } = restoreCheckpoint(ctx, {}, {
    events: [event], header: session.header, inheritedEventCount: session.inheritedEventCount, eventState: 'detached',
  })
  expect(snapshot.meta.actveroWorkbench).toMatchObject({ error: true })
})


it('replays the latest explicit expert source without mixing workbench and ordinary experts', async () => {
  const { ctx, session } = await fixture()
  session.append('actvero/workbench', { schemaVersion: 1, selection })
  session.append('actvero/expert', { schemaVersion: 1, selection: { snapshotId: 'f0000000-0000-4000-8000-000000000002', id: 'report', name: '报告专家', avatar: '', version: '1.0.0' } })
  expect(ctx.sessionProjections.stateOf(session, 'actveroWorkbench')).toBeNull()
  session.append('actvero/workbench', { schemaVersion: 1, selection })
  expect(ctx.sessionProjections.stateOf(session, 'actveroWorkbench')).toEqual(selection)
})
