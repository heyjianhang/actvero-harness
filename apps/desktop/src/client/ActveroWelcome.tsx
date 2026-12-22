import { useEffect, useRef, useState } from 'react'
import { mountAtmosphere, type FlowSpeed } from '@actvero/login-atmosphere'
import { RailIcon } from '@deepseek-ai/dsh-client-ui-primitives/src/client/RailIcon.tsx'
import type { AccountBridge, AccountSnapshot, AmsServer } from '@actvero/dsh-client-account/protocol'
import type { WelcomeApi } from '../welcome-api.ts'
import './actvero-welcome.css'
const errors: Record<string, { zh: string; en: string }> = {
  harness_access: {
    zh: '当前账号没有 Harness 使用权限，请联系企业管理员。',
    en: 'This account does not have access to Harness. Contact your administrator.',
  },
  invalid_client: {
    zh: '认证服务未登记此客户端。请核对服务器设置中的客户端 ID，或联系管理员登记。',
    en: 'This client is not registered. Check the client ID in Server settings or ask your administrator to register it.',
  },
  invalid_registration: {
    zh: '认证服务未接受桌面端的回调地址或权限范围，请联系管理员核对客户端登记。',
    en: 'Ask your administrator to check the registered redirect URL and scopes for this client.',
  },
  ams_logout_failed: {
    zh: '已清除本机登录信息，暂时无法确认服务器撤销结果。可在个人中心检查登录设备。',
    en: 'Local sign-in was cleared. Check your devices in the account portal to confirm revocation.',
  },
  network_unavailable: {
    zh: '暂时无法连接平台，登录状态会保留，请联网后重试。',
    en: 'Cannot reach the platform right now. Your saved sign-in is retained; retry when online.',
  },
  identity_unavailable: {
    zh: '身份服务暂时不可用，请稍后重试。',
    en: 'The identity service is temporarily unavailable. Try again shortly.',
  },
  storage_unavailable: {
    zh: '系统安全存储不可用，请解锁或允许访问系统钥匙串后重试。',
    en: 'System secure storage is unavailable. Unlock or allow keychain access and try again.',
  },
  storage_invalid: {
    zh: '无法读取保存的登录状态，请检查系统安全存储权限或钥匙串设置。',
    en: 'Could not read the saved sign-in state. Check system secure storage permissions or keychain access.',
  },
  unsupported_contract: {
    zh: '平台登录接口尚不兼容，请联系管理员升级。',
    en: 'This platform does not support the required desktop login contract. Contact your administrator.',
  },
  invalid_response: {
    zh: '平台返回了不兼容的登录信息，请联系管理员。',
    en: 'The platform returned incompatible sign-in data. Contact your administrator.',
  },
  untrusted_authorization: {
    zh: '平台返回的授权地址未通过安全校验，请联系管理员。',
    en: 'The platform authorization URL failed security checks. Contact your administrator.',
  },
  untrusted_account_url: {
    zh: '平台返回的账号页面地址未通过安全校验，请联系管理员。',
    en: 'The platform account URL failed security checks. Contact your administrator.',
  },
  device_revoked: {
    zh: '此设备已退出，请重新登录。',
    en: 'This device has been signed out. Sign in again.',
  },
  account_unavailable: {
    zh: '账号当前不可用，请重新登录或联系管理员。',
    en: 'This account is unavailable. Sign in again or contact your administrator.',
  },
  invalid_identity: {
    zh: '账号身份已失效，请重新登录。',
    en: 'Account identity is no longer valid. Sign in again.',
  },
  invalid_credential: {
    zh: '保存的登录凭据已失效，请重新登录。',
    en: 'Saved credentials are no longer valid. Sign in again.',
  },
  credential_type_mismatch: {
    zh: '登录凭据类型不匹配，请重新登录。',
    en: 'Credential type mismatch. Sign in again.',
  },
  session_expired: {
    zh: '保存的登录已到期，请重新登录。',
    en: 'Your saved sign-in has expired. Sign in again.',
  },
  access_expired: {
    zh: '访问凭据已过期，请重试连接或重新登录。',
    en: 'Access credentials expired. Retry the connection or sign in again.',
  },
  reauthentication_required: {
    zh: '账号需要重新验证，请再次登录。',
    en: 'Your account requires verification. Sign in again.',
  },
  refresh_recovery_expired: {
    zh: '登录恢复窗口已过期，请重新登录。',
    en: 'The sign-in recovery window has expired. Sign in again.',
  },
  refresh_replayed: {
    zh: '登录恢复发生冲突，请重试连接或重新登录。',
    en: 'Sign-in recovery hit a conflict. Retry the connection or sign in again.',
  },
  logout_pending: {
    zh: '已在本机退出，远端撤销尚待完成，联网后会继续重试。',
    en: 'Signed out locally. Server revocation is pending and will retry when online.',
  },
  invalid_service: {
    zh: '请检查地址和客户端 ID。远程服务须使用 HTTPS，服务器地址只填域名和端口。',
    en: 'Enter a valid platform address. Remote services require HTTPS.',
  },
  login_expired: {
    zh: '本次登录已过期，请重新开始。',
    en: 'This sign-in attempt has expired. Start again.',
  },
  invalid_login: {
    zh: '登录请求已过期或无效，请检查本机系统时间后重试。',
    en: 'The sign-in request is invalid or expired. Check your system clock and try again.',
  },
  login_cancelled: {
    zh: '已取消本次登录，请重试。',
    en: 'Sign-in was cancelled. Try again.',
  },
  callback_unavailable: {
    zh: '无法启动本机登录回调端口，请检查本机网络或防火墙后重试。',
    en: 'Could not bind the local sign-in callback port. Check local network settings and try again.',
  },
  already_signed_in: {
    zh: '本机已有保存的登录状态，请点击重试连接或重新登录。',
    en: 'A saved sign-in already exists on this device. Retry the connection or sign in again.',
  },
  http_429: {
    zh: '请求过于频繁，请稍后重试。',
    en: 'Too many requests. Try again shortly.',
  },
  http_401: {
    zh: '平台拒绝了当前登录凭据，请重新登录。',
    en: 'The platform rejected the current credentials. Sign in again.',
  },
  http_403: {
    zh: '平台拒绝了当前登录凭据，请重新登录。',
    en: 'The platform rejected the current credentials. Sign in again.',
  },
}
function accountErrorMessage(code: string, zh: boolean): string {
  const mapped = errors[code]
  if (mapped) return zh ? mapped.zh : mapped.en
  if (/^http_5\d\d$/.test(code)) {
    return zh ? '平台服务暂时不可用，请稍后重试。' : 'The platform service is temporarily unavailable. Try again shortly.'
  }
  const safeCode = /^[a-z0-9_]{1,70}$/.test(code) ? code : undefined
  if (zh) return safeCode ? `操作未完成，请重试（${safeCode}）。` : '操作未完成，请重试。'
  return safeCode
    ? `Could not complete the operation (${safeCode}). Retry or contact your administrator.`
    : 'Could not complete the operation. Retry or contact your administrator.'
}
function serverForAddress(baseUrl: string, current: AmsServer, defaults: AmsServer): AmsServer {
  const base = baseUrl.trim().replace(/\/$/, '')
  const known = [current, defaults].find(server => server.baseUrl === base)
  return known ? { ...known, baseUrl } : { baseUrl, issuer: base, portal: base + '/account', clientId: defaults.clientId }
}

