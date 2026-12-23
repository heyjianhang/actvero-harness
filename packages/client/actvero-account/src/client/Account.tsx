import { useEffect, useState } from 'react'
import {
  Button, Menu, MenuItemButton, Tooltip, LogoutIcon, IconSettingsOutlineRegular,
  IconUserOutlineMedium, IconRightUpOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AccountBridge, AccountSnapshot } from '../protocol.ts'
import { errorKey } from './locales.ts'
import css from './Account.module.css'
export interface Operations {
  bridge: AccountBridge
  hooks: { account: HostObservable<AccountSnapshot | null> }
}
type SectionProps = PropsRuntime<'settings.section'> & PropsLocale<'actvero.account'> & InjectFace<Operations>
type MenuProps = PropsRuntime<'settings.launcher'> & PropsLocale<'actvero.account'> & InjectFace<Operations>
function Usage({ account, t }: { account: AccountSnapshot; t: PropsLocale<'actvero.account'>['t'] }) {
  const quota = account.quota
  const ams = account.ams
  return (
    <div className={css.usage} aria-live="polite">
      {ams?.gatewayReady === false && <p>{t('gatewayOffline')}</p>}
      {ams?.models === 0 && <p>{t('noModels')}</p>}
      {ams?.plan && <div className={css.detail}>
        {t('rates', { rpm: ams.plan.rpm.toLocaleString(), tpm: ams.plan.tpm.toLocaleString() })}
      </div>}
      {ams?.matched === false && <p>{t('planSync')}</p>}
      {ams?.unbilled && <p>{t('notYetBilled')}</p>}
      {quota.phase === 'loading' && !quota.windows.length && <p>{t('loading')}</p>}
      {quota.phase === 'unconfigured' && <p>{t('noPlan')}</p>}
      {quota.phase === 'failed' && (
        <p role="status">
          {t('unavailable')} {quota.windows.length > 0 && t('stale')}
        </p>
      )}
      {quota.windows.map((window, index) => {
        const limit = Number(window.limit),
          remaining = Number(window.remaining)
        const percent = limit > 0 ? Math.min(100, Math.max(0, (remaining / limit) * 100)) : 0
        const name =
          window.name === 'calendar_week'
            ? t('weekly')
            : /^\d+$/.test(window.name)
              ? `${window.name} ${t('hours')}`
              : window.name
        return (
          <div className={css.window} key={`${index}:${name}`}>
            <div className={css.line}>
              <span>{name}</span>
              <span>
                {t('remaining')} {Math.floor(percent)}%
              </span>
            </div>
            <progress
              max={100}
              value={percent}
              aria-label={`${name}: ${t('remaining')} ${window.remaining} / ${window.limit} ${t('usd')}`}
            />
            <div className={css.detail}>
              {t('spent')} {Number(window.used).toLocaleString(undefined, { maximumFractionDigits: 6 })} / {limit} {t('usd')}
              {window.resetsAt && (
                <span>
                  {' '}
                  · {t('reset')} {new Date(window.resetsAt).toLocaleString()}
                </span>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
function PlatformConnection({ account, t }: {
  account: AccountSnapshot
  t: SectionProps['t']
}) {
  const organization = account.organization
  return (
    <div className={css.card} role="group" aria-label={t('connection')}>
      <div className={css.line}>
        <span>{t('address')}</span>
      </div>
      <p className={css.detail}>{account.baseUrl}</p>
      {account.user && organization && (
        <div className={css.organizationRow}>
          <span>{t('organization')}</span>
          <span className={css.organizationName}>{organization.name}</span>
        </div>
      )}
      {account.phase === 'offline' && !account.error && <p role="status" className={css.detail}>{t('offline')}</p>}
      {account.error && <p role="alert" className={css.detail}>{t(errorKey(account.error.code))}</p>}
    </div>
  )
}
export function AccountSection({ useAccount, bridge, t }: SectionProps) {
  const account = useAccount(value => value)
  useEffect(() => {
    if (account?.phase === 'ready') void bridge.quota()
  }, [bridge, account?.phase, account?.baseUrl, account?.user?.id, account?.organization?.tenantId])
  if (!account) return null
  return (
    <section className={css.section} aria-label={t('nav')}>
      <div className={css.card}>
        <div className={css.line}>
          <div className={css.identity}>
            <span className={css.profileAvatar}>{account.user?.name.slice(0, 1) ?? <IconUserOutlineMedium size={16} />}</span>
            <div className={css.identityCopy}>
              <span className={css.name}>{account.user?.name ?? t('signedOut')}</span>
              {account.user?.email && <span className={css.detail}>{account.user.email}</span>}
            </div>
          </div>
          {account.user && <Button className={css.accountInfo}
            onClick={() => { void bridge.personalCenter() }}>
            {t('accountInfo')}<IconRightUpOutlineRegular size={12} />
          </Button>}
        </div>
      </div>
      {account.user && (
        <div className={css.card}>
          <div className={css.line}>
            <span className={css.heading}>{t('usage')}</span>
            <Button size="sm" disabled={account.quota.phase === 'loading'}
              onClick={() => { void bridge.refresh() }}>{t('refresh')}</Button>
          </div>
          <Usage account={account} t={t} />
        </div>
      )}
      <PlatformConnection account={account} t={t} />
    </section>
  )
}
export function AccountMenu({ useAccount, bridge, wide, openSettings, settingsShortcut, t }: MenuProps) {
  const account = useAccount(value => value)
  const [open, setOpen] = useState(false)
  const [failedAvatar, setFailedAvatar] = useState<string>()
  if (!account) return null
  const avatar = account.user?.avatarUrl
  const portrait = <span className={css.avatar} aria-hidden="true">
    {avatar && avatar !== failedAvatar ? <img src={avatar} alt="" onError={() => setFailedAvatar(avatar)} />
      : account.user?.name.slice(0, 1) ?? <IconUserOutlineMedium size={16} />}
  </span>
  const close = () => {
    setOpen(false)
  }
  return (
    <Menu
      open={open}
      side={wide ? 'top' : 'right'}
      align={wide ? 'start' : 'end'}
      portal
      autoFocus
      listClassName={wide ? css.menu : `${css.menu} ${css.railMenu}`}
      className={wide ? css.anchor : css.railAnchor}
      onClose={close}
      anchor={
        <Tooltip label={t('menu')} side="right" portal grouped delayMs={450} disabled={wide || open}>
          <button
            className={css.trigger}
            data-collapsed={!wide}
            type="button"
            aria-label={t('menu')}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => {
              setOpen(value => !value)
            }}
          >
            {portrait}
            {wide && <span>{account.user?.name ?? t('login')}</span>}
          </button>
        </Tooltip>
      }
    >
      {!wide && <div className={css.menuIdentity}>
        {portrait}
        <div className={css.identityCopy}>
          <span className={css.name}>{account.user?.name ?? t('signedOut')}</span>
        </div>
      </div>}
      {account.phase === 'offline' && !account.error && <p className={css.detail}>{t('offline')}</p>}
      {account.error && (
        <p role="status" className={css.detail}>
          {t(errorKey(account.error.code))}
        </p>
      )}
      <MenuItemButton
        icon={<IconSettingsOutlineRegular size={16} />}
        shortcut={settingsShortcut}
        onSelect={() => {
          close()
          openSettings()
        }}
      >
        {t('settings')}
      </MenuItemButton>
      {account.user && (
        <MenuItemButton
          icon={<IconUserOutlineMedium size={16} />}
          onSelect={() => {
            close()
            void bridge.personalCenter()
          }}
        >
          {t('center')}
        </MenuItemButton>
      )}
      {account.user && (
        <MenuItemButton icon={<IconUserOutlineMedium size={16} />}
          onSelect={() => { close(); void bridge.show().then(() => bridge.switchAccount()) }}>
          {t('switchAccount')}
        </MenuItemButton>
      )}
      <MenuItemButton
        separatorBefore
        icon={account.user ? <LogoutIcon /> : <IconUserOutlineMedium size={16} />}
        onSelect={() => {
          close()
          void (account.user ? bridge.logout() : bridge.show())
        }}
      >
        {account.user ? t('logout') : t('login')}
      </MenuItemButton>
    </Menu>
  )
}
type BrandProps = InjectFace<Operations> & PropsLocale<'actvero.account'>
export function BrandName({ useAccount, t }: BrandProps) {
  const account = useAccount(value => value)
  return <strong>{account?.brand.name ?? t('fallbackName')}</strong>
}
/** Shows the configured wordmark in the expanded row or the available compact mark. */
export function BrandMark({ useAccount, wordmark }: Pick<BrandProps, 'useAccount'> & Pick<PropsRuntime<'sidebar.brand.mark'>, 'wordmark'>) {
  const account = useAccount(value => value)
  const [failedUrl, setFailedUrl] = useState<string>()
  const [failedFallback, setFailedFallback] = useState<string>()
  const [failedWordmark, setFailedWordmark] = useState<string>()
  const sidebarLogo = account?.brand.sidebarLogoUrl ?? account?.brand.wordmarkUrl
  const remoteLogo = account?.brand.logoUrl
  const fallbackLogo = account?.brand.fallbackLogoUrl
  const logo = remoteLogo && remoteLogo !== failedUrl ? remoteLogo : fallbackLogo !== failedFallback ? fallbackLogo : undefined
  if (wordmark && sidebarLogo && sidebarLogo !== failedWordmark) {
    return <img data-sidebar-brand-wordmark="" src={sidebarLogo} alt="" onError={() => setFailedWordmark(sidebarLogo)} />
  }
  return (
    <span aria-hidden="true" className={css.mark}>
      {logo && logo !== failedUrl ? <img src={logo} alt="" onError={() => { if (logo === remoteLogo) setFailedUrl(logo); else setFailedFallback(logo) }} /> : (
        <svg viewBox="0 0 256 256" fill="currentColor" focusable="false" data-actvero-default-mark="">
          <path d="M 76 28 H 144 A 12 12 0 0 1 156 40 V 48 A 24 24 0 0 1 132 72 H 108 A 20 20 0 0 0 88 92 V 120 A 20 20 0 0 0 108 140 H 112 A 12 12 0 0 1 124 152 V 168 A 12 12 0 0 1 112 180 H 76 A 48 48 0 0 1 28 132 V 76 A 48 48 0 0 1 76 28 Z" />
          <path d="M 76 28 H 144 A 12 12 0 0 1 156 40 V 48 A 24 24 0 0 1 132 72 H 108 A 20 20 0 0 0 88 92 V 120 A 20 20 0 0 0 108 140 H 112 A 12 12 0 0 1 124 152 V 168 A 12 12 0 0 1 112 180 H 76 A 48 48 0 0 1 28 132 V 76 A 48 48 0 0 1 76 28 Z" transform="rotate(180 128 128)" />
        </svg>
      )}
    </span>
  )
}
