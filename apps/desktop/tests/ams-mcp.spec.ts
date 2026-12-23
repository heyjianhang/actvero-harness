import { expect, it, vi } from 'vitest'
import { AccountError } from '../src/actvero/account/policy.ts'
import { mcpFixture } from './ams-mcp-fixture.ts'

const signal = new AbortController().signal
const params = { name: 'stock', arguments: { sku: 'A42' } }

it('requires employee confirmation and installs only the tools approved for this member', async () => {
  const { gateway, market, request, portal, detail, install, entry, select } = await mcpFixture()
  gateway.confirmation = true
  const { id } = await entry()
  expect((await detail()).servers[0]?.status).toBe('authorization_required')
  expect(request.mock.calls.map(call => call[1])).not.toContain('mcp/tools')
  await expect(install()).rejects.toThrow('application_setup_required')
  await expect(market.dispatch('applicationAuthorize', { id, server: 'other' })).rejects.toThrow()
  await market.dispatch('applicationAuthorize', { id, server: 'inventory' })
  expect(portal).toHaveBeenCalledWith('connections')
  gateway.confirmation = false
  const preview = await detail()
  expect(preview.servers[0]?.tools.map(row => row.name)).toEqual(['stock'])
  expect(JSON.stringify(preview)).not.toContain('never-forward')
  const service = await install(preview.mcpReview)
  expect((await detail()).mcpApproved).toBe(true)
  expect((await market.mcp.state('chat', [])).enabled).toEqual([])
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  expect((await select(service)).ready).toEqual([service])
  const calls = request.mock.calls.length
  await select(service)
  expect(request.mock.calls).toHaveLength(calls)
  const [row] = market.mcp.snapshot(['chat', 'other'])
  expect(row?.sessions).toEqual(['chat'])
  expect(JSON.stringify(row)).not.toContain('never-forward')
  const call = (session: string, binding = row!.binding, name = 'stock') =>
    market.mcp.call(service, session, 'tools/call', { ...params, name }, signal, binding)
  await expect(call('other')).rejects.toThrow('connector_not_enabled')
  await expect(call('chat', 'stale')).rejects.toThrow('connector_not_enabled')
  await expect(call('chat', undefined, 'adjust')).rejects.toThrow('connector_tool_unavailable')
  expect(gateway.call).not.toHaveBeenCalled()
  expect(await call('chat')).toEqual({ content: [{ type: 'text', text: '库存 32 件' }], isError: false, structuredContent: { count: 32 } })
  expect(request.mock.calls.at(-1)?.[2]).toEqual({
    server: 'inventory', resource: 'mcp:inventory', auth_mode: 'employee', digest: gateway.checksum, ...params,
  })
  await select(service, 'other')
  const other = market.mcp.snapshot(['other'])[0]!
  await expect(call('other')).rejects.toThrow('connector_not_enabled')
  await market.mcp.state('chat', [])
  await expect(call('chat')).rejects.toThrow('connector_not_enabled')
  await select(service)
  expect(market.mcp.snapshot(['chat'])[0]?.binding).not.toBe(row!.binding)
  await expect(call('chat')).rejects.toThrow('connector_not_enabled')
  expect(market.mcp.snapshot(['other'])[0]?.binding).toBe(other.binding)
})

it.each(['shared', 'none'] as const)('routes colliding %s tools through their original app without publishing standalone services', async (mode) => {
  const { active, market, request, entry, create, config } = await mcpFixture(mode, 'bundle')
  const { id, binding, inventory } = await active()
  expect(await market.dispatch('applications')).toHaveLength(1)
  expect(await market.hostList()).toEqual([])
  expect((await entry()).skill).toBe('')
  expect(new Set(inventory.tools.map(tool => tool.name)).size).toBe(4)
  for (const index of [0, 2]) {
    await market.mcp.call(id, 'chat', 'tools/call', { ...params, name: inventory.tools[index]!.name }, signal, binding)
    expect(request.mock.calls.at(-1)?.[2]).toMatchObject({
      ...params, auth_mode: mode, resource: 'app:minutes', server: index ? 'orders' : 'inventory',
    })
  }
  const restored = create()
  expect((await restored.mcp.state('chat', [{ id, scope: config.scope.owner, enabled: true }])).ready).toEqual([id])
  await expect(restored.mcp.call(id, 'chat', 'tools/call', params, signal, binding)).rejects.toThrow('connector_not_enabled')
})

it('keeps mixed app skills private and retires running calls on disable and removal', async () => {
  const { active, market, gateway, entry, select } = await mcpFixture('shared', 'mixed')
  const { id, binding } = await active()
  expect((await market.hostList())[0]?.invocation.modelInvocable).toBe(false)
  gateway.call.mockImplementationOnce(cancel => new Promise((_, reject) =>
    cancel?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })))
  const running = expect(market.mcp.call(id, 'chat', 'tools/call', params, signal, binding)).rejects.toThrow('connector_cancelled')
  const app = await entry()
  await market.dispatch('enable', { id: app.id, enabled: false })
  await running
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  expect(await market.hostList()).toEqual([])
  await market.dispatch('enable', { id: app.id, enabled: true })
  await select(id)
  await market.dispatch('uninstall', { id: app.id })
  expect((await select(id)).ready).toEqual([])
  expect(gateway.closed).toBe(false)
})

