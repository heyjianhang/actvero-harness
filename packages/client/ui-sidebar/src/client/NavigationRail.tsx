import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { Tooltip, TooltipGroup } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { NewSessionButton } from './NewSessionButton.tsx'
import type { SidebarRootComponentProps } from './contract/slots.ts'
import { WindowNavigationControls } from './HeaderLeadingControls.tsx'
import { useQuietScrollbars } from './quiet-scrollbars.ts'
import { createScrollHandoff } from './scroll-handoff.ts'
import { PanelRow } from './PanelRow.tsx'
import css from './NavigationRail.module.css'

/** Fixed module launchers and the conversation browser shared by Home and its keyboard preview.
 * @param props Frame presentation, registered sidebar slots and navigation actions.
 * @returns The permanent rail, optional module pane and Home conversation browser.
 */
export function NavigationRail({ pane, secondaryPanel, usePanels, usePanelInfo, useShortcuts, useRemoteAccess, selectPanel, toggleSidebar,
  startSession, trackEntryClick, renderSlot, renderFactorySlot, windowControlsHost, t }: SidebarRootComponentProps & {
    pane: NonNullable<SidebarRootComponentProps['navigationPane']>
  }) {
  const canStartSession = useRemoteAccess('session/create')
  const panels = usePanels(value => value)
  const panel = usePanelInfo(info => info.activePanelId)
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  const [preview, setPreview] = useState(false)
  const [scrollHandoff] = useState(createScrollHandoff)
  const toolbar = useRef<HTMLDivElement>(null)
  const home = useRef<HTMLButtonElement>(null)
  const browser = useRef<HTMLElement | null>(null)
  const { quiet: quietBars, onPointerEnter: onBrowserPointerEnter, onPointerLeave: onBrowserPointerLeave } = useQuietScrollbars(browser)
  const floating = pane === 'overlay' || preview
  const visible = (!secondaryPanel && pane !== 'closed') || preview
  const secondary = useRef<HTMLElement>(null)
  useEffect(() => { setPreview(false) }, [panel, pane, secondaryPanel])
  useEffect(() => {
    if (!floating) return
    const dismiss = () => {
      setPreview(false)
      if (!preview && pane === 'overlay') toggleSidebar()
    }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node
        && !browser.current?.contains(event.target) && (preview || !secondary.current?.contains(event.target))
        && !home.current?.contains(event.target) && !toolbar.current?.contains(event.target)
        && !event.composedPath().some(target => target instanceof Element && target.matches('[role="menu"],[role="dialog"]'))) dismiss()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="menu"],[role="dialog"]')) return
      dismiss()
      if (secondaryPanel && !preview) toolbar.current?.querySelector<HTMLElement>('[data-sidebar-opener]')?.focus()
      else home.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [floating, pane, preview, secondaryPanel, toggleSidebar])
  const toggle = useCallback(() => {
    setPreview(false)
    toggleSidebar()
  }, [toggleSidebar])
  const newSession = useCallback(() => {
    setPreview(false)
    if (pane === 'overlay') toggleSidebar()
    trackEntryClick({ menu_name: 'new_session', position: 'sidebar' })
    startSession()
  }, [pane, toggleSidebar, trackEntryClick, startSession])
  const controls = <div ref={toolbar} data-navigation-toolbar>
    <WindowNavigationControls renderHistorySlot={renderSlot} toggleSidebar={toggle} startSession={startSession}
      trackEntryClick={trackEntryClick} t={t} useShortcuts={useShortcuts} controls={secondaryPanel ? 'sidebar-module' : 'sidebar-conversations'} expanded={pane !== 'closed'}
      showToggle={panel === null || !!secondaryPanel}
      showNewSession={canStartSession && Boolean(windowControlsHost) && panel === null && !visible} />
  </div>
  return <div className={clsx(css.shell, quietBars && css.quietBars)} data-navigation-shell={pane}>
    <div className={css.chrome} data-window-drag>
      {windowControlsHost === undefined ? controls : windowControlsHost && createPortal(controls, windowControlsHost)}
    </div>
    <TooltipGroup><div className={css.rail} data-navigation-column>
      <nav className={css.entries} aria-label={t('panels.label')}>
        <Tooltip label={t('home')} portal grouped>
          <button ref={home} className={css.icon} type="button" aria-label={t('home')}
            aria-current={panel === null ? 'page' : undefined} aria-controls="sidebar-conversations" data-preview={preview || undefined}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight') {
                event.preventDefault()
                if (!visible) setPreview(true)
                requestAnimationFrame(() => browser.current?.querySelector('button')?.focus())
              }
            }}
            onClick={() => { setPreview(false); if (panel !== null) selectPanel(null) }}>
            {renderSlot('sidebar.home', {})}
          </button>
        </Tooltip>
        {panels.map(({ id, label }) => <PanelRow key={id} id={id} label={label} wide={false} rail
          usePanelInfo={usePanelInfo} selectPanel={selectPanel} renderSlot={renderSlot}
          renderFactorySlot={renderFactorySlot} trackEntryClick={trackEntryClick} />)}
      </nav>
      <div className={css.foot}>
        {renderSlot('sidebar.footer.action', { wide: false, rail: true })}
        {renderSlot('sidebar.settings', { wide: false, rail: true })}
      </div>
    </div></TooltipGroup>
    {secondaryPanel && <aside ref={secondary} id="sidebar-module" className={css.browser}
      hidden={pane === 'closed'} data-floating={pane === 'overlay' || undefined}
      aria-label={panels.find(entry => entry.id === secondaryPanel)?.label ?? t('navigation.label')}>
      {renderSlot('sidebar.secondary', {}, { entryKey: secondaryPanel })}
    </aside>}
    <aside ref={(node) => { browser.current = node; scrollHandoff.bindViewportRef(node) }}
      id="sidebar-conversations" className={css.browser} hidden={!visible} aria-label={t('home')} data-floating={floating || undefined}
      onPointerEnter={onBrowserPointerEnter} onPointerLeave={onBrowserPointerLeave}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (preview && next && !event.currentTarget.contains(next) && !next.closest('[role="menu"],[role="dialog"]')) setPreview(false)
      }}>
      {canStartSession && (
        <div className={css.newSessionRow}>
          <NewSessionButton wide t={t} shortcut={shortcut} onClick={newSession} />
        </div>
      )}
      {renderSlot('sidebar.quickSwitcher', { wide: true, startSession })}
      <div className={css.workspaceSection}>
        {renderSlot('sidebar.workspaces', { wide: visible, expandSidebar: () => setPreview(true) }, { hookContext: scrollHandoff })}
      </div>
    </aside>
  </div>
}
