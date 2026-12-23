/** Searchable app catalog and editable conversation starters for one installation. */
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { useEffect, useState } from 'react'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ActionMenu, Button, ConfirmDialog, Input, Modal, RailIcon, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AppIcon } from './application-icons.tsx'
import { applicationKey, applicationService, cliAvailable, installed, type Application, type AppDirectory, type Directory } from './application-directory.ts'
import { AppCapabilities, invalidateApplicationDetail, useApplicationDetail } from './AppCapabilities.tsx'
import { ApplicationSetup } from './ApplicationSetup.tsx'
import { CommandSetup } from './CommandSetup.tsx'
import styles from '../applications.module.css'

type Locale = PropsLocale<'actvero.hub'>
type Props = Locale & PropsRenderFactories & Pick<AppDirectory, 'change' | 'reload' | 'inspect' | 'link' | 'setup'> & {
  openConnector(name: string): void
  directory: Directory
  selected?: string
  prepare(app: Application, prompt?: string): Promise<void>
  query: string
  setQuery(value: string): void
  custom(id?: string): void
  configure(id: string): void
  detail(app: Application): void
  back(): void
  allServices(): void
}

function categoryName(app: Application, t: Locale['t']) {
  return app.kind === 'package' && app.categoryName ? app.categoryName : t(app.category)
}

function summary(app: Application, t: Locale['t']) {
  return app.description || t(app.id.startsWith('local-') ? 'appLocalService' : 'appPlatform')
}

