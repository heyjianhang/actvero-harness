// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActveroWelcome } from '../src/client/ActveroWelcome.tsx'
import { resolveDesktopLocale } from '../src/locale.ts'
import type { WelcomeApi } from '../src/welcome-api.ts'
import type { AccountBridge, AccountSnapshot } from '@actvero/dsh-client-account/protocol'

const flow = vi.hoisted(() => ({ close: vi.fn(), setSpeed: vi.fn() }))
vi.mock('@actvero/login-atmosphere', () => ({ mountAtmosphere: vi.fn(() => flow) }))
afterEach(() => { cleanup(); vi.clearAllMocks() })
const organization = { tenantId: 'alpha', memberId: 'member', name: '测试组织', status: 'active', needsLogin: false }
const initial: AccountSnapshot = { phase: 'ready', baseUrl: 'https://example.test', brand: { name: 'ACTVERO' },
  user: { id: 'user', name: '测试用户', email: 'user@example.test' }, organization, organizations: [organization], quota: { phase: 'idle', windows: [] } }
function mount(snapshot = initial, language = 'zh-CN') {
  let receive: (value: AccountSnapshot) => void = () => {}
  const bridge = { snapshot: vi.fn(async () => snapshot), subscribe: (listener) => { receive = listener; return () => {} },
    login: vi.fn(async () => {}), continueAccount: vi.fn(async () => {}), switchAccount: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}), reopen: vi.fn(async () => {}), refresh: vi.fn(async () => {}), quota: vi.fn(async () => {}),
    configureAms: vi.fn<NonNullable<AccountBridge['configureAms']>>(async () => null),
    logout: vi.fn(async () => {}), configure: vi.fn(async () => {}), selectOrganization: vi.fn(async () => {}),
    personalCenter: vi.fn(async () => {}), local: vi.fn(async () => {}), show: vi.fn(async () => {}) } satisfies AccountBridge
  const api = resolveDesktopLocale(language) as WelcomeApi
  const view = render(<ActveroWelcome bridge={bridge} initial={snapshot} api={api} />)
  return { bridge, view, receive: (value: AccountSnapshot) => { act(() => { receive(value) }) } }
}
describe('ACTVERO account confirmation', () => {
  it('shows the server avatar and falls back to the initial when the image fails', async () => {
    const avatarUrl = 'data:image/webp;base64,avatar'
    const { view } = mount({ ...initial, user: { id: 'user', name: '测试用户', avatarUrl } })
    await act(async () => {})
    const avatar = view.container.querySelector('.actvero-avatar')!
    const image = avatar.querySelector('img')!
    expect(image.getAttribute('src')).toBe(avatarUrl)
    fireEvent.error(image)
    expect(avatar.textContent).toBe('测')
  })

  it('shows the shared wordmark and restores the logo and name if it fails', async () => {
    const wordmarkUrl = 'data:image/svg+xml;base64,wordmark'
    const logoUrl = 'data:image/svg+xml;base64,logo'
    const { view } = mount({ ...initial, brand: { name: 'XTD Harness', wordmarkUrl, logoUrl } })
    await act(async () => {})
    const image = screen.getByRole('img', { name: 'XTD Harness' })
    expect(image.getAttribute('src')).toBe(wordmarkUrl)
    expect(screen.queryByText('XTD Harness')).toBeNull()
    fireEvent.error(image)
    expect(screen.getByText('XTD Harness')).toBeTruthy()
    expect(view.container.querySelector('.actvero-brand img')?.getAttribute('src')).toBe(logoUrl)
  })

  it.each(['zh-CN', 'en'])('keeps restored %s identity visible until Continue and snapshots its copy', async (language) => {
    const { bridge, receive } = mount(initial, language)
    await act(async () => {})
    receive({ ...initial })
    expect(bridge.continueAccount).not.toHaveBeenCalled()
    expect(bridge.login).not.toHaveBeenCalled()
    const copy = [document.querySelector('h1')!.textContent, ...Array.from(document.querySelectorAll('main button')).map(button => button.textContent)].join('\n')
    await expect(copy).toMatchFileSnapshot(`./expected/welcome/actvero-${language}.expected.txt`)
    fireEvent.click(screen.getByRole('button', { name: language === 'zh-CN' ? '继续使用此账号' : 'Continue with this account' }))
    await act(async () => {})
    expect(bridge.continueAccount).toHaveBeenCalledOnce()
    expect(bridge.logout).not.toHaveBeenCalled()
  })
  it('switches only when explicitly clicked and prevents duplicate or competing actions', async () => {
    const { bridge } = mount()
    const pending = Promise.withResolvers<undefined>()
    vi.mocked(bridge.switchAccount).mockReturnValue(pending.promise)
    const button = screen.getByRole('button', { name: '切换账号登录' })
    fireEvent.click(button); fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: '继续使用此账号' }))
    expect(bridge.switchAccount).toHaveBeenCalledOnce()
    expect(bridge.continueAccount).not.toHaveBeenCalled()
    await act(async () => { pending.resolve(undefined) })
  })
  it.each(['zh-CN', 'en'])('waits for the browser choice in %s without offering duplicate desktop confirmation', async (language) => {
    const pending: AccountSnapshot = { phase: 'waiting', baseUrl: initial.baseUrl, brand: initial.brand,
      organizations: [], quota: { phase: 'idle', windows: [] } }
    const { bridge } = mount(pending, language)
    expect(screen.queryByText('user@example.test')).toBeNull()
    expect(screen.queryByRole('button', { name: language === 'zh-CN' ? '继续使用此账号' : 'Continue with this account' })).toBeNull()
    expect(screen.getByText(language === 'zh-CN' ? '请在浏览器中确认要使用的账号，完成后会自动进入工作区。'
      : 'Confirm the account in your browser. The workspace will open automatically.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: language === 'zh-CN' ? '重新打开浏览器' : 'Open browser again' }))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: language === 'zh-CN' ? '取消登录' : 'Cancel sign in' }))
    await act(async () => {})
    expect(bridge.reopen).toHaveBeenCalledOnce()
    expect(bridge.cancel).toHaveBeenCalledOnce()
    expect(bridge.continueAccount).not.toHaveBeenCalled()
    expect(bridge.login).not.toHaveBeenCalled()
  })
  it('keeps offline identity and retries connection without initiating browser login', async () => {
    const { bridge } = mount({ ...initial, phase:'offline' })
    expect(screen.getByText('user@example.test')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name:'重试连接' }))
    await act(async () => {})
    expect(bridge.refresh).toHaveBeenCalledOnce()
    expect(bridge.login).not.toHaveBeenCalled()
    expect(bridge.continueAccount).not.toHaveBeenCalled()
  })
  it('offers Retry and Re-sign-in when a saved session fails restore without user info', async () => {
    const { user: _user, organization: _org, ...rest } = initial
    const { bridge } = mount({
      ...rest,
      phase: 'error',
      hasSavedSession: true,
      error: { code: 'refresh_replayed', retryable: true },
    })
    expect(screen.getByText('未能恢复已保存的登录状态，可重试连接或重新登录。')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('登录恢复发生冲突')
    fireEvent.click(screen.getByRole('button', { name: '重试连接' }))
    await act(async () => {})
    expect(bridge.refresh).toHaveBeenCalledOnce()
    expect(bridge.login).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '重新登录' }))
    await act(async () => {})
    expect(bridge.switchAccount).toHaveBeenCalledOnce()
  })
  it.each([
    ['zh-CN', 'already_signed_in', '本机已有保存的登录状态'],
    ['zh-CN', 'account_unavailable', '账号当前不可用'],
    ['zh-CN', 'http_502', '平台服务暂时不可用'],
    ['zh-CN', 'custom_server_error', 'custom_server_error'],
    ['en', 'storage_unavailable', 'keychain'],
    ['en', 'http_503', 'temporarily unavailable'],
    ['en', 'custom_server_error', 'custom_server_error'],
  ] as const)('surfaces actionable %s copy for %s errors', (language, code, snippet) => {
    const { user: _user, organization: _org, ...rest } = initial
    mount({ ...rest, phase: 'error', error: { code, retryable: true } }, language)
    expect(screen.getByRole('alert').textContent).toContain(snippet)
  })
})

