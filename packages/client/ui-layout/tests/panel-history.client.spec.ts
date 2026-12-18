/** Closed or inaccessible entries cannot redirect later Back and Forward actions. */
import { expect, it } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { PanelHistory } from '../src/client/panel-history.ts'

it('skips removed entries and retains a forward branch until a new destination is visited', async () => {
  const route = createSnapshotStore('a')
  const removed = new Set<string>()
  const history = new PanelHistory({ ...route, same: Object.is, open: route.set, available: id => !removed.has(id) })
  for (const id of ['a', 'b', 'c']) { route.set(id); history.record() }
  removed.add('b')
  await history.go(-1)
  expect(route.getSnapshot()).toBe('a')
  history.record()
  await history.go(1)
  expect(route.getSnapshot()).toBe('c')
  await history.go(-1)
  route.set('d')
  history.record()
  expect(history.next(1)).toBe(-1)
  history.reset()
  expect(history.next(-1)).toBe(-1)
  expect(history.next(1)).toBe(-1)
})

it('replaces an unresolved Home entry and leaves the cursor in place when opening is declined', async () => {
  const route = createSnapshotStore<string | null>(null)
  const history = new PanelHistory({ ...route, same: Object.is, replace: previous => previous === null,
    open: (id) => { if (id !== 'first') route.set(id) },
  })
  history.record()
  route.set('first')
  history.record()
  expect(history.next(-1)).toBe(-1)
  route.set('second')
  history.record()
  await history.go(-1)
  expect(route.getSnapshot()).toBe('second')
  expect(history.next(-1)).toBe(0)
  expect(history.next(1)).toBe(-1)
})

it('restores an asynchronous destination once and preserves Forward through intermediate updates', async () => {
  const selection = createSnapshotStore('a')
  const gate = Promise.withResolvers<undefined>()
  const history = new PanelHistory({ ...selection, same: Object.is, getTitle: value => value,
    async open(value) { selection.set('loading'); await gate.promise; selection.set(value) },
  })
  history.record()
  selection.set('b')
  history.record()
  const pending = history.go(-1)
  history.record()
  expect(history.title(-1)).toBeNull()
  await history.go(-1)
  gate.resolve(undefined)
  await pending
  history.record()
  expect(history.title(1)).toBe('b')
  expect(history.title(-1)).toBeNull()
})

it('leaves the cursor on the last committed selection after a rejected or cancelled restore', async () => {
  const selection = createSnapshotStore('a')
  const history = new PanelHistory({ ...selection, same: Object.is,
    async open(_value, signal) { await Promise.resolve(); signal.throwIfAborted(); throw new Error('unavailable') },
  })
  history.record()
  selection.set('b')
  history.record()
  await expect(history.go(-1)).rejects.toThrow('unavailable')
  expect(history.next(-1)).toBe(0)
  const pending = history.go(-1)
  history.reset()
  await pending
  expect(history.next(-1)).toBe(-1)
  expect(history.next(1)).toBe(-1)
})

it('retains at most 100 committed destinations and ignores an unfinished selection', async () => {
  const selection = createSnapshotStore(0)
  const history = new PanelHistory({ ...selection, same: Object.is, open: selection.set,
    ready: () => selection.getSnapshot() >= 0, getTitle: String })
  for (let index = 0; index <= 100; index++) {
    selection.set(index)
    history.record()
  }
  selection.set(-1)
  history.record()
  expect(history.title(-1)).toBe('99')
  for (let index = 0; index < 99; index++) await history.go(-1)
  expect(selection.getSnapshot()).toBe(1)
  expect(history.next(-1)).toBe(-1)
  expect(history.title(1)).toBe('2')
})
