/** Window history and navigation for the market, including installed applications. */
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { useEffect, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsHooks, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, RailIcon, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CapabilityHub, ConnectionDialog } from '../../contracts.ts'
import { applicationKey, createDirectory, installed, type Application, type AppDirectory } from './application-directory.ts'
import { registerApplicationInput } from './application-input.ts'
import { AppIcon } from './application-icons.tsx'
import { Applications } from './Applications.tsx'
import styles from '../hub.module.css'

const market = 'actvero-market' as MainPanelId
const sections = ['applications', 'workbenches', 'skills'] as const
type Page = { section: 'applications'; key?: string; title?: string } | { section: 'custom'; id?: string }
  | { section: 'workbenches' | 'skills' | 'connectors' }
type Selection = PropsHooks<{ page: ReturnType<typeof createSnapshotStore<Page>>; directory: AppDirectory['state'] }>
type Locale = PropsLocale<'actvero.hub'>
interface Navigation {
  open(page: Page): void
  detail(app: Application): void
}
type Panel = Selection & Locale & Navigation & PropsRenderFactories
  & Pick<CapabilityHub, 'notify'> & Pick<AppDirectory, 'watch' | 'reload' | 'change' | 'inspect' | 'link' | 'setup'>
  & { openConnector(name: string): void }
  & { prepare: ReturnType<typeof registerApplicationInput>['prepare'] }

function MarketButton({ rail, t, usePanelInfo, show }: PropsRuntime<'sidebar.footer.action'> & Locale & { show(): void }) {
  const active = usePanelInfo(info => info.activePanelId === market)
  if (!rail) return null
  return <Tooltip label={t('market')} grouped portal>
    <button type="button" data-rail-action aria-label={t('market')} aria-current={active ? 'page' : undefined} onClick={show}>
      <RailIcon name="market" />
    </button>
  </Tooltip>
}

function MarketSections({ t, usePage, useDirectory, open, detail }: Locale & Selection & Navigation) {
  const page = usePage(value => value)
  const mine = useDirectory(value => value.apps).filter(installed)
  return <nav className={styles.market} aria-label={t('market')}>
    <h2>{t('market')}</h2>
    {sections.map(id =>
      <Button key={id} aria-current={(page.section === 'custom' ? id === 'applications' : page.section === id && !(page.section === 'applications' && mine.some(app => applicationKey(app) === page.key))) ? 'page' : undefined}
        onClick={() => open({ section: id })}>
        <RailIcon name={id} size={17} />{t(id)}
      </Button>)}
    {mine.length > 0 && <><h3>{t('myApps')}</h3>
      {mine.map(app => <Button key={applicationKey(app)} title={app.name}
        aria-current={page.section === 'applications' && page.key === applicationKey(app) ? 'page' : undefined}
        onClick={() => detail(app)}>
        <AppIcon app={app} small /><span>{app.name}</span>
      </Button>)}
    </>}
  </nav>
}

function MarketPanel({
  t, usePage, useDirectory, renderFactorySlot, notify, open, detail, watch, reload, change, inspect, link, prepare, setup, openConnector,
}: Panel) {
  const page = usePage(value => value)
  const directory = useDirectory(value => value)
  const [dialog, setDialog] = useState<string>()
  const [query, setQuery] = useState('')
  useEffect(watch, [watch])
  useEffect(() => { setDialog(undefined) }, [page])
  const close = () => { setDialog(undefined); reload() }
  if (page.section === 'custom') {
    const show = (id?: string, title?: string) => open(id
      ? { section: 'applications', key: 'service/' + id, ...(title ? { title } : {}) }
      : { section: 'applications' })
    return renderFactorySlot('actvero.catalog.page', {
      selected: 'connectors', notify,
      connectionDialog: {
        kind: 'custom', ...(page.id ? { id: page.id } : {}),
        close: () => show(page.id, directory.apps.find(app => app.kind === 'service' && app.id === page.id)?.name),
        finish: (item) => { reload(); show(item?.id, item?.name) },
      },
    })
  }
  if (page.section !== 'applications') return renderFactorySlot('actvero.catalog.page', { selected: page.section, notify })
  const connectionDialog: ConnectionDialog | undefined = dialog ? { kind: 'platform', id: dialog, close } : undefined
  return <>
    <Applications t={t} directory={directory} key={page.key} selected={page.key} reload={reload} setup={setup}
      renderFactorySlot={renderFactorySlot} openConnector={openConnector} change={change}
      query={query} setQuery={setQuery} custom={id => open(id ? { section: 'custom', id } : { section: 'custom' })}
      detail={detail} inspect={inspect} link={link} prepare={prepare} configure={setDialog} back={() => open({ section: 'applications' })}
      allServices={() => open({ section: 'connectors' })} />
    {connectionDialog && renderFactorySlot('actvero.catalog.page', { selected: 'connectors', notify, connectionDialog })}
  </>
}

/**
 * Mount the market, its history, and the shared application selectors.
 * @param ctx - Owning client plugin scope.
 * @param notify - Capability operation feedback.
 * @returns Shared market navigation and connector insertion actions.
 */
export function registerMarket(ctx: Context, notify: CapabilityHub['notify']): {
  insertService: CapabilityHub['insertService']
  open(page: Page): void
} {
  const page = createSnapshotStore<Page>({ section: 'applications' })
  const directory = createDirectory(ctx, notify)
  const { prepare, insertService } = registerApplicationInput(ctx, directory, notify)
  const t = ctx.locale.bind('actvero.hub')
  const show = () => { ctx.layout.selectPanel(market) }
  const open = (target: Page) => { page.set(target); show() }
  const detail = (app: Application) => open({ section: 'applications', key: applicationKey(app), title: app.name })
  const hooks = { page, directory: directory.state }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: market, locale: 'actvero.hub',
    inject: () => ({
      hooks, notify, open, detail, prepare, inspect: directory.inspect, link: directory.link,
      setup: directory.setup, openConnector: (name: string) => {
        const navigation = ctx.get('pluginNavigation')
        if (navigation) navigation.openBundle('@deepseek-ai/dsh-' + name)
        else notify(t('setupConnectorMissing'))
      },
      watch: directory.watch, change: directory.change, reload: directory.reload,
    }),
  }, MarketPanel))
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: market, locale: 'actvero.hub', label: () => t('market'),
    inject: () => ({ show }),
  }, MarketButton))
  ctx.slots.inject('sidebar.secondary', () => ctx.slots.register({
    name: 'sidebar.secondary', key: market, locale: 'actvero.hub',
    inject: () => ({ hooks, open, detail }),
  }, MarketSections))
  ctx.inject(['panelHistory'], scope => scope.effect(() => scope.panelHistory.register([market], {
    getSnapshot: page.getSnapshot, subscribe: page.subscribe,
    same: (a: Page, b: Page) => a.section === 'custom' ? b.section === 'custom' && a.id === b.id
      : a.section === b.section && (a.section !== 'applications' || (b.section === 'applications' && a.key === b.key)),
    getTitle: (target: Page) => target.section === 'custom' ? t(target.id ? 'appEdit' : 'appCreateServer')
      : target.section === 'applications' && target.title ? target.title : t(target.section), open,
  })))
  return { insertService, open }
}
