/** Member distribution adapter for the native skill provider and the application picker. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Installed, LocalState, Skill } from '@actvero/dsh-skills/contracts'
import type { Skills } from '@actvero/dsh-skills/main'
import { digest, fail, SkillError } from '@actvero/dsh-skills/package'
import type { AmsAccount } from '../account/session.ts'
import { manifest, preview, type Component, type MarketItem, type MarketScope } from './distribution.ts'
import { AmsSetup, setupView, toolsReady, type SetupHost } from '../installation/setup.ts'
import { setupPlan } from '../installation/setup-policy.ts'
import { AmsIconResolver, type ResolvedIcon } from './icons.ts'
import { AmsMcp, mcpId } from '../mcp/connections.ts'
import { AmsPackages, locator, packageId, type Installation } from '../installation/packages.ts'

const resource = (item: MarketItem) => item.kind + ':' + item.source
const version = (item: MarketItem) => item.release?.version ?? item.edition?.version ?? item.version ?? ''
const fingerprint = (item: MarketItem) => item.kind === 'app' ? item.release?.digest : item.edition?.stamp
const releaseKey = (item: MarketItem, scope: MarketScope) => fingerprint(item) ?? 'revision-' + scope.revision
const update = (item: MarketItem, row: Installation) => !!fingerprint(item) && row.release !== fingerprint(item)

function entry(item: MarketItem) {
  if (item.kind === 'skill') return item.source
  const skills = item.dependencies.filter(key => key.startsWith('skill:'))
  return item.application?.entry_skill ?? (skills.length === 1 ? skills[0]?.slice(6) : undefined)
}

function usesMcp(item: MarketItem) {
  return item.kind === 'mcp' || item.dependencies.some(key => key.startsWith('mcp:'))
}

function requiresSetup(item: MarketItem) {
  const app = item.application
  return (!entry(item) && !usesMcp(item)) || !!app?.connector || !!app?.setup?.length || item.dependencies.some(key => key.startsWith('cli:'))
}

function skillView(scope: MarketScope, item: MarketItem, resolved?: ResolvedIcon): Skill {
  const category = item.edition?.category ?? ''
  return {
    id: packageId(scope, item), name: item.source, display_name: item.name, description: item.description,
    category: { id: category, name: category }, revision: scope.revision, source: 'platform',
    icon: {
      source: item.icon?.key ?? '', color: resolved?.color ?? item.icon?.color ?? '',
      image: resolved?.image ?? item.icon?.image ?? '', sha256: '',
      ...(resolved?.glyph ? { glyph: resolved.glyph } : {}),
      ...(resolved?.sprite ? { sprite: resolved.sprite } : {}),
    },
    current_version: {
      id: releaseKey(item, scope), version: version(item), sha256: '', size: 0,
      published_at: item.edition?.updated_at ?? '', release_notes: '',
    },
    author: item.edition?.author ?? '',
  }
}

function appView(scope: MarketScope, item: MarketItem, row?: Installation, ready = true, resolved?: ResolvedIcon) {
  const app = item.application
  const component = row?.skills.find(part => part.source === row.entry)
  return {
    id: packageId(scope, item), name: item.name, description: item.description,
    category: item.kind === 'mcp' ? 'enterpriseMcp' : 'enterprise', enterpriseMcp: usesMcp(item),
    categoryName: app?.category, examples: app?.examples ?? [],
    icon: resolved?.image ?? item.icon?.image, iconKey: item.icon?.key, iconColor: resolved?.color ?? item.icon?.color,
    ...(resolved?.glyph ? { iconGlyph: resolved.glyph } : {}),
    ...(resolved?.sprite ? { iconSprite: resolved.sprite } : {}),
    details: app?.details, guide: app?.guide, version: version(item),
    releaseKey: releaseKey(item, scope), notes: item.release?.notes,
    requiresSetup: requiresSetup(item), conflict: false,
    skill: component && row ? locator(item, row.id, component).name : '',
    ...(row ? {
      installation: {
        id: row.id, versionId: row.versionId, enabled: row.enabled, scope: scope.owner,
        version: row.version, update: update(item, row),
        ...(row.setup ? { configured: true, setupReady: ready } : {}),
        ...(row.mcp ? { serviceId: mcpId(row) } : {}),
      },
    } : {}),
  }
}

function selection(item: MarketItem, part: Component) {
  return {
    resource: resource(item), skill: part.source,
    ...(part.edition ? { stamp: part.edition.stamp } : {}),
    ...(part.digest ? { digest: part.digest } : {}),
  }
}

type Account = Pick<AmsAccount, 'market' | 'distribution' | 'refresh' | 'personalCenter'> & {
  portalOrigin?(): string | undefined
}
type Options = {
  root: string
  account: Account
  setupHost?: SetupHost
  skills: Skills
  changed(): void
  check(name: string, id: string): Promise<void>
}

/** Exposes only currently authorized installations, with independent pins for apps and skills. */
export class AmsMarket {
  readonly setup: AmsSetup
  readonly mcp: AmsMcp
  private readonly store: AmsPackages
  private readonly icons: AmsIconResolver
  constructor(private readonly options: Options) {
    this.setup = new AmsSetup(options.root, options.setupHost)
    this.store = new AmsPackages(options.root)
    this.icons = new AmsIconResolver(options.root, () => options.account.portalOrigin?.())
    this.mcp = new AmsMcp(options.account, this.store, options.changed, icon => this.icons.resolve(icon))
  }

