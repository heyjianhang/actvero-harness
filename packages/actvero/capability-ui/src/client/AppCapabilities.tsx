/** The inspected release supplies both the skill sources and the MCP service descriptions. */
import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, ConfirmDialog, IconLinkOutlineMedium, RailIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AppIcon, ServiceAvatar } from './application-icons.tsx'
import { applicationService, type AppDirectory, type Application, type ApplicationDetail } from './application-directory.ts'
import styles from './applications.module.css'

type Locale = PropsLocale<'actvero.hub'>
type Server = ApplicationDetail['servers'][number]
const protocol = { stdio: 'STDIO', http: 'Streamable HTTP', sse: 'SSE' }

function status({ status, mode }: Server, t: Locale['t']) {
  switch (status) {
    case 'denied': return t('mcpDenied')
    case 'connected':
      if (!mode) return t('connected')
      return t(mode === 'employee' || mode === 'personal_oauth' ? 'mcpGranted' : 'mcpReady')
    case 'connecting': return t('appConnecting')
    case 'error': return t('appConnectionFailed')
    case 'disabled': return t('appDisabled')
    case 'authorization_required':
    case 'reauthorization_required': return t('appAuthorization')
    default: return t('disconnected')
  }
}

type Manage = (action: 'authorize' | 'disconnect', id: string) => void
const modes = { employee: 'mcpEmployee', personal_oauth: 'mcpPersonal', none: 'mcpNone', shared: 'mcpShared' } as const

function Service({ server, t, service, manage, busy }: Locale & {
  server: Server
  service: Application | undefined
  manage: Manage
  busy: boolean
}) {
  const [confirm, setConfirm] = useState(false)
  const authorize = useCallback(() => { if (server.id) manage('authorize', server.id) }, [manage, server.id])
  const open = useCallback(() => setConfirm(true), [])
  const close = useCallback(() => setConfirm(false), [])
  const disconnect = useCallback(() => {
    if (server.id) manage('disconnect', server.id)
    setConfirm(false)
  }, [manage, server.id])
  const permission = server.status === 'authorization_required' || server.status === 'reauthorization_required'
  return <div className={styles.capability}>
    <div className={styles.line}>
      {service ? <AppIcon app={service} small /> : <ServiceAvatar name={server.name} small />}
      <strong>{server.name}</strong>
      {server.mode && <span>{t(modes[server.mode])}</span>}
      {server.transport && <span>{protocol[server.transport]}</span>}
      <span className={styles.connection} data-ready={server.status === 'connected'}>{status(server, t)}</span>
      {server.id && permission && <Button size="sm" variant="primary" disabled={busy} onClick={authorize}>
        {t(server.mode === 'employee' ? 'mcpConfirm' : 'mcpAuthorize')}
      </Button>}
      {server.canDisconnect && <Button size="sm" disabled={busy} onClick={open}>{t('mcpDisconnect')}</Button>}
    </div>
    {server.id && permission && <div className={styles.none}>{t('mcpPortalHint')}</div>}
    {!!server.tools?.length && <details className={styles.tools} open>
      <summary className={styles.line}><strong>{t('mcpTools')}<span>{server.tools.length}</span></strong>
        <RailIcon name="next" size={16} /></summary>
      <ul>{server.tools.map(tool => <li key={tool.name}>
        <code>{tool.name}</code>{tool.description && <span>{tool.description}</span>}
      </li>)}</ul>
    </details>}
    {confirm && <ConfirmDialog open title={t('mcpDisconnectTitle')} description={t('mcpDisconnectHint')} resourceName={server.name}
      closeLabel={t('cancelApp')} confirmLabel={t('mcpDisconnect')} cancelLabel={t('cancelApp')} pending={busy}
      onCancel={close} onConfirm={disconnect} />}
  </div>
}

/** Share one inspected release between the action button and its visible tool list.
 * @param app Open market entry.
 * @param inspect Main-owned manifest and permission reader.
 * @returns Current details and an explicit refresh action.
 */
