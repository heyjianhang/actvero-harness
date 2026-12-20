import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { createLiveSession, MemorySessionDataService, restoreCheckpoint } from '@deepseek-ai/dsh-agent-loop-testkit'
import Projections from '@deepseek-ai/dsh-session-projection'
import { expect,it,onTestFinished } from 'vitest'
import { expertProjection } from '../src/projection.ts'

it('keeps explicit selection intent after cancellation without publishing expert metadata', () => {
  const selection = { snapshotId: 'snapshot', id: 'expert', name: 'Expert', avatar: 'portrait', version: '1.0.0' }
  for (const value of [selection, null]) {
    expect(expertProjection.wire.view({ hasSelection: true, selection: value, started: false })).toEqual({ hasSelection: true })
  }
  expect(expertProjection.wire.view({ hasSelection: false, selection: null, started: false })).toEqual({ hasSelection: false })
  expect(expertProjection.wire.viewSchema.safeParse({ hasSelection: true, selection }).success).toBe(false)
})
const choice={ snapshotId:'f0000000-0000-4000-8000-000000000001',id:'expert-local',name:'Designer',avatar:'',version:'1.0.0' }
it('restores exact selection through native log replay, checkpoints and forks',async()=>{
  const ctx=new Context();onTestFinished(()=>ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections);const handle = await ctx.sessionProjections.register(expertProjection)
  const session=await createLiveSession(ctx, { id: SessionId('expert-source') });session.append('actvero/expert',{ schemaVersion:1,selection:choice });session.append('turn/start',{ turn:1 });session.append('turn/end',{ turn:1,reason:{ kind:'completed' } })
  expect(handle.stateOf(session)).toEqual({ hasSelection:true,selection:choice,started:true })
  const events=session.snapshotEvents()
  const restore=restoreCheckpoint(ctx, {}, { events: events, header: session.header, inheritedEventCount: session.inheritedEventCount, eventState: 'detached' })
  expect(restore.checkpoint.actveroExpert?.val).toEqual({ hasSelection:true,selection:choice,started:true })
  const fork=await createLiveSession(ctx, { id: SessionId('inherited'), seed: session.snapshotEvents(),
    inheritedEventCount: SessionLogOffset(session.snapshotEvents().length), meta: { isSeeded: true } })
  expect(handle.stateOf(fork)?.selection).toEqual(choice)
  session.append('actvero/expert',{ schemaVersion:1,selection:null });expect(handle.stateOf(session)?.selection).toBeNull();expect(handle.stateOf(fork)?.selection).toEqual(choice)
})

it('restores scoped connector intent independently of health and retains it in forks',async()=>{
  const { connectorProjection }=await import('../src/projection.ts');const ctx=new Context();onTestFinished(()=>ctx.fiber.dispose());await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections);const handle = await ctx.sessionProjections.register(connectorProjection)
  const session=await createLiveSession(ctx, { id: SessionId('connector-source') }),choices=[{ scope:'local',id:'local-connection',enabled:false },{ scope:'account-a',id:'remote',enabled:true }];session.append('actvero/connectors',{ schemaVersion:1,choices })
  expect(handle.stateOf(session)?.choices).toEqual(choices)
  const restored=restoreCheckpoint(ctx, {}, { events: session.snapshotEvents(), header: session.header, inheritedEventCount: session.inheritedEventCount, eventState: 'detached' })
  expect(restored.checkpoint.actveroConnectors?.val).toEqual({ choices })
  const fork=await createLiveSession(ctx, { id: SessionId('inherited'), seed: session.snapshotEvents(),
    inheritedEventCount: SessionLogOffset(session.snapshotEvents().length), meta: { isSeeded: true } });session.append('actvero/connectors',{ schemaVersion:1,choices:[] });expect(handle.stateOf(fork)?.choices).toEqual(choices)
})


it('recovers oversized legacy avatars without blocking session restoration', async () => {
  const ctx = new Context();onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections);const handle = await ctx.sessionProjections.register(expertProjection)
  const session = await createLiveSession(ctx, { id: SessionId('expert-oversized-avatar') })
  session.append('actvero/expert', { schemaVersion: 1, selection: { ...choice, avatar: 'x'.repeat(500001) } })
  expect(handle.stateOf(session)?.selection?.avatar).toBe('')
})

it('keeps an accepted imported portrait in the durable selection', async () => {
  const ctx = new Context();onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections);const handle = await ctx.sessionProjections.register(expertProjection)
  const session = await createLiveSession(ctx, { id: SessionId('expert-large-portrait') })
  const avatar = 'data:image/png;base64,' + 'A'.repeat(300_000)
  session.append('actvero/expert', { schemaVersion: 1, selection: { ...choice, avatar } })
  expect(handle.stateOf(session)?.selection?.avatar).toBe(avatar)
})


it('clears ordinary expertise when a workbench expert is selected', async () => {
  const ctx = new Context(); onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections); const handle = await ctx.sessionProjections.register(expertProjection)
  const session = await createLiveSession(ctx, { id: SessionId('workbench-source') })
  session.append('actvero/expert', { schemaVersion: 1, selection: choice })
  session.append('actvero/workbench', { schemaVersion: 1, selection: { id: 'test:board' as import('@actvero/dsh-capability-ui/types').WorkbenchId,
    instanceId: 'f0000000-0000-4000-8000-000000000003' as import('@actvero/dsh-capability-ui/types').WorkbenchInstanceId, name: '看板', version: '1', expert: null } })
  expect(handle.stateOf(session)?.selection).toBeNull()
})
