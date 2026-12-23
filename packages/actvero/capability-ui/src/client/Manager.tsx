import { zh, en } from './locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { registerMarket } from './market/Market.tsx'
import { selectors } from './selectors.ts'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsHooks, FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useCallback, useState } from 'react'
import { RailIcon, Toast, IconWarningOutlineRegular, Button, IconChevronLeftOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CapabilityTab, CapabilityBackNavigation, ConnectionDialog } from '../contracts.ts'
import styles from './hub.module.css'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { 'actvero.hub': keyof typeof zh }
}

function HomeIcon() {
  return <RailIcon name="home" />
}

interface Notice { text: string; tone?: 'success'; seq: number }

function CapabilityToast({ useNotice, dismiss }: PropsHooks<{
  notice: { getSnapshot: () => Notice | null; subscribe: (fn: () => void) => () => void }
}> & { dismiss: () => void }) {
  const notice = useNotice(v => v)
  return notice
    ? <Toast key={notice.seq} text={notice.text} tone={notice.tone} icon={<IconWarningOutlineRegular />} onDone={dismiss} />
    : null
}

class ToastStore {
  private notice: Notice | null = null
  private seq = 0
  private listeners = new Set<() => void>()
  snapshot = () => this.notice
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  dismiss = () => {
    this.notice = null
    for (const fn of this.listeners) fn()
  }
  notify = (text: string, tone?: 'success') => {
    this.notice = { text, ...(tone ? { tone } : {}), seq: ++this.seq }
    for (const fn of this.listeners) fn()
  }
}

type CatalogPage = {
  selected: CapabilityTab | 'workbenches'
  connectionDialog?: ConnectionDialog
  notify(text: string, tone?: 'success'): void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** Shared manager host for the market sections. */
    'actvero.catalog.page': {
      scope: 'root'
      props: CatalogPage
      locale: 'actvero.hub'
      children: { 'actvero.capability.content': { kind: 'keyed'; scope: 'root' } }
    }
  }
}

function Catalog({ renderSlot, t, selected, notify, connectionDialog }: FactoryComponentPropsOf<'actvero.catalog.page'>) {
  const [navigation, setNavigation] = useState<(CapabilityBackNavigation & { tab: CatalogPage['selected'] })>()
  const setBackNavigation = useCallback((value: CapabilityBackNavigation | undefined) =>
    setNavigation(current => value ? { ...value, tab: selected } : current?.tab === selected ? undefined : current), [selected])
  const back = navigation?.tab === selected ? navigation : undefined
  const content = renderSlot('actvero.capability.content', { setBackNavigation, notify, market: true, connectionDialog }, {
    entryKey: selected, fallback: <div className={styles.empty}>{t('upcoming')}</div>,
  })
  if (selected === 'workbenches' || connectionDialog || selected === 'skills') return content
  return <section className={styles.page}>
    <div className={styles.navigation}>
      {back
        ? <Button autoFocus id="capability-back" className={styles.back} variant="ghost" onClick={back.onBack}>
          <IconChevronLeftOutlineMedium />{back.label}
        </Button>
        : <h1 className={styles.heading} id="market-heading">{t(selected)}</h1>}
    </div>
    <div className={styles.content} role="region" id="capability-content"
      aria-labelledby={back ? 'capability-back' : 'market-heading'}>
      {content}
    </div>
  </section>
}

export const inject = ['slots', 'locale', 'layout', 'commandUi', 'sessions', 'conversation', 'remote', 'remote.skills']

/**
 * Mount the market, shared notification toast, and conversation capability selectors.
 * @param ctx - Owning client plugin scope.
 */
export function apply(ctx: Context): void {
  const toast = new ToastStore()
  ctx.effect(() => ctx.locale.register('actvero.hub', { zh, en }))
  ctx.slots.inject('sidebar.home', () => ctx.slots.register({ name: 'sidebar.home' }, HomeIcon))
  selectors(ctx)
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'actvero-capability-toast',
    inject: () => ({ hooks: { notice: { getSnapshot: toast.snapshot, subscribe: toast.subscribe } }, dismiss: toast.dismiss }),
  }, CapabilityToast))
  ctx.effect(() => ctx.slots.registerFactory({
    name: 'actvero.catalog.page', scope: 'root', locale: 'actvero.hub',
    children: { 'actvero.capability.content': { kind: 'keyed', scope: 'root' } },
  }, Catalog))
  const market = registerMarket(ctx, toast.notify)
  ctx.effect(() => ctx.reflect.provide('capabilityHub', {
    open: (tab: CapabilityTab) => {
      if (tab === 'skills') market.open({ section: 'skills' })
      else if (tab === 'connectors') market.open({ section: 'connectors' })
      else market.open({ section: 'applications' })
    },
    notify: toast.notify,
    insertService: market.insertService,
  }))
}
