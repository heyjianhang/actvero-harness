import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountSnapshot } from '@actvero/dsh-client-account/protocol'
import { ACCOUNT_IPC } from '../src/actvero/runtime/ipc.ts'

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, value?: unknown) => unknown>(),
  snapshot: undefined as AccountSnapshot | undefined,
  changed: undefined as ((value: AccountSnapshot) => void) | undefined,
  switch: vi.fn(async () => {}),
  cancel: vi.fn(async () => {}),
  useLocal: vi.fn(() => {}),
  resume: vi.fn(async () => {}),
  configure: vi.fn(async () => null),
  logout: vi.fn(async (confirm: () => Promise<boolean>) => { await confirm() }),
}))
vi.mock('electron', () => ({ app: { getPath: () => '/isolated', getAppPath: () => '/desktop', on: vi.fn() }, shell: { openExternal: vi.fn() },
  ipcMain: {
    handle: (name: string, action: (event: unknown, value?: unknown) => unknown) => fake.handlers.set(name, action), removeHandler: vi.fn(),
  } }))
vi.mock('../src/actvero/account/secure-json.ts', () => ({ SecureJsonFile: class { async read(_p: string, fallback: unknown) { return fallback } async save() {} } }))
vi.mock('../src/actvero/account/session.ts', () => ({ AmsAccount: class {
  constructor(options: { changed(value: AccountSnapshot): void }) {
    fake.changed = (value) => { fake.snapshot = value; options.changed(value) }
  }
  snapshot() { return fake.snapshot }
  cancel = fake.cancel
  switchAccount = fake.switch
  useLocal = fake.useLocal
  resume = fake.resume
  configure = fake.configure
  logout = fake.logout
  dispose() {}
} }))
const { installAccount } = await import('../src/actvero/runtime/account.ts')
const ready: AccountSnapshot = { phase: 'ready', baseUrl: 'https://example.test', brand: { name: 'ACTVERO' },
  user: { id: 'test', name: 'Test' }, organizations: [], organization: { tenantId: 'alpha', memberId: 'member', name: 'Alpha', status: 'active', needsLogin: false },
  quota: { phase: 'idle', windows: [] } }
beforeEach(() => { fake.handlers.clear(); fake.snapshot = structuredClone(ready); vi.clearAllMocks() })
function mount() {
  const sender = { mainFrame: { url: pathToFileURL(join('/desktop', 'renderer', 'welcome.html')).href }, send: vi.fn() }
  const window = { isDestroyed: () => false, webContents: sender }
  const enter = vi.fn(async () => {})
  const confirmLogout = vi.fn(async () => false)
  const local = vi.fn(async () => {})
  const show = vi.fn(async () => {})
  installAccount({ enabled: true, baseUrl: ready.baseUrl, windows: () => [window as never], enter, confirmLogout, local, show })
  return { enter, sender, confirmLogout, local, show, event: { sender, senderFrame: sender.mainFrame } }
}
describe('Main-owned account confirmation', () => {
  it('publishes restored and refreshed account state without entering; Continue enters explicitly', async () => {
    const { enter, sender, event } = mount()
    fake.changed!(ready); fake.changed!(ready)
    expect(sender.send).toHaveBeenCalledTimes(2)
    expect(enter).not.toHaveBeenCalled()
    await fake.handlers.get(ACCOUNT_IPC.continueAccount)!(event)
    expect(enter).toHaveBeenCalledOnce()
  })
  it.each(['offline', 'signed-out'] as const)('rejects Continue when the current account is %s', (phase) => {
    const { enter, event } = mount()
    fake.snapshot = { ...ready, phase }
    expect(() => fake.handlers.get(ACCOUNT_IPC.continueAccount)!(event)).toThrow('not ready')
    expect(enter).not.toHaveBeenCalled()
  })
  it('limits AMS server changes to the top-level welcome page', () => {
    const { event, sender } = mount()
    sender.mainFrame.url = 'dsh-app://app/'
    expect(() => fake.handlers.get(ACCOUNT_IPC.configureAms)!(event)).toThrow('unauthorized origin')
    expect(() => fake.handlers.get(ACCOUNT_IPC.snapshot)!(event)).not.toThrow()
  })
  it('rejects subframes and requires an active enterprise membership', () => {
    const { enter, event } = mount()
    expect(() => fake.handlers.get(ACCOUNT_IPC.switchAccount)!({ ...event, senderFrame: { ...event.senderFrame } })).toThrow('unauthorized sender')
    fake.snapshot = { ...ready, organization: { ...ready.organization!, needsLogin: true } }
    expect(() => fake.handlers.get(ACCOUNT_IPC.continueAccount)!(event)).toThrow('not ready')
    expect(fake.switch).not.toHaveBeenCalled()
    expect(enter).not.toHaveBeenCalled()
  })
})