const server = { baseUrl: 'https://ams.example.test', issuer: 'https://sso.example.test', clientId: 'harness-desktop', portal: 'https://ams.example.test/account' }
const signedOut: AccountSnapshot = {
  phase: 'signed-out', baseUrl: server.baseUrl, brand: { name: '测试企业' }, organizations: [], quota: { phase: 'idle', windows: [] },
  ams: { connection: { current: server, defaults: server } },
}

it('shows the enterprise welcome text, browser sign-in and a local workspace without a password field', async () => {
  const { bridge,view } = mount({ ...signedOut,
    ams:{ ...signedOut.ams, appearance:{ welcome:'欢迎加入',eyebrow:'企业空间',headline:'协作\n从这里开始',subtitle:'一起工作',
      speed:'still',layout:'split',background:'flow',accent:'#2456DD' } } })
  await act(async () => {})
  expect(view.container.querySelector('input')).toBeNull()
  expect(screen.getByRole('img', { name: '测试企业' }).textContent).toBe('A')
  expect(view.container.textContent).not.toContain(server.baseUrl)
  expect(screen.getByRole('button', { name: '服务器设置' }).querySelector('svg')).toBeTruthy()
  const copy = Array.from(view.container.querySelectorAll('strong,h1,h2,p,button,.ams-divider'))
    .map(row => row.getAttribute('aria-label') ?? row.textContent).join('\n')
  expect(copy).toMatchInlineSnapshot(`
    "企业空间
    协作
    从这里开始
    一起工作
    服务器设置
    欢迎加入
    登录后继续使用 Harness
    使用企业账号登录
    或
    使用本地工作区"
  `)
  fireEvent.click(screen.getByRole('button',{ name:'使用企业账号登录' }))
  await act(async () => {})
  expect(bridge.login).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button',{ name:'使用本地工作区' }))
  await act(async () => {})
  expect(bridge.local).toHaveBeenCalledOnce()
})