  private guard(scope: MarketScope) {
    const now = this.options.account.market()
    if (!now || now.owner !== scope.owner || now.epoch !== scope.epoch ||
        now.revision !== scope.revision || now.items !== scope.items) fail('account_changed')
  }

  private async components(scope: MarketScope, item: MarketItem) {
    const value = await this.options.account.distribution(scope, 'manifest', { resource: resource(item) })
    const result = manifest.safeParse(value)
    if (!result.success) return fail('invalid_response')
    const { revision, entry: selected, components } = result.data
    const expected = new Set(item.kind === 'app' ? item.dependencies : [resource(item)])
    if (scope.revision !== revision || resource(item) !== resource(selected) ||
      fingerprint(item) !== fingerprint(selected) || entry(item) !== entry(selected) ||
      !isDeepStrictEqual(item.application?.setup, selected.application?.setup) ||
      item.application?.connector !== selected.application?.connector ||
      !isDeepStrictEqual(item.application?.optional_cli, selected.application?.optional_cli) ||
      expected.size !== components.length || !components.every(part => expected.delete(part.kind + ':' + part.source)))
      return fail('skill_version_changed')
    for (const part of components) {
      if (part.kind !== 'skill') continue
      if (item.kind === 'skill' && item.edition?.stamp !== part.edition?.stamp) return fail('skill_version_changed')
      if (item.release) {
        const pin = item.release.pins.find(pin => pin.source === part.source)
        if (!pin || pin.digest !== part.digest || pin.stamp !== part.edition?.stamp || pin.version !== part.version)
          return fail('skill_version_changed')
      }
    }
    this.guard(scope)
    return components
  }

  private async inspect(scope: MarketScope, item: MarketItem, part: Component) {
    const value = await this.options.account.distribution(scope, 'skill/preview', selection(item, part))
    const result = preview.safeParse(value)
    if (!result.success) return fail('invalid_response')
    if (part.digest && part.digest !== result.data.digest) return fail('package_checksum_mismatch')
    this.guard(scope)
    return result.data
  }

  private async detail(scope: MarketScope, item: MarketItem) {
    const components = await this.components(scope, item)
    const skills = []
    for (const part of components) {
      if (part.kind !== 'skill') continue
      const text = await this.inspect(scope, item, part)
      if (item.kind === 'skill') {
        const skill = skillView(scope, item, await this.icons.resolve(item.icon))
        return { ...skill, skill_md: text.content, entrypoint: 'SKILL.md', files: [],
          current_version: { ...skill.current_version, sha256: text.digest } }
      }
      skills.push({ name: part.name, entrypoint: 'SKILL.md', content: text.content, version: part.version })
    }
    const setup = setupPlan(scope, item, components)
    const mcp = usesMcp(item) ? await this.mcp.detail(scope, item, components) : { servers: [] }
    this.guard(scope)
    return {
      skills,
      ...mcp,
      ...(setup ? { setup: setupView(setup) } : {}),
      commands: components.filter(part => part.kind === 'cli').map(part => ({ name: part.name, version: part.version })),
    }
  }

