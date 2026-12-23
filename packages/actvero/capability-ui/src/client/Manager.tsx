import { zh,en } from './locales.ts'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { registerMarket } from './Market.tsx'
import { selectors } from './selectors.ts'
import { type Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRuntime, PropsRenderFactories, PropsHooks, FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useCallback,useState } from 'react'
import { RailIcon,Toast,IconWarningOutlineRegular,Button,IconChevronLeftOutlineMedium,IconAgentPresetOutlineMedium,IconSkillOutlineMedium,IconSkillOutlineRegular,IconLinkOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CapabilityTab,CapabilityBackNavigation,ConnectionDialog } from '../contracts.ts'
import styles from './hub.module.css'
declare module '@deepseek-ai/dsh-client-ui-slots/client'{interface LocaleNamespaceMap{ 'actvero.hub':keyof typeof zh }}
function HomeIcon() {
  return <RailIcon name="home" />
}
function CapabilityIcon({ size, rail }: PropsRuntime<'sidebar.panellist'>) {
  return rail ? <RailIcon name="capabilities" /> : <IconSkillOutlineRegular size={size} />
}
interface Notice { text:string;tone?:'success';seq:number }
function CapabilityToast({ useNotice, dismiss }: PropsHooks<{
  notice: { getSnapshot: () => Notice | null; subscribe: (fn: () => void) => () => void }
}> & { dismiss: () => void }) {
  const notice = useNotice(v => v)
  return notice
    ? <Toast key={notice.seq} text={notice.text} tone={notice.tone} icon={<IconWarningOutlineRegular/>} onDone={dismiss}/>
    : null
}
class Hub {
  private notice:Notice|null=null;private noticeSequence=0;private noticeListeners=new Set<()=>void>()
  noticeSnapshot=()=>this.notice;noticeSubscribe=(fn:()=>void)=>{this.noticeListeners.add(fn);return()=>{this.noticeListeners.delete(fn)}}
  dismiss=()=>{this.notice=null;for(const fn of this.noticeListeners)fn()}
  notify=(text:string,tone?:'success')=>{this.notice={ text,...(tone?{ tone }:{}),seq:++this.noticeSequence };for(const fn of this.noticeListeners)fn()}
  private selected:CapabilityTab='experts';private listeners=new Set<()=>void>()
  constructor(private ctx:Context){}
  getSnapshot=()=>this.selected
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return()=>{this.listeners.delete(fn)}}
  open(tab:CapabilityTab){this.selected=tab;for(const fn of this.listeners)fn();this.ctx.layout.selectPanel('actvero-capabilities' as MainPanelId)}
}
type CatalogPage = {
  selected: CapabilityTab | 'workbenches'
  connectionDialog?: ConnectionDialog
  open?: (tab: CapabilityTab) => void
  notify(text: string, tone?: 'success'): void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** Shared manager host for the capability center and the market. */
    'actvero.catalog.page': {
      scope: 'root'
      props: CatalogPage
      locale: 'actvero.hub'
      children: { 'actvero.capability.content': { kind: 'keyed'; scope: 'root' } }
    }
  }
}

function Panel({ renderFactorySlot, useSelected, open, notify }: PropsRenderFactories &
  PropsHooks<{ selected: Pick<Hub, 'getSnapshot' | 'subscribe'> }> & Required<Pick<CatalogPage, 'open' | 'notify'>>) {
  return renderFactorySlot('actvero.catalog.page', { selected: useSelected(value => value), open, notify })
}