it('passes the Main-owned confirmation to sign-out only for an authorized frame', async () => {
  const { event, confirmLogout } = mount()
  const handler = fake.handlers.get(ACCOUNT_IPC.logout)!
  expect(() => handler({ ...event, senderFrame: { ...event.senderFrame } })).toThrow('unauthorized sender')
  expect(fake.logout).not.toHaveBeenCalled()
  await handler(event)
  expect(fake.logout).toHaveBeenCalledOnce()
  expect(confirmLogout).toHaveBeenCalledOnce()
})

const signedOut: AccountSnapshot = { phase: 'signed-out', baseUrl: ready.baseUrl, brand: ready.brand,
  organizations: [], quota: { phase: 'idle', windows: [] } }
describe('browser login and signed-out entry', () => {
  it('opens the workspace once after a new browser login, without replaying startup confirmation', () => {
    const { enter } = mount()
    fake.changed!({ ...signedOut, phase: 'waiting' })
    fake.changed!({ ...signedOut, phase: 'exchanging' })
    expect(enter).not.toHaveBeenCalled()
    fake.changed!(ready)
    fake.changed!(ready)
    expect(enter).toHaveBeenCalledExactlyOnceWith({ activate: false })
  })
  it('does not auto-enter after the user cancels sign-in or enters local mode', async () => {
    const first = mount()
    fake.changed!({ ...signedOut, phase: 'waiting' })
    await fake.handlers.get(ACCOUNT_IPC.cancel)!(first.event)
    expect(fake.cancel).toHaveBeenCalledOnce()
    fake.changed!(ready)
    expect(first.enter).not.toHaveBeenCalled()

    const second = mount()
    fake.changed!({ ...signedOut, phase: 'waiting' })
    await fake.handlers.get(ACCOUNT_IPC.local)!(second.event)
    expect(fake.useLocal).toHaveBeenCalledOnce()
    fake.changed!(ready)
    expect(second.enter).not.toHaveBeenCalled()
  })
  it('shows welcome when signed out after an active account, but stays local when entering local mode', async () => {
    const { enter, show, local, event } = mount()
    fake.changed!(ready)
    await fake.handlers.get(ACCOUNT_IPC.local)!(event)
    expect(show).not.toHaveBeenCalled()
    expect(local).toHaveBeenCalledOnce()
    expect(enter).not.toHaveBeenCalled()
    fake.changed!(ready)
    fake.changed!(signedOut)
    expect(show).toHaveBeenCalledOnce()
  })
  it('resumes the AMS account when reopening welcome and keeps workspace open if logout is cancelled', async () => {
    const { show, event } = mount()
    fake.changed!(ready)
    await fake.handlers.get(ACCOUNT_IPC.logout)!(event)
    expect(show).not.toHaveBeenCalled()
    await fake.handlers.get(ACCOUNT_IPC.show)!(event)
    expect(fake.resume).toHaveBeenCalledOnce()
    expect(show).toHaveBeenCalledOnce()
  })
})