  private async prepare(scope: MarketScope, item: MarketItem, versionId: string, input: Record<string, unknown>) {
    const id = packageId(scope, item)
    const main = entry(item)
    const expected = typeof input.sha256 === 'string' ? input.sha256 : undefined
    if ((requiresSetup(item) && !input.setup) || (usesMcp(item) && !input.review)) return fail('application_setup_required')
    const parts = await this.components(scope, item)
    const plan = setupPlan(scope, item, parts)
    if (requiresSetup(item) && !plan) return fail('application_setup_required')
    const setup = plan ? await this.setup.finish(scope, id, versionId, plan, input.setup) : undefined
    this.guard(scope)
    let mcp: Installation['mcp']
    if (usesMcp(item)) {
      const result = await this.mcp.review(scope, item, parts)
      if (!result.approval || result.review !== input.review) return fail('mcp_review_required')
      mcp = { servers: result.servers.map(server => ({ source: server.id, name: server.name })), approval: result.approval }
    }
    const skills = []
    for (const part of parts) {
      if (part.kind !== 'skill') continue
      const checksum = part.digest ?? (await this.inspect(scope, item, part)).digest
      if (expected && expected !== checksum) return fail('skill_version_changed')
      const bytes = await this.options.account.distribution(scope, 'skill', { ...selection(item, part), digest: checksum })
      this.guard(scope)
      if (!(bytes instanceof Uint8Array) || 'sha256:' + digest(bytes) !== checksum)
        return fail('package_checksum_mismatch')
      const local = await this.store.stage(scope, versionId, part.source, bytes)
      const target = locator(item, id, local)
      await this.options.check(target.name, target.id)
      skills.push(local)
    }
    const row = { id, versionId, version: version(item), release: releaseKey(item, scope), enabled: true, entry: main ?? '', skills, mcp, setup }
    if (!main && (mcp || setup)) return row
    const first = skills.find(part => part.source === main)
    if (!first) return fail('invalid_skill')
    const definition = await this.store.definition(scope, item, row, first)
    if (item.kind === 'app' && !definition.invocation.userInvocable) return fail('invalid_skill')
    return row
  }

  private async change(scope: MarketScope, item: MarketItem, action: string, input: Record<string, unknown>) {
    const id = packageId(scope, item)
    const versionId = randomUUID()
    try {
      await this.store.mutate(scope, id, () => this.guard(scope), async (current) => {
        if (action === 'uninstall') return undefined
        if (action === 'enable') {
          if (!current || typeof input.enabled !== 'boolean') return fail('invalid_input')
          if (input.enabled) for (const part of current.skills) {
            const target = locator(item, id, part)
            await this.options.check(target.name, target.id)
          }
          return { ...current, enabled: input.enabled }
        }
        if (releaseKey(item, scope) !== input.version_id) return fail('skill_version_changed')
        if (current && !update(item, current) && !usesMcp(item) && !requiresSetup(item)) return current
        const next = await this.prepare(scope, item, versionId, input)
        return { ...next, enabled: current?.enabled ?? true }
      })
    } catch (error) {
      await this.store.discard(scope, versionId).catch(() => undefined)
      throw error
    }
    if (input.setup && typeof input.setup === 'object' && 'session' in input.setup) this.setup.cancel(id, input.setup.session)
    if (item.kind !== 'skill') this.mcp.invalidate(id)
    this.options.changed()
  }

  private async state(scope?: MarketScope): Promise<LocalState> {
    const state = await this.options.skills.state()
    if (!scope) return { ...state, market: [] }
    const rows = await this.store.read(scope)
    const items: Installed[] = [...state.items]
    const market = []
    const skillItems = scope.items.filter(item => item.kind === 'skill')
    const resolved = await Promise.all(skillItems.map(item => this.icons.resolve(item.icon)))
    for (const [index, item] of skillItems.entries()) {
      const skill = skillView(scope, item, resolved[index])
      market.push(skill)
      const row = rows.find(row => row.id === skill.id)
      if (row) items.push({
        skill, enabled: row.enabled, status: update(item, row) ? 'update_available' : 'current',
        version: { ...skill.current_version, version: row.version, id: row.versionId },
      })
    }
    this.guard(scope)
    return { ...state, available: true, scope: scope.owner, items, market }
  }

