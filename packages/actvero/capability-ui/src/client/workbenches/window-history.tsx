/** Product destinations and controls for the layout's window history. */
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId, PanelHistoryRegistry } from '@deepseek-ai/dsh-client-ui-layout/client'
import { IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsHooks, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkbenchNavigation, WorkbenchObjectLocation } from '../../contracts.ts'
import type { WorkbenchDisplayState, WorkbenchId, WorkbenchInstanceId, WorkbenchObject } from '../../types.ts'
import type { WorkbenchAction, WorkbenchView } from './register.ts'

type Controls = PropsRuntime<'sidebar.history'> & PropsHooks<Pick<PanelHistoryRegistry, 'availability'>>
  & PropsLocale<'actvero.workbenches'> & Pick<PanelHistoryRegistry, 'go'>

function HistoryButtons({ useAvailability, go, t, backShortcut, forwardShortcut }: Controls) {
  const { back, forward } = useAvailability(value => value)
  return <div data-window-history>
    <Tooltip label={back ? t('windowBackTo', { title: back }) : t('windowBack')} shortcutKeys={backShortcut?.keys} side="bottom" portal>
      <button type="button" disabled={back === null} aria-label={t('windowBack')} aria-keyshortcuts={backShortcut?.aria} onClick={() => go(-1)}>
        <IconChevronLeftOutlineRegular size={18} />
      </button>
    </Tooltip>
    <Tooltip label={forward ? t('windowForwardTo', { title: forward }) : t('windowForward')} shortcutKeys={forwardShortcut?.keys} side="bottom" portal>
      <button type="button" disabled={forward === null} aria-label={t('windowForward')} aria-keyshortcuts={forwardShortcut?.aria} onClick={() => go(1)}>
        <IconChevronRightOutlineRegular size={18} />
      </button>
    </Tooltip>
  </div>
}

type Navigation = WorkbenchNavigation<unknown>
type Business = {
  kind: 'business'
  id: string
  instanceId: WorkbenchInstanceId | null
  provider?: symbol
  page?: unknown
  object?: WorkbenchObject
}
type Route = { kind: 'catalog'; source: WorkbenchView['catalogSource'] } | Business

interface WorkbenchHistory {
  view: ObservableSnapshot<WorkbenchView>
  managerPanel: MainPanelId
  businessPanel: MainPanelId
  action: WorkbenchAction
  providers: ReadonlyMap<string, { token: symbol; routes: Navigation }>
  businessBody: ObservableSnapshot<HTMLElement | null>
  observes: (id: string) => boolean
  snapshot: () => WorkbenchDisplayState
  openObject: (target: WorkbenchObjectLocation, signal: AbortSignal) => Promise<void>
  restore: (id: string, instanceId: WorkbenchInstanceId | null, signal: AbortSignal) => Promise<AbortSignal>
}

/** Register Home and workbench routes for the lifetime of the current navigation rail.
 * @param ctx Client services for the two product modules.
 * @param options Catalog, mounted object and opt-in page navigation.
 */
