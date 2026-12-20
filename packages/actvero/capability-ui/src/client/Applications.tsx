/** Searchable app catalog and editable conversation starters for one installation. */
import { useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, ConfirmDialog, Input, Modal, RailIcon } from '@deepseek-ai/dsh-client-ui-primitives'
import { AppIcon } from './application-icons.tsx'
import { applicationKey, applicationService, cliAvailable, installed, type Application, type AppDirectory, type Directory } from './application-directory.ts'
import { AppCapabilities } from './AppCapabilities.tsx'
import { CommandSetup } from './CommandSetup.tsx'
import styles from './applications.module.css'

type Locale = PropsLocale<'actvero.hub'>
type Props = Locale & Pick<AppDirectory, 'change' | 'reload' | 'inspect' | 'link'> & {
  directory: Directory
  selected?: string
  prepare(app: Application, prompt?: string): Promise<void>
  configure(dialog: { kind: 'create' | 'manage' } | { kind: 'platform'; id: string }): void
  detail(app: Application): void
  back(): void
  allServices(): void
}

const categories = ['office', 'documents', 'data', 'media', 'services'] as const

function summary(app: Application, t: Locale['t']) {
  return app.description || t(app.id.startsWith('local-') ? 'appLocalService' : 'appPlatform')
}

function appStatus(app: Application) {
  if (!cliAvailable(app)) return 'cliPending'
  if (app.kind === 'package' && app.installation && !app.installation.enabled) return 'appDisabled'
  return installed(app) ? 'installedApp' : 'notInstalled'
}

/** Render the current app route, keeping the search term when returning from an app detail.
 * @param props Localized catalog snapshot and commands owned by the market.
 * @returns App list, recovery view or detail page.
 */
