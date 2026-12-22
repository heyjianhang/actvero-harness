import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AmsAccount } from './ams-account.ts'
import { AmsClient, type AmsRegistration } from './ams-client.ts'
import { SecureJsonFile } from './secure-json.ts'
import { AccountController } from './controller.ts'
import { SecureVault } from './vault.ts'
import { ACCOUNT_IPC } from './ipc.ts'
import type { AccountSnapshot } from '@actvero/dsh-client-account/protocol'
import { SCHEME } from '../ipc.ts'
export type NativeAccount = AccountController | AmsAccount
interface Options {
  ams?: AmsRegistration
  changed?(): void
  enabled: boolean
  baseUrl: string
  version: string
  defaultBrand?: AccountSnapshot['brand']
  windows(): (BrowserWindow | undefined)[]
  enter(options?: { activate?: boolean }): Promise<void>
  confirmLogout(): Promise<boolean>
  local(): Promise<void>
  show(): Promise<void>
}
function readyForWorkspace(snapshot: AccountSnapshot | undefined): boolean {
  return (
    snapshot?.phase === 'ready' &&
    !!snapshot.user &&
    !!snapshot.organization &&
    snapshot.organization.status === 'active' &&
    !snapshot.organization.needsLogin
  )
}
/** Main owns credentials and recognizes only its two top-level account consumers. */
export function installAccount(options: Options): NativeAccount | undefined {
  let browserLogin = false
  let hadAccount = false
  let enteringLocal = false
  const changed = (snapshot: AccountSnapshot) => {
    options.changed?.()
    for (const window of options.windows())
      if (window && !window.isDestroyed()) window.webContents.send(ACCOUNT_IPC.state, snapshot)
    if (snapshot.phase === 'waiting' || snapshot.phase === 'exchanging') browserLogin = true
    if (snapshot.phase === 'error' || snapshot.phase === 'restoring') browserLogin = false
    if (snapshot.phase === 'signed-out' || snapshot.phase === 'logout-pending') {
      browserLogin = false
      if (hadAccount && !enteringLocal) {
        hadAccount = false
        void options.show().catch(() => undefined)
      }
    }
    if (snapshot.user) hadAccount = true
    if (browserLogin && readyForWorkspace(snapshot)) {
      browserLogin = false
      // Restore and renewal need confirmation; a new browser login already confirmed identity.
      void options
        .enter({ activate: false })
        .catch(() => options.show())
        .catch(() => undefined)
    }
  }
  const create = (): NativeAccount => {
    const openExternal = (url: string) => shell.openExternal(url)
    if (options.ams) {
      const api = new AmsClient(options.baseUrl, options.ams)
      const storage = new SecureJsonFile()
      const root = app.getPath('userData')
      const path = (service: string) => join(root, 'ams-' + service + '.enc')
      const settings = join(root, 'ams-server.enc')
      return new AmsAccount({
        api,
        brand: options.defaultBrand ?? { name: 'Harness' },
        open: openExternal,
        changed,
        readServer: () => storage.read<unknown>(settings, null),
        saveServer: value => storage.save(settings, value),
        read: service => storage.read<unknown>(path(service), null),
        save: (value, service) => storage.save(path(service), value),
      })
    }
    return new AccountController({
      vault: new SecureVault(join(app.getPath('userData'), 'actvero-device-account.enc')),
      baseUrl: options.baseUrl,
      appVersion: options.version,
      ...(options.defaultBrand ? { defaultBrand: options.defaultBrand } : {}),
      openExternal,
      changed,
    })
  }
  const controller = options.enabled ? create() : undefined
  const legacy = controller instanceof AmsAccount ? undefined : controller
  const authorize = (event: IpcMainInvokeEvent, welcomeOnly: boolean): void => {
    const window = options
      .windows()
      .find(candidate => candidate && !candidate.isDestroyed() && candidate.webContents === event.sender)
    if (!window || event.senderFrame !== event.sender.mainFrame) throw new Error('account: unauthorized sender')
    const url = new URL(event.senderFrame.url)
    const appPage = url.protocol === `${SCHEME}:` && url.hostname === 'app'
    const welcomePage =
      url.protocol === 'file:' &&
      url.pathname === pathToFileURL(join(app.getAppPath(), 'renderer', 'welcome.html')).pathname
    if (!welcomePage && (welcomeOnly || !appPage)) throw new Error('account: unauthorized origin')
  }
  const handlers: [string, (value: unknown) => unknown][] = [
    [ACCOUNT_IPC.snapshot, () => controller?.snapshot() ?? null],
    [
      ACCOUNT_IPC.workbenchBackend,
      (value) => {
        if (!legacy) throw new Error('workbench_backend_unavailable')
        return legacy.workbenchBackend(value)
      },
    ],
    [
      ACCOUNT_IPC.workbenchConfig,
      (value) => {
        if (!legacy) throw new Error('workbench_config_unavailable')
        return legacy.workbenchConfig(value)
      },
    ],
    [ACCOUNT_IPC.workbenchCatalog, () => legacy?.workbenchCatalog()],
    [ACCOUNT_IPC.workbenchCheck, value => legacy?.workbenchCheck(value)],
    [ACCOUNT_IPC.workbenchDownload, value => legacy?.workbenchDownload(value, app.getPath('userData'))],
    [ACCOUNT_IPC.login, () => controller?.login()],
    [ACCOUNT_IPC.switchAccount, () => controller?.switchAccount()],
    [
      ACCOUNT_IPC.continueAccount,
      () => {
        const snapshot = controller?.snapshot()
        if (!readyForWorkspace(snapshot)) throw new Error('account: not ready to continue')
        return options.enter()
      },
    ],
    [
      ACCOUNT_IPC.cancel,
      () => {
        browserLogin = false
        return controller?.cancel()
      },
    ],
    [ACCOUNT_IPC.reopen, () => controller?.reopen()],
    [ACCOUNT_IPC.refresh, () => controller?.refresh()],
    [ACCOUNT_IPC.quota, () => controller?.quota()],
    [ACCOUNT_IPC.logout, () => controller?.logout(() => options.confirmLogout())],
    [
      ACCOUNT_IPC.configureAms,
      (value) => {
        if (!(controller instanceof AmsAccount)) throw new Error('account: AMS unavailable')
        return controller.configure(value)
      },
    ],
    [
      ACCOUNT_IPC.configure,
      (value) => {
        if (typeof value !== 'string') throw new Error('account: invalid address')
        browserLogin = false
        return legacy?.configure(value).then(() => options.show())
      },
    ],
    [
      ACCOUNT_IPC.selectOrganization,
      (value) => {
        if (typeof value !== 'string') throw new Error('account: invalid organization')
        return legacy?.selectOrganization(value)
      },
    ],
    [ACCOUNT_IPC.personalCenter, () => controller?.personalCenter()],
    [
      ACCOUNT_IPC.local,
      () => {
        browserLogin = false
        if (controller instanceof AmsAccount) {
          enteringLocal = true
          controller.useLocal()
          enteringLocal = false
          hadAccount = false
        } else if (['waiting', 'exchanging'].includes(controller?.snapshot().phase ?? '')) void controller?.cancel()
        return options.local()
      },
    ],
    [
      ACCOUNT_IPC.show,
      () => {
        browserLogin = false
        if (controller instanceof AmsAccount) void controller.resume()
        return options.show()
      },
    ],
  ]
  for (const [channel, action] of handlers)
    ipcMain.handle(channel, (event, value: unknown) => {
      authorize(event, channel === ACCOUNT_IPC.configureAms)
      return action(value)
    })
  app.on('will-quit', () => {
    controller?.dispose()
    for (const [channel] of handlers) ipcMain.removeHandler(channel)
  })
  return controller
}
