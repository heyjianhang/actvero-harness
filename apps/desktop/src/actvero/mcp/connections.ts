/** Installed AMS services, with independent per-conversation consent and revocable Host bindings. */
import { toolsReady } from '../installation/setup.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { digest } from '@actvero/dsh-skills/package'
import type { AmsAccount } from '../account/session.ts'
import type { Component, MarketItem, MarketScope } from '../ams/distribution.ts'
import type { RemoteIconInput, ResolvedIcon } from '../ams/icons.ts'
import { discoverMcp, invokeMcp } from './tools.ts'
import { packageId, type AmsPackages, type Installation } from '../installation/packages.ts'
import { AccountError } from '../account/policy.ts'

type Account = Pick<AmsAccount, 'market' | 'distribution' | 'personalCenter'>
type Choice = { id: string; scope: string; enabled: boolean }
type Grant = NonNullable<Installation['mcp']>
type Catalog = Awaited<ReturnType<typeof discoverMcp>>
interface Group {
  scope: MarketScope
  package: string
  grant: Grant
  resource: string
  lifetime: AbortController
  clients: Map<string, { binding: string; controller: AbortController }>
  discovery?: Promise<void>
  catalog?: Catalog
}

const resource = (item: MarketItem) => item.kind + ':' + item.source
const targets = (item: MarketItem) => item.kind === 'mcp' ? [item.source]
  : item.dependencies.filter(key => key.startsWith('mcp:')).map(key => key.slice(4))

/** A new installation or a changed tool set needs fresh conversation consent.
 * @param row Member installation.
 * @returns Opaque identifier for its group of approved MCP services.
 */
export function mcpId(row: Installation) {
  return 'ams-mcp-' + digest(JSON.stringify([row.id, row.versionId, row.mcp?.approval]))
}

/** Main is the only process that can discover or invoke an AMS tool. */
export class AmsMcp {
  private readonly groups = new Map<string, Group>()
  private readonly pending = new Set<string>()
  private generation = 0

  constructor(
    private readonly account: Account,
    private readonly store: AmsPackages,
    private readonly changed: () => void,
    private readonly resolveIcon?: (icon?: RemoteIconInput | null) => Promise<ResolvedIcon | undefined>,
  ) {}

  private current(scope: MarketScope) {
    const now = this.account.market()
    return now?.owner === scope.owner && now.epoch === scope.epoch && now.items === scope.items && now.revision === scope.revision
  }

  private guard(scope: MarketScope, generation: number) {
    if (!this.current(scope) || this.generation !== generation) throw new AccountError('account_changed')
  }

  private retire(group: Group) {
    group.lifetime.abort()
    group.clients.clear()
    delete group.catalog
  }

  invalidate(id?: string) {
    this.generation++
    for (const [key, group] of this.groups) {
      if (id && group.package !== id) continue
      this.retire(group)
      this.groups.delete(key)
    }
  }

  private block(server: string) {
    for (const group of this.groups.values()) {
      if (group.grant.servers.some(part => part.source === server)) this.retire(group)
    }
  }

  async review(scope: MarketScope, item: MarketItem, parts: Component[]) {
    const generation = this.generation
    const servers = parts.filter(part => part.kind === 'mcp').map(({ source, name }) => ({ source, name }))
    if (servers.some(part => this.pending.has(part.source))) throw new AccountError('operation_in_progress')
    const result = await discoverMcp(this.account, scope, resource(item), servers)
    this.guard(scope, generation)
    return result
  }

  async detail(scope: MarketScope, item: MarketItem, parts: Component[]) {
    const generation = this.generation
    const [result, records] = await Promise.all([this.review(scope, item, parts), this.store.read(scope)])
    this.guard(scope, generation)
    const row = records.find(record => record.id === packageId(scope, item))
    const approved = !!result.approval && row?.mcp?.approval === result.approval
    if (row?.mcp) {
      const group = this.groups.get(mcpId(row))
      if (group?.lifetime.signal.aborted && approved) {
        this.groups.delete(mcpId(row))
      } else if (group?.catalog && !approved && (item.kind === 'mcp' || !item.release || row.release === item.release.digest)) {
        this.retire(group)
        this.changed()
      }
    }
    const servers = await Promise.all(result.servers.map(async (server) => {
      const partIcon = parts.find(part => part.kind === 'mcp' && part.source === server.id)?.icon
      const catalogIcon = scope.items.find(entry => entry.kind === 'mcp' && entry.source === server.id)?.icon
      const rawIcon = partIcon ?? catalogIcon ?? (item.kind === 'mcp' ? item.icon : undefined)
      const resolved = rawIcon ? await this.resolveIcon?.(rawIcon) : undefined
      const iconColor = resolved?.color ?? rawIcon?.color ?? undefined
      return {
        ...server,
        ...(resolved?.image ? { icon: resolved.image } : rawIcon?.image ? { icon: rawIcon.image } : {}),
        ...(resolved?.glyph ? { iconGlyph: resolved.glyph } : {}),
        ...(iconColor ? { iconColor } : {}),
        ...(resolved?.sprite ? { iconSprite: resolved.sprite } : {}),
      }
    }))
    this.guard(scope, generation)
    return { servers, mcpReview: result.review, mcpApproved: approved }
  }

