import type { ConnectionDialog } from '@actvero/dsh-capability-ui/client/contracts'
import { CustomFields } from './CustomFields.tsx'
import { CapabilityIdentity } from '@actvero/dsh-capability-ui/client/sources'
import { customZh } from './locales/custom.ts'
import { useEffect, useRef, useState } from 'react'
import { Button, ConfirmDialog, Modal, Switch, IconPlusOutlineMedium, IconCloseOutlineMedium, IconLinkOutlineMedium, IconChevronLeftOutlineMedium, IconChevronRightOutlineMedium, IconSearchOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CustomConfig, CustomView } from '../local-config.ts'
import s from './custom.module.css'
import { FieldInput, Segmented } from './custom-controls.tsx'
type T=(key:keyof typeof customZh)=>string
const req=async<T,>(action:string,input:Record<string,unknown>={}):Promise<T>=>{
  const bridge=window.actveroConnectors
  if(!bridge)throw new Error('connector_host_unavailable')
  return await bridge.request(action,input) as T
}
const blank = (market: boolean): CustomConfig => ({
  name: '', transport: market ? 'stdio' : 'http', url: '', auth: market ? 'headers' : 'none',
  token: '', headers: {}, clientId: '', command: '', args: [], env: {}, cwd: '',
})
function initialPairs(values: Record<string, string>): [string, string][] {
  return Object.keys(values).length ? Object.entries(values) : [['', '']]
}
function pairs(rows: [string, string][]) {
  const filled = rows.filter(([key, value]) => key.trim() || value)
  if (filled.some(([key]) => !key.trim()) || new Set(filled.map(([key]) => key.toLowerCase())).size !== filled.length)
    throw new Error('invalid_configuration')
  return Object.fromEntries(filled)
}
type Draft={ token:string;items:{ index:number;name:string;transport:string;conflict:boolean }[] }
function message(e:unknown,t:T){const code=e instanceof Error?e.message:typeof e==='string'?e:'';if(code.startsWith('json_syntax_line_'))return t('cmJsonError')+code.slice(17);return t(({ invalid_configuration:'cmInvalid',name_required:'cmNameError',url_required:'cmUrlError',invalid_url:'cmUrlError',command_required:'cmCommandError',token_required:'cmTokenError',connection_timeout:'cmTimeout',connection_failed:'cmConnectError',authorization_required:'cmAuthError',storage_unavailable:'cmStorageError',storage_invalid:'cmStorageInvalid',secure_storage_unavailable:'cmStorageError',secure_storage_invalid:'cmStorageInvalid',unsupported_config_fields:'cmUnsupported',unsupported_transport:'cmUnsupported',unsupported_auth:'cmUnsupported',reserved_header:'cmUnsupported',name_conflict:'cmDuplicate',preview_expired:'cmExpired',authorization_expired:'cmExpired',command_not_found:'cmCommandMissing' } as Record<string,keyof typeof customZh>)[code]??'cmFailure')}
/**
 * Edit device-local MCP connections in the market or settings dialog.
 * @param props Navigation callbacks, locale and initial server selection.
 * @returns Inline form or connection manager dialog.
 */
