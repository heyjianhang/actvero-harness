/** A library document uses the source Session without selecting its conversation. */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { PropsLocale, PropsRenderFactories, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import { Button, IconChevronLeftOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Item } from './catalog.ts'
import type { LibraryActions } from './Library.tsx'
import css from './library.module.css'

type Copy = PropsLocale<'actvero.library'>
type Page = { title: string; path: string; id: string; signal: AbortSignal; onBack: () => void }
type PageProps = PropsRuntime<'actvero.library.document'> & PropsRenderFactories & Copy

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** The file in the original Session's resource scope. */
    'actvero.library.document': { kind: 'single'; scope: 'session'; owner: Page }
  }
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { actveroLibrary: unknown }
}

function Notice({ failed, onBack, t }: Copy & { failed: boolean; onBack: () => void }) {
  return <div className={css.notice}>
    <Button size="sm" aria-label={t('back')} onClick={onBack}>
      <IconChevronLeftOutlineRegular size={18} aria-hidden="true" />
    </Button>
    <span role={failed ? 'alert' : 'status'}>{t(failed ? 'unavailable' : 'opening')}</span>
  </div>
}

/**
 * Render the shared document viewer with a way back even while the viewer is unavailable.
 * @param props Session-bound page and its navigation.
 * @returns The viewer or its unavailable state.
 */
export function LibraryDocument({ renderFactorySlot, title, path, id, signal, onBack, t }: PageProps) {
  const target = useMemo(() => ({ title, path, id, signal, onBack, backLabel: t('back') }), [title, path, id, signal, onBack, t])
  return renderFactorySlot('document.preview', { target }, { fallback: <Notice failed onBack={onBack} t={t} /> })
}

type ReaderProps = Copy & PropsRenderSlots<'actvero.library.document'> & {
  item?: Item | undefined
  actions: LibraryActions
}

/**
 * Hold a single Session reference and cancel document reads when the user returns to the list.
 * @param props Library item and the authorized Session child.
 * @returns A single document page.
 */
export function Reader({ item, actions, t, SessionProvider, renderSlot }: ReaderProps) {
  const sessionId = item?.sessionId
  const id = useId()
  const [page, setPage] = useState<{ reference: SessionReference; signal: AbortSignal } | null>()
  useEffect(() => {
    if (!sessionId) return
    const lifetime = new AbortController()
    const { signal } = lifetime
    const reference = actions.retain(sessionId)
    if (!reference) { setPage(null); return }
    void reference.ready.then(() => {
      if (!signal.aborted) setPage({ reference, signal })
    }, () => { if (!signal.aborted) setPage(null) })
    return () => { lifetime.abort(); reference.release() }
  }, [actions, sessionId])
  const failed = !item || page === null
  const fallback = useCallback(() => <Notice failed={failed} onBack={actions.back} t={t} />, [actions, failed, t])
  return <div className={css.reader} role="region" aria-label={item?.name ?? t('preview')}>
    {item && page ? <SessionProvider session={page.reference} empty={fallback}>
      {renderSlot('actvero.library.document', {
        title: item.title, path: item.path, id, signal: page.signal, onBack: actions.back,
      })}
    </SessionProvider> : fallback()}
  </div>
}
