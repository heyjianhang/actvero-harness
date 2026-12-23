/** Browse, inspect and manage member, built-in and local skills with SWR loading and unified actions. */
import { type ChangeEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { marketStyles as ui, SkillMark } from '@actvero/dsh-capability-ui/client/sources'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { ActionMenu, Button, Input, MarkdownText, RailIcon, Switch, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Installed, LocalState, Skill, SkillDetail } from '../contracts.ts'
import styles from './skills.module.css'

type Locale = PropsLocale<'actvero.skills'>
type Props = Locale & {
  local: LocalState
  loading: boolean
  working: boolean
  error: string
  query: string
  search(value: string): void
  selected: SkillDetail | undefined
  reading: boolean
  detailError: string
  inspect(item: Skill): void
  close(): void
  install(item: Skill): void
  toggle(id: string, enabled: boolean): void
  remove(item: Skill): void
  use(): void
  refresh(): void
  importSkill(): void
  startCreate(): void
}

const COLD_SKELETON_DELAY_MS = 180

function Instructions({ item, t }: Locale & { item: SkillDetail }) {
  const [source, setSource] = useState(false)
  const toggleSource = useCallback(() => setSource(value => !value), [])
  const body = item.skill_md.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
  // Uninstalled packages must not initiate external image requests during preview.
  const preview = !!body && !body.includes('![')
  return <>
    <div className={styles.documentHeading}>
      <h2>{item.entrypoint}</h2>
      {preview && <Button size="sm" variant="ghost" onClick={toggleSource}>
        {t(source ? 'showPreview' : 'showSource')}
      </Button>}
    </div>
    {source || !preview ? <pre className={styles.document}>{item.skill_md}</pre> :
      <div className={styles.document}>
        <MarkdownText text={body} labels={{
          code: { copyLabel: t('copyCode'), copiedLabel: t('copiedCode') }, footnotes: t('footnotes'),
        }} />
      </div>}
  </>
}

function SkillRow({ item, row, t, working, inspect, toggle }: Pick<Props, 't' | 'working' | 'inspect' | 'toggle'> & {
  item: Skill
  row: Installed | undefined
}) {
  const open = useCallback(() => inspect(item), [inspect, item])
  const setEnabled = useCallback((enabled: boolean) => toggle(item.id, enabled), [toggle, item.id])
  const available = row?.status === 'update_available'
  return <article className={ui.row} aria-label={item.display_name}>
    <button type="button" className={ui.info} onClick={open} aria-label={item.display_name}>
      <SkillMark icon={item.icon} source={item.source} />
      <span className={ui.copy}><strong>{item.display_name}</strong>
        <span title={item.description}>{item.description}</span></span>
    </button>
    {row && !available
      ? <Switch label={t(row.enabled ? 'off' : 'enabled') + ' ' + item.display_name}
        checked={row.enabled && row.status !== 'unavailable'} disabled={working || row.status === 'unavailable'}
        onChange={setEnabled} />
      : <Button className={ui.connect} disabled={working} onClick={open}>
        {!available && <RailIcon name="add" size={15} />}{t(available ? 'updateAvailable' : 'install')}
      </Button>}
  </article>
}

/** Show each installed copy once alongside its remote icon, consistent toolbar buttons, and top overflow menu.
 * @param props Member-scoped snapshot and skill actions.
 * @returns Skill directory or the selected skill detail.
 */
export function SkillMarket(props: Props) {
  const { t, local, selected, working, query, inspect, install, toggle, remove, search } = props
  const [showListSkeleton, setShowListSkeleton] = useState(false)
  const [showDetailSkeleton, setShowDetailSkeleton] = useState(false)
  const onSearch = useCallback((event: ChangeEvent<HTMLInputElement>) => search(event.target.value), [search])
  const clear = useCallback(() => search(''), [search])
  const retry = useCallback(() => { if (selected) inspect(selected) }, [selected, inspect])
  const installCurrent = useCallback(() => { if (selected) install(selected) }, [selected, install])
  const removeCurrent = useCallback(() => { if (selected) remove(selected) }, [selected, remove])
  const enableCurrent = useCallback((enabled: boolean) => {
    if (selected) toggle(selected.id, enabled)
  }, [selected, toggle])
  const enableSelected = useCallback(() => enableCurrent(true), [enableCurrent])
  const onOverflowSelect = useCallback((id: string) => {
    if (id === 'disable') enableCurrent(false)
    else if (id === 'remove') removeCurrent()
  }, [enableCurrent, removeCurrent])
  const installed = useMemo(() => new Map(local.items.map(row => [row.skill.id, row])), [local.items])
  const index = useMemo(() => {
    const candidates = [...local.items.map(row => row.skill), ...(local.market ?? []).filter(item => !installed.has(item.id))]
    return new TextSearchIndex(candidates, item => ({
      fuzzy: [item.name, item.display_name, item.category?.name], substring: [item.description, item.author, item.id],
    }))
  }, [installed, local.items, local.market])
  const rows = index.search(query)
  const groups = Map.groupBy(rows, item => installed.has(item.id) ? '' : (item.category?.name || t('otherSkills')))
  const record = selected && installed.get(selected.id)
  const detail = !!selected || props.reading || !!props.detailError
  useEffect(() => {
    if (!props.loading || rows.length > 0) {
      setShowListSkeleton(false)
      return
    }
    const timer = setTimeout(() => { setShowListSkeleton(true) }, COLD_SKELETON_DELAY_MS)
    return () => { clearTimeout(timer) }
  }, [props.loading, rows.length])
  useEffect(() => {
    if (!props.reading || selected) {
      setShowDetailSkeleton(false)
      return
    }
    const timer = setTimeout(() => { setShowDetailSkeleton(true) }, COLD_SKELETON_DELAY_MS)
    return () => { clearTimeout(timer) }
  }, [props.reading, selected])
  const isBuiltIn = selected?.id.startsWith('bundled-') ?? false
  const overflowEntries: MenuEntry[] = []
  if (record) {
    if (record.enabled && record.status !== 'unavailable') {
      overflowEntries.push({ id: 'disable', label: t('off') })
    }
    if (!isBuiltIn) {
      if (overflowEntries.length > 0) overflowEntries.push({ type: 'separator', id: 'skill-overflow-sep' })
      overflowEntries.push({ id: 'remove', label: t('remove'), danger: true })
    }
  }
  const list = <>
    <header className={ui.heading}><h1>{t('skillsTitle')}</h1></header>
    <div className={ui.bar}>
      <Input type="search" className={ui.search} icon={<RailIcon name="search" size={16} />}
        value={query} placeholder={t('search')} aria-label={t('search')} onChange={onSearch} />
      <Button variant="outline" className={ui.secondary} onClick={props.importSkill}>
        {t('importTitle')}
      </Button>
      <Button variant="primary" className={ui.primary} onClick={props.startCreate}>
        <RailIcon name="add" size={16} />{t('createSkill')}
      </Button>
    </div>
    {props.error && <p role="alert">{props.error} <Button onClick={props.refresh}>{t('retry')}</Button></p>}
    {showListSkeleton && <div className={ui.listSkeleton} role="status" aria-label={t('loading')}>
      {Array.from({ length: 6 }, (_, i) => <div key={i} className={ui.listSkeletonRow} />)}
    </div>}
    {!props.loading && !rows.length && !props.error && <div className={ui.empty}>
      {t(query ? 'noResults' : 'emptyInstalled')}
      {query && <Button onClick={clear}>{t('clear')}</Button>}
    </div>}
    {Array.from(groups, ([category, items]) => <section key={category} className={ui.group}>
      <div className={ui.title}><h2>{category || t('mySkills')}</h2></div>
      <div className={ui.grid}>
        {items.map(item => <SkillRow key={item.id} t={t} item={item} row={installed.get(item.id)}
          working={working} inspect={inspect} toggle={toggle} />)}
      </div>
    </section>)}
  </>
  return <div className={ui.viewport} key={detail ? 'detail' : 'list'}>
    <div className={ui.page}>
      {detail ? <>
        <Button className={ui.back} onClick={props.close}><RailIcon name="previous" size={16} />{t('skillsTitle')}</Button>
        {showDetailSkeleton && <div className={ui.skeletonSection} role="status" aria-label={t('loading')}>
          <div className={ui.skeletonHeading} />
          <div className={ui.skeletonCard} />
          <div className={ui.skeletonCard} />
        </div>}
        {props.detailError && <p role="alert">{props.detailError} {selected &&
          <Button onClick={retry}>{t('retry')}</Button>}</p>}
        {selected && <>
          <div className={ui.detail}>
            <SkillMark icon={selected.icon} source={selected.source} />
            <div className={ui.heading}>
              <div className={ui.name}>
                <h1>{selected.display_name}</h1>
                {record && <span className={ui.status}>
                  {t(isBuiltIn && record.enabled ? 'builtInTag' : record.enabled ? 'installedState' : 'disabled')}
                </span>}
              </div>
              <p>{selected.description}</p>
            </div>
            <div className={ui.actions}>
              {record && record.status === 'update_available' &&
                <Button variant="outline" className={ui.secondary} disabled={working || !selected.entrypoint} onClick={installCurrent}>
                  {t(working ? 'installing' : 'update')} {selected.current_version.version}
                </Button>}
              {!record &&
                <Button variant="primary" className={ui.primary} disabled={working || !selected.entrypoint} onClick={installCurrent}>
                  {t(working ? 'installing' : 'install')} {selected.current_version.version}
                </Button>}
              {record && (record.enabled
                ? <Button variant="primary" className={ui.primary} disabled={working || record.status === 'unavailable'}
                  onClick={props.use}>{t('useInChat')}</Button>
                : <Button variant="primary" className={ui.primary} disabled={working || record.status === 'unavailable'}
                  onClick={enableSelected}>{t('enabled')}</Button>)}
              {overflowEntries.length > 0 && <ActionMenu className={ui.moreAction} label={t('moreActions')}
                items={overflowEntries} disabled={working} onSelect={onOverflowSelect} />}
            </div>
          </div>
          <section className={ui.details}>
            {selected.skill_md && <Instructions item={selected} t={t} />}
            <h2>{t('skillDetails')}</h2>
            <div className={ui.infoCard}>
              <dl>
                <dt>{t('createName')}</dt><dd>{selected.name}</dd>
                {selected.category?.name && <><dt>{t('skillCategory')}</dt><dd>{selected.category.name}</dd></>}
                {selected.author && <><dt>{t('author')}</dt><dd>{selected.author}</dd></>}
                {record?.version.version && <><dt>{t('installedVersion')}</dt><dd>{record.version.version}</dd></>}
                {selected.current_version.version && (!record || record.version.version !== selected.current_version.version) &&
                  <><dt>{t('version')}</dt><dd>{selected.current_version.version}</dd></>}
                {selected.current_version.published_at && <><dt>{t('updatedAt')}</dt><dd>{selected.current_version.published_at.slice(0, 10)}</dd></>}
              </dl>
            </div>
          </section>
        </>}
      </> : list}
    </div>
  </div>
}