export function CustomMcp({ onClose,t,initialItem,market,startInForm=false }:{
  onClose:()=>void
  t:T
  market?:Extract<ConnectionDialog,{ kind:'custom' }>
  initialItem?:CustomView
  startInForm?:boolean
}){
  const [page,setPage]=useState<'list'|'form'>('list'),[tab,setTab]=useState<'form'|'json'>('form'),[items,setItems]=useState<CustomView[]>([]),[loading,setLoading]=useState(true),[query,setQuery]=useState('')
  const [config,setConfig]=useState<CustomConfig>(()=>blank(!!market)),[edit,setEdit]=useState<CustomView>()
  const [headers,setHeaders]=useState<[string,string][]>([]),[env,setEnv]=useState<[string,string][]>([])
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[confirm,setConfirm]=useState(false),[authDraft,setAuthDraft]=useState<string>()
  const [json,setJson]=useState(''),[draft,setDraft]=useState<Draft>(),[selected,setSelected]=useState<number[]>([]),[results,setResults]=useState<Record<number,{ item?:CustomView;error?:string }>>({})
  const alive=useRef(true),body=useRef<HTMLDivElement>(null),draftToken=useRef<string | undefined>(undefined)
  const reset=()=>{setError('');setNotice('');setConfirm(false);setAuthDraft(undefined)}
  const open = (item?: CustomView) => {
    const next = item ? { ...blank(!!market), ...item } : blank(!!market)
    reset()
    setEdit(item)
    setConfig({ ...next, args: next.args.length ? next.args : [''],
      envPassthrough: next.envPassthrough?.length ? next.envPassthrough : [''] })
    setHeaders(initialPairs(next.headers))
    setEnv(initialPairs(next.env))
    setPage('form')
    setTab('form')
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement
    let seq = 0
    alive.current = true
    if (!market) body.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const load = () => {
      const n = ++seq
      void req<CustomView[]>('localList').then((rows) => {
        if (!alive.current || n !== seq) return
        if (market?.id) {
          const item = rows.find(row => row.id === market.id)
          if (item) open(item)
          else setError(t('cmMissing'))
        } else setItems(rows)
      }).catch((e) => {
        if (alive.current && n === seq) setError(message(e, t))
      }).finally(() => {
        if (alive.current && n === seq) setLoading(false)
      })
    }
    if (!market || market.id) load()
    if (!market?.id && (startInForm || initialItem)) open(initialItem)
    const off = market ? undefined : window.actveroConnectors?.subscribe(load)
    return () => {
      alive.current = false
      ++seq
      off?.()
      if (draftToken.current) void req('localDiscard', { token: draftToken.current }).catch(() => {})
      void req('localCancelAuth').catch(() => {})
      if (!market) previous?.focus()
    }
  }, [])
  const update = <K extends keyof CustomConfig>(key: K, value: CustomConfig[K]) => {
    setConfig(c => ({ ...c, [key]: value }))
    setAuthDraft(undefined)
    setNotice('')
  }
  const payload = () => {
    const { name, transport, auth, command, args, cwd, url, token, clientId, envPassthrough } = config
    const common = { name, transport, keepSecrets: !!edit }
    const names = envPassthrough?.map(v => v.trim()).filter(Boolean)
    const active = transport === 'stdio'
      ? { ...common, command, args: args.filter(v => v !== ''), cwd, env: pairs(env),
        ...(names?.length ? { envPassthrough: names } : {}) }
      : { ...common, url, auth, ...(auth === 'headers' ? { headers: pairs(headers) } : {}),
        ...(auth === 'bearer' ? { token } : {}), ...(auth === 'oauth' ? { clientId } : {}) }
    return { id: edit?.id, authDraft, config: active }
  }
  const run=async(kind:string,fn:()=>Promise<void>)=>{if(busy)return;setBusy(kind);setError('');setNotice('');try{await fn()}catch(e){if(alive.current)setError(message(e,t))}finally{if(alive.current)setBusy('')}}
  const back=()=>{if(busy)return;reset();setPage('list');setJson('');setDraft(undefined);if(draftToken.current){void req('localDiscard',{ token:draftToken.current });draftToken.current=undefined}}
  const status=(item:CustomView|undefined)=>item?t(({ connected:'cmConnected',connecting:'cmConnecting',error:'cmError',disabled:'cmDisabled',authorization_required:'cmAuthError' } as const)[item.status]):''
  const focusLoop=(e:React.KeyboardEvent)=>{if(e.key!=='Tab')return;const nodes=[...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled)')].filter(n=>n.tabIndex>=0&&!n.matches(':disabled')&&n.getClientRects().length);if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes.at(-1)?.focus()}else if(!e.shiftKey&&document.activeElement===nodes.at(-1)){e.preventDefault();nodes[0]?.focus()}}
  const title = t(market?.id ? 'cmEdit' : 'cmCreate')
  const content = <div ref={body} className={market ? s.editor : s.body} onKeyDown={market ? undefined : focusLoop}>
    {market ? <header className={s.breadcrumb}>
      <Button disabled={!!busy} onClick={onClose}>{t('cmApps')}</Button><IconChevronRightOutlineMedium size={15} />
      <h1>{title}</h1>
      {!market.id && <Button disabled={!!busy} onClick={() => { setTab(tab === 'form' ? 'json' : 'form'); setError(''); setNotice('') }}>
        {t(tab === 'form' ? 'cmJson' : 'cmForm')}
      </Button>}
    </header> :
      <header className={s.header}><div>{page==='form'&&<Button className={s.iconButton} disabled={!!busy} aria-label={t('cmBack')} onClick={back}><IconChevronLeftOutlineMedium/></Button>}<CapabilityIdentity name={t(page==='list'?'cmTitle':edit?'cmEdit':'cmAdd')} className={s.headerIdentity} /></div><div>{page==='list'&&<Button variant="outline" disabled={!!busy} onClick={()=>{ open() }}><IconPlusOutlineMedium/>{t('cmAdd')}</Button>}<Button className={s.iconButton} disabled={!!busy} aria-label={t('cmClose')} onClick={onClose}><IconCloseOutlineMedium/></Button></div></header>}
    <div className={s.content}>
      {market && page === 'list' ? loading && <p role="status">{t('cmBusy')}</p> : page==='list'?<><FieldInput icon={<IconSearchOutlineMedium/>} className={s.search} aria-label={t('cmSearch')} placeholder={t('cmSearch')} value={query} onChange={(e)=>{ setQuery(e.target.value) }}/>{loading?<p role="status">{t('cmBusy')}</p>:items.length===0?<div className={s.empty}><IconLinkOutlineMedium size={32}/><strong>{t('cmEmpty')}</strong><p>{t('cmEmptyHint')}</p><Button onClick={()=>{ open() }}><IconPlusOutlineMedium/>{t('cmAdd')}</Button></div>:<div className={s.list}>{items.filter(i=>i.name.toLowerCase().includes(query.toLowerCase())).map(item=><div className={s.server} key={item.id}><Button className={s.serverMain} disabled={!!busy} onClick={()=>{ open(item) }}><span className={s.avatar}><IconLinkOutlineMedium size={20}/></span><span><strong>{item.name}</strong><small><i data-state={item.status}/>{status(item)}</small></span><IconChevronRightOutlineMedium className={s.chevron}/></Button><Switch className={s.switch} checked={item.enabled} disabled={!!busy} label={`${t('cmToggle')} ${item.name}`} onChange={enabled=>void run('toggle',async()=>{await req('localEnable',{ id:item.id,enabled })})}/></div>)}{items.length>0&&!items.some(i=>i.name.toLowerCase().includes(query.toLowerCase()))&&<p className={s.noResults}>{t('cmNoResults')}</p>}</div>}</>:
        <>{!market&&!edit&&<Segmented kind="tabs" label={t('cmAdd')} value={tab} disabled={!!busy} options={[{ value:'form',label:t('cmForm') },{ value:'json',label:t('cmJson') }]} onChange={(value)=>{setTab(value);setError('')}}/>}
          <div role={!market&&!edit?'tabpanel':undefined} id="custom-mcp-panel" aria-labelledby={!market&&!edit?`custom-mcp-tab-${tab}`:undefined}>
            {tab === 'form' ? <CustomFields t={t} config={config} update={update} edit={edit} busy={!!busy}
              headers={headers} env={env} setHeaders={(v) => { setHeaders(v); setNotice('') }}
              setEnv={(v) => { setEnv(v); setNotice('') }} authorized={!!authDraft || !!edit?.hasAuthorization}
              authorize={() => void run('authorize', async () => {
                const result = await req<{ authDraft: string }>('localAuthorize', payload())
                if (alive.current) { setAuthDraft(result.authDraft); setNotice(t('cmAuthorized')) }
              })} /> : <><p className={s.hint}>{t('cmJsonHint')}</p>{!draft?<textarea className={s.json} spellCheck={false} autoComplete="off" aria-label={t('cmJsonLabel')} disabled={!!busy} value={json} maxLength={100000} onChange={(e)=>{ setJson(e.target.value) }} placeholder={t('cmJsonPlaceholder')}/>:<div className={s.preview}><h3>{t('cmParsed')}</h3>{draft.items.map(item=><label key={item.index}><input type="checkbox" disabled={!!busy||item.conflict||!!results[item.index]?.item} checked={selected.includes(item.index)} onChange={(e)=>{ setSelected(v=>e.target.checked?[...v,item.index]:v.filter(i=>i!==item.index)) }}/><span><strong>{item.name}</strong><small>{item.transport==='stdio'?t('cmStdioProtocol'):item.transport==='sse'?t('cmSse'):t('cmHttp')}</small></span><small>{item.conflict?t('cmConflict'):results[item.index]?.item?status(results[item.index]?.item):results[item.index]?.error?message(results[item.index].error,t):''}</small></label>)}<p>{selected.length} {t('cmSelected')}</p></div>}</>}
          </div></>}
      {busy==='authorize'&&<div className={s.notice} role="status">{t('cmAuthorizing')}<Button onClick={()=>void req('localCancelAuth')}>{t('cmCancel')}</Button></div>}
      {error&&<p role="alert" className={s.notice}>{error}</p>}{notice&&<p role="status" className={s.notice}>{notice}</p>}
      <ConfirmDialog closeLabel={t('cmClose')} open={confirm} title={t('cmRemoveTitle')} description={t('cmRemoveHint')}
        resourceName={edit?.name??''} cancelLabel={t('cmCancel')} confirmLabel={t(busy?'cmBusy':'cmRemove')} pending={!!busy}
        onCancel={()=>{ setConfirm(false) }} onConfirm={()=>void run('remove',async()=>{if(!edit)return;await req('localRemove',{ id:edit.id });if(alive.current){reset();if(market)market.finish();else setPage('list')}})}/>

    </div>
    {page==='form'&&<footer className={s.footer}>
      {market && edit && <>
        <Button disabled={!!busy} onClick={() => setConfirm(true)}>{t('cmRemove')}</Button>
        <span className={s.enabled}>{t('cmToggle')}<Switch checked={edit.enabled} label={t('cmToggle')} disabled={!!busy}
          onChange={enabled => void run('toggle', async () => {
            await req('localEnable', { id: edit.id, enabled })
            if (alive.current) setEdit({ ...edit, enabled })
          })} /></span>
      </>}
      <span />
      {tab === 'form' ? <>
        <Button disabled={!!busy} onClick={() => void run('test', async () => {
          await req('localTest', payload())
          if (alive.current) setNotice(t('cmTestOk'))
        })}>{t(busy === 'test' ? 'cmTesting' : 'cmTest')}</Button>
        <Button variant="primary" disabled={!!busy} onClick={() => void run('save', async () => {
          const item = await req<CustomView>('localSave', payload())
          if (!alive.current) return
          if (market) return market.finish(item)
          setPage('list')
          setNotice(status(item))
        })}>{t(busy === 'save' ? 'cmBusy' : edit ? 'cmSaveEdit' : 'cmSave')}</Button>
      </> : !draft ? <Button variant="primary" disabled={!!busy || !json.trim()} onClick={() => void run('parse', async () => {
        const value = await req<Draft>('localParse', { json })
        if (!alive.current) return
        setDraft(value)
        draftToken.current = value.token
        setSelected(value.items.filter(i => !i.conflict).map(i => i.index))
        setResults({})
        setJson('')
      })}>{t('cmParse')}</Button> : <>
        <Button disabled={!!busy} onClick={() => void run('discard', async () => {
          await req('localDiscard', { token: draft.token })
          draftToken.current = undefined
          if (!alive.current) return
          setDraft(undefined)
          setSelected([])
          setResults({})
        })}>{t('cmReparse')}</Button>
        <Button variant="primary" disabled={!!busy || !selected.length} onClick={() => void run('import', async () => {
          const rows = await req<{ index: number; item?: CustomView; error?: string }[]>('localImport', {
            token: draft.token, indices: selected,
          })
          if (!alive.current) return
          if (market && rows.length === selected.length && rows.every(row => row.item)) return market.finish()
          setResults(v => ({ ...v, ...Object.fromEntries(rows.map(r => [r.index, r])) }))
          setSelected(v => v.filter(i => !rows.some(r => r.index === i && r.item)))
        })}>{t(busy === 'import' ? 'cmBusy' : 'cmImport')}</Button>
      </>}
    </footer>}
  </div>
  if (market) return <section className={s.viewport} aria-label={title}>{content}</section>
  return <Modal open onClose={()=>{if(!busy)onClose()}} title={t(page==='list'?'cmTitle':edit?'cmEdit':'cmAdd')} headless className={s.modal}>{content}</Modal>
}