function Atmosphere({ speed }: { speed: FlowSpeed }) {
  const host = useRef<HTMLDivElement>(null)
  const motion = useRef<ReturnType<typeof mountAtmosphere> | null>(null)
  useEffect(() => {
    if (!host.current) return
    const effect = mountAtmosphere(host.current, speed)
    motion.current = effect
    return () => {
      effect.close()
      motion.current = null
    }
  }, [])
  useEffect(() => { motion.current?.setSpeed(speed) }, [speed])
  return <div data-actvero-atmosphere="" ref={host} />
}

/** Platform account confirmation beside the approved flowing login artwork. */
export function ActveroWelcome({
  bridge,
  initial,
  api,
}: {
  bridge: AccountBridge
  initial: AccountSnapshot
  api: WelcomeApi
}) {
  const [account, setAccount] = useState(initial),
    [editing, setEditing] = useState(false),
    [address, setAddress] = useState(initial.baseUrl),
    [draft, setDraft] = useState<AmsServer>(),
    [serverError, setServerError] = useState<string>(),
    [advanced, setAdvanced] = useState(false),
    [busy, setBusy] = useState(false),
    [actionError, setActionError] = useState(false),
    [failedWordmark, setFailedWordmark] = useState<string>(),
    [failedLogo, setFailedLogo] = useState<string>(),
    [failedFallback, setFailedFallback] = useState<string>(),
    [failedAvatar, setFailedAvatar] = useState<string>()
  const busyRef = useRef(false)
  const addressButton = useRef<HTMLButtonElement>(null)
  const closeSettings = () => {
    setEditing(false)
    setDraft(undefined)
    setServerError(undefined)
    setActionError(false)
    requestAnimationFrame(() => addressButton.current?.focus())
  }
  const run = async (action: () => Promise<void>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setActionError(false)
    try { await action() } catch { setActionError(true) }
    finally { busyRef.current = false; setBusy(false) }
  }
  const zh = api.id === 'zh-CN'
  const label = (cn: string, en: string) => (zh ? cn : en)
  useEffect(() => {
    let alive = true,
      revision = 0
    const stop = bridge.subscribe((value) => {
      revision++
      if (alive) setAccount(value)
    })
    void bridge.snapshot().then((value) => {
      if (alive && revision === 0 && value) setAccount(value)
    })
    return () => {
      alive = false
      stop()
    }
  }, [bridge])
  useEffect(() => {
    document.title = account.brand.name
  }, [account.brand.name])
  const logo = account.brand.logoUrl && account.brand.logoUrl !== failedLogo
    ? account.brand.logoUrl : account.brand.fallbackLogoUrl !== failedFallback ? account.brand.fallbackLogoUrl : undefined
  const wordmark = account.brand.wordmarkUrl
  const avatar = account.user?.avatarUrl
  const appearance = account.ams?.appearance
  const primaryStyle = account.ams ? { backgroundColor: appearance?.accent ?? '#246bff', color: 'white' } : undefined
  const connection = account.ams?.connection
  const hasAccount = !!account.user || !!account.hasSavedSession || ['offline', 'restoring'].includes(account.phase)
  const confirmed = account.phase === 'ready' && !!account.user && !!account.organization
  const waiting = ['waiting', 'exchanging', 'restoring'].includes(account.phase)
  const entering = !!account.ams && !hasAccount && !waiting
  const canConfigure = entering && !!connection && !!bridge.configureAms
  const settingsLabel = label('服务器设置', 'Server settings')
  const registrationError = account.error?.code === 'invalid_client' || account.error?.code === 'invalid_registration'
  const checkSettings = registrationError || ['network_unavailable', 'invalid_service', 'identity_unavailable', 'unsupported_contract'].includes(account.error?.code ?? '')
  const customServer = connection && (['baseUrl', 'issuer', 'clientId', 'portal'] as const)
    .some(key => connection.current[key] !== connection.defaults[key])
  const openSettings = (expand: boolean) => {
    setAddress(account.baseUrl)
    setDraft(connection?.current)
    setAdvanced(expand)
    setActionError(false)
    setEditing(true)
  }
  const brandMark = appearance ? (
    <div className="ams-mark" role="img" aria-label={account.brand.name}>
      {wordmark && wordmark !== failedWordmark ? (
        <img src={wordmark} alt="" onError={() => setFailedWordmark(wordmark)} />
      ) : logo || appearance.darkLogoUrl ? (
        <picture>
          {appearance.background === 'plain' && appearance.darkLogoUrl && (
            <source media="(prefers-color-scheme: dark)" srcSet={appearance.darkLogoUrl} />
          )}
          <img src={logo ?? appearance.darkLogoUrl} alt="" onError={() => setFailedLogo(logo)} />
        </picture>
      ) : <span aria-hidden="true">A</span>}
    </div>
  ) : null
  const tagline = (
    <div className="actvero-tagline">
      {appearance?.eyebrow !== '' && <p>{appearance?.eyebrow ?? label('你的桌面 AI 工作空间', 'Your desktop AI workspace')}</p>}
      {appearance?.headline !== '' && <h2>{appearance?.headline ?? <>{label('让想法', 'Bring your ideas')}<br />{label('更进一步。', 'one step further.')}</>}</h2>}
      {appearance?.subtitle !== '' && <p>{appearance?.subtitle ?? label('从一个问题开始，把想法变成现实。', 'Start with a question. Make it happen.')}</p>}
    </div>
  )
  return (
    <>
      <div className="titlebar" aria-hidden="true" />
      <div className="actvero-login-layout" data-background={appearance?.background}>
        <aside className="actvero-atmosphere" aria-label={account.brand.name}>
          {appearance?.background !== 'plain' && (
            <div className="atmosphere-layer" aria-hidden="true">
              <img src={appearance?.background === 'image' && appearance.image || '../lib/welcome/actvero-login-atmosphere.webp'} alt="" />
              {appearance?.background !== 'image' && <Atmosphere speed={appearance?.speed ?? 'normal'} />}
            </div>
          )}
          {brandMark ?? <strong className="actvero-brand">
            {wordmark && wordmark !== failedWordmark ? (
              <img className="actvero-brand-wordmark" src={wordmark} alt={account.brand.name} onError={() => setFailedWordmark(wordmark)} />
            ) : (
              <>
                {logo && logo !== failedLogo && <img src={logo} alt="" onError={() => { if (logo === account.brand.logoUrl) setFailedLogo(logo); else setFailedFallback(logo) }} />}
                {account.brand.name}
              </>
            )}
          </strong>}
          {tagline}
        </aside>
        <main className="welcome actvero-welcome" aria-labelledby="actvero-welcome-title"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && draft && !busy) closeSettings()
          }}>
          {draft ? (
            <button type="button" className="ams-back" disabled={busy} onClick={closeSettings}>
              <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
              {label('返回登录', 'Back to sign in')}
            </button>
          ) : canConfigure && (
            <button className="ams-gear ki-trigger" type="button" aria-label={settingsLabel}
              ref={addressButton} disabled={busy} onClick={() => openSettings(false)}>
              <RailIcon name="settings" size={20} />
            </button>
          )}
          <div className="actvero-login-panel">
            <section className="actvero-content" aria-live="polite">
              <h1 id="actvero-welcome-title">
                {editing
                  ? draft ? settingsLabel : label('连接平台服务', 'Platform address')
                  : account.phase === 'select-organization'
                    ? label('选择组织', 'Choose an organization')
                    : account.phase === 'no-organization'
                      ? label('等待加入组织', 'Join an organization')
                      : waiting
                        ? label('正在完成登录', 'Completing sign in')
                        : confirmed
                          ? label('继续使用这个账号？', 'Continue with this account?')
                          : appearance?.welcome ?? label('欢迎回来', 'Welcome back')}
              </h1>
              {editing && draft && connection && bridge.configureAms ? (
                <form id="actvero-address" className="ams-settings"
                  onSubmit={(event) => {
                    event.preventDefault()
                    const configure = bridge.configureAms
                    if (!configure) return
                    void run(async () => {
                      setServerError(undefined)
                      const error = await configure(draft)
                      if (!error) closeSettings()
                      else {
                        setServerError(error)
                        if (error === 'invalid_client' || error === 'invalid_registration') setAdvanced(true)
                      }
                    })
                  }}
                >
                  <label>
                    {label('服务器地址', 'Server address')}
                    <input type="url" required autoFocus spellCheck={false} autoComplete="off" disabled={busy}
                      value={draft.baseUrl} placeholder="https://ams.example.com"
                      onChange={(event) => {
                        setServerError(undefined)
                        setDraft(serverForAddress(event.target.value, connection.current, connection.defaults))
                      }} />
                  </label>
                  <details open={advanced} onToggle={event => setAdvanced(event.currentTarget.open)}>
                    <summary>{label('高级设置', 'Advanced settings')}</summary>
                    {([
                      ['issuer', label('认证地址', 'Issuer URL')],
                      ['clientId', label('客户端 ID', 'Client ID')],
                      ['portal', label('个人中心地址', 'Account portal URL')],
                    ] as const).map(([key, title]) => (
                      <label key={key}>
                        {title}
                        <input type="text" spellCheck={false} autoComplete="off" disabled={busy} value={draft[key]}
                          onChange={(event) => {
                            setServerError(undefined)
                            setDraft({ ...draft, [key]: event.target.value })
                          }} />
                      </label>
                    ))}
                  </details>
                  {serverError && <p role="alert" className="key-error">{accountErrorMessage(serverError, zh)}</p>}
                </form>
              ) : editing ? (
                <form
                  id="actvero-address"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run(async () => {
                      await bridge.configure(address)
                      const next = await bridge.snapshot()
                      if (next && !next.error) setEditing(false)
                    })
                  }}
                >
                  <label>
                    {label('平台地址', 'Platform address')}
                    <input
                      type="url"
                      required
                      value={address}
                      onChange={(event) => {
                        setAddress(event.target.value)
                      }}
                      disabled={busy}
                      autoFocus
                    />
                  </label>
                  <p>
                    {label(
                      '更改平台会退出当前账号，本机文件和对话会保留。',
                      'Changing platform signs out this account. Local files and conversations are retained.',
                    )}
                  </p>
                </form>
              ) : (
                <>
                  {account.user && (
                    <div className="actvero-identity">
                      <span className="actvero-avatar" aria-hidden="true">
                        {avatar && avatar !== failedAvatar
                          ? <img src={avatar} alt="" onError={() => setFailedAvatar(avatar)} />
                          : account.user.name.slice(0, 1)}
                      </span>
                      <div><div className="actvero-identity-name">{account.user.name}</div>
                        {account.user.email && <div className="actvero-identity-email">{account.user.email}</div>}
                      </div>
                    </div>
                  )}
                  {['select-organization', 'blocked'].includes(account.phase) && (
                    <div className="actvero-organizations">
                      {account.organizations.map(org => (
                        <button
                          key={org.tenantId}
                          className="secondary"
                          type="button"
                          disabled={busy || org.status !== 'active' || org.needsLogin}
                          onClick={() => {
                            void run(() => bridge.selectOrganization(org.tenantId))
                          }}
                        >
                          {org.name}
                          {org.status !== 'active' || org.needsLogin ? label('（暂不可用）', ' (unavailable)') : ''} →
                        </button>
                      ))}
                    </div>
                  )}
                  {account.phase === 'no-organization' && (
                    <p>
                      {label(
                        '账号已经登录。请联系管理员加入组织，然后点击刷新。',
                        'You are signed in. Ask your administrator to add you to an organization, then refresh.',
                      )}
                    </p>
                  )}
                  {account.phase === 'blocked' && (
                    <p>
                      {label(
                        '当前组织不可用，请选择其他组织或联系管理员。',
                        'This organization is unavailable. Choose another organization or contact your administrator.',
                      )}
                    </p>
                  )}
                  {account.phase === 'offline' && (
                    <p>{label('当前离线，已保留登录状态。', 'Offline. Your saved login is retained.')}</p>
                  )}
                  {account.phase === 'waiting' && (
                    <p>
                      {label(
                        '请在浏览器中确认要使用的账号，完成后会自动进入工作区。',
                        'Confirm the account in your browser. The workspace will open automatically.',
                      )}
                    </p>
                  )}
                  {account.phase === 'error' && account.hasSavedSession && !account.user && (
                    <p>{label('未能恢复已保存的登录状态，可重试连接或重新登录。', 'Could not restore your saved sign-in. Retry the connection or sign in again.')}</p>
                  )}
                  {!hasAccount && !waiting && (
                    <p>{account.ams ? label('登录后继续使用 Harness', 'Sign in to continue to Harness')
                      : label('登录平台账号，继续你的工作。', 'Sign in to your platform account to continue.')}</p>
                  )}
                  {confirmed && <p>{label('确认账号后继续，或切换账号登录。', 'Confirm this account to continue, or sign in with another account.')}</p>}
                  {entering && customServer && (
                    <p className="ams-host" title={connection.current.baseUrl}>
                      {new URL(connection.current.baseUrl).host}
                    </p>
                  )}
                  {!account.ams && (
                    <div className="actvero-address">
                      <div className="actvero-connection">
                        {account.organization && <span className="actvero-organization">{account.organization.name}</span>}
                        <span title={account.baseUrl}>{account.baseUrl}</span>
                      </div>
                      <button ref={addressButton} type="button" disabled={busy} onClick={() => openSettings(false)}>
                        {label('更改', 'Change')}
                      </button>
                    </div>
                  )}
                </>
              )}
              {actionError && <p role="alert" className="key-error">{label('操作未完成，请重试。', 'Could not complete this action. Try again.')}</p>}
              {account.error && !draft && (
                <p role="alert" className="key-error">
                  {accountErrorMessage(account.error.code, zh)}
                  {canConfigure && checkSettings && (
                    <button type="button" className="ams-check" disabled={busy} onClick={() => openSettings(registrationError)}>
                      {label('检查服务器设置', 'Check server settings')} <span aria-hidden="true">→</span>
                    </button>
                  )}
                </p>
              )}
            </section>
            <div className={draft ? 'actions ams-footer' : 'actions'}>
              {editing ? (
                <>
                  {draft && connection && (
                    <button className="ams-reset" type="button" disabled={busy}
                      onClick={() => {
                        setDraft(connection.defaults)
                        setServerError(undefined)
                      }}>{label('恢复默认', 'Restore defaults')}</button>
                  )}
                  <button className="primary" style={primaryStyle} type="submit" form="actvero-address" disabled={busy}>
                    {draft ? busy ? label('正在验证…', 'Verifying…') : label('验证并保存', 'Verify and save') : label('保存', 'Save')}
                  </button>
                  {!draft && (
                    <button className="secondary" type="button" onClick={closeSettings} disabled={busy}>
                      {label('取消', 'Cancel')}
                    </button>
                  )}
                </>
              ) : waiting ? (
                <>
                  <button
                    className="primary"
                    type="button"
                    disabled={busy || account.phase !== 'waiting'}
                    onClick={() => {
                      void run(() => bridge.reopen())
                    }}
                  >
                    {account.phase === 'waiting'
                      ? label('重新打开浏览器', 'Open browser again')
                      : label('正在恢复…', 'Restoring…')}
                  </button>
                  {account.phase === 'waiting' && (
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void run(() => bridge.cancel())
                      }}
                    >
                      {label('取消登录', 'Cancel sign in')}
                    </button>
                  )}
                  {account.ams && <button className="actvero-local" type="button" disabled={busy}
                    onClick={() => { void run(() => bridge.local()) }}>
                    {label('暂不登录，使用本地工作区', 'Continue with local workspace')}
                  </button>}
                </>
              ) : (
                <>
                  <button
                    className="primary"
                    type="button"
                    disabled={busy}
                    style={primaryStyle}
                    onClick={() => {
                      void run(() => confirmed ? bridge.continueAccount() : hasAccount ? bridge.refresh() : bridge.login())
                    }}
                  >
                    {confirmed ? label('继续使用此账号', 'Continue with this account') : hasAccount ? label('重试连接', 'Retry connection') : account.ams ? label('使用企业账号登录', 'Sign in with your organization') : label('使用平台账号登录', 'Sign in')}
                    {entering && (
                      <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none" aria-hidden="true">
                        <path d="M6 18 18 6M6 6h12v12" />
                      </svg>
                    )}
                  </button>
                  {entering && <div className="ams-divider">{label('或', 'or')}</div>}
                  {(account.user || account.hasSavedSession) && <button className="secondary" type="button" disabled={busy}
                    onClick={() => { void run(() => bridge.switchAccount()) }}>
                    {account.user
                      ? label('切换账号登录', 'Sign in with another account')
                      : label('重新登录', 'Sign in again')}
                  </button>}
                  <button
                    className={entering ? 'secondary ams-local' : 'actvero-local'}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void run(() => bridge.local())
                    }}
                  >
                    {entering ? label('使用本地工作区', 'Use local workspace') : label('暂不登录，使用本地工作区', 'Continue with local workspace')}
                  </button>
                </>
              )}
            </div>
          </div>
        </main>
      </div>
    </>
  )
}
