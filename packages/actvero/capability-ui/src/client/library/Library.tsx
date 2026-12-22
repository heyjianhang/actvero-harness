/** File-first personal catalog; changing views never starts a model turn. */
import { type ChangeEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowDown, ArrowUp, FileText, Globe, Image, LayoutGrid, List, Star, Trash2 } from 'kineticons'
import type { PropsHooks, PropsLocale, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionListState, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ActionMenu, Button, FileTypeIcon, IconPanelLeftOutlineRegular, IconSearchOutlineRegular, ImageLightbox, Input, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { fileMediaUrl } from '@deepseek-ai/dsh-util-workspace-path'
import { CatalogSkeleton } from '../loading.ts'
import { catalog, type Item, type Preferences, type Section } from './catalog.ts'
import { Reader } from './Document.tsx'
import css from './library.module.css'

type Locale = PropsLocale<'actvero.library'>
type Mode = 'grid' | 'list'
export interface LibraryLocation { section: Section; file?: { key: string; title: string } }
export interface LibraryActions {
  back: () => void
  retain(sessionId: SessionId): SessionReference | undefined
  open(item: Item, action: 'ask' | 'conversation' | 'preview'): void
  update(item: Item, action: 'favorites' | 'recent' | 'trash'): void
  select(section: Section): void
  readSite: (sessionId: SessionId, path: string, signal: AbortSignal) => Promise<string | undefined>
  refresh(session: SessionId): Promise<void>
}
type Props = Locale & PropsRenderSlots<'actvero.library.document'> & PropsHooks<{
  catalog: ObservableSnapshot<SessionListState>
  location: ObservableSnapshot<LibraryLocation>
  preferences: ObservableSnapshot<Preferences>
}> & { actions: LibraryActions }
const icons = { all: Archive, documents: FileText, sites: Globe, images: Image, favorites: Star, trash: Trash2 }
const sections = ['all', 'documents', 'sites', 'images', 'favorites', 'trash'] as const

function source(item: Item, t: Locale['t']) {
  if (item.uploaded) return t('upload')
  return item.author ?? t('assistant')
}

function updated(time: number, t: Locale['t']) {
  const date = new Date(time)
  const today = new Date()
  if (Math.abs(today.getTime() - time) < 60_000) return t('justNow')
  if (today.toDateString() === date.toDateString()) return date.toLocaleTimeString(t('language'), { hour: '2-digit', minute: '2-digit' })
  const sameYear = today.getFullYear() === date.getFullYear()
  today.setDate(today.getDate() - 1)
  if (today.toDateString() === date.toDateString()) return t('yesterday')
  return date.toLocaleDateString(t('language'), { year: sameYear ? undefined : 'numeric', month: 'short', day: 'numeric' })
}

function Glyph({ item, size = 19 }: { item: Item; size?: number }) {
  if (item.kind === 'sites') return <Globe size={size} strokeWidth={1.65} aria-hidden="true" />
  if (item.kind === 'images') return <Image size={size} strokeWidth={1.65} aria-hidden="true" />
  if (/\.(?:txt|md|markdown)$/i.test(item.name)) return <FileText size={size} strokeWidth={1.65} aria-hidden="true" />
  return <FileTypeIcon path={item.name} size={size} />
}

// Extract text from an inert template. No site markup, script or external resource enters the live page.
function excerpt(html: string) {
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  const headline = root.querySelector('h1') ?? root.querySelector('title,h2')
  const body = root.querySelector('p,li,td')
  return { title: headline?.textContent.trim().slice(0, 80), text: body?.textContent.trim().slice(0, 160) }
}

function Thumbnail({ item, readSite }: { item: Item; readSite: LibraryActions['readSite'] }) {
  const [failed, setFailed] = useState(false)
  const [site, setSite] = useState<ReturnType<typeof excerpt>>()
  const { kind, sessionId, path } = item
  const target = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (kind !== 'sites' || !target.current) return
    const controller = new AbortController()
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      void readSite(sessionId, path, controller.signal).then((html) => {
        if (html && !controller.signal.aborted) setSite(excerpt(html))
      }).catch(() => { /* The filename and open action remain available when the optional thumbnail fails. */ })
    })
    observer.observe(target.current)
    return () => { observer.disconnect(); controller.abort() }
  }, [sessionId, path, kind, readSite])
  const src = item.kind === 'images' && !failed && fileMediaUrl(document.baseURI, item.path)
  return <span className={css.thumb} ref={target} aria-hidden="true">
    {src && <img src={src} alt="" loading="lazy" onError={() => { setFailed(true) }} />}
    {!src && !site?.title && <Glyph item={item} size={38} />}
    {site?.title && <span className={css.site}><strong>{site.title}</strong><span>{site.text ?? item.description}</span></span>}
  </span>
}