it('rechecks a personal connection and never equates local removal with a cross-entry disconnect', async () => {
  const { active, market, gateway, entry, detail, request } = await mcpFixture('personal_oauth')
  gateway.connected = false
  expect((await detail()).servers[0]?.status).toBe('authorization_required')
  gateway.connected = true
  gateway.expired = true
  await active()
  expect((await detail()).servers[0]).toMatchObject({ canDisconnect: true, status: 'connected' })
  const { id } = await entry()
  await market.dispatch('applicationDisconnect', { id, server: 'inventory' })
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  expect((await detail()).servers[0]?.status).toBe('authorization_required')
  expect(request.mock.calls.filter(call => call[1] === 'mcp/disconnect')).toHaveLength(1)
  expect(gateway.closed).toBe(true)
  expect((await entry()).installation).toBeDefined()
})

it('revokes a shared personal grant across its standalone service and an installed app', async () => {
  const { config, inventory, market, entry, install, select, gateway } = await mcpFixture('personal_oauth', 'mixed')
  config.scope.items.push(inventory)
  const app = await install()
  const independent = await install(undefined, 1)
  await select(app, 'first')
  await select(independent, 'second')
  const sessions = ['first', 'second']
  expect(market.mcp.snapshot(sessions)).toHaveLength(2)
  await market.dispatch('applicationDisconnect', { id: (await entry(1)).id, server: 'inventory' })
  expect(market.mcp.snapshot(sessions)).toEqual([])
  expect((await select(app, 'first')).ready).toEqual([])
  expect((await select(independent, 'second')).ready).toEqual([])
  expect(gateway.call).not.toHaveBeenCalled()
})

it('requires a fresh review when employee access expands without a gateway digest change', async () => {
  const { active, gateway, market, detail, install, select } = await mcpFixture()
  const { id } = await active()
  const old = await detail()
  gateway.allowed = ['stock', 'adjust']
  await expect(install(old.mcpReview)).rejects.toThrow('mcp_review_required')
  const current = await detail()
  expect(current.mcpApproved).toBe(false)
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  const next = await install(current.mcpReview)
  expect((await select(id)).ready).toEqual([])
  expect((await select(next)).ready).toEqual([next])
  expect(market.mcp.snapshot(['chat'])[0]?.inventory.tools.map(tool => tool.name)).toEqual(['stock', 'adjust'])
})

it('refuses malformed or changed discovery and requires fresh approval before restoring access', async () => {
  const { gateway, detail, install, active, market, select } = await mcpFixture()
  gateway.allowed = []
  expect((await detail()).servers[0]?.status).toBe('denied')
  gateway.allowed = ['stock']
  gateway.invalid = true
  expect((await detail()).mcpReview).toBeUndefined()
  gateway.invalid = false
  const review = (await detail()).mcpReview!
  gateway.checksum = 'sha256:' + '2'.repeat(64)
  await expect(install(review)).rejects.toThrow('mcp_review_required')
  const { id } = await active()
  gateway.checksum = 'sha256:' + '3'.repeat(64)
  expect((await detail()).mcpApproved).toBe(false)
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  const next = await install()
  expect(next).not.toBe(id)
  expect((await select(id)).ready).toEqual([])
  expect((await select(next)).ready).toEqual([next])
})

it.each([403, 409, 503])('retires the binding without repeating a failed invocation (%i)', async (status) => {
  const { active, market, gateway, select } = await mcpFixture()
  const { id, binding } = await active()
  gateway.call.mockRejectedValueOnce(new AccountError('private-transport-error', status))
  await expect(market.mcp.call(id, 'chat', 'tools/call', params, signal, binding))
    .rejects.toThrow(status === 503 ? 'mcp_outcome_unknown' : 'mcp_review_required')
  expect((await select(id)).ready).toEqual([])
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  expect(gateway.call).toHaveBeenCalledTimes(1)
})

it('rejects a late result from another account and hides the previous installation', async () => {
  const { config, gateway, market, active } = await mcpFixture()
  const { id, binding } = await active()
  const complete = Promise.withResolvers<unknown>()
  gateway.call.mockImplementation(() => complete.promise)
  const pending = market.mcp.call(id, 'chat', 'tools/call', params, signal, binding)
  await vi.waitFor(() => expect(gateway.call).toHaveBeenCalledOnce())
  config.scope = { ...config.scope, owner: 'b'.repeat(64), epoch: 2 }
  complete.resolve({ isError: false, content: [] })
  await expect(pending).rejects.toThrow()
  expect(market.mcp.snapshot(['chat'])).toEqual([])
  expect((await market.mcp.state('chat', [])).rows).toEqual([])
})
