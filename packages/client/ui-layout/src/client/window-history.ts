/** Per-window navigation shared by toolbar, keyboard and mouse commands. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { PanelHistory } from './panel-history.ts'
import type { MainPanelId, PanelHistoryRegistry, PanelInfo, PanelRoutes } from './service.ts'

type Panel = MainPanelId | null
type History = Pick<PanelHistory<never>, 'record' | 'title' | 'go' | 'reset' | 'subscribe' | 'cancel'>
type Module = { history: History; report: (error: unknown) => void }

/** Tracks one history per module, including modules that own several main panels. */
export class WindowHistory implements PanelHistoryRegistry {
  readonly availability = createSnapshotStore<{ back: string | null; forward: string | null }>({ back: null, forward: null })
  private readonly modules = new Map<Panel, Module>()
  private active: Module | undefined
  private unsubscribe: (() => void) | undefined
  private readonly stop: () => void
  private scheduled = false
  private disposed = false

  constructor(private readonly panel: HostObservable<PanelInfo>, private readonly warn: (error: unknown) => void) {
    this.stop = panel.subscribe(this.schedule)
  }

  // Selection and destination can be committed by separate stores in the same event.
  private readonly schedule = () => {
    if (this.scheduled || this.disposed) return
    this.scheduled = true
    queueMicrotask(() => {
      this.scheduled = false
      this.sync()
    })
  }

  private sync(): void {
    if (this.disposed) return
    const module = this.modules.get(this.panel.getSnapshot().activePanelId)
    let back: string | null = null
    let forward: string | null = null
    try {
      if (this.active !== module) {
        this.active?.history.cancel()
        this.unsubscribe?.()
        this.active = module
        this.unsubscribe = module?.history.subscribe(this.schedule)
      }
      if (module) {
        module.history.record()
        back = module.history.title(-1)
        forward = module.history.title(1)
      }
    } catch (error) {
      back = null
      forward = null
      this.warn(error)
    }
    const prev = this.availability.getSnapshot()
    if (prev.back !== back || prev.forward !== forward) this.availability.set({ back, forward })
  }

  register<T>(panels: readonly Panel[], routes: PanelRoutes<T>): () => void {
    for (const panel of panels) {
      if (this.modules.has(panel)) throw new Error(`Navigation history already registered for ${panel ?? 'Home'}`)
    }
    const module = { history: new PanelHistory(routes), report: routes.reportError ?? this.warn }
    for (const panel of panels) this.modules.set(panel, module)
    this.schedule()
    return () => {
      module.history.cancel()
      for (const panel of panels) if (this.modules.get(panel) === module) this.modules.delete(panel)
      this.schedule()
    }
  }

  go(direction: -1 | 1): void {
    this.sync()
    const current = this.active
    if (!current || this.disposed) return
    void current.history.go(direction).catch((error) => {
      if (current === this.active && !this.disposed) current.report(error)
    }).then(this.schedule, this.warn)
    this.sync()
  }

  reset(): void {
    for (const module of new Set(this.modules.values())) module.history.reset()
    this.schedule()
  }

  /** Detach the active subscription and ignore queued notifications after teardown. */
  dispose(): void {
    this.disposed = true
    this.stop()
    this.unsubscribe?.()
    this.active?.history.cancel()
    this.modules.clear()
  }
}
