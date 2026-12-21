/** The library recovers authored deliveries without creating a second file store. */
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import { SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { createLiveSession, MemorySessionDataService, restoreCheckpoint } from '@deepseek-ai/dsh-agent-loop-testkit'
import Projections from '@deepseek-ai/dsh-session-projection'
import { expect, it, onTestFinished } from 'vitest'
import { libraryProjection } from '../src/library-projection.ts'
import { libraryKind } from '../src/library.ts'
import { mark, readPreferences } from '../src/client/library/catalog.ts'

it('keeps the latest delivery, its original expert and only the files owned by a fork', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections)
  const handle = await ctx.sessionProjections.register(libraryProjection(ctx))
  const session = await createLiveSession(ctx, { id: SessionId('library') })
  const view = () => ctx.sessionProjections.getProjections(session).values.actveroLibrary
  session.append('actvero/expert', { schemaVersion: 1, selection: {
    snapshotId: 'f0000000-0000-4000-8000-000000000002', id: 'design', name: 'Designer', avatar: '', version: '1',
  } })
  session.append('deliverables/presented', { turn: 1, callId: ToolCallId('one'),
    files: [{ path: 'draft.ts' }, { path: 'one.pdf' }, { path: 'C:\\sites\\demo.HTML' }] })
  session.append('actvero/expert', { schemaVersion: 1, selection: null })
  expect(view()?.map(file => file.author)).toEqual(['Designer', 'Designer'])
  const log = () => ({ events: session.snapshotEvents(), header: session.header,
    inheritedEventCount: session.inheritedEventCount, eventState: 'detached' as const })
  const first = restoreCheckpoint(ctx, {}, log())
  session.append('deliverables/presented', { turn: 2, callId: ToolCallId('two'),
    files: [{ path: 'one.pdf', description: 'revision' }, { path: 'photo.png' }] })
  expect(view()).toMatchObject([
    { name: 'one.pdf', description: 'revision', author: null }, { name: 'demo.HTML', author: 'Designer' }, { name: 'photo.png' },
  ])
  expect(restoreCheckpoint(ctx, first.checkpoint, log()).snapshot.values.actveroLibrary).toEqual(view())
  const stale = { ...first.checkpoint, actveroLibrary: { ...first.checkpoint.actveroLibrary!, ver: 0 } }
  expect(restoreCheckpoint(ctx, stale, log()).snapshot.values.actveroLibrary).toEqual(view())
  const fork = await createLiveSession(ctx, { id: SessionId('fork-library'), seed: session.snapshotEvents(),
    inheritedEventCount: SessionLogOffset(session.snapshotEvents().length), meta: { isSeeded: true } })
  expect(ctx.sessionProjections.getProjections(fork).values.actveroLibrary).toEqual([])
  await handle.dispose()
  expect(view()).toBeUndefined()
})

it('presents just three human-facing content categories', () => {
  expect(['docx', 'XLSX', 'pptx', 'pdf', 'md', 'excalidraw'].map(ext => libraryKind('a.' + ext))).toEqual(Array(6).fill('documents'))
  expect(libraryKind('a.htm')).toBe('sites')
  expect(libraryKind('chart.SVG')).toBe('images')
  expect(libraryKind('chart.svg.js')).toBeUndefined()
})

it('preserves favorites on restore, deduplicates recent items and rejects corrupt preferences', () => {
  const state = mark(mark(readPreferences(null), 'a', 'favorites'), 'a', 'recent')
  expect(mark(state, 'a', 'recent').recent).toEqual(['a'])
  const removed = mark(state, 'a', 'trash')
  expect(removed.recent).toEqual([])
  const restored = mark(readPreferences(JSON.stringify(removed)), 'a', 'trash')
  expect(restored).toEqual({ favorites: ['a'], trash: [], recent: [] })
  expect(() => readPreferences('{"trash":false}')).toThrow()
})
