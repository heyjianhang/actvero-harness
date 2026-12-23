import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AccountSnapshot, AmsServer } from '@actvero/dsh-client-account/protocol'
import { AmsClient, savedSession, type AmsSession } from './ams-client.ts'
import type { DistributionAction, MarketScope, Selection } from './ams-distribution.ts'
import { AccountError } from './policy.ts'

interface Options {
  api: AmsClient
  brand: AccountSnapshot['brand']
  readServer(): Promise<unknown>
  saveServer(server: AmsServer | null): Promise<void>
  read(service: string): Promise<unknown>
  save(session: AmsSession | null, service: string): Promise<void>
  open(url: string): Promise<void>
  changed(snapshot: AccountSnapshot): void
}

function failure(error: unknown) {
  if (error instanceof AccountError) return error
  if (error instanceof z.ZodError) return new AccountError('invalid_response')
  if (error instanceof Error && error.message.startsWith('secure_storage_'))
    return new AccountError(error.message.replace('secure_', ''))
  return new AccountError('network_unavailable')
}

const idle = (): AccountSnapshot['quota'] => ({ phase: 'idle', windows: [] })
const invalid = (error: AccountError) =>
  ['invalid_grant', 'invalid_credential', 'harness_access'].includes(error.code) ||
  (error.code !== 'invalid_client' && (error.status === 401 || error.status === 403))

/** Native AMS sessions never issue legacy resource tokens, including to installed plugins. */
export class AmsAccount {
  private session: AmsSession | undefined
  private state: AccountSnapshot
  private lifetime = new AbortController()
  private epoch = 0
  private browser: string | undefined
  private timer: ReturnType<typeof setInterval> | undefined
  private writes = Promise.resolve()
  private refreshing: Promise<void> | undefined
  private renewal: Promise<string> | undefined
  private meter: Promise<void> | undefined
  private suspended = false
  private api: AmsClient
  private configuring = false
  private brand: AccountSnapshot['brand']
  private appearance: NonNullable<AccountSnapshot['ams']>['appearance']

  constructor(private readonly options: Options) {
    this.api = options.api
    this.brand = options.brand
    this.state = this.empty('signed-out')
  }
  private empty(phase: AccountSnapshot['phase']): AccountSnapshot {
    return {
      phase,
      baseUrl: this.api.baseUrl,
      brand: this.brand,
      organizations: [],
      quota: idle(),
      ams: {
        connection: { current: this.api.server, defaults: this.options.api.server },
        ...(this.appearance ? { appearance: this.appearance } : {}),
      },
    }
  }
  private publish(state: AccountSnapshot) {
    this.state = state
    this.options.changed(state)
  }
  private reset() {
    this.epoch++
    this.lifetime.abort()
    this.lifetime = new AbortController()
    this.browser = undefined
    this.refreshing = undefined
    this.renewal = undefined
    this.meter = undefined
  }
  private store(value: AmsSession | null) {
    const service = this.api.service
    const write = this.writes.then(() => this.options.save(value, service))
    this.writes = write.catch(() => undefined)
    return write
  }
  private async commit(update: () => AmsSession, signal: AbortSignal) {
    // Directory refresh and token rotation may finish in either order.
    const write = this.writes.then(async () => {
      signal.throwIfAborted()
      const value = update()
      await this.options.save(value, value.service)
      signal.throwIfAborted()
      this.session = value
    })
    this.writes = write.catch(() => undefined)
    await write
  }
  snapshot() {
    return this.state
  }
  identityRevision() {
    return this.epoch
  }
  async resourceToken(_resource: string): Promise<never> {
    throw new AccountError('platform_unavailable')
  }
  personalCenter(tab?: 'connections') {
    const url = new URL(this.api.registration.portal)
    if (tab) url.searchParams.set('tab', tab)
    return this.options.open(url.href)
  }
  private present(phase: 'ready' | 'offline', error?: AccountError) {
    const session = this.session
    if (!session) return
    const { catalog, member } = session
    const { plan } = catalog
    const organization = {
      tenantId: this.api.service,
      memberId: member.user_id,
      name: this.brand.name,
      status: 'active',
      needsLogin: false,
    }
    this.publish({
      ...this.empty(phase),
      hasSavedSession: true,
      user: { id: member.user_id, name: member.display_name },
      organizations: [organization],
      organization,
      ams: {
        ...this.empty(phase).ams,
        gatewayReady: catalog.gateway_ready,
        models: catalog.resources.length,
        ...(plan
          ? { plan: { name: plan.name, rpm: plan.rpm_limit, tpm: plan.tpm_limit, duration: plan.budget_duration } }
          : {}),
      },
      quota: !plan
        ? { phase: 'unconfigured', windows: [] }
        : this.state.user?.id === member.user_id
          ? { ...this.state.quota, ...(phase === 'offline' ? { stale: true } : {}) }
          : idle(),
      ...(error ? { error: { code: error.code, retryable: true } } : {}),
    })
  }

