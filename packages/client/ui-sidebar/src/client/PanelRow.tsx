import clsx from 'clsx'
import { focusWithoutRing, IconPinFillRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SidebarPanelMetadata, SidebarRootInjected, SidebarSectionOwnerProps } from './contract/slots.ts'
import css from './SidebarRoot.module.css'

type PanelRowProps =
  Pick<SidebarPanelMetadata, 'id' | 'label'>
  & Pick<SidebarSectionOwnerProps, 'wide'>
  & { rail?: boolean }
  & Pick<PropsRuntime<'sidebar'>, 'usePanelInfo'>
  & Pick<InjectFace<SidebarRootInjected>, 'selectPanel' | 'trackEntryClick'>
  & PropsRenderSlots<'sidebar.panellist.row'> & PropsRenderFactories
  & { pin?: { label: string; tooltip: string; canUnpin: boolean } & Pick<InjectFace<SidebarRootInjected>, 'setPinned'> }

/** Identifies the official panels that report navigation analytics.
 * @param id Registered panel identifier.
 * @returns The analytics category for a tracked panel.
 */
export function officialEntry(id: string): 'plugin' | 'cron' | undefined {
  if (id === 'plugins') return 'plugin'
  return id === 'schedules' ? 'cron' : undefined
}

/** Renders the registered panel row or its default icon and label.
 * @param props Panel metadata, presentation and navigation actions.
 * @returns The panel entry subscribed to its own selection state.
 */
export function PanelRow({
  id, label, wide, rail, pin, usePanelInfo, selectPanel, trackEntryClick, renderSlot, renderFactorySlot,
}: PanelRowProps) {
  const active = usePanelInfo(info => info.activePanelId === id)
  const onOpen = (): void => {
    const entry = officialEntry(id)
    if (entry !== undefined) trackEntryClick({ menu_name: entry, position: 'sidebar' })
    selectPanel(id)
  }
  const button = (
    <Tooltip label={label} grouped={rail} delayMs={500} disabled={wide} side="right" portal={!pin}>
      <button
        type="button"
        className={clsx(css.panelRow, !pin && active && css.panelActive)}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={onOpen}
      >
        <span className={css.panelGlyph} aria-hidden="true">
          {renderFactorySlot('sidebar.panel.icon', { id, size: wide ? 16 : 18, active, rail })}
        </span>
        {wide && (
          <span className={clsx(css.panelTitle, css.wide)}>
            {label}
          </span>
        )}
      </button>
    </Tooltip>
  )
  const fallback = pin ? (
    <div className={clsx(css.panelEntry, wide && css.panelEntryWide, active && css.panelEntryActive)}>
      {button}
      {wide && pin.canUnpin && <Tooltip label={pin.tooltip} side="bottom" align="end" delayMs={500} portal>
        <button type="button" className={css.panelUnpin} aria-label={pin.label} onClick={(event) => {
          const more = event.currentTarget.closest('nav')?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
          if (more) focusWithoutRing(more)
          pin.setPinned(id, false)
        }}>
          <IconPinFillRegular size={14} />
        </button>
      </Tooltip>}
    </div>
  ) : button
  return renderSlot('sidebar.panellist.row', { id, label, wide, rail, active, onOpen }, { entryKey: id, fallback })
}
