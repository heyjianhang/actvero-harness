/** The inspected release supplies both the skill sources and the MCP descriptions with SWR caching. */
import { useCallback, useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, ConfirmDialog, IconLinkOutlineMedium, RailIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { AppIcon, ServiceAvatar } from './application-icons.tsx'
import { applicationKey, applicationService, type AppDirectory, type Application, type ApplicationDetail } from './application-directory.ts'
import styles from '../applications.module.css'

type Locale = PropsLocale<'actvero.hub'>
type Server = ApplicationDetail['servers'][number]
const protocol = { stdio: 'STDIO', http: 'Streamable HTTP', sse: 'SSE' }
const DETAIL_TTL_MS = 15_000
const COLD_SKELETON_DELAY_MS = 180
const detailCache = new Map<string, { detail: ApplicationDetail; at: number; dirRev: number }>()

/** Drop cached inspection results after mutations so the detail view re-fetches immediately without blanking.
 * @param app Optional entry to invalidate; clears all cached details when omitted.
 */
export function invalidateApplicationDetail(app?: Application): void {
  if (!app) {
    detailCache.clear()
    return
  }
  const prefix = applicationKey(app) + '|'
  for (const key of detailCache.keys()) {
    if (key.startsWith(prefix)) detailCache.delete(key)
  }
}

function detailCacheKey(app: Application): string {
  const base = applicationKey(app)
  if (app.kind === 'service') return `${base}|${app.added}|${app.scope ?? ''}`
  const inst = app.installation
  return [
    base,
    app.releaseKey ?? app.version,
    inst?.id ?? '',
    inst?.versionId ?? '',
    inst?.enabled ?? '',
    inst?.scope ?? '',
    inst?.serviceId ?? '',
  ].join('|')
}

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

function Service({ server, t, service, manage, busy, showTools }: Locale & {
  server: Server
  service: Application | undefined
  manage: Manage
  busy: boolean
  showTools: boolean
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
  const hasServerIcon = !!(server.icon || server.iconGlyph || server.iconSprite)
  return <div className={styles.capability}>
    <div className={styles.line}>
      {hasServerIcon
        ? <ServiceAvatar name={server.name} icon={server.icon} glyph={server.iconGlyph} color={server.iconColor}
          sprite={server.iconSprite} small />
        : service ? <AppIcon app={service} small /> : <ServiceAvatar name={server.name} color={server.iconColor} small />}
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
    {showTools && !!server.tools?.length && <details className={styles.tools} open>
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

/** Share one inspected release between the action button and its capability cards using SWR caching.
 * @param app Open market entry.
 * @param inspect Main-owned manifest and permission reader.
 * @param directoryRevision Monotonic catalog revision that triggers silent revalidation after external changes.
 * @returns Cached or fresh details, manual recheck action, and background refresh indicator.
 */
export function useApplicationDetail(app: Application | undefined, inspect: AppDirectory['inspect'], directoryRevision = 0) {
  const key = app ? detailCacheKey(app) : ''
  const [state, setState] = useState<{ key: string; detail: ApplicationDetail | null } | undefined>(() => {
    if (!key) return undefined
    const cached = detailCache.get(key)
    return cached ? { key, detail: cached.detail } : undefined
  })
  const [revision, setRevision] = useState(0)
  const [checking, setChecking] = useState(false)
  const retry = useCallback(() => {
    if (app) invalidateApplicationDetail(app)
    setRevision(value => value + 1)
  }, [app])
  useEffect(() => {
    if (!app || !key) return
    const cached = detailCache.get(key)
    if (cached) {
      setState(prev => prev?.key === key && prev.detail === cached.detail ? prev : { key, detail: cached.detail })
      if (revision === 0 && cached.dirRev === directoryRevision && Date.now() - cached.at < DETAIL_TTL_MS) return
    }
    let active = true
    if (revision > 0) setChecking(true)
    void inspect(app).then((detail) => {
      detailCache.set(key, { detail, at: Date.now(), dirRev: directoryRevision })
      if (active) setState({ key, detail })
    }, () => {
      if (active && !cached) setState({ key, detail: null })
    }).finally(() => {
      if (active) setChecking(false)
    })
    return () => { active = false }
  }, [app, inspect, key, revision, directoryRevision])
  const currentDetail = state?.key === key ? state.detail : (key ? detailCache.get(key)?.detail : undefined)
  const needsExternalAuth = !!currentDetail?.servers.some(
    server => server.status === 'authorization_required' || server.status === 'reauthorization_required',
  )
  useEffect(() => {
    if (!app || app.kind !== 'package' || !app.enterpriseMcp || !needsExternalAuth) return
    window.addEventListener('focus', retry)
    return () => { window.removeEventListener('focus', retry) }
  }, [app, needsExternalAuth, retry])
  return { detail: currentDetail, retry, checking }
}

/** Render instructions and the status of each service in the selected release.
 * @param props Visible release, connection operations and translations.
 * @returns Expandable skill instructions and MCP connection summaries.
 */
export function AppCapabilities({ app, detail, retry, checking, manage, t, services, link, busy, setting }:
  Locale & ReturnType<typeof useApplicationDetail> & {
    app: Application
    services: Application[]
    manage: Manage
    link(id: string): void
    busy: boolean
    setting?: boolean
  }) {
  const [showSkeleton, setShowSkeleton] = useState(false)
  useEffect(() => {
    if (detail !== undefined) {
      setShowSkeleton(false)
      return
    }
    const timer = setTimeout(() => { setShowSkeleton(true) }, COLD_SKELETON_DELAY_MS)
    return () => { clearTimeout(timer) }
  }, [detail])
  if (detail === undefined) {
    if (!showSkeleton) return null
    return <div className={styles.skeletonSection} role="status" aria-label={t('appDetailLoading')}>
      <div className={styles.skeletonHeading} />
      <div className={styles.skeletonCard} />
      <div className={styles.skeletonHeading} />
      <div className={styles.skeletonCard} />
    </div>
  }
  if (!detail) return <p role="alert">{t('appDetailFailed')} <Button onClick={retry}>{t('appRetry')}</Button></p>
  const service = app.kind === 'service' || app.category === 'enterpriseMcp' ? app
    : services.find(row => row.id === applicationService(app))
  // Only expose the expandable tool audit list while waiting for initial connection or re-approval.
  const reviewTools = app.kind === 'package' && !!app.enterpriseMcp && (!app.installation || !detail.mcpApproved)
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
        {app.kind === 'package' && app.enterpriseMcp && <Button size="sm" disabled={busy || checking} onClick={retry}>
          {t('mcpCheck')}
        </Button>}
        {app.kind === 'package' && !app.enterpriseMcp && app.installation?.serviceId &&
          <Button size="sm" disabled={busy} onClick={() => link('')}>{t('appUnlink')}</Button>}
      </div>
      {detail.serviceUnavailable ? <p role="alert">{t('appLinkUnavailable')}</p>
        : detail.servers.length === 0 && <div className={styles.none}>{t('noServers')}</div>}
      {detail.servers.map((server, index) => <Service key={server.id ?? index} server={server}
        busy={busy} manage={manage} service={service} showTools={reviewTools} t={t} />)}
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