  private async fail(error: unknown, signal: AbortSignal) {
    if (signal.aborted) return
    const problem = failure(error)
    if (invalid(problem)) {
      this.reset()
      const next = this.lifetime.signal
      this.session = undefined
      this.publish({
        ...this.empty('signed-out'),
        error: { code: problem.status === 403 ? 'harness_access' : 'session_expired', retryable: false },
      })
      try {
        await this.store(null)
      } catch {
        if (!next.aborted)
          this.publish({ ...this.empty('error'), error: { code: 'storage_unavailable', retryable: true } })
      }
    } else if (this.session) this.present('offline', problem)
    else
      this.publish({
        ...this.empty('error'),
        error: { code: problem.code, retryable: true },
        hasSavedSession: problem.code.startsWith('storage_'),
      })
  }

  /** Change the server only from a signed-out welcome screen.
   * @param raw Public connection details supplied by the welcome screen.
   * @returns An actionable error code, or null after saving the server.
   */
  async configure(raw: unknown): Promise<string | null> {
    if (this.configuring || this.session || this.suspended || !['signed-out', 'error'].includes(this.state.phase))
      return 'already_signed_in'
    this.configuring = true
    const signal = this.lifetime.signal
    try {
      const candidate = AmsClient.fromServer(raw)
      const result = await candidate.checkServer(AbortSignal.any([signal, AbortSignal.timeout(15_000)]))
      const defaults = this.options.api
      const useDefault = candidate.service === defaults.service && candidate.registration.portal === defaults.registration.portal
      const write = this.writes.then(() => {
        signal.throwIfAborted()
        return this.options.saveServer(useDefault ? null : candidate.server)
      })
      this.writes = write.catch(() => undefined)
      await write
      signal.throwIfAborted()
      this.reset()
      this.api = candidate
      this.brand = result.brand
      this.appearance = result.appearance
      this.publish(this.empty('signed-out'))
      return null
    } catch (error) {
      return failure(error).code
    } finally {
      this.configuring = false
    }
  }

  private loadBrand(signal: AbortSignal) {
    void this.api
      .brand(AbortSignal.any([signal, AbortSignal.timeout(4500)]))
      .then((result) => {
        if (signal.aborted) return
        this.brand = result.brand
        this.appearance = result.appearance
        this.publish({
          ...this.state,
          brand: this.brand,
          ams: { ...this.state.ams, appearance: result.appearance },
          ...(this.state.organization ? { organization: { ...this.state.organization, name: this.brand.name } } : {}),
        })
      })
      .catch(() => undefined)
  }

