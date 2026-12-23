/** Browse, inspect and manage member and local skills without starting a conversation. */
import { type ChangeEvent, useCallback, useMemo, useState } from 'react'
import { marketStyles as ui } from '@actvero/dsh-capability-ui/client/sources'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { Button, Input, MarkdownText, Modal, RailIcon, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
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
  create(input: Record<string, string>): Promise<string | undefined>
}

function Create({ t, close, create }: Pick<Props, 't' | 'close' | 'create'>) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const valid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name.trim())
  const onName = useCallback((event: ChangeEvent<HTMLInputElement>) => setName(event.target.value), [])
  const onDescription = useCallback((event: ChangeEvent<HTMLInputElement>) => setDescription(event.target.value), [])
  const cancel = useCallback(() => { if (!working) close() }, [working, close])
  const save = useCallback(async () => {
    if (working || !valid || !description.trim() || !instructions.trim()) return
    setWorking(true)
    const issue = await create({ name, description, instructions })
    if (!issue) close()
    else {
      setWorking(false)
      setError(issue)
    }
  }, [working, valid, description, instructions, create, name, close])
  return <Modal open title={t('createTitle')} closeLabel={t('close')} onClose={cancel}
    footer={<>
      <Button disabled={working} onClick={close}>{t('cancel')}</Button>
      <Button variant="primary" disabled={working || !valid || !description.trim() || !instructions.trim()}
        onClick={save}>{t(working ? 'busy' : 'createSave')}</Button>
    </>}>
    <div className={styles.create}>
      <label>{t('createName')}
        <Input autoFocus value={name} placeholder={t('createNameHint')} aria-label={t('createName')} maxLength={64}
          aria-invalid={!!name && !valid} onChange={onName} />
      </label>
      {!!name && !valid && <span role="alert">{t('createNameHint')}</span>}
      <label>{t('createDescription')}
        <Input value={description} placeholder={t('createDescriptionHint')} aria-label={t('createDescription')}
          maxLength={1024} onChange={onDescription} />
      </label>
      <label>{t('createInstructions')}
        <textarea value={instructions} placeholder={t('createInstructionsHint')} maxLength={100000}
          rows={8} onChange={event => setInstructions(event.target.value)} />
      </label>
      {error && <span role="alert">{error}</span>}
    </div>
  </Modal>
}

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

function SkillIcon({ item }: { item: Skill }) {
  const image = item.icon?.image
  const color = item.source === 'local' ? 'green' : 'violet'
  return <span className={ui.mark} data-color={item.icon?.color || color} aria-hidden="true">
    {image && /^data:image\/(png|jpeg|webp);base64,/.test(image)
      ? <img src={image} alt="" /> : <RailIcon name="skills" size={22} />}
  </span>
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
      <SkillIcon item={item} />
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

/** Show the installed copy once, alongside the advertised version and its read-only entrypoint.
 * @param props Member-scoped snapshot and existing native installation actions.
 * @returns Skill directory or the selected member-authorized detail.
 */
export function SkillMarket(props: Props) {
  const { t, local, selected, working, query, inspect, install, toggle, remove, search } = props
  const [creating, setCreating] = useState(false)
  const openCreate = useCallback(() => setCreating(true), [])
  const closeCreate = useCallback(() => setCreating(false), [])
  const onSearch = useCallback((event: ChangeEvent<HTMLInputElement>) => search(event.target.value), [search])
  const clear = useCallback(() => search(''), [search])
  const retry = useCallback(() => { if (selected) inspect(selected) }, [selected, inspect])
  const installCurrent = useCallback(() => { if (selected) install(selected) }, [selected, install])
  const removeCurrent = useCallback(() => { if (selected) remove(selected) }, [selected, remove])
  const enableCurrent = useCallback((enabled: boolean) => {
    if (selected) toggle(selected.id, enabled)
  }, [selected, toggle])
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
  const list = <>
    <header className={ui.heading}><h1>{t('skillsTitle')}</h1></header>
    <div className={ui.bar}>
      <Input type="search" className={ui.search} icon={<RailIcon name="search" size={16} />}
        value={query} placeholder={t('search')} aria-label={t('search')} onChange={onSearch} />
      <Button variant="outline" onClick={props.importSkill}>{t('importTitle')}</Button>
      <Button variant="primary" className={ui.primary} onClick={openCreate}>
        <RailIcon name="add" size={16} />{t('createSkill')}
      </Button>
    </div>
    {props.error && <p role="alert">{props.error} <Button onClick={props.refresh}>{t('retry')}</Button></p>}
    {props.loading && !rows.length && <p role="status">{t('loading')}</p>}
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
        {props.reading && <p role="status">{t('loading')}</p>}
        {props.detailError && <p role="alert">{props.detailError} {selected &&
          <Button onClick={retry}>{t('retry')}</Button>}</p>}
        {selected && <>
          <div className={ui.detail}>
            <SkillIcon item={selected} />
            <div className={ui.heading}>
              <div className={ui.name}>
                <h1>{selected.display_name}</h1>
                {record && <span className={ui.status}>{t(record.enabled ? 'installedState' : 'disabled')}</span>}
              </div>
              <p>{selected.description}</p>
            </div>
            <div className={ui.actions}>
              {record && <Button disabled={working || !record.enabled || record.status === 'unavailable'}
                variant="outline" onClick={props.use}>{t('useInChat')}</Button>}
              {(!record || record.status === 'update_available') &&
                <Button variant="primary" disabled={working || !selected.entrypoint} onClick={installCurrent}>
                  {t(working ? 'installing' : record ? 'update' : 'install')} {selected.current_version.version}
                </Button>}
            </div>
          </div>
          <section className={ui.details}>
            {record && <div className={styles.installedBar}>
              <span>{record.version.version ? t('installedVersion') + ' ' + record.version.version : t('installedState')}</span>
              <Switch label={t(record.enabled ? 'off' : 'enabled')} checked={record.enabled}
                disabled={working || record.status === 'unavailable'} onChange={enableCurrent} />
            </div>}
            {selected.skill_md && <Instructions item={selected} t={t} />}
            <h2>{t('skillDetails')}</h2>
            <dl>
              <dt>{t('createName')}</dt><dd>{selected.name}</dd>
              {selected.category?.name && <><dt>{t('skillCategory')}</dt><dd>{selected.category.name}</dd></>}
              {selected.author && <><dt>{t('author')}</dt><dd>{selected.author}</dd></>}
              {selected.current_version.version && <><dt>{t('version')}</dt><dd>{selected.current_version.version}</dd></>}
              {selected.current_version.published_at && <><dt>{t('updatedAt')}</dt><dd>{selected.current_version.published_at.slice(0, 10)}</dd></>}
            </dl>
            {record && <div className={ui.manage}>
              <Button disabled={working} className={ui.remove} onClick={removeCurrent}>{t('remove')}</Button>
            </div>}
          </section>
        </>}
      </> : list}
    </div>
    {creating && <Create t={t} close={closeCreate} create={props.create} />}
  </div>
}
