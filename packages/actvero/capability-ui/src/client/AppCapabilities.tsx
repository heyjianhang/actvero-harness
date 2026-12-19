/** The inspected release supplies both the skill sources and the MCP service descriptions. */
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, RailIcon } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AppDirectory, Application, ApplicationDetail } from './application-directory.ts'
import styles from './applications.module.css'

type Locale = PropsLocale<'actvero.hub'>
type Server = ApplicationDetail['servers'][number]
const protocol = { stdio: 'STDIO', http: 'Streamable HTTP', sse: 'SSE' }

function status(value: string, t: Locale['t']) {
  switch (value) {
    case 'connected': return t('connected')
    case 'connecting': return t('appConnecting')
    case 'error': return t('appConnectionFailed')
    case 'disabled': return t('appDisabled')
    case 'authorization_required':
    case 'reauthorization_required': return t('appAuthorization')
    default: return t('disconnected')
  }
}

function Service({ server, t }: Locale & { server: Server }) {
  const { tools } = server
  const [expanded, setExpanded] = useState(false)
  return <div className={styles.capability}>
    <div className={`ki-trigger ${styles.line}`}>
      <RailIcon name="services" size={18} />
      <strong>{server.name}</strong>
      <span>{protocol[server.transport]}</span>
      <span className={styles.connection} data-ready={server.status === 'connected'}>{status(server.status, t)}</span>
    </div>
    {tools?.length ? <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className={styles.line}>
        <strong>{t('toolSection')}<span>{tools.length}</span></strong>
        <RailIcon name="next" size={16} />
      </summary>
      {expanded && <ul className={styles.tools}>
        {tools.map((tool, index) => <li key={index}><code>{tool.name}</code>{tool.description && <div>{tool.description}</div>}</li>)}
      </ul>}
    </details> : <div className={styles.none}>{t(tools ? 'appNoTools' : 'appPendingTools')}</div>}
    {!!(server.prompts || server.resources || server.templates) && <div className={styles.counts}>
      {!!server.prompts && <span>{t('appPrompts')} {server.prompts}</span>}
      {!!server.resources && <span>{t('appResources')} {server.resources}</span>}
      {!!server.templates && <span>{t('appTemplates')} {server.templates}</span>}
    </div>}
  </div>
}

/** Load only the open app's public capabilities. Closing or switching drops obsolete responses.
 * @param props Selected application, Main-backed metadata reader and translations.
 * @returns Expandable skill instructions and discovered tool lists.
 */
export function AppCapabilities({ app, inspect, t, services, link, busy }: Locale & Pick<AppDirectory, 'inspect'> & {
  app: Application
  services: Application[]
  link(id: string): void
  busy: boolean
}) {
  const [detail, setDetail] = useState<ApplicationDetail | null>()
  const [revision, retry] = useState(0)
  useEffect(() => {
    let active = true
    setDetail(undefined)
    void inspect(app).then((result) => { if (active) setDetail(result) }, () => { if (active) setDetail(null) })
    return () => { active = false }
  }, [app, inspect, revision])
  if (detail === undefined) return <p role="status">{t('appDetailLoading')}</p>
  if (!detail) return <p role="alert">{t('appDetailFailed')} <Button onClick={() => retry(value => value + 1)}>{t('appRetry')}</Button></p>
  return <>
    <section aria-label={t('skillSection')}>
      <h2>{t('skillSection')}<span>{detail.skills.length}</span></h2>
      {detail.skills.length === 0 && <div className={styles.none}>{t('noSkills')}</div>}
      {detail.skills.map(skill => <details className={styles.capability} key={skill.name}>
        <summary className={styles.line}>
          <RailIcon name="skills" size={18} /><strong>{skill.name}</strong><span>{skill.entrypoint}</span>
          <RailIcon name="next" size={16} />
        </summary>
        <pre className={styles.instructions}>{skill.content}</pre>
      </details>)}
    </section>
    <section aria-label={t('serverSection')}>
      <div className={styles.serverTitle}>
        <h2>{t('serverSection')}<span>{detail.servers.length}</span></h2>
        {app.kind === 'package' && app.installation?.serviceId &&
          <Button size="sm" disabled={busy} onClick={() => link('')}>{t('appUnlink')}</Button>}
      </div>
      {detail.serviceUnavailable ? <p role="alert">{t('appLinkUnavailable')}</p>
        : detail.servers.length === 0 && <div className={styles.none}>{t('noServers')}</div>}
      {detail.servers.map((server, index) => <Service key={index} server={server} t={t} />)}
      {app.kind === 'package' && app.installation && !app.installation.serviceId && services.length > 0 &&
        <details className={styles.capability}>
          <summary className={styles.line}>
            <RailIcon name="services" size={18} /><strong>{t('appLink')}</strong><RailIcon name="next" size={16} />
          </summary>
          <div className={styles.linkOptions}>
            <div className={styles.none}>{t('appLinkHelp')}</div>
            {services.map(item => <Button key={item.id} disabled={busy} onClick={() => link(item.id)}>{item.name}</Button>)}
          </div>
        </details>}
    </section>
  </>
}