export function Applications({
  directory, selected, t, change, reload, inspect, link, configure, detail, back, prepare, allServices,
}: Props) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string>()
  const [remove, setRemove] = useState<Application>()
  const [enable, setEnable] = useState<{ app: Application; prompt?: string }>()
  const current = directory.apps.find(item => applicationKey(item) === selected)
  const keyword = query.trim().toLocaleLowerCase()
  const matches = directory.apps.filter(app => [app.name, summary(app, t), t(app.category)]
    .some(text => text.toLocaleLowerCase().includes(keyword)))
  const perform = async (app: Application, task: () => Promise<void>) => {
    if (busy) return
    setBusy(applicationKey(app))
    try { await task() }
    finally { setBusy(undefined) }
  }
  const manage = (app: Application) => configure(app.id.startsWith('local-') ? { kind: 'manage' } : { kind: 'platform', id: app.id })
  const use = (app: Application, prompt?: string) => {
    if (applicationService(app)) setEnable({ app, prompt })
    else void perform(app, () => prepare(app, prompt))
  }
  const action = (app: Application, compact = false) => {
    if (!cliAvailable(app)) return <Button className={styles.connect} onClick={() => detail(app)}>
      <RailIcon name="cli" size={16} />{t('cliConfigure')}
    </Button>
    const connected = installed(app)
    const disabled = app.kind === 'package' && app.installation && !app.installation.enabled
    const pending = busy === applicationKey(app)
    const label = !connected ? t('installApp') : compact ? t(appStatus(app)) : t(disabled ? 'activateApp' : 'useApp')
    return <Button variant={compact ? 'ghost' : 'primary'} className={compact ? styles.connect : styles.primary}
      disabled={!!busy || (app.kind === 'package' && app.conflict)}
      onClick={() => {
        if (connected && compact) detail(app)
        else if (connected && !disabled) use(app)
        else if (app.kind === 'service') manage(app)
        else void perform(app, () => change(app, disabled ? 'toggle' : 'install'))
      }}>
      {!pending && !connected && <RailIcon name="add" size={16} />}
      {!pending && compact && connected && !disabled && <RailIcon name="check" size={15} />}
      {pending ? t('appBusy') : label}
    </Button>
  }
  const list = <>
    <header className={styles.heading}>
      <h1>{t('applications')}</h1>
      <p>{t('appsSubtitle')}</p>
    </header>
    <div className={styles.bar}>
      <Input className={`ki-trigger ${styles.search}`} type="search" icon={<RailIcon name="search" size={16} />}
        aria-label={t('searchApps')}
        placeholder={t('searchApps')} value={query} onChange={event => setQuery(event.target.value)} />
      <Button variant="primary" className={styles.primary} disabled={!directory.available} onClick={() => configure({ kind: 'create' })}>
        <RailIcon name="add" size={17} />{t('customApp')}
      </Button>
    </div>
    {categories.map((category) => {
      const rows = matches.filter(app => app.category === category)
      if (!rows.length) return null
      return <section className={styles.group} key={category}>
        <div className={styles.title}>
          <h2>{t(category)}<span>{rows.length}</span></h2>
          {category === 'services' && <Button onClick={allServices}>{t('viewAll')}<RailIcon name="next" size={15} /></Button>}
        </div>
        <div className={styles.grid}>
          {rows.map(app => <article key={applicationKey(app)} className={styles.row} aria-label={app.name}>
            <button type="button" className={styles.info} onClick={() => detail(app)} aria-label={app.name}>
              <AppIcon app={app} />
              <span className={styles.copy}><strong>{app.name}</strong><span title={summary(app, t)}>{summary(app, t)}</span></span>
            </button>
            {action(app, true)}
          </article>)}
        </div>
      </section>
    })}
    {!matches.length && !directory.loading && !directory.failed && <div className={styles.empty}>
      <p>{t(directory.available ? 'appEmpty' : 'appUnavailable')}</p>
      {query && <Button variant="outline" onClick={() => setQuery('')}>{t('appClear')}</Button>}
    </div>}
  </>
  const appPage = (app: Application) => {
    const usable = cliAvailable(app) && (app.kind === 'package' ? app.installation?.enabled : app.added)
    return <>
      <div className={styles.detail}>
        <AppIcon app={app} />
        <div className={styles.heading}>
          <div className={styles.name}><h1>{app.name}</h1><span className={styles.status}>{t(appStatus(app))}</span></div>
          <p>{summary(app, t)}</p>
        </div>
        {cliAvailable(app) && <div className={styles.actions}>
          {app.kind === 'service' && app.added && <Button variant="outline" onClick={() => manage(app)}>{t(app.id.startsWith('local-') ? 'appEdit' : 'appSettings')}</Button>}
          {action(app)}
        </div>}
      </div>
      {app.kind === 'package' && app.conflict && <p role="alert">{t('appConflict')}</p>}
      {app.kind === 'package' && app.cli && <CommandSetup cli={app.cli} t={t} busy={!!busy}
        run={action => perform(app, () => change(app, action))} />}
      {app.examples.length > 0 && <section className={styles.examples} aria-label={t('appExamples')} data-app={app.id}>
        {app.examples.slice(0, 3).map((prompt, index) => <button key={index} type="button"
          disabled={!usable || !!busy} onClick={() => use(app, prompt)}>
          <span className={styles.chip}><AppIcon app={app} small />{app.name}</span>
          <span className={styles.prompt}>{prompt}</span>
          <span className={styles.go}><RailIcon name="arrow" size={18} /></span>
        </button>)}
      </section>}
      <section className={styles.details}>
        <AppCapabilities app={app} inspect={inspect} t={t} busy={!!busy}
          services={directory.apps.filter(item => item.kind === 'service' && item.added)}
          link={(id) => { void perform(app, () => link(app, id)) }} />
        <h2>{t('appAccess')}</h2>
        <p>{t(app.kind === 'package' ? 'appLocal' : 'appService')}</p>
        <h2>{t('appDetails')}</h2>
        <dl>
          <dt>{t('appCategory')}</dt><dd>{t(app.category)}</dd>
          {app.kind === 'package'
            ? <><dt>{t('appProvider')}</dt><dd>{t('appAuthor')}</dd><dt>{t('appVersion')}</dt><dd>{app.version}</dd></>
            : <><dt>{t('appSource')}</dt><dd>{t(app.id.startsWith('local-') ? 'appLocalService' : 'appPlatform')}</dd></>}
        </dl>
        {app.kind === 'package' && app.installation && <div className={styles.manage}>
          {app.installation.enabled && <Button variant="outline" disabled={!!busy} onClick={() => void perform(app, () => change(app, 'toggle'))}>{t('disableApp')}</Button>}
          <Button className={styles.remove} disabled={!!busy} onClick={() => setRemove(app)}>{t('removeApp')}</Button>
        </div>}
      </section>
    </>
  }
  return <div className={styles.viewport} key={selected ?? 'list'}>
    <div className={styles.page}>
      {selected ? <>
        <Button className={styles.back} onClick={back}><RailIcon name="previous" size={16} />{t('applications')}</Button>
        {current ? appPage(current) : !directory.loading && <p role="status">{t('appMissing')}</p>}
      </> : list}
      {directory.loading && !directory.apps.length && <p className={styles.empty} role="status">{t('appLoad')}</p>}
      {directory.failed && <div className={styles.empty} role="alert">{t('appLoadFailed')}<Button onClick={reload}>{t('appRetry')}</Button></div>}
    </div>
    {remove && <ConfirmDialog open title={t('removeApp')} description={t('removeHint')} resourceName={remove.name}
      closeLabel={t('cancelApp')} confirmLabel={t('removeApp')} cancelLabel={t('cancelApp')} pending={!!busy}
      onCancel={() => setRemove(undefined)} onConfirm={() => {
        void perform(remove, () => change(remove, 'remove')).finally(() => setRemove(undefined))
      }} />}
    {enable && enable.app === current && <Modal open title={enable.app.name} closeLabel={t('cancelApp')} onClose={() => { if (!busy) setEnable(undefined) }}
      footer={<><Button disabled={!!busy} onClick={() => setEnable(undefined)}>{t('cancelApp')}</Button>
        <Button variant="primary" disabled={!!busy} onClick={() => {
          void perform(enable.app, () => prepare(enable.app, enable.prompt)).finally(() => setEnable(undefined))
        }}>{t('useInChat')}</Button></>}>
      {enable.app.kind === 'package' && <p>{directory.apps.find(item => item.kind === 'service' && item.id === applicationService(enable.app))?.name}</p>}
      <p>{t('useHint')}</p>
    </Modal>}
  </div>
}