export function registerWindowHistory(ctx: Context, options: WorkbenchHistory): void {
  const { view, managerPanel, businessPanel, action, providers, observes, snapshot, businessBody } = options
  const t = ctx.locale.bind('actvero.workbenches')
  ctx.inject(['panelHistory'], scope => scope.effect(function* () {
    const history = scope.panelHistory
    let epoch = view.getSnapshot().accessEpoch
    yield view.subscribe(() => {
      const current = view.getSnapshot().accessEpoch
      if (current !== epoch) {
        epoch = current
        history.reset()
      }
    })
    const sessions = ctx.uiWorkspace.sessionsView
    const workspaces = ctx.uiWorkspace.workspacesView
    yield history.register<SessionId | null>([null], {
      getSnapshot: () => Object.values(ctx.sessions.list.getSnapshot().byId).find(row => row.retainedBy.mainView)?.id ?? null,
      subscribe: (listener) => {
        const stops = [ctx.sessions.list.subscribe(listener), sessions.subscribe(listener), workspaces.subscribe(listener)]
        return () => stops.forEach(stop => stop())
      },
      same: Object.is, replace: previous => previous === null,
      available: id => id !== null && Boolean(sessions.getSnapshot().byId[id]) && !workspaces.getSnapshot().archivedSessionIds.includes(id),
      getTitle: id => id ? sessions.getSnapshot().byId[id]?.title?.trim() : undefined,
      open: (id) => { if (id !== null) ctx.uiWorkspace.openSession(id) },
    })
    const business = () => ctx.layout.panelInfo.getSnapshot().activePanelId === businessPanel
    const providerFor = (entry: Business) => {
      const registered = providers.get(entry.id)
      return registered?.token === entry.provider ? registered?.routes : undefined
    }
    yield history.register<Route>([managerPanel, businessPanel], {
      ready: () => {
        if (!business()) return true
        const { opened, preparing, accessError, openError } = view.getSnapshot()
        return !!opened && !preparing && !accessError && !openError && (providers.get(opened)?.routes.ready?.() ?? true)
      },
      getSnapshot: () => {
        const { opened, catalogSource, instance } = view.getSnapshot()
        if (!business() || !opened) return { kind: 'catalog', source: catalogSource }
        const provider = providers.get(opened)
        const route: Business = { kind: 'business', id: opened, instanceId: instance?.instanceId ?? null }
        if (provider) return { ...route, provider: provider.token, page: provider.routes.getSnapshot() }
        if (observes(opened) && instance) {
          const state = snapshot()
          if (state.id === opened && state.instanceId === instance.instanceId) route.object = state.object
        }
        return route
      },
      subscribe: (listener) => {
        let stop: (() => void) | undefined
        let subscribed: Navigation | HTMLElement | undefined
        const refresh = () => {
          const { opened, entries } = view.getSnapshot()
          const id = business() && entries.some(item => item.id === opened) ? opened : null
          const provider = id ? providers.get(id)?.routes : undefined
          const body = id && observes(id) ? businessBody.getSnapshot() : null
          const target = provider ?? body ?? undefined
          if (subscribed !== target) {
            stop?.()
            subscribed = target
            if (provider) stop = provider.subscribe(listener)
            else if (body) {
              const observer = new MutationObserver(listener)
              observer.observe(body, { subtree: true, attributes: true, childList: true,
                attributeFilter: ['data-workbench-object', 'data-workbench-object-label'] })
              stop = () => observer.disconnect()
            } else stop = undefined
          }
          listener()
        }
        refresh()
        const offView = view.subscribe(refresh)
        const offBody = businessBody.subscribe(refresh)
        const offPanel = ctx.layout.panelInfo.subscribe(refresh)
        return () => { offPanel(); offBody(); offView(); stop?.() }
      },
      same(a, b) {
        if (a.kind === 'catalog') return b.kind === 'catalog' && a.source === b.source
        if (b.kind !== 'business' || a.id !== b.id || a.instanceId !== b.instanceId || a.provider !== b.provider) return false
        return a.provider ? providerFor(a)?.same(a.page, b.page) === true : a.object?.id === b.object?.id
      },
      replace: (a, b) => a.kind === 'business' && b.kind === 'business' && a.id === b.id
        && a.instanceId === b.instanceId && !a.provider && !a.object && !!b.object,
      available: entry => entry.kind === 'catalog' || (view.getSnapshot().entries.some(item => item.id === entry.id)
        && providers.get(entry.id)?.token === entry.provider && (!entry.object || observes(entry.id))
        && (providerFor(entry)?.available?.(entry.page) ?? true)),
      getTitle: entry => entry.kind === 'catalog' ? t(entry.source === 'platform' ? 'platform' : 'mine')
        : providerFor(entry)?.getTitle?.(entry.page) ?? entry.object?.label
          ?? view.getSnapshot().entries.find(item => item.id === entry.id)?.name,
      open: async (entry, signal) => {
        if (entry.kind === 'catalog') {
          action.selectCatalogSource(entry.source)
          if (business()) action.back()
          return
        }
        if (entry.object && entry.instanceId) {
          await options.openObject({
            workbenchId: entry.id as WorkbenchId, instanceId: entry.instanceId, objectId: entry.object.id,
          }, signal)
          return
        }
        const current = await options.restore(entry.id, entry.instanceId, signal)
        current.throwIfAborted()
        if (entry.provider) {
          const provider = providerFor(entry)
          if (!provider) throw new Error('Workbench navigation provider was unloaded')
          await provider.open(entry.page, current)
        }
      },
      reportError: (error) => {
        ctx.logger.warn('Unable to restore workbench page: %s', error)
        ctx.capabilityHub.notify(t('historyFailed'))
      },
    })
    yield scope.slots.inject('sidebar.history', () => scope.slots.register({
      name: 'sidebar.history', locale: 'actvero.workbenches',
      inject: () => ({ go: (direction: -1 | 1) => history.go(direction), hooks: { availability: history.availability } }),
    }, HistoryButtons))
  }))
}