function FileRow({ item, grid, favorite, removed, actions, preview, t }: Locale & {
  preview: (item: Item) => void
  item: Item
  grid: boolean
  favorite: boolean
  removed: boolean
  actions: LibraryActions
}) {
  const label = source(item, t)
  const items = removed ? [{ id: 'restore', label: t('restore') }] : [
    { id: 'preview', label: t('preview') }, { id: 'ask', label: t('ask') },
    { id: 'conversation', label: t('conversation') }, { id: 'favorite', label: t(favorite ? 'unstar' : 'star') },
    { id: 'trash', label: t('remove'), danger: true },
  ]
  const select = useCallback((action: string) => {
    if (action === 'preview') preview(item)
    else if (action === 'ask' || action === 'conversation') actions.open(item, action)
    else if (action === 'favorite') actions.update(item, 'favorites')
    else if (action === 'restore' || action === 'trash') actions.update(item, 'trash')
  }, [actions, item, preview])
  return <div className={grid ? css.tile : css.row} data-kind={item.kind}>
    <button className={css.open} type="button" title={item.name} aria-label={item.name} onClick={() => { preview(item) }}>
      {grid && <Thumbnail key={item.time} item={item} readSite={actions.readSite} />}
      <span className={css.file}>
        <span className={css.glyph}><Glyph item={item} /></span>
        <span className={css.name}>{item.title}</span>
        {favorite && <Star size={14} className={css.star} fill="currentColor" aria-label={t('favorites')} />}
      </span>
      {!grid && <span className={css.source} title={label}>{label}</span>}
      {!grid && <time title={new Date(item.time).toLocaleString(t('language'))}>{updated(item.time, t)}</time>}
    </button>
    <ActionMenu label={t('more') + ' · ' + item.title} items={items} className={css.more}
      onSelect={select} />
  </div>
}

function emptyLabel(section: Section, search: string, t: Locale['t']) {
  if (search.trim()) return t('noResults')
  if (section === 'favorites') return t('noFavorites')
  if (section === 'trash') return t('noTrash')
  return t(section === 'all' ? 'empty' : 'noFiles')
}

/**
 * Render the personal library in the main panel with previews and session-scoped actions.
 * @param props Session summaries, personal marks and navigation supplied by the plugin.
 * @returns The responsive catalog.
 */