it('allows the rail gear styles in the welcome window without allowing arbitrary inline styles', async () => {
  mount(signedOut)
  await act(async () => {})
  const html = readFileSync(join(import.meta.dirname, '../renderer/welcome.html'), 'utf8')
  const policy = html.match(/style-src [^;]+/)?.[0]
  expect(policy).not.toContain("'unsafe-inline'")
  const styles = document.head.querySelectorAll('style[data-precedence="kineticons"]')
  expect(styles.length).toBeGreaterThan(0)
  for (const style of styles) {
    const digest = createHash('sha256').update(style.textContent ?? '').digest('base64')
    expect(policy).toContain(`'sha256-${digest}'`)
  }
})

it('checks the draft with its own endpoints, leaves rejected edits open and restores build defaults', async () => {
  const { bridge } = mount(signedOut)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: '服务器设置' }))
  fireEvent.change(screen.getByLabelText('服务器地址'), { target: { value: 'https://team.example.test' } })
  expect((screen.getByLabelText('认证地址') as HTMLInputElement).value).toBe('https://team.example.test')
  expect((screen.getByLabelText('个人中心地址') as HTMLInputElement).value).toBe('https://team.example.test/account')
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'team-desktop' } })
  bridge.configureAms.mockResolvedValueOnce('invalid_client')
  fireEvent.click(screen.getByRole('button', { name: '验证并保存' }))
  await act(async () => {})
  expect(bridge.configureAms).toHaveBeenCalledWith({
    baseUrl: 'https://team.example.test', issuer: 'https://team.example.test',
    clientId: 'team-desktop', portal: 'https://team.example.test/account',
  })
  expect(screen.getByRole('alert').textContent).toContain('未登记')
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
  expect((screen.getByLabelText('认证地址') as HTMLInputElement).value).toBe(server.issuer)
  fireEvent.click(screen.getByRole('button', { name: '验证并保存' }))
  await act(async () => {})
  expect(bridge.configureAms).toHaveBeenLastCalledWith(server)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByLabelText('服务器地址')).toBeNull()
  expect(bridge.login).not.toHaveBeenCalled()
})

it('keeps the current server when dismissing the editor and locks edits during authentication', async () => {
  const { bridge, receive } = mount(signedOut)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: '服务器设置' }))
  const address = screen.getByLabelText('服务器地址')
  fireEvent.change(address, { target: { value: 'https://other.example.test' } })
  fireEvent.keyDown(address, { key: 'Escape' })
  expect(screen.queryByLabelText('服务器地址')).toBeNull()
  expect(screen.queryByText(server.baseUrl)).toBeNull()
  expect(bridge.configureAms).not.toHaveBeenCalled()
  receive({ ...signedOut, phase: 'waiting' })
  expect(screen.queryByRole('button', { name: '服务器设置' })).toBeNull()
  receive({ ...initial, ams: signedOut.ams! })
  expect(screen.queryByRole('button', { name: '服务器设置' })).toBeNull()
})

it('shows a custom destination and opens registration details from the sign-in error', async () => {
  const current = { ...server, baseUrl: 'https://staging.example.test:9200' }
  const { bridge } = mount({ ...signedOut, baseUrl: current.baseUrl, phase: 'error',
    error: { code: 'invalid_client', retryable: true }, ams: { connection: { current, defaults: server } } })
  await act(async () => {})
  expect(screen.getByText('staging.example.test:9200')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '检查服务器设置' }))
  expect(document.querySelector('details')?.open).toBe(true)
  expect(document.activeElement).toBe(screen.getByLabelText('服务器地址'))
  fireEvent.click(screen.getByRole('button', { name: '返回登录' }))
  expect(screen.getByRole('button', { name: '使用企业账号登录' })).toBeTruthy()
  expect(bridge.configureAms).not.toHaveBeenCalled()
})

it('keeps the AMS artwork on the left through settings and updates the mounted flow speed', async () => {
  const appearance = { welcome: '欢迎', eyebrow: '', headline: '企业空间', subtitle: '', speed: 'slow',
    layout: 'center', background: 'flow', accent: '#246BFF' } as const
  const { view, receive } = mount({ ...signedOut, ams: { ...signedOut.ams, appearance } })
  await act(async () => {})
  const artwork = view.container.querySelector('aside [data-actvero-atmosphere]')
  expect(artwork).toBeTruthy()
  expect(screen.getByText('企业空间').closest('aside')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '服务器设置' }))
  expect(view.container.querySelector('aside [data-actvero-atmosphere]')).toBe(artwork)
  receive({ ...signedOut, ams: { ...signedOut.ams, appearance: { ...appearance, speed: 'fast' } } })
  expect(flow.setSpeed).toHaveBeenLastCalledWith('fast')
  receive({ ...signedOut, ams: { ...signedOut.ams, appearance: { ...appearance, background: 'plain' } } })
  expect(flow.close).toHaveBeenCalledOnce()
  expect(view.container.querySelector('[data-actvero-atmosphere]')).toBeNull()
})