function Catalog({ renderSlot, t, selected, open, notify, connectionDialog }: FactoryComponentPropsOf<'actvero.catalog.page'>) {
  const [navigation,setNavigation]=useState<(CapabilityBackNavigation&{ tab:CatalogPage['selected'] })>()
  const setBackNavigation = useCallback((value: CapabilityBackNavigation | undefined) =>
    setNavigation(current => value ? { ...value, tab: selected } : current?.tab === selected ? undefined : current), [selected])
  const back=navigation?.tab===selected?navigation:undefined
  const tabIds=['experts','skills','connectors'] as const
  const content = renderSlot('actvero.capability.content', { setBackNavigation, notify, market: !open, connectionDialog }, {
    entryKey: selected, fallback: <div className={styles.empty}>{t('upcoming')}</div>,
  })
  if (selected === 'workbenches' || connectionDialog || (!open && selected === 'skills')) return content
  return <section className={styles.page}>
    <div className={styles.navigation}>{back?<Button autoFocus id="capability-back" className={styles.back} variant="ghost" onClick={back.onBack}><IconChevronLeftOutlineMedium/>{back.label}</Button>:!open ? <h1 className={styles.heading} id="market-heading">{t(selected)}</h1> : <div className={styles.tabs} role="tablist" aria-label={t('hub')}>
      {tabIds.map((tab,i)=>{const Icon=tab==='experts'?IconAgentPresetOutlineMedium:tab==='skills'?IconSkillOutlineMedium:IconLinkOutlineMedium
        return <Button key={tab} id={`capability-${tab}`} role="tab" aria-controls="capability-content" aria-selected={selected===tab} tabIndex={selected===tab?0:-1} variant={selected===tab?'primary':'ghost'} onClick={()=>open(tab)} onKeyDown={(event)=>{const next=event.key==='ArrowRight'?(i+1)%3:event.key==='ArrowLeft'?(i+2)%3:event.key==='Home'?0:event.key==='End'?2:-1;if(next<0)return;event.preventDefault();open(tabIds[next]);event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()}}><Icon/>{t(tab)}</Button>})}
    </div>}</div>
    <div className={styles.content} role={open ? 'tabpanel' : 'region'} id="capability-content"
      aria-labelledby={back ? 'capability-back' : open ? `capability-${selected}` : 'market-heading'}>
      {content}
    </div>
  </section>
}
export const inject=['slots','locale','layout','commandUi','sessions','conversation','remote','remote.skills']
export function apply(ctx:Context){
  const scope=ctx
  {
    const hub = new Hub(scope)
    scope.effect(()=>scope.locale.register('actvero.hub',{ zh,en }));const t=scope.locale.bind('actvero.hub')
    scope.inject(['panelHistory'], child => child.effect(() => child.panelHistory.register(['actvero-capabilities' as MainPanelId], {
      getSnapshot: hub.getSnapshot, subscribe: hub.subscribe, same: Object.is,
      getTitle: (tab: CapabilityTab) => t(tab), open: (tab: CapabilityTab) => hub.open(tab),
    })))
    scope.slots.inject('sidebar.home', () => scope.slots.register({ name: 'sidebar.home' }, HomeIcon))
    scope.slots.inject('sidebar.panellist',()=>scope.slots.register({ name:'sidebar.panellist',id:'actvero-capabilities' as MainPanelId,order:-10,label:()=>t('hub') },CapabilityIcon))
    selectors(scope)
    scope.slots.inject('shell.overlay',()=>scope.slots.register({ name:'shell.overlay',id:'actvero-capability-toast',inject:()=>({ hooks:{ notice:{ getSnapshot:hub.noticeSnapshot,subscribe:hub.noticeSubscribe } },dismiss:hub.dismiss }) },CapabilityToast))
    scope.effect(() => scope.slots.registerFactory({
      name: 'actvero.catalog.page', scope: 'root', locale: 'actvero.hub',
      children: { 'actvero.capability.content': { kind: 'keyed', scope: 'root' } },
    }, Catalog))
    const insertService = registerMarket(scope, hub.notify)
    scope.effect(() => scope.reflect.provide('capabilityHub', {
      open: (tab: CapabilityTab) => hub.open(tab), notify: hub.notify, insertService,
    }))
    scope.slots.inject('main',()=>scope.slots.register({ name:'main',key:'actvero-capabilities' as MainPanelId,locale:'actvero.hub',inject:()=>({ hooks:{ selected:{ getSnapshot:hub.getSnapshot,subscribe:hub.subscribe } },notify:hub.notify,open:(tab:CapabilityTab)=>hub.open(tab) }) },Panel))
  }
}