  async restore() {
    this.suspended = false
    this.reset()
    const signal = this.lifetime.signal
    this.publish(this.empty('restoring'))
    try {
      await this.writes
      signal.throwIfAborted()
      const settings = await this.options.readServer()
      signal.throwIfAborted()
      const api = settings === null ? this.options.api : AmsClient.fromServer(settings)
      if (api.service !== this.api.service) {
        this.session = undefined
        this.brand = this.options.brand
        this.appearance = undefined
      }
      this.api = api
      this.loadBrand(signal)
      const raw = await this.options.read(api.service)
      signal.throwIfAborted()
      if (raw === null) {
        this.publish(this.empty('signed-out'))
        return
      }
      const parsed = savedSession.safeParse(raw)
      if (!parsed.success) throw new AccountError('storage_invalid')
      if (parsed.data.service !== this.api.service) {
        this.publish(this.empty('signed-out'))
        return
      }
      this.session = parsed.data
      await this.refresh()
    } catch (error) {
      await this.fail(error, signal)
    }
  }

  startPolling() {
    if (this.timer) return
    this.timer = setInterval(() => {
      if (this.session && ['ready', 'offline'].includes(this.state.phase)) void this.refresh()
    }, 60_000)
    this.timer.unref()
  }
  private async access(signal: AbortSignal, force = false) {
    signal.throwIfAborted()
    const session = this.session
    if (!session) throw new AccountError('invalid_credential')
    if (this.renewal) return this.renewal
    if (!force && session.expires > Date.now() + 45_000) return session.access
    this.renewal = this.api
      .renew(session.refresh, signal)
      .then(async (value) => {
        await this.commit(() => ({ ...(this.session ?? session), ...value }), signal)
        return value.access
      })
      .finally(() => {
        if (!signal.aborted) this.renewal = undefined
      })
    return this.renewal
  }
  refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing
    if (!this.session) return this.state.hasSavedSession ? this.restore() : Promise.resolve()
    const signal = this.lifetime.signal
    const sync = async () => {
      const access = await this.access(signal)
      const directory = await this.api.directory(access, signal, this.session).catch(async (error) => {
        if (!(error instanceof AccountError) || error.status !== 401) throw error
        return this.api.directory(await this.access(signal, true), signal, this.session)
      })
      signal.throwIfAborted()
      const session = this.session
      if (!session) return
      if (
        JSON.stringify(session.catalog) !== JSON.stringify(directory.catalog) ||
        session.member.display_name !== directory.member.display_name
      )
        await this.commit(() => ({ ...(this.session ?? session), ...directory }), signal)
      this.present('ready')
      void this.quota()
    }
    this.refreshing = sync()
      .catch(error => this.fail(error, signal))
      .finally(() => {
        if (!signal.aborted) this.refreshing = undefined
      })
    return this.refreshing
  }

  resume() {
    if (this.suspended) return this.restore()
  }
  login() {
    if (!this.configuring && !this.session && !['waiting', 'exchanging', 'restoring'].includes(this.state.phase)) this.begin(false)
    return Promise.resolve()
  }
  switchAccount() {
    if (!this.configuring) this.begin(true)
  }
  private begin(switching: boolean) {
    this.reset()
    this.suspended = false
    const signal = this.lifetime.signal
    const previous = this.session
    this.session = undefined
    this.publish(this.empty('waiting'))
    const timer = setTimeout(() => {
      if (signal.aborted) return
      this.reset()
      this.publish({
        ...this.empty('error'),
        error: { code: 'login_expired', retryable: true },
        hasSavedSession: !!previous,
      })
    }, 180_000)
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    const run = async () => {
      const value = await this.api.login(
        switching,
        signal,
        (url) => {
          this.browser = url
          return this.options.open(url)
        },
        () => this.publish(this.empty('exchanging')),
      )
      const directory = await this.api.directory(value.access, signal)
      await this.commit(() => ({ ...value, ...directory, service: this.api.service }), signal)
      this.present('ready')
      void this.quota()
      if (previous && previous.member.device_id !== directory.member.device_id)
        void this.api.logout(previous.access, AbortSignal.timeout(8000)).catch(() => undefined)
    }
    void run()
      .catch(async (error) => {
        if (signal.aborted) return
        if (previous) {
          this.session = previous
          await this.refresh()
          if (!signal.aborted) this.publish({ ...this.state, error: { code: failure(error).code, retryable: true } })
        } else await this.fail(error, signal)
      })
      .finally(() => {
        clearTimeout(timer)
        if (!signal.aborted) this.browser = undefined
      })
  }
  async reopen() {
    if (this.browser && this.state.phase === 'waiting') await this.options.open(this.browser)
  }
  cancel() {
    if (!['waiting', 'exchanging'].includes(this.state.phase)) return
    return this.restore()
  }
  useLocal() {
    this.reset()
    this.suspended = true
    this.session = undefined
    this.publish(this.empty('signed-out'))
  }
  async logout(confirm: () => Promise<boolean>) {
    const signal = this.lifetime.signal
    if (!(await confirm()) || signal.aborted) return
    const session = this.session
    this.reset()
    const next = this.lifetime.signal
    this.session = undefined
    this.publish(this.empty('signed-out'))
    try {
      await this.store(null)
      if (session) await this.api.logout(session.access, next)
    } catch (error) {
      if (!next.aborted)
        this.publish({
          ...this.empty('error'),
          error: {
            code: failure(error).code.startsWith('storage_') ? 'storage_unavailable' : 'ams_logout_failed',
            retryable: true,
          },
        })
    }
  }

  quota(): Promise<void> {
    if (this.meter) return this.meter
    const plan = this.session?.catalog.plan
    if (!plan || this.state.phase !== 'ready') return Promise.resolve()
    const signal = this.lifetime.signal
    this.publish({ ...this.state, quota: { ...this.state.quota, phase: 'loading' } })
    const read = async () => {
      const data = await this.api.usage(await this.access(signal), signal).catch((error) => {
        if (error instanceof AccountError && error.code === 'harness_usage' && error.status === 404) return null
        throw error
      })
      if (signal.aborted || this.state.phase !== 'ready' || this.session?.catalog.plan !== plan) return
      const limit = data?.max_budget ?? plan.max_budget,
        used = data?.spend ?? 0
      this.publish({
        ...this.state,
        ams: { ...this.state.ams, matched: data?.matched ?? true, unbilled: data === null },
        quota: {
          phase: 'ready',
          windows: [
            {
              name: plan.name,
              limit: String(limit),
              used: String(used),
              remaining: String(Math.max(0, limit - used)),
              reserved: '0',
              resetsAt: data?.reset_at ?? null,
            },
          ],
        },
      })
    }
    this.meter = read()
      .catch(async (error) => {
        if (signal.aborted) return
        const problem = failure(error)
        if (problem.status === 401 || problem.code === 'harness_access' || problem.code === 'invalid_grant')
          await this.fail(problem, signal)
        else this.publish({ ...this.state, quota: { ...this.state.quota, phase: 'failed', stale: true } })
      })
      .finally(() => {
        if (!signal.aborted) this.meter = undefined
      })
    return this.meter
  }

  private modelId(source: string) {
    return (
      'ams-' +
      createHash('sha256')
        .update(JSON.stringify([this.api.service, this.session?.member.user_id, source]))
        .digest('hex')
    )
  }
  /** Main-only catalog. A restored session must refresh its grants before it can expose packages. */
  market(): MarketScope | undefined {
    if (this.state.phase !== 'ready' || !this.session?.catalog.market) return
    const { service, member, catalog } = this.session
    const owner = createHash('sha256').update(JSON.stringify([service, member.user_id])).digest('hex')
    return { owner, epoch: this.epoch, revision: catalog.revision, items: this.session.catalog.market }
  }

  async distribution(scope: MarketScope, action: DistributionAction, input: Selection, cancel?: AbortSignal) {
    const signal = this.lifetime.signal
    const request = cancel ? AbortSignal.any([signal, cancel]) : signal
    const write = action === 'mcp/call' || action === 'mcp/disconnect'
    const read = async (renew = false) => {
      const current = this.market()
      if (scope.owner !== current?.owner || scope.epoch !== current.epoch || scope.items !== current.items)
        throw new AccountError('account_changed')
      request.throwIfAborted()
      const access = await this.access(signal, renew)
      request.throwIfAborted()
      if (this.market()?.items !== scope.items) throw new AccountError('account_changed')
      return this.api.distribution(access, request, scope.revision, action, input)
    }
    try {
      const value = await read().catch((error) => {
        if (write || !(error instanceof AccountError) || error.status !== 401) throw error
        return read(true)
      })
      request.throwIfAborted()
      if (this.market()?.items !== scope.items) throw new AccountError('account_changed')
      return value
    } catch (error) {
      if (signal.aborted) throw new AccountError('account_changed')
      if (cancel?.aborted) throw new AccountError('connector_cancelled')
      const problem = failure(error)
      if (problem.status === 401 || problem.code === 'harness_access' || problem.code === 'invalid_grant')
        await this.fail(problem, signal)
      else if (problem.status === 409 || problem.status === 403) {
        await this.refresh()
        if (action.startsWith('mcp/')) throw problem
        throw new AccountError(problem.status === 409 ? 'skill_version_changed' : 'skill_unavailable')
      }
      throw problem
    }
  }

  catalog() {
    const models = this.state.phase === 'ready' ? (this.session?.catalog.resources ?? []) : []
    return {
      kind: 'ams',
      models: models.map(model => ({
        id: this.modelId(model.source),
        name: model.name,
        description: model.description,
        capabilities: model.capabilities,
        default: model.default,
      })),
    }
  }
  async chat(body: string, cancel: AbortSignal, send: (text: string) => void) {
    const signal = this.lifetime.signal
    const request = z
      .looseObject({
        model: z.string(),
        stream: z.literal(true),
        messages: z.array(z.unknown()).min(1),
        metadata: z.never().optional(),
        user: z.never().optional(),
      })
      .parse(JSON.parse(body))
    // A newly assigned plan may not yet be in the periodic directory snapshot. No chat has been sent.
    if (this.state.phase === 'ready' && !this.session?.catalog.plan) await this.refresh()
    signal.throwIfAborted()
    cancel.throwIfAborted()
    const catalog = this.session?.catalog
    const model = catalog?.resources.find(row => this.modelId(row.source) === request.model)
    if (!model || this.state.phase !== 'ready') throw new AccountError('harness_model')
    if (!catalog?.plan) throw new AccountError('harness_plan')
    if (!catalog.gateway_ready) throw new AccountError('harness_gateway')
    const ceiling = model.capabilities?.max_output_tokens
    if (ceiling && typeof request.max_completion_tokens === 'number' && request.max_completion_tokens > ceiling)
      throw new AccountError('http_422')
    const input = JSON.stringify({ ...request, model: model.source })
    if (Buffer.byteLength(input) > 6 * 1024 * 1024) throw new AccountError('harness_size')
    try {
      const access = await this.access(signal)
      signal.throwIfAborted()
      cancel.throwIfAborted()
      if (catalog !== this.session?.catalog || this.state.phase !== 'ready') throw new AccountError('harness_model')
      await this.api.chat(access, input, AbortSignal.any([signal, cancel]), send)
    } catch (error) {
      const problem = failure(error)
      if (problem.status === 401 || problem.code === 'invalid_grant' || problem.code === 'harness_access')
        await this.fail(problem, signal)
      else if (problem.status === 403) void this.refresh()
      throw problem
    } finally {
      if (!signal.aborted) void this.quota()
    }
  }
  dispose() {
    clearInterval(this.timer)
    this.reset()
    this.session = undefined
  }
}