function appStatus(app: Application) {
  if (app.kind === 'package' && app.installation?.update) return 'appUpdateAvailable'
  if (app.kind === 'package' && app.requiresSetup && !app.installation) return 'appSetupNeeded'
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
  query, setQuery, custom, setup, renderFactorySlot, openConnector,
}: Props) {
  const [wizard, configureApp] = useState<{ app: Extract<Application, { kind: 'package' }>; fingerprint: string }>()
  const [busy, setBusy] = useState<string>()
  const [remove, setRemove] = useState<Application>()
  const [enable, setEnable] = useState<{ app: Application; prompt?: string }>()
  const [showListSkeleton, setShowListSkeleton] = useState(false)
  useEffect(() => {
    if (!directory.loading || directory.apps.length > 0) {
      setShowListSkeleton(false)
      return
    }
    const timer = setTimeout(() => { setShowListSkeleton(true) }, 180)
    return () => { clearTimeout(timer) }
  }, [directory.loading, directory.apps.length])
  const current = directory.apps.find(item => applicationKey(item) === selected) ??
    (directory.loading ? wizard?.app : undefined)
  const inspected = useApplicationDetail(current, inspect, directory.revision)
  const matches = new TextSearchIndex(directory.apps, app => ({
    fuzzy: [app.name, categoryName(app, t)], substring: [app.id, summary(app, t), ...app.examples],
  })).search(query)
  const groups = Map.groupBy(matches, app => app.kind === 'service' ? undefined : categoryName(app, t))
  const perform = async (app: Application, task: () => Promise<void>) => {
    if (busy) return
    setBusy(applicationKey(app))
    try { await task() }
    finally { setBusy(undefined) }
  }
  const manage = (app: Application) => app.id.startsWith('local-') ? custom(app.id) : configure(app.id)
  const use = (app: Application, prompt?: string) => {
    if (applicationService(app)) setEnable({ app, prompt })
    else void perform(app, () => prepare(app, prompt))
  }
  const action = (app: Application, compact = false) => {
    if (app.kind === 'package' && app.requiresSetup && (!app.installation || !cliAvailable(app) || !compact && app.enterpriseMcp && inspected.detail && !inspected.detail.mcpApproved)) {
      return compact ? <Button className={styles.connect} onClick={() => detail(app)}>{t('cliConfigure')}</Button> : null
    }
    if (!compact && app.kind === 'package' && app.installation?.update && !cliAvailable(app)) return null
    if (!cliAvailable(app)) return <Button className={styles.connect} onClick={() => detail(app)}>
      <RailIcon name="cli" size={16} />{t('cliConfigure')}
    </Button>
    if (app.kind === 'package' && app.enterpriseMcp && !app.requiresSetup) {
      const snapshot = inspected.detail
      if (compact && !app.installation)
        return <Button className={styles.connect} onClick={() => detail(app)}><RailIcon name="add" size={16} />{t('installApp')}</Button>
      if (!compact && (!app.installation || (snapshot && !snapshot.mcpApproved))) {
        if (app.installation?.update) return null
        return <Button variant="primary" className={styles.primary}
          disabled={!!busy || !snapshot?.mcpReview} onClick={() => void perform(app, () => change(app, 'install', snapshot?.mcpReview))}>
          {t(app.installation ? 'mcpReviewAgain' : 'mcpReview')}
        </Button>
      }
    }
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
      {!pending && compact && connected && !disabled && !(app.kind === 'package' && app.installation?.update) && <RailIcon name="check" size={15} />}
      {pending ? t('appBusy') : label}
    </Button>
  }
  const list = <>
    <header className={styles.heading}>
      <h1>{t('applications')}</h1>
    </header>
    <div className={styles.bar}>
      <Input className={styles.search} type="search" icon={<RailIcon name="search" size={16} />}
        aria-label={t('searchApps')}
        placeholder={t('searchApps')} value={query} onChange={event => setQuery(event.target.value)} />
      <Button variant="primary" className={styles.primary} disabled={!directory.available} onClick={() => custom()}>
        <RailIcon name="add" size={17} />{t('customApp')}
      </Button>
    </div>
    {Array.from(groups, ([category, rows]) => {
      return <section className={styles.group} key={category}>
        <div className={styles.title}>
          <h2>{category ?? t('services')}<span>{rows.length}</span></h2>
          {category === undefined && <Button onClick={allServices}>{t('viewAll')}<RailIcon name="next" size={15} /></Button>}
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
  const overflowItems = (app: Application, plan: ReturnType<typeof useApplicationDetail>['detail'] extends infer D ? D extends { setup?: infer S } ? S : undefined : undefined): MenuEntry[] => {
    const items: MenuEntry[] = []
    if (app.kind === 'service' && app.added) {
      items.push({ id: 'manage', label: t(app.id.startsWith('local-') ? 'appEdit' : 'appSettings') })
      return items
    }
    if (app.kind !== 'package' || !app.installation) return items
    if (app.requiresSetup && cliAvailable(app) && !app.installation.update) {
      items.push({ id: 'setup', label: t('setupAgain'), disabled: !plan })
    }
    if (app.installation.enabled) {
      items.push({ id: 'toggle', label: t('disableApp') })
    }
    if (items.length > 0) items.push({ type: 'separator', id: 'app-overflow-sep' })
    items.push({ id: 'remove', label: t('removeApp'), danger: true })
    return items
  }
  const appPage = (app: Application) => {
    const plan = inspected.detail?.setup
    const setting = app.kind === 'package' && app.requiresSetup && wizard?.app.id === app.id &&
      wizard.app.installation?.versionId === app.installation?.versionId && wizard.fingerprint === plan?.fingerprint
    const usable = !setting && cliAvailable(app) && (app.kind === 'service' || !app.enterpriseMcp || inspected.detail?.mcpApproved) && (app.kind === 'package' ? app.installation?.enabled : app.added)
    const menuEntries = overflowItems(app, plan)
    const showSetupButton = app.kind === 'package' && app.requiresSetup && (!app.installation || !cliAvailable(app) || !!app.installation.update)
    return <>
      <div className={styles.detail}>
        <AppIcon app={app} />
        <div className={styles.heading}>
          <div className={styles.name}><h1>{app.name}</h1><span className={styles.status}>{t(appStatus(app))}</span></div>
          <p>{summary(app, t)}</p>
        </div>
        {!setting && (cliAvailable(app) || (app.kind === 'package' && (app.requiresSetup || app.installation?.update))) && <div className={styles.actions}>
          {showSetupButton && <Button
            variant={app.installation && cliAvailable(app) ? 'outline' : 'primary'}
            className={app.installation && cliAvailable(app) ? styles.secondary : styles.primary}
            disabled={!!busy || !plan}
            onClick={() => { if (plan) configureApp({ app, fingerprint: plan.fingerprint }) }}>
            {t(app.installation?.update ? 'appUpdate' : app.installation ? 'setupAgain' : 'setupStart')}
          </Button>}
          {app.kind === 'package' && app.installation?.update && !app.requiresSetup &&
            <Button variant="outline" className={styles.secondary}
              disabled={!!busy || (!!app.enterpriseMcp && !inspected.detail?.mcpReview)}
              onClick={() => void perform(app, () => change(app, 'install', inspected.detail?.mcpReview))}>
              {t('appUpdate')} {app.version}
            </Button>}
          {action(app)}
          {menuEntries.length > 0 && <ActionMenu className={styles.moreAction} label={t('moreActions')}
            items={menuEntries} disabled={!!busy} onSelect={(id) => {
              if (id === 'manage') manage(app)
              else if (id === 'setup' && app.kind === 'package' && plan) configureApp({ app, fingerprint: plan.fingerprint })
              else if (id === 'toggle') void perform(app, () => change(app, 'toggle'))
              else if (id === 'remove') setRemove(app)
            }} />}
        </div>}
      </div>
      {setting && plan && <ApplicationSetup key={plan.fingerprint} plan={plan} app={app} t={t}
        review={inspected.detail?.mcpReview} setup={setup} renderFactorySlot={renderFactorySlot}
        openConnector={openConnector} close={() => configureApp(undefined)} />}
      {app.kind === 'package' && app.installation?.update && <div className={styles.release}>
        <strong>{t('appInstalledVersion')} {app.installation.version || '—'} → {app.version}</strong>
        {app.notes && <p>{app.notes}</p>}
      </div>}
      {app.kind === 'package' && app.conflict && <p role="alert">{t('appConflict')}</p>}
      {app.kind === 'package' && app.cli && <CommandSetup cli={app.cli} t={t} busy={!!busy}
        run={action => perform(app, () => change(app, action))} />}
      {!setting && app.examples.length > 0 && <section className={styles.examples} aria-label={t('appExamples')} data-app={app.id}>
        {app.examples.slice(0, 3).map((prompt, index) => <button key={index} type="button"
          disabled={!usable || !!busy} onClick={() => use(app, prompt)}>
          <span className={styles.chip}><AppIcon app={app} small />{app.name}</span>
          <span className={styles.prompt}>{prompt}</span>
          <span className={styles.go}><RailIcon name="arrow" size={18} /></span>
        </button>)}
      </section>}
      <section className={styles.details}>
        <AppCapabilities app={app} {...inspected} t={t} busy={!!busy} setting={setting}
          manage={(action, id) => {
            void perform(app, async () => {
              await change(app, action, id)
              if (action === 'disconnect') {
                invalidateApplicationDetail(app)
                inspected.retry()
              }
            })
          }}
          services={directory.apps.filter(item => item.kind === 'service' && item.added)}
          link={(id) => {
            void perform(app, async () => {
              await link(app, id)
              invalidateApplicationDetail(app)
              inspected.retry()
            })
          }} />
        {app.kind === 'package' && app.guide && <><h2>{t('appAccess')}</h2><p>{app.guide}</p></>}
        <h2>{t('appDetails')}</h2>
        <div className={styles.infoCard}>
          {app.kind === 'package' && app.details && <p>{app.details}</p>}
          <dl>
            <dt>{t('appCategory')}</dt><dd>{categoryName(app, t)}</dd>
            {app.kind === 'package'
              ? <>
                {app.version && <><dt>{t('appVersion')}</dt><dd>{app.version}</dd></>}
                {app.notes && !app.installation?.update && <><dt>{t('appReleaseNotes')}</dt><dd>{app.notes}</dd></>}
              </>
              : <><dt>{t('appSource')}</dt><dd>{t(app.id.startsWith('local-') ? 'appLocalService' : 'appPlatform')}</dd></>}
          </dl>
        </div>
      </section>
    </>
  }
  return <div className={styles.viewport} key={selected ?? 'list'}>
    <div className={styles.page}>
      {selected ? <>
        <Button className={styles.back} onClick={back}><RailIcon name="previous" size={16} />{t('applications')}</Button>
        {current ? appPage(current) : !directory.loading && <p role="status">{t('appMissing')}</p>}
      </> : list}
      {!selected && showListSkeleton && <div className={styles.listSkeleton} role="status" aria-label={t('appLoad')}>
        {Array.from({ length: 6 }, (_, index) => <div key={index} className={styles.listSkeletonRow} />)}
      </div>}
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
      {enable.app.kind === 'package' && !enable.app.enterpriseMcp && <p>{directory.apps.find(item => item.kind === 'service' && item.id === applicationService(enable.app))?.name}</p>}
      <p>{t('useHint')}</p>
    </Modal>}
  </div>
}
