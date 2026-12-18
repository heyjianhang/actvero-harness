/** Bounded, in-memory navigation for one module in a window. */
import type { PanelRoutes } from './service.ts'

/** Tracks committed destinations and skips ones the module can no longer open. */
export class PanelHistory<T> {
  private entries: { destination: T }[] = []
  private index = -1
  private pending: AbortController | undefined

  constructor(private readonly routes: PanelRoutes<T>) {}

  /** Stop restoring when the owning module is no longer active. */
  cancel(): void {
    this.pending?.abort()
    this.pending = undefined
  }

  /** Clear destinations when the account changes. */
  reset(): void {
    this.cancel()
    this.entries = []
    this.index = -1
  }

  /** Append a newly selected destination and discard any forward branch. */
  record(): void {
    if (this.pending || this.routes.ready?.() === false) return
    const value = this.routes.getSnapshot()
    const previous = this.entries[this.index]
    if (previous) {
      if (this.routes.same(previous.destination, value)) return
      if (this.routes.replace?.(previous.destination, value)) {
        previous.destination = value
        return
      }
    }
    this.entries.splice(this.index + 1, this.entries.length, { destination: value })
    if (this.entries.length > 100) this.entries.shift()
    this.index = this.entries.length - 1
  }

  /** @param listener Receives destination and availability changes while this module is active.
   * @returns Removes the subscription.
   */
  subscribe(listener: () => void): () => void {
    return this.routes.subscribe(listener)
  }

  /** @param direction Backward or forward traversal.
   * @returns The next accessible entry index, or -1 at the end.
   */
  next(direction: -1 | 1): number {
    if (this.pending) return -1
    const current = this.entries[this.index]
    if (!current) return -1
    for (let i = this.index + direction; i >= 0 && i < this.entries.length; i += direction) {
      const entry = this.entries[i]
      if (entry && !this.routes.same(current.destination, entry.destination)
        && (this.routes.available?.(entry.destination) ?? true)) return i
    }
    return -1
  }

  /** @param direction Backward or forward traversal.
   * @returns A destination title, an empty fallback label or null when disabled.
   */
  title(direction: -1 | 1): string | null {
    const entry = this.entries[this.next(direction)]
    return entry ? this.routes.getTitle?.(entry.destination) ?? '' : null
  }

  /** Restore once, suppressing intermediate destinations until the route confirms selection.
   * @param direction Backward or forward traversal.
   * @returns Completion of the restore or cancellation.
   */
  async go(direction: -1 | 1): Promise<void> {
    const target = this.next(direction)
    const entry = this.entries[target]
    if (!entry) return
    const request = new AbortController()
    this.pending = request
    try {
      const opened = this.routes.open(entry.destination, request.signal)
      if (opened) await opened
      if (!request.signal.aborted && this.routes.same(entry.destination, this.routes.getSnapshot())) this.index = target
    } catch (error) {
      if (!request.signal.aborted) throw error
    } finally {
      if (this.pending === request) this.pending = undefined
    }
  }
}
