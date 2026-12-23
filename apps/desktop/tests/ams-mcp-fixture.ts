/** Isolated AMS member catalog and gateway shared by UI, Host and Main tests. */
import { vi } from 'vitest'
import type { DistributionAction, MarketItem, McpMode, Selection, MarketScope } from '../src/actvero/ams/distribution.ts'
import { distributionFixture } from './ams-market-fixture.ts'

/** Build a member installation backed by an in-memory MCP gateway and a real package store.
 * @param mode Authentication mode returned by the gateway.
 * @param layout Distribution entry and dependencies.
 * @returns Gateway controls and operations for the selected member.
 */
export async function mcpFixture(mode: McpMode = 'employee', layout: 'standalone' | 'bundle' | 'mixed' = 'standalone') {
  const base = await distributionFixture()
  const { config, first } = base
  const inventory: MarketItem = { kind: 'mcp', source: 'inventory', name: '库存查询', description: '按商品编号查询各仓库的可用库存', dependencies: [] }
  const item: MarketItem = layout === 'standalone'
    ? inventory
    : { ...first.app, name: '采购助手', dependencies: layout === 'bundle'
      ? ['mcp:inventory', 'mcp:orders'] : [...first.app.dependencies, 'mcp:inventory'] }
  if (layout === 'bundle') {
    item.application = { ...first.app.application!, entry_skill: null }
    item.release = { ...first.app.release!, pins: [] }
  }
  config.scope = { ...config.scope, items: [item] }
  const gateway = {
    mode, confirmation: false, connected: true, expired: false, checksum: 'sha256:' + '1'.repeat(64),
    allowed: ['stock'] as string[] | null, invalid: false, closed: false,
    call: vi.fn(async (_signal?: AbortSignal): Promise<unknown> => ({
      content: [{ type: 'text', text: '库存 32 件' }], structuredContent: { count: 32 }, isError: false,
      _meta: { private: 'never-forward' },
    })),
  }
  const portal = vi.fn(async () => {})
  const request = vi.fn(async (scope: MarketScope, action: DistributionAction, input: Selection,
    signal?: AbortSignal): Promise<unknown> => {
    if (action === 'manifest') {
      if (input.resource === 'mcp:inventory')
        return { revision: scope.revision, entry: inventory, components: [inventory] }
      const servers = layout === 'bundle' ? ['inventory', 'orders'] : ['inventory']
      return { revision: scope.revision, entry: item, components: [
        ...layout === 'mixed' ? [first.part] : [],
        ...servers.map(source => ({ kind: 'mcp', source, name: source === 'orders' ? '订单查询' : '库存查询' })),
      ] }
    }
    if (action === 'skill') return base.distribution(scope, action, input)
    if (action === 'skill/preview') return { content: first.content, digest: first.checksum }
    if (action === 'mcp/status') return {
      auth_mode: gateway.mode, connected: gateway.connected, expired: gateway.expired, confirmation_required: gateway.confirmation,
      allowed_tools: gateway.mode === 'employee' ? gateway.allowed : null,
    }
    if (action === 'mcp/disconnect') {
      gateway.closed = true
      gateway.connected = false
      return { connected: false, expired: false }
    }
    if (action === 'mcp/call') return gateway.call(signal)
    if (action !== 'mcp/tools') throw new Error('unexpected_operation')
    const stock = {
      name: 'stock', description: '查询商品库存', inputSchema: { type: 'object', properties: { sku: { type: 'string' } } },
      _meta: { endpoint: 'never-forward' },
    }
    return { digest: gateway.checksum, tools: [stock, gateway.invalid ? stock : { ...stock, name: 'adjust', description: '调整商品库存' }] }
  })
  const create = () => base.create({ market: () => config.scope, distribution: request, refresh: async () => {}, personalCenter: portal })
  const market = create()
  const entry = async (index = 0) => (await market.dispatch('applications') as {
    id: string
    releaseKey: string
    skill: string
    installation?: { serviceId: string }
  }[])[index]!
  const detail = async (index = 0) => market.dispatch('applicationDetail', { id: (await entry(index)).id }) as Promise<{
    mcpReview?: string
    mcpApproved: boolean
    servers: { id: string; status: string; tools: { name: string }[] }[]
  }>
  const install = async (review?: string, index = 0) => {
    const { id, releaseKey } = await entry(index)
    await market.dispatch('applicationInstall', { id, version_id: releaseKey, review: review ?? (await detail(index)).mcpReview })
    return (await entry(index)).installation!.serviceId
  }
  const select = async (id: string, session = 'chat') =>
    market.mcp.state(session, [{ id, scope: config.scope.owner, enabled: true }])
  const active = async () => {
    const id = await install()
    await select(id)
    return market.mcp.snapshot(['chat'])[0]!
  }
  return { config, market, gateway, portal, request, create, entry, detail, install, select, active, item, inventory }
}
