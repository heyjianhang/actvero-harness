/** Application catalog and per-conversation availability. Main owns installations and authorization. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SetupOperation, SetupResult, SetupView } from './setup-types.ts'
import type { CapabilityHub } from '../contracts.ts'

interface Bridge {
  request(action: string, input?: Record<string, unknown>): Promise<unknown>
  subscribe(listener: () => void): () => void
}

interface Listing {
  id: string
  name: string
  description: string
  examples: string[]
}

/** Setup data from Main, without an executable, command arguments or credentials. */
export interface CliSetup {
  name: string
  platform: string
  status: 'unchecked' | 'missing' | 'found' | 'ready' | 'failed'
  version?: string
}

interface Package extends Listing {
  category: 'office' | 'documents' | 'data' | 'media' | 'enterprise' | 'enterpriseMcp'
  categoryName?: string
  releaseKey?: string
  icon?: string | null
  iconKey?: string
  iconColor?: string
  requiresSetup?: boolean
  enterpriseMcp?: boolean
  guide?: string
  details?: string
  notes?: string
  cli?: CliSetup
  skill: string
  version: string
  installation?: {
    id: string
    versionId: string
    enabled: boolean
    scope: string
    serviceId?: string
    configured?: boolean
    setupReady?: boolean
    version?: string
    update?: boolean
  }
  conflict: boolean
}

interface Connector {
  id: string
  display_name: string
  description: string
  examples: string[]
  icon?: string | null
}

interface Connections {
  added: string[]
  enabled: string[]
  ready: string[]
  rows?: { id: string; name: string; description: string; icon?: string | null; required: boolean; scope: string; managed?: boolean }[]
}

/** Public details of a release. No executable configuration or connection secrets. */
export interface ApplicationDetail {
  setup?: SetupView
  serviceUnavailable?: boolean
  mcpReview?: string
  mcpApproved?: boolean
  skills: { name: string; entrypoint: string; content: string; version?: string }[]
  commands?: { name: string; version?: string }[]
  servers: {
    name: string
    id?: string
    mode?: 'none' | 'employee' | 'shared' | 'personal_oauth'
    tools?: { name: string; description: string }[]
    canDisconnect?: boolean
    transport?: 'stdio' | 'http' | 'sse'
    status: string
  }[]
}

/** Only an explicitly enabled service may be referenced from a chat. */
export type Application = (Package & { kind: 'package' }) | (Listing & {
  kind: 'service'
  category: 'services'
  icon?: string | null
  added: boolean
  managed?: boolean
  scope?: string
})

/** Independent catalogs share one view without sharing their credentials or enablement. */
export interface Directory {
  apps: Application[]
  loading: boolean
  failed: boolean
  available: boolean
}

/** Stable key for history and selectors across different catalogs.
 * @param app Directory entry.
 * @returns Source-qualified identifier.
 */
export function applicationKey(app: Application): string { return app.kind + '/' + app.id }

/** Whether an app belongs in the installed list, including paused installations.
 * @param app Directory entry.
 * @returns Installation status, independent of chat access.
 */
export function installed(app: Application): boolean {
  return app.kind === 'package' ? !!app.installation : app.added
}

/** Whether the current installation has its required command available.
 * @param app Catalog entry with the latest device status.
 * @returns True for apps without a command dependency or with a usable command.
 */
export function cliAvailable(app: Application) {
  if (app.kind === 'package' && app.installation?.setupReady === false) return false
  return app.kind !== 'package' || !app.cli || app.cli.status === 'ready' ||
    (!!app.installation && app.cli.status === 'found')
}

/** Resolve the service used alongside this app, without selecting it.
 * @param app Current catalog entry.
 * @returns Identifier of the associated service, if any.
 */
export function applicationService(app: Application): string | undefined {
  return app.kind === 'service' ? app.id : app.installation?.serviceId
}

async function services(bridge: Bridge): Promise<Application[]> {
  const [state, catalog] = await Promise.all([
    bridge.request('state') as Promise<Connections>,
    bridge.request('catalog', { page: 1 }).then(value => (value as { items: Connector[] }).items, () => []),
  ])
  const items = new Map(catalog.map(item => [item.id, item]))
  const details = await Promise.allSettled(state.added.filter(id => !items.has(id)).map(id =>
    bridge.request('detail', { id }) as Promise<Connector>))
  for (const detail of details) if (detail.status === 'fulfilled') items.set(detail.value.id, detail.value)
  return Array.from(items.values(), item => ({
    kind: 'service', id: item.id, category: 'services', name: item.display_name, description: item.description,
    icon: item.icon, examples: item.examples ?? [], added: state.added.includes(item.id),
  }))
}

