/** Native tool card with a persistent sandbox and trusted, owner-controlled actions. */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { MAX_BYTES, snapshotSchema, type Marker } from '../types.ts'
import { createBridge } from './bridge.ts'
import { connectFrame } from './sandbox.ts'
import { downloads, saveFiles } from './actions.ts'
import type { zh } from './locale.ts'
import css from './app.module.css'

type Props = PropsLocale<'mcpApps'> & { sessionId: SessionId; api: Context['remote']['mcpApps'] }
interface Consent {
  label: keyof typeof zh
  detail: string
  settle(accepted: boolean): void
}

function Confirm({ consent, server, t }: PropsLocale<'mcpApps'> & { consent: Consent; server: string }) {
  const modal = useRef<HTMLDialogElement>(null)
  const decline = useCallback(() => consent.settle(false), [consent])
  const accept = useCallback(() => consent.settle(true), [consent])
  useEffect(() => {
    const dialog = modal.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={modal} className={css.dialog} aria-label={t('consent')} onCancel={decline}>
    <strong>{t('consent')}</strong>
    <div>{server} · {t(consent.label)}</div>
    <pre>{consent.detail}</pre>
    <footer>
      <Button onClick={decline}>{t('cancel')}</Button>
      <Button variant="primary" onClick={accept}>{t('allow')}</Button>
    </footer>
  </dialog>
}

function Card({ marker, sessionId, api, t }: Props & { marker: Marker }) {
  const container = useRef<HTMLElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  const [consent, setConsent] = useState<Consent>()
  const [expanded, setExpanded] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [height, setHeight] = useState(320)
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loading')
  const [failed, setFailed] = useState(false)
  const { id, server, tool } = marker
  const toggle = useCallback(() => container.current?.togglePopover(), [])
  const retry = useCallback(() => {
    setState('loading'); setFailed(false); setExpanded(false); setAttempt(value => value + 1)
  }, [])
  useEffect(() => {
    const root = container.current
    const element = frame.current
    if (!root || !element) return
    const controller = new AbortController()
    const { signal } = controller
    let dispose = () => {}
    let cancel: (() => void) | undefined
    function confirm(label: keyof typeof zh, detail: string) {
      return new Promise<boolean>((resolve) => {
        cancel = () => resolve(false)
        setConsent({ label, detail, settle(value) { setConsent(undefined); cancel = undefined; resolve(value) } })
      })
    }
    function failure() {
      if (signal.aborted) return
      setState('error')
      setConsent(undefined)
      if (root?.matches(':popover-open')) root.hidePopover()
      controller.abort()
      cancel?.()
      dispose()
    }
    async function start(root: HTMLElement, element: HTMLIFrameElement) {
      const opened = await api.open(sessionId, id, signal)
      if (signal.aborted) return
      if (!opened.ok) return failure()
      const snapshot = snapshotSchema.parse(JSON.parse(opened.value))
      const full = () => root.matches(':popover-open')
      const bridge = createBridge(snapshot, {
        post: data => transport.post(data),
        context() {
          return {
            displayMode: full() ? 'fullscreen' : 'inline', availableDisplayModes: ['inline', 'fullscreen'],
            theme: getComputedStyle(root).colorScheme.includes('dark') ? 'dark' : 'light',
            locale: document.documentElement.lang || navigator.language, platform: 'web',
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            containerDimensions: { width: element.clientWidth, maxHeight: full() ? element.clientHeight : 760 },
          }
        },
        height(value) { if (!full()) setHeight(Math.min(760, Math.max(96, Math.ceil(value)))) },
        fullscreen(value) { if (full() !== value) root.togglePopover(value) },
        async act(method, params) {
          setFailed(false)
          try {
            const payload = JSON.stringify(params)
            const limit = method === 'ui/download-file' ? MAX_BYTES * 2 : 65536
            if (new TextEncoder().encode(payload).length > limit) throw new DOMException('Payload too large', 'DataError')
            const files = method === 'ui/download-file' ? downloads(params) : undefined
            const url = method === 'ui/open-link' ? new URL(String(params.url)) : undefined
            if (url && (url.protocol !== 'https:' || url.username || url.password)) throw new DOMException('Blocked URL', 'SecurityError')
            const detail = url?.href ?? files?.map(file => file.name).join('\n') ?? JSON.stringify(params, null, 2)
            if (!await confirm(method as keyof typeof zh, detail) || signal.aborted) return { isError: true }
            if (url) window.open(url.href, '_blank', 'noopener,noreferrer')
            else if (files) saveFiles(files)
            else {
              const result = await api.request(sessionId, id, method, payload, signal)
              if (!result.ok) throw new DOMException('Request unavailable', 'InvalidStateError')
              return JSON.parse(result.value)
            }
            return {}
          } catch (error) {
            if (!signal.aborted) setFailed(true)
            throw error
          }
        },
      })
      const transport = connectFrame(element, snapshot, (data) => { void bridge.receive(data) }, failure)
      function update() { setExpanded(full()); bridge.update() }
      const resize = new ResizeObserver(update)
      resize.observe(element)
      const themes = new MutationObserver(update)
      themes.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'lang'] })
      root.addEventListener('toggle', update, { signal })
      root.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && full() && !cancel) root.hidePopover()
      }, { signal })
      dispose = () => { themes.disconnect(); resize.disconnect(); bridge.dispose(); transport.dispose() }
      setState('loaded')
    }
    void start(root, element).catch(failure)
    return () => { controller.abort(); cancel?.(); dispose() }
  }, [sessionId, id, api, attempt])

  return <article className={css.card} ref={container} popover="manual" aria-label={t('view')}>
    <header>
      <strong>{server}</strong>
      <span>{tool}</span>
      {state === 'loaded' && <Button onClick={toggle}>{t(expanded ? 'collapse' : 'expand')}</Button>}
    </header>
    {state === 'loading' && <div role="status">{t('loading')}</div>}
    {state === 'error' && <div role="alert">{t('unavailable')} <Button onClick={retry}>{t('retry')}</Button></div>}
    {failed && <div role="alert">{t('failed')}</div>}
    <iframe key={attempt} ref={frame} hidden={state !== 'loaded'} title={server + ' · ' + tool} sandbox="allow-scripts"
      referrerPolicy="no-referrer" style={{ height }} />
    {consent && <Confirm t={t} consent={consent} server={server} />}
  </article>
}

/** @param props Session-scoped App access and tool presentation.
 * @returns A stable card only for successful, recognized MCP App results.
 */
export function AppResult({ node, api, sessionId, t }: PropsRuntime<'conversation.chat.node', 'mcp-app'> & Props) {
  return <Card key={node.data.id} marker={node.data} api={api} sessionId={sessionId} t={t} />
}