  async dispatch(action: string, input: Record<string, unknown> = {}): Promise<unknown> {
    const scope = this.options.account.market()
    if (action === 'state') return this.state(scope)
    if (action === 'marketRefresh') {
      if (scope) await this.options.account.refresh()
      return this.state(this.options.account.market())
    }
    if (action === 'applications') {
      if (!scope) return []
      const records = await this.store.read(scope)
      const apps = await Promise.all(scope.items.filter(item => item.kind !== 'skill').map(async (item) => {
        const row = records.find(row => row.id === packageId(scope, item))
        const [ready, icon] = await Promise.all([row ? toolsReady(row) : true, this.icons.resolve(item.icon)])
        return appView(scope, item, row, ready, icon)
      }))
      this.guard(scope)
      return apps
    }
    if (action.startsWith('application') || (typeof input.id === 'string' && input.id.startsWith('ams-'))) {
      if (!scope) return fail('reauthentication_required')
      const item = scope.items.find(item => packageId(scope, item) === input.id)
      if (!item) return fail('skill_unavailable')
      if (action === 'enable' || action === 'uninstall') return this.change(scope, item, action, input)
      if (item.kind === 'app' && action === 'applicationSetup') {
        const id = packageId(scope, item)
        if (input.operation === 'stop') return this.setup.stop(id, input.session)
        if (input.operation === 'cancel') return this.setup.cancel(id, input.session)
        return this.setup.perform(scope, id, input, async () => {
          const parts = await this.components(scope, item)
          const plan = setupPlan(scope, item, parts)
          if (!plan) return fail('application_setup_required')
          return { plan, review: async () => !usesMcp(item) || !!(await this.mcp.review(scope, item, parts)).approval }
        }, () => this.guard(scope))
      }
      if (item.kind === 'app' && action === 'applicationUse') {
        const row = (await this.store.read(scope)).find(record => record.id === input.id && record.versionId === input.versionId)
        if (!row) return fail('skill_version_changed')
        const result = await this.setup.use(scope, row)
        this.guard(scope)
        return result
      }
      const application = item.kind !== 'skill'
      if (application && (action === 'applicationAuthorize' || action === 'applicationDisconnect'))
        return this.mcp.manage(scope, item, action, input.server)
      if (action === (application ? 'applicationDetail' : 'detail')) return this.detail(scope, item)
      if (action === (application ? 'applicationInstall' : 'install')) return this.change(scope, item, action, input)
      return fail('invalid_action')
    }
    return this.options.skills.dispatch(action, input)
  }

  private async active(scope: MarketScope) {
    const rows = await this.store.read(scope)
    const usable = await Promise.all(rows.map(toolsReady))
    this.guard(scope)
    return rows.flatMap((row, index) => {
      if (!usable[index]) return []
      const item = scope.items.find(item => packageId(scope, item) === row.id)
      if (!row.enabled || !item) return []
      return row.skills.map(part => ({ item, row, part, target: locator(item, row.id, part) }))
    })
  }

  async hostList() {
    const rows = await this.options.skills.hostList()
    const scope = this.options.account.market()
    if (!scope) return rows
    const groups = Map.groupBy(await this.active(scope), entry => entry.row)
    for (const [row, entries] of groups) {
      try {
        const components = []
        for (const { item, part, target } of entries) {
          const { description, invocation } = await this.store.definition(scope, item, row, part)
          components.push({ ...target, versionId: row.versionId, description, invocation })
        }
        rows.push(...components)
      } catch (error) {
        // One incomplete package must not hide unrelated commands or publish only part of an app.
        console.warn('AMS package unavailable', {
          id: row.id, code: error instanceof SkillError ? error.code : 'local_state_invalid',
        })
      }
    }
    this.guard(scope)
    return rows
  }

  async hostGet(id: string, versionId: string) {
    if (!id.startsWith('ams-')) return this.options.skills.hostGet(id, versionId)
    const scope = this.options.account.market()
    if (!scope) return
    const match = (await this.active(scope)).find(entry => entry.target.id === id && entry.row.versionId === versionId)
    if (!match) return
    const definition = await this.store.definition(scope, match.item, match.row, match.part)
    this.guard(scope)
    return definition
  }
}
