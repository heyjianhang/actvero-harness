import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { expect, it, vi } from 'vitest'
import type { MainPanelId, PanelInfo } from '../src/client/service.ts'
import { WindowHistory } from '../src/client/window-history.ts'

const catalog = 'catalog' as MainPanelId
const business = 'business' as MainPanelId

it('shares a branch across related panels, isolates Home and detaches unloaded routes', async () => {
  const panel = createSnapshotStore<PanelInfo>({ activePanelId: catalog })
  const history = new WindowHistory(panel, vi.fn())
  const route = createSnapshotStore('all')
  const home = createSnapshotStore('session')
  history.register([null], { ...home, same: Object.is, open: home.set })
  const unregister = history.register([catalog, business], { ...route, same: Object.is, getTitle: String, open: route.set })
  expect(() => history.register([business], { ...route, same: Object.is, open: route.set })).toThrow(/already registered/)
  await Promise.resolve()
  panel.set({ activePanelId: business })
  route.set('drawing')
  await Promise.resolve()
  expect(history.availability.getSnapshot()).toEqual({ back: 'all', forward: null })
  panel.set({ activePanelId: null })
  await Promise.resolve()
  home.set('second')
  await Promise.resolve()
  expect(history.availability.getSnapshot().back).toBe('')
  panel.set({ activePanelId: catalog })
  history.go(-1)
  expect(route.getSnapshot()).toBe('all')
  expect(home.getSnapshot()).toBe('second')
  expect(history.availability.getSnapshot().forward).toBe('drawing')
  unregister()
  await Promise.resolve()
  expect(history.availability.getSnapshot().forward).toBeNull()
  history.dispose()
})

it('cancels in-flight restores on module changes and reports a rejected restore once', async () => {
  const panel = createSnapshotStore<PanelInfo>({ activePanelId: business })
  const reportError = vi.fn()
  const history = new WindowHistory(panel, vi.fn())
  const page = createSnapshotStore('first')
  const gate = Promise.withResolvers<undefined>()
  let pending: AbortSignal | undefined
  history.register([business], { ...page, same: Object.is, reportError,
    async open(_, signal) {
      pending = signal
      await gate.promise
      signal.throwIfAborted()
      throw new Error('unavailable')
    },
  })
  await Promise.resolve()
  page.set('second')
  history.go(-1)
  panel.set({ activePanelId: null })
  await Promise.resolve()
  expect(pending?.aborted).toBe(true)
  gate.resolve(undefined)
  panel.set({ activePanelId: business })
  await Promise.resolve()
  history.go(-1)
  await vi.waitFor(() => expect(reportError).toHaveBeenCalledTimes(1))
  expect(history.availability.getSnapshot()).toEqual({ back: '', forward: null })
  history.dispose()
})
