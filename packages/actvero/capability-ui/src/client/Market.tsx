/** Platform catalogs share one market history independent of local management. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsHooks, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import {
  Button, IconAgentPresetOutlineMedium, IconAppsAddOutlineRegular, IconLinkOutlineMedium,
  IconSkillOutlineMedium, RailIcon, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { CapabilityHub, CapabilityTab } from '../contracts.ts'
import styles from './hub.module.css'

const market = 'actvero-market' as MainPanelId
const sections = [
  ['workbenches', IconAppsAddOutlineRegular],
  ['experts', IconAgentPresetOutlineMedium],
  ['skills', IconSkillOutlineMedium],
  ['connectors', IconLinkOutlineMedium],
] as const
type Section = CapabilityTab | 'workbenches'
type Selection = PropsHooks<{ section: ReturnType<typeof createSnapshotStore<Section>> }>
type Locale = PropsLocale<'actvero.hub'>

function MarketButton({ rail, t, usePanelInfo, show }: PropsRuntime<'sidebar.footer.action'> & Locale & { show(): void }) {
  const active = usePanelInfo(info => info.activePanelId === market)
  if (!rail) return null
  return <Tooltip label={t('market')} grouped portal>
    <button type="button" data-rail-action aria-label={t('market')} aria-current={active ? 'page' : undefined} onClick={show}>
      <RailIcon name="market" />
    </button>
  </Tooltip>
}

function MarketSections({ t, useSection, open }: Locale & Selection & { open(section: Section): void }) {
  const selected = useSection(value => value)
  return <nav className={styles.market} aria-label={t('market')}>
    <h2>{t('market')}</h2>
    {sections.map(([id, Icon]) =>
      <Button key={id} variant="ghost" aria-current={selected === id ? 'page' : undefined} onClick={() => open(id)}>
        <Icon size={16} />{t(id)}
      </Button>)}
  </nav>
}

function MarketPanel({ useSection, renderFactorySlot, notify }: Selection & PropsRenderFactories & Pick<CapabilityHub, 'notify'>) {
  return renderFactorySlot('actvero.catalog.page', { selected: useSection(value => value), notify })
}

/**
 * Mount the fixed launcher, category list and the current platform catalog.
 * @param ctx - Owning client plugin scope.
 * @param notify - Capability operation feedback.
 */
export function registerMarket(ctx: Context, notify: CapabilityHub['notify']): void {
  const section = createSnapshotStore<Section>('workbenches')
  const t = ctx.locale.bind('actvero.hub')
  const show = () => { ctx.layout.selectPanel(market) }
  const open = (id: Section) => { section.set(id); show() }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: market, inject: () => ({ hooks: { section }, notify }),
  }, MarketPanel))
  ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
    name: 'sidebar.footer.action', id: market, locale: 'actvero.hub', label: () => t('market'),
    inject: () => ({ show }),
  }, MarketButton))
  ctx.slots.inject('sidebar.secondary', () => ctx.slots.register({
    name: 'sidebar.secondary', key: market, locale: 'actvero.hub',
    inject: () => ({ hooks: { section }, open }),
  }, MarketSections))
  ctx.inject(['panelHistory'], scope => scope.effect(() => scope.panelHistory.register([market], {
    getSnapshot: section.getSnapshot, subscribe: section.subscribe, same: Object.is,
    getTitle: (id: Section) => t(id), open,
  })))
}
