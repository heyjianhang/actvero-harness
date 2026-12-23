// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots/client'
import { afterEach, expect, it, vi } from 'vitest'
import type { AccountBridge, AccountSnapshot, Organization } from '../src/protocol.ts'
import type {} from '../src/client/index.ts'
import { AccountSection, BrandMark } from '../src/client/Account.tsx'
import { en, errorKey, zh, type CopyKey } from '../src/client/locales.ts'

afterEach(cleanup)

const first: Organization = { tenantId: 'one', memberId: 'member-one', name: 'First organization', status: 'active', needsLogin: false }
const second: Organization = { tenantId: 'two', memberId: 'member-two', name: 'Second organization', status: 'active', needsLogin: false }
function ready(): AccountSnapshot {
  return {
    phase: 'ready', baseUrl: 'https://platform.example', brand: { name: 'ACTVERO' },
    user: { id: 'user', name: 'Member', email: 'member@example.com' },
    organization: first, organizations: [first, second],
    quota: { phase: 'unconfigured', windows: [] },
  }
}
function mount(initial: AccountSnapshot, copy = en) {
  let snapshot = initial
  const bridge = {
    snapshot: vi.fn(async () => snapshot), subscribe: vi.fn(() => () => {}),
    login: vi.fn(async () => {}), cancel: vi.fn(async () => {}), reopen: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}), quota: vi.fn(async () => {}), logout: vi.fn(async () => {}),
    continueAccount: vi.fn(async () => {}), switchAccount: vi.fn(async () => {}),
    personalCenter: vi.fn(async () => {}), local: vi.fn(async () => {}), show: vi.fn(async () => {}),
  } satisfies AccountBridge
  const component = () => <AccountSection {...({} as GlobalStandardProps)}
    bridge={bridge} useAccount={selector => selector(snapshot)} close={() => {}}
    t={key => key in copy ? copy[key as CopyKey] : key} />
  const view = render(component())
  return { bridge, update: (next: AccountSnapshot) => { snapshot = next; view.rerender(component()) } }
}

it.each([en, zh])('shows enterprise connection, refreshable usage and portal link without inline login or platform edit', async (copy) => {
  const { bridge } = mount(ready(), copy)
  const connection = screen.getByRole('group', { name: copy.connection })
  expect(within(connection).getByText('https://platform.example')).toBeTruthy()
  expect(within(connection).getByText(first.name)).toBeTruthy()
  expect(screen.queryByRole('button', { name: copy.change })).toBeNull()
  expect(screen.queryByRole('button', { name: copy.choose })).toBeNull()
  for (const name of [copy.login, copy.logout]) expect(screen.queryByRole('button', { name })).toBeNull()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.refresh })) })
  expect(bridge.refresh).toHaveBeenCalledOnce()
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: copy.accountInfo })) })
  expect(bridge.personalCenter).toHaveBeenCalledOnce()
})

it('queries quota on entry and account changes without querying on quota updates', () => {
  const initial = ready()
  const { bridge, update } = mount(initial)
  expect(bridge.quota).toHaveBeenCalledTimes(1)
  update({ ...initial, quota: { phase: 'loading', windows: [] } })
  expect(bridge.quota).toHaveBeenCalledTimes(1)
  const { organization: _organization, ...restoring } = initial
  update({ ...restoring, phase: 'restoring' })
  expect(bridge.quota).toHaveBeenCalledTimes(1)
  update({ ...initial, organization: second })
  expect(bridge.quota).toHaveBeenCalledTimes(2)
  update({ ...initial, phase: 'offline', organization: second })
  expect(bridge.quota).toHaveBeenCalledTimes(2)
  update({ ...initial, organization: second })
  expect(bridge.quota).toHaveBeenCalledTimes(3)
})


