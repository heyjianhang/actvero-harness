import { app, ipcMain, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AmsAccount } from '../account/session.ts'
import { AmsClient, type AmsRegistration } from '../ams/client.ts'
import { SecureJsonFile } from '../account/secure-json.ts'
import { ACCOUNT_IPC } from './ipc.ts'
import type { AccountSnapshot } from '@actvero/dsh-client-account/protocol'
import { SCHEME } from '../../ipc.ts'

/** Native AMS account authority owned by Electron Main. */
export type NativeAccount = AmsAccount

interface Options {
  ams?: AmsRegistration
  changed?(): void
  enabled: boolean
  baseUrl: string
  defaultBrand?: AccountSnapshot['brand']
  windows(): (BrowserWindow | undefined)[]
  enter(options?: { activate?: boolean }): Promise<void>
  confirmLogout(): Promise<boolean>
  local(): Promise<void>
  show(): Promise<void>
}

function defaultRegistration(baseUrl: string): AmsRegistration {
  const base = baseUrl.trim().replace(/\/$/, '')
  return { issuer: base, clientId: 'harness-desktop', portal: `${base}/account` }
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

/**
 * Main owns AMS credentials and recognizes only its two top-level account consumers.
 * @param options - Desktop window callbacks and default AMS connection details.
 * @returns The active AMS account controller when ACTVERO mode is enabled.
 */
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
  const create = (): AmsAccount => {
    const api = new AmsClient(options.baseUrl, options.ams ?? defaultRegistration(options.baseUrl))
    const storage = new SecureJsonFile()
    const root = app.getPath('userData')
    const path = (service: string) => join(root, 'ams-' + service + '.enc')
    const settings = join(root, 'ams-server.enc')
    return new AmsAccount({
      api,
      brand: options.defaultBrand ?? { name: 'Harness' },
      open: url => shell.openExternal(url),
      changed,
      readServer: () => storage.read<unknown>(settings, null),
      saveServer: value => storage.save(settings, value),
      read: service => storage.read<unknown>(path(service), null),
      save: (value, service) => storage.save(path(service), value),
    })
  }
  const controller = options.enabled ? create() : undefined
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
        if (!controller) throw new Error('account: AMS unavailable')
        return controller.configure(value)
      },
    ],
    [ACCOUNT_IPC.personalCenter, () => controller?.personalCenter()],
    [
      ACCOUNT_IPC.local,
      () => {
        browserLogin = false
        if (controller) {
          enteringLocal = true
          controller.useLocal()
          enteringLocal = false
          hadAccount = false
        }
        return options.local()
      },
    ],
    [
      ACCOUNT_IPC.show,
      () => {
        browserLogin = false
        if (controller) void controller.resume()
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