export function Library({ t, actions, useCatalog, usePreferences, useLocation, SessionProvider, renderSlot }: Props) {
  const state = useCatalog(value => value)
  const { section, file } = useLocation(value => value)
  const preferences = usePreferences(value => value)
  const [photo, setPhoto] = useState<{ item: Item; src: string }>()
  const closePhoto = useCallback(() => { setPhoto(undefined) }, [])
  const preview = useCallback((item: Item) => {
    // Normalized image attachments have extensionless paths. Use the authenticated media route for the lightbox.
    const src = item.kind === 'images' && fileMediaUrl(document.baseURI, item.path)
    if (src) {
      actions.update(item, 'recent')
      setPhoto({ item, src })
    } else actions.open(item, 'preview')
  }, [actions])
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState(false)
  const [ascending, setAscending] = useState(false)
  const [modes, setModes] = useState<Partial<Record<Section, Mode>>>({ sites: 'grid', images: 'grid' })
  const grid = modes[section] === 'grid'
  const all = useMemo(() => catalog(state), [state])
  const { recent, index, favorites } = useMemo(() => {
    const trash = new Set(preferences.trash)
    const favorites = new Set(preferences.favorites)
    const recent = preferences.recent.filter(key => !trash.has(key))
      .map(key => all.find(item => item.key === key)).filter(item => item !== undefined)
    const filtered = all.filter((item) => {
      if (section === 'trash') return trash.has(item.key)
      if (trash.has(item.key)) return false
      if (section === 'favorites') return favorites.has(item.key)
      return section === 'all' || section === item.kind
    })
    if (ascending) filtered.reverse()
    const index = new TextSearchIndex(filtered, item => ({
      fuzzy: [item.name, source(item, t), t(item.kind), item.conversation], substring: [item.description, item.path],
    }))
    return { recent, index, favorites }
  }, [all, ascending, preferences, section, t])
  const visible = index.search(query)
  const missing = state.ids.filter(id => !state.byId[id].blank && !state.byId[id].projectionValues?.actveroLibrary
    && !state.projectionsBySession[id]?.values.actveroLibrary)
  const pending = missing.find(id => !Object.hasOwn(state.projectionsBySession, id) || state.projectionsBySession[id]?.state === 'idle')
  const fetching = missing.some(id => state.projectionsBySession[id]?.state === 'loading')
  const loading = state.phase === 'pending' || pending !== undefined || fetching
  const failed = missing.filter(id => state.projectionsBySession[id]?.state === 'error')
  useEffect(() => {
    if (pending && !fetching) void actions.refresh(pending)
  }, [pending, actions, fetching])

  const toggleSidebar = useCallback(() => { setCollapsed(value => !value) }, [])
  const search = useCallback((event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value) }, [])
  const changeView = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    const mode = event.currentTarget.value
    if (mode === 'grid' || mode === 'list') setModes(current => ({ ...current, [section]: mode }))
  }, [section])
  const failedId = failed[0]
  const retry = useCallback(() => { void actions.refresh(failedId) }, [actions, failedId])
  const choose = (target: Section) => {
    setQuery(''); setAscending(false); actions.select(target)
  }
  const navigation = (target: Section) => {
    const Icon = icons[target]
    return <button key={target} type="button" className={css.navItem} aria-current={section === target ? 'page' : undefined}
      onClick={() => { choose(target) }}><Icon size={17} strokeWidth={1.7} aria-hidden="true" />{t(target)}</button>
  }
  const toggle = <Tooltip label={t(collapsed ? 'expand' : 'collapse')} portal>
    <Button size="sm" className={css.toggle} aria-label={t(collapsed ? 'expand' : 'collapse')} onClick={toggleSidebar}>
      <IconPanelLeftOutlineRegular size={16} aria-hidden="true" />
    </Button>
  </Tooltip>
  const reading = file && all.find(item => item.key === file.key)
  const collection = <section className={css.library} aria-label={t('library')} data-collapsed={collapsed} inert={!!file}>
    {photo && <ImageLightbox src={photo.src} alt={photo.item.name} labels={{ dialog: photo.item.name, close: t('close') }} onClose={closePhoto} />}
    <nav className={css.nav} aria-label={t('library')}>
      <div className={css.brand}><h2>{t('library')}</h2>{!collapsed && toggle}</div>
      {sections.slice(0, 4).map(navigation)}
      <div className={css.rule} />
      {navigation('favorites')}
      {!!recent.length && <div className={css.recent}><h3>{t('recent')}</h3>
        {recent.map(item => <button type="button" key={item.key} title={item.name} onClick={() => { preview(item) }}>
          <Glyph item={item} size={15} /><span>{item.title}</span>
        </button>)}
      </div>}
      {navigation('trash')}
    </nav>
    <div className={css.main}>
      <header className={css.header}>
        {collapsed && toggle}<h1>{t(section)}</h1>
        <Input type="search" icon={<IconSearchOutlineRegular />} className={css.search} aria-label={t('search')} placeholder={t('search')}
          value={query} onChange={search} />
        <div className={css.modes}>{(['grid', 'list'] as const).map((mode) => {
          const Icon = mode === 'grid' ? LayoutGrid : List
          return <Tooltip key={mode} label={t(mode)} portal><Button className={css.control} size="sm" aria-label={t(mode)}
            aria-pressed={(mode === 'grid') === grid} value={mode} onClick={changeView}>
            <Icon size={16} aria-hidden="true" />
          </Button></Tooltip>
        })}</div>
      </header>
      {failed.length > 0 && <div role="alert" className={css.error}>{t('loadError')}
        <Button onClick={retry}>{t('retry')}</Button></div>}
      <div className={css.results} aria-busy={loading}>
        {!grid && !!visible.length && <div className={css.head}>
          <span>{t('title')}</span><span className={css.source}>{t('source')}</span>
          <button type="button" aria-label={t(ascending ? 'descending' : 'ascending')} onClick={() => { setAscending(!ascending) }}>
            {t('updated')}{ascending ? <ArrowUp size={13} /> : <ArrowDown size={13} />}
          </button>
        </div>}
        {!visible.length && loading && <CatalogSkeleton label={t('library')} />}
        {!visible.length && !loading && !failed.length && <div role="status" className={css.empty}>
          <Archive size={30} strokeWidth={1.45} aria-hidden="true" />{emptyLabel(section, query, t)}
        </div>}
        <div className={grid ? css.grid : css.list}>
          {visible.map(item => <FileRow key={item.key} item={item} grid={grid} favorite={favorites.has(item.key)}
            removed={section === 'trash'} actions={actions} preview={preview} t={t} />)}
        </div>
      </div>
    </div>
  </section>
  return <div className={css.root}>
    {collection}
    {file && <Reader key={JSON.stringify([file.key, reading?.sessionId])} item={reading} actions={actions} t={t}
      SessionProvider={SessionProvider} renderSlot={renderSlot} />}
  </div>
}