it('uses the shipped mark without a remote image and recovers after a broken image URL changes', () => {
  let snapshot = ready()
  const component = () => <BrandMark useAccount={selector => selector(snapshot)} />
  const view = render(component())
  const fallback = () => view.container.querySelector('[data-actvero-default-mark]')
  expect(fallback()).not.toBeNull()
  expect(view.container.querySelector('img')).toBeNull()
  snapshot = { ...snapshot, brand: { name: 'Platform', logoUrl: 'https://platform.example/logo.png' } }
  view.rerender(component())
  const image = view.container.querySelector('img')!
  expect(image.src).toBe(snapshot.brand.logoUrl)
  expect(fallback()).toBeNull()
  fireEvent.error(image)
  expect(fallback()).not.toBeNull()
  snapshot = { ...snapshot, brand: { name: 'Platform', logoUrl: 'https://platform.example/new-logo.png' } }
  view.rerender(component())
  expect(view.container.querySelector('img')?.src).toBe(snapshot.brand.logoUrl)
  expect(fallback()).toBeNull()
  snapshot = { ...snapshot, brand: { name: 'Platform' } }
  view.rerender(component())
  expect(fallback()).not.toBeNull()
})

it('uses the build image when a platform has no logo or its logo fails, without retrying failed images in a loop', () => {
  const fallbackLogoUrl = 'data:image/png;base64,build-artwork'
  let snapshot: AccountSnapshot = { ...ready(), brand: { name: 'Customer AI', fallbackLogoUrl } }
  const component = () => <BrandMark useAccount={selector => selector(snapshot)} />
  const view = render(component())
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe(fallbackLogoUrl)
  snapshot = { ...snapshot, brand: { ...snapshot.brand, logoUrl: 'https://platform.example/missing.png' } }
  view.rerender(component())
  fireEvent.error(view.container.querySelector('img')!)
  expect(view.container.querySelector('img')?.getAttribute('src')).toBe(fallbackLogoUrl)
  fireEvent.error(view.container.querySelector('img')!)
  expect(view.container.querySelector('img')).toBeNull()
  expect(view.container.querySelector('[data-actvero-default-mark]')).not.toBeNull()
})

it('uses the configured wordmark only in the expanded row and recovers the compact mark on error', () => {
  const wordmarkUrl = 'data:image/svg+xml;base64,wordmark'
  const sidebarLogoUrl = 'data:image/svg+xml;base64,sidebar'
  const logoUrl = 'data:image/svg+xml;base64,mark'
  const snapshot = { ...ready(), brand: { name: 'XTD Harness', logoUrl, wordmarkUrl } }
  const expanded = render(<BrandMark wordmark useAccount={selector => selector(snapshot)} />)
  const compact = render(<BrandMark useAccount={selector => selector(snapshot)} />)
  const wordmark = expanded.container.querySelector('[data-sidebar-brand-wordmark]')!

  expect(wordmark.getAttribute('src')).toBe(wordmarkUrl)
  expect(compact.container.querySelector('img')?.getAttribute('src')).toBe(logoUrl)
  fireEvent.error(wordmark)
  expect(expanded.container.querySelector('[data-sidebar-brand-wordmark]')).toBeNull()
  expect(expanded.container.querySelector('img')?.getAttribute('src')).toBe(logoUrl)
  expanded.rerender(<BrandMark wordmark useAccount={selector => selector({ ...snapshot, brand: { ...snapshot.brand, sidebarLogoUrl } })} />)
  expect(expanded.container.querySelector('[data-sidebar-brand-wordmark]')?.getAttribute('src')).toBe(sidebarLogoUrl)
})

it('maps desktop account error codes to localized copy keys', () => {
  expect(errorKey('storage_unavailable')).toBe('storage')
  expect(errorKey('network_unavailable')).toBe('network')
  expect(errorKey('http_502')).toBe('network')
  expect(errorKey('device_revoked')).toBe('revoked')
  expect(errorKey('invalid_credential')).toBe('revoked')
  expect(errorKey('access_expired')).toBe('expired')
  expect(errorKey('reauthentication_required')).toBe('authenticate')
  expect(errorKey('untrusted_account_url')).toBe('incompatible')
  expect(errorKey('refresh_replayed')).toBe('recoveryConflict')
  expect(errorKey('logout_pending')).toBe('logoutPending')
  expect(errorKey('unknown_error')).toBe('failed')
})