export function useApplicationDetail(app: Application | undefined, inspect: AppDirectory['inspect']) {
  const [result, setResult] = useState<{ app: Application; detail: ApplicationDetail | null }>()
  const [revision, refresh] = useState(0)
  const retry = useCallback(() => refresh(value => value + 1), [])
  useEffect(() => {
    if (!app) return
    let active = true
    if (app.kind !== 'package' || !app.requiresSetup) setResult(undefined)
    void inspect(app).then((detail) => { if (active) setResult({ app, detail }) },
      () => { if (active) setResult({ app, detail: null }) })
    if (app.kind === 'package' && app.enterpriseMcp) window.addEventListener('focus', retry)
    return () => { active = false; window.removeEventListener('focus', retry) }
  }, [app, inspect, revision, retry])
  const sameSetup = result?.app.kind === 'package' && app?.kind === 'package' && app.requiresSetup &&
    app.id === result.app.id && app.releaseKey === result.app.releaseKey &&
    app.installation?.versionId === result.app.installation?.versionId
  return { detail: result?.app === app || sameSetup ? result?.detail : undefined, retry }
}

/** Render instructions and the status of each service in the selected release.
 * @param props Visible release, connection operations and translations.
 * @returns Expandable skill instructions and MCP connection summaries.
 */
export function AppCapabilities({ app, detail, retry, manage, t, services, link, busy, setting }:
  Locale & ReturnType<typeof useApplicationDetail> & {
    app: Application
    services: Application[]
    manage: Manage
    link(id: string): void
    busy: boolean
    setting?: boolean
  }) {
  if (detail === undefined) return <p role="status">{t('appDetailLoading')}</p>
  if (!detail) return <p role="alert">{t('appDetailFailed')} <Button onClick={retry}>{t('appRetry')}</Button></p>
  const service = app.kind === 'service' || app.category === 'enterpriseMcp' ? app
    : services.find(row => row.id === applicationService(app))
  return <>
    {!(app.kind === 'package' && app.enterpriseMcp && !detail.skills.length) && <section aria-label={t('skillSection')}>
      <h2>{t('skillSection')}<span>{detail.skills.length}</span></h2>
      {detail.skills.length === 0 && <div className={styles.none}>{t('noSkills')}</div>}
      {detail.skills.map(skill => <details className={styles.capability} key={skill.name}>
        <summary className={styles.line}>
          <RailIcon name="skills" size={18} /><strong>{skill.name}{skill.version && <span>{skill.version}</span>}</strong><span>{skill.entrypoint}</span>
          <RailIcon name="next" size={16} />
        </summary>
        <pre className={styles.instructions}>{skill.content}</pre>
      </details>)}
    </section>}
    {!setting && detail.commands?.map(command => <div className={styles.capability} key={command.name}>
      <div className={styles.line}><RailIcon name="cli" size={18} /><strong>{command.name}</strong><span>{command.version}</span></div>
    </div>)}
    <section aria-label={t('serverSection')}>
      <div className={styles.serverTitle}>
        <h2>{t('serverSection')}<span>{detail.servers.length}</span></h2>
        {app.kind === 'package' && app.enterpriseMcp && <Button size="sm" disabled={busy} onClick={retry}>{t('mcpCheck')}</Button>}
        {app.kind === 'package' && !app.enterpriseMcp && app.installation?.serviceId &&
          <Button size="sm" disabled={busy} onClick={() => link('')}>{t('appUnlink')}</Button>}
      </div>
      {detail.serviceUnavailable ? <p role="alert">{t('appLinkUnavailable')}</p>
        : detail.servers.length === 0 && <div className={styles.none}>{t('noServers')}</div>}
      {detail.servers.map((server, index) => <Service key={server.id ?? index} server={server}
        busy={busy} manage={manage} service={service} t={t} />)}
      {app.kind === 'package' && !app.releaseKey && app.installation && !app.installation.serviceId && services.length > 0 &&
        <details className={styles.capability}>
          <summary className={styles.line}>
            <IconLinkOutlineMedium size={18} /><strong>{t('appLink')}</strong><RailIcon name="next" size={16} />
          </summary>
          <div className={styles.linkOptions}>
            <div className={styles.none}>{t('appLinkHelp')}</div>
            {services.map(item => <Button key={item.id} disabled={busy} onClick={() => link(item.id)}>
              <AppIcon app={item} small />{item.name}
            </Button>)}
          </div>
        </details>}
    </section>
  </>
}