/** Read app metadata on demand and invalidate superseded results when Main changes account or installation.
 * @param ctx Client plugin lifetime and active language.
 * @param notify Localized mutation feedback.
 * @returns Shared directory and operations used by the two panes and composer.
 */
export function createDirectory(ctx: Context, notify: CapabilityHub['notify']) {
  const { actveroSkills: skills, actveroConnectors: connectors } = window as Window & {
    actveroSkills?: Bridge
    actveroConnectors?: Bridge
  }
  const t = ctx.locale.bind('actvero.hub')
  const available = !!skills || !!connectors
  const state = createSnapshotStore<Directory>({ apps: [], loading: available, failed: false, available })
  let suggestion: { sessionId: SessionId; rows: Promise<Application[]> } | undefined
  let generation = 0
  let watching = 0
  let disposed = false
  const packages = async (): Promise<Application[]> => {
    if (!skills) return []
    const rows = await skills.request('applications', { language: ctx.locale.getSnapshot().active }) as Package[]
    return rows.map(item => ({ ...item, kind: 'package' }))
  }
  const inspect = async (app: Application): Promise<ApplicationDetail> => {
    const bridge = app.kind === 'package' ? skills : connectors
    if (!bridge) throw new Error(t('appUnavailable'))
    const result = await bridge.request('applicationDetail', { id: app.id }) as ApplicationDetail
    if (app.kind !== 'package' || app.enterpriseMcp || !app.installation?.serviceId) return result
    const id = app.installation.serviceId
    if (!connectors) return { ...result, serviceUnavailable: true }
    try {
      const linked = await connectors.request('applicationDetail', { id }) as ApplicationDetail
      return { ...result, servers: [...result.servers, ...linked.servers] }
    } catch (_error) {
      return { ...result, serviceUnavailable: true }
    }
  }
  const reload = () => {
    suggestion = undefined
    const current = ++generation
    if (!watching || disposed) return
    const results: Application[][] = [[], []]
    let pending = 2, failed = false
    const publish = () => {
      if (!disposed && current === generation) state.set({ apps: results.flat(), loading: pending > 0, failed, available })
    }
    publish()
    for (const [index, task] of [packages(), connectors ? services(connectors) : Promise.resolve([])].entries()) {
      void task.then((rows) => { results[index] = rows }, () => { failed = true }).finally(() => { pending--; publish() })
    }
  }
  const watch = () => {
    if (++watching === 1) reload()
    return () => { if (--watching === 0) generation++ }
  }
  const invalidated = () => { reload() }
  ctx.effect(() => {
    const stop = [skills?.subscribe(invalidated), connectors?.subscribe(invalidated)]
    return () => { disposed = true; generation++; for (const unsubscribe of stop) unsubscribe?.() }
  })
  ctx.on('locale/change', invalidated)
  const link = async (app: Application, serviceId: string) => {
    if (!skills || app.kind !== 'package' || !app.installation) return
    const { scope, versionId } = app.installation
    try {
      await skills.request('applicationLink', { id: app.id, scope, versionId, serviceId })
    } catch (_error) {
      if (!disposed) notify(t('appFailed'))
    } finally { reload() }
  }
  const setup = async (app: Application, operation: SetupOperation): Promise<SetupResult> => {
    if (!skills || app.kind !== 'package') throw new Error('application_setup_required')
    if (operation.operation !== 'finish') {
      return await skills.request('applicationSetup', { id: app.id, ...operation }) as SetupResult
    }
    const { review, session, method, fingerprint, values, skipped } = operation
    await skills.request('applicationInstall', {
      id: app.id, version_id: app.releaseKey, review, setup: { session, method, fingerprint, values, skipped },
    })
    if (!disposed) {
      notify(t(app.installation ? 'setupSaved' : 'appAdded'), 'success')
      reload()
    }
    return { status: 'ready' }
  }
  const useSetup = async (app: Package) => {
    if (!skills || !app.installation?.configured) return ''
    const { commands, connector } = await skills.request('applicationUse', {
      id: app.id, versionId: app.installation.versionId,
    }) as { commands: { name: string; argv: string[] }[]; connector?: string }
    return [connector, ...commands.map(tool => tool.name + ' ' + JSON.stringify(tool.argv))].filter(Boolean).join(' · ')
  }
  const change = async (app: Application, action: 'install' | 'toggle' | 'remove' | 'check' | 'guide' | 'authorize' | 'disconnect', value?: string) => {
    if (!skills || app.kind !== 'package') return
    try {
      if (action === 'authorize' || action === 'disconnect') {
        const method = action === 'authorize' ? 'applicationAuthorize' : 'applicationDisconnect'
        await skills.request(method, { id: app.id, server: value })
        return
      }
      if (action === 'guide') {
        await skills.request('applicationGuide', { id: app.id })
        return
      }
      if (action === 'check') {
        const cli = await skills.request('applicationCheck', { id: app.id }) as CliSetup
        if (disposed) return
        suggestion = undefined
        const snapshot = state.getSnapshot()
        if (snapshot.loading) reload()
        else state.set({ ...snapshot, apps: snapshot.apps.map(item =>
          item.kind === 'package' && item.id === app.id ? { ...item, cli } : item) })
        return
      }
      if (action === 'install') {
        await skills.request('applicationInstall', { id: app.id, ...(value ? { review: value } : {}), ...(app.releaseKey ? { version_id: app.releaseKey } : {}) })
      } else if (app.installation) {
        const id = app.installation.id
        if (action === 'toggle') await skills.request('enable', { id, enabled: !app.installation.enabled })
        else await skills.request('uninstall', { id })
      }
      if (!disposed && action !== 'toggle') {
        const installed = app.installation ? 'appUpdated' : 'appAdded'
        notify(t(action === 'install' ? installed : 'appRemoved'), 'success')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (disposed) return
      if (action === 'authorize') notify(t('mcpPortalFailed'))
      else if (action === 'disconnect') notify(t('mcpDisconnectFailed'))
      else if (message.includes('mcp_review_required')) notify(t('mcpReviewChanged'))
      else if (action === 'guide') notify(t('cliGuideError'))
      else if (message.includes('application_cli_required')) notify(t('cliRequired'))
      else if (message.includes('skill_name_conflict')) notify(t('appConflict'))
      else if (message.includes('skill_version_changed')) notify(t('appChanged'))
      else if (action === 'install' && app.installation) notify(t('appUpdateFailed'))
      else notify(t('appFailed'))
    } finally { if (action !== 'guide' && action !== 'check' && action !== 'authorize') reload() }
  }
  const connected = async (sessionId: SessionId): Promise<Application[]> => {
    if (!connectors) return []
    const result = await connectors.request('state', { sessionId }) as Connections
    return (result.rows ?? []).filter(row => (row.required || result.enabled.includes(row.id)) && result.ready.includes(row.id))
      .map(row => ({ kind: 'service', category: 'services', id: row.id, scope: row.scope, name: row.name,
        description: row.description, icon: row.icon, examples: [], added: true, managed: !!row.managed }))
  }
  const enabled = async (sessionId: SessionId) => {
    const results = await Promise.allSettled([packages(), connected(sessionId)])
    const rows = results.flatMap(result => result.status === 'fulfilled' ? result.value : [])
    const ready = new Set(rows.filter(row => row.kind === 'service').map(row => row.id))
    return rows.filter(item => item.kind === 'service' ? !item.managed : (item.installation?.enabled && cliAvailable(item) &&
      (!item.installation.serviceId || ready.has(item.installation.serviceId))))
  }
  const suggest = (sessionId: SessionId) => {
    if (suggestion?.sessionId !== sessionId) suggestion = { sessionId, rows: enabled(sessionId) }
    return suggestion.rows
  }
  const enableService = async (sessionId: SessionId, id: string) => {
    if (!connectors) return
    const active = (await connected(sessionId)).find(app => app.id === id)
    if (active) return active
    suggestion = undefined
    await connectors.request('select', { sessionId, id, enabled: true })
    return (await connected(sessionId)).find(app => app.id === id)
  }
  return { state, available, watch, reload, inspect, link, change, setup, useSetup, suggest, enabled, connected, packages, enableService }
}

/** UI operations share one plugin-scoped directory. */
export type AppDirectory = ReturnType<typeof createDirectory>