  async manage(scope: MarketScope, item: MarketItem, action: string, server: unknown) {
    if (typeof server !== 'string' || !targets(item).includes(server) || !this.current(scope))
      throw new AccountError('connector_not_enabled')
    if (action === 'applicationAuthorize') return this.account.personalCenter('connections')
    if (action !== 'applicationDisconnect' || this.pending.has(server)) throw new AccountError('invalid_action')
    const target = { resource: resource(item), server }
    this.pending.add(server)
    this.generation++
    this.block(server)
    try {
      const state = await this.account.distribution(scope, 'mcp/status', target)
      if (!z.object({ auth_mode: z.literal('personal_oauth'), connected: z.literal(true) }).safeParse(state).success)
        throw new AccountError('mcp_connection_required')
      const value = await this.account.distribution(scope, 'mcp/disconnect', target)
      if (!z.object({ connected: z.literal(false) }).safeParse(value).success)
        throw new AccountError('mcp_outcome_unknown')
    } finally {
      this.pending.delete(server)
      this.block(server)
      this.changed()
    }
  }

  private async enable(scope: MarketScope, item: MarketItem, row: Installation, grant: Grant, session: string) {
    const id = mcpId(row)
    let group = this.groups.get(id)
    if (!group) {
      const next: Group = {
        scope, package: row.id, resource: resource(item), grant,
        clients: new Map(), lifetime: new AbortController(),
      }
      group = next
      this.groups.set(id, next)
      next.discovery = discoverMcp(this.account, scope, next.resource, grant.servers, next.lifetime.signal)
        .then((catalog) => {
          if (!next.lifetime.signal.aborted && this.current(scope) && catalog.approval === grant.approval)
            next.catalog = catalog
          else this.retire(next)
        }).catch(() => {
          // Keep the failed binding closed until a member rechecks it in the market.
          this.retire(next)
        })
    }
    if (group.lifetime.signal.aborted || !this.current(group.scope)) return false
    const client = group.clients.get(session) ?? { binding: randomUUID(), controller: new AbortController() }
    group.clients.set(session, client)
    await group.discovery
    return !!group.catalog && group.clients.get(session) === client && this.current(scope)
  }

  async state(session: string, choices: Choice[]) {
    const scope = this.account.market()
    const generation = this.generation
    const empty = { rows: [], enabled: [], ready: [] }
    if (!scope || !scope.items.some(item => targets(item).length)) return empty
    const records = await this.store.read(scope)
    const usable = await Promise.all(records.map(toolsReady))
    this.guard(scope, generation)
    const selected = new Set(choices.filter(choice => choice.enabled && choice.scope === scope.owner).map(choice => choice.id))
    const items = new Map(scope.items.map(item => [packageId(scope, item), item]))
    const groups = records.flatMap((row, index) => {
      if (!usable[index]) return []
      const grant = row.mcp
      if (!grant || !row.enabled) return []
      const item = items.get(row.id)
      if (!item) return []
      const authorized = new Set(targets(item))
      if (!grant.servers.every(({ source }) => authorized.has(source) && !this.pending.has(source))) return []
      return [{ item, row, grant, id: mcpId(row) }]
    })
    const enabled = groups.filter(entry => selected.has(entry.id))
    for (const [id, group] of this.groups) {
      const client = group.clients.get(session)
      if (!client || enabled.some(entry => entry.id === id)) continue
      client.controller.abort()
      group.clients.delete(session)
      if (!group.clients.size) {
        this.retire(group)
        this.groups.delete(id)
      }
    }
    const ready = await Promise.all(enabled.map(entry => this.enable(scope, entry.item, entry.row, entry.grant, session)))
    const icons = await Promise.all(groups.map(({ item }) => this.resolveIcon?.(item.icon)))
    this.guard(scope, generation)
    return {
      rows: groups.map(({ id, item }, index) => {
        const resolved = icons[index]
        const iconColor = resolved?.color ?? item.icon?.color ?? undefined
        return {
          id, scope: scope.owner, name: item.name, description: item.description,
          ...(resolved?.image ? { icon: resolved.image } : item.icon?.image ? { icon: item.icon.image } : {}),
          ...(resolved?.glyph ? { iconGlyph: resolved.glyph } : {}),
          ...(iconColor ? { iconColor } : {}),
          ...(resolved?.sprite ? { iconSprite: resolved.sprite } : {}),
          required: false, managed: true,
        }
      }),
      enabled: enabled.map(entry => entry.id),
      ready: enabled.filter((_, index) => ready[index]).map(entry => entry.id),
    }
  }

  snapshot(sessions: string[]) {
    return Array.from(this.groups, ([id, group]) => {
      const inventory = group.catalog?.inventory
      if (!inventory || !this.current(group.scope)) return []
      return sessions.flatMap((session) => {
        const client = group.clients.get(session)
        return client ? [{ id, binding: client.binding, inventory, sessions: [session] }] : []
      })
    }).flat()
  }

  async call(id: string, session: string, method: string, params: unknown, signal: AbortSignal, binding?: string) {
    const group = this.groups.get(id)
    const client = group?.clients.get(session)
    if (method !== 'tools/call' || !group?.catalog || !client || client.binding !== binding || !this.current(group.scope))
      throw new AccountError('connector_not_enabled')
    const cancel = AbortSignal.any([signal, group.lifetime.signal, client.controller.signal])
    try {
      cancel.throwIfAborted()
      const value = await invokeMcp(this.account, group.scope, group.resource, group.catalog, params, cancel)
      if (cancel.aborted || !this.current(group.scope)) throw new AccountError('connector_cancelled')
      return value
    } catch (error) {
      if (cancel.aborted) throw new AccountError('connector_cancelled')
      if (error instanceof AccountError && error.code === 'connector_tool_unavailable') throw error
      this.retire(group)
      this.changed()
      if (error instanceof AccountError && [401, 403, 409].includes(error.status)) throw new AccountError('mcp_review_required')
      throw new AccountError('mcp_outcome_unknown')
    }
  }
}
