import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { it, expect, vi, onTestFinished } from 'vitest'
import type { AmsServer } from '@actvero/dsh-client-account/protocol'
import type { LocalState } from '@actvero/dsh-skills/contracts'
import { AmsClient, type AmsSession } from '../src/actvero/ams/client.ts'
import { AmsAccount } from '../src/actvero/account/session.ts'
import { distributionFixture } from './ams-market-fixture.ts'

async function fixture(release?: Awaited<ReturnType<typeof distributionFixture>>['first']) {
  const pair = await generateKeyPair('RS256')
  const key = await exportJWK(pair.publicKey)
  let origin = '',
    nonce = '',
    challenge = '',
    callback = '',
    access = '',
    refresh = ''
  const clientId = 'harness-desktop'
  const config = {
    member: 'alice',
    plan: true,
    permitted: true,
    offline: false,
    spent: 0,
    denied: false,
    brokenNonce: false,
    renewals: 0,
    mcp: false,
    rejectWrite: false,
    loggedOut: 0,
    requests: [] as Record<string, unknown>[],
    distribution: [] as Record<string, unknown>[],
    badState: 0,
    badIssuer: 0,
    invalidGrant: false,
    rejectClient: false,
    wrongProbeState: false,
    failStorage: false,
    probe: new URLSearchParams(),
  }
  const server = createServer(async (req, res) => {
    const json = (value: unknown, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    const url = new URL(req.url!, origin)
    if (url.pathname === '/authorize') {
      config.probe = url.searchParams
      if (req.headers.authorization || req.headers.cookie || config.probe.get('prompt') !== 'none') return json({}, 403)
      const location = config.rejectClient || config.probe.get('client_id') !== clientId
        ? origin + '/oauth2/fallbacks/error?error=invalid_client'
        : config.probe.get('redirect_uri') + '?error=login_required&state=' + (config.wrongProbeState ? 'wrong' : config.probe.get('state'))
      res.writeHead(302, { location })
      res.end()
      return
    }
    if (url.pathname === '/api/v1/branding')
      return json({
        schema_version: 1,
        revision: 1,
        assets: {},
        appearance: {
          platform_name: '示例企业',
          accent: '#0066DD',
          layout: 'split',
          background: 'flow',
          speed: 'normal',
          welcome: '欢迎回来',
          headline: '开始工作',
          eyebrow: '企业助手',
          subtitle: '桌面端',
        },
      })
    if (url.pathname === '/.well-known/openid-configuration')
      return json({
        issuer: origin + '/',
        authorization_endpoint: origin + '/authorize',
        token_endpoint: origin + '/token',
        jwks_uri: origin + '/keys',
      })
    if (url.pathname === '/keys') return json({ keys: [{ ...key, kid: 'test' }] })
    let input = ''
    for await (const chunk of req) input += String(chunk)
    if (url.pathname === '/token') {
      const form = new URLSearchParams(input)
      if (form.get('client_id') !== clientId || form.has('client_secret')) return json({ error: 'invalid_client' }, 400)
      if (form.get('grant_type') === 'refresh_token') {
        config.renewals++
        if (config.invalidGrant || form.get('refresh_token') !== refresh) return json({ error: 'invalid_grant' }, 400)
      } else if (
        !challenge ||
        form.get('redirect_uri') !== callback ||
        form.get('code') !== 'once' ||
        createHash('sha256').update(form.get('code_verifier')!).digest('base64url') !== challenge
      )
        return json({ error: 'invalid_grant' }, 400)
      const token = await new SignJWT({ nonce: config.brokenNonce ? 'wrong' : nonce })
        .setProtectedHeader({ alg: 'RS256', kid: 'test' })
        .setIssuedAt()
        .setExpirationTime('5m')
        .setIssuer(origin + '/')
        .setSubject('opaque-subject')
        .setAudience(clientId)
        .sign(pair.privateKey)
      access = 'access-proof-' + config.member + config.renewals
      refresh = 'refresh-proof-' + config.member + config.renewals
      return json({
        token_type: 'bearer',
        access_token: access,
        refresh_token: refresh,
        expires_in: 300,
        id_token: token,
      })
    }
    if (config.offline) return json({}, 503)
    if (req.headers.authorization !== 'Bearer ' + access) return json({}, 401)
    if (url.pathname === '/sso/logout') {
      config.loggedOut++
      return json({ confirmed: true })
    }
    const identity = {
      user_id: config.member,
      display_name: config.member,
      client_id: clientId,
      device_id: 'device-' + config.member,
    }
    if (url.pathname === '/sso/me') return json(identity)
    if (!config.permitted) return json({ code: 'harness_access' }, 403)
    const inventory = { kind: 'mcp', source: 'inventory', name: '库存', description: '查询库存', dependencies: [], secret: 'private-field' }
    if (url.pathname === '/api/v1/harness/bootstrap')
      return json({
        ...identity,
        revision: 8,
        admitted: true,
        gateway_ready: true,
        plan: config.plan
          ? { name: '研发团队', max_budget: 25, budget_duration: '30d', rpm_limit: 20, tpm_limit: 40000 }
          : null,
        resources: [
          ...(config.mcp ? [inventory] : []),
          release?.skill ?? { kind: 'skill', source: 'private-skill', name: '演示', description: '', dependencies: [], secret: 'private-field' },
          { kind: 'model', name: 'DeepSeek', source: 'gateway/route', description: '企业模型', default: true,
            capabilities: { max_input_tokens: 1000000, max_output_tokens: 393216, vision: null,
              structured_output: true, reasoning_effort_levels: ['low', 'high', 'max'], internal: 'private' } },
        ],
      })
    if (url.pathname.startsWith('/api/v1/harness/distribution/') &&
        req.method === 'POST' && req.headers['x-ams-request'] === '1') {
      config.distribution.push(JSON.parse(input))
      if (config.mcp) {
        if (url.pathname.endsWith('/manifest'))
          return json({ revision: 8, entry: inventory, components: [inventory] })
        if (url.pathname.endsWith('/mcp/status')) return json({ auth_mode: 'personal_oauth', connected: true })
        if (url.pathname.endsWith('/mcp/tools')) return json({
          digest: 'sha256:' + '1'.repeat(64), tools: [{ name: 'stock', inputSchema: { type: 'object' } }],
        })
        if (config.rejectWrite) return json({}, 401)
        if (url.pathname.endsWith('/mcp/call')) return json({ content: [{ type: 'text', text: '32' }], isError: false })
      }
      if (url.pathname.endsWith('/manifest')) return json(release
        ? { revision: 8, entry: release.skill, components: [{ ...release.part, digest: undefined }] }
        : { revision: 8 })
      if (release && url.pathname.endsWith('/skill/preview'))
        return json({ content: release.content, digest: release.checksum })
      if (release && url.pathname.endsWith('/skill')) {
        if (!config.renewals) return json({}, 401)
        res.writeHead(200, { 'content-type': 'application/zip' })
        res.end(release.bytes)
        return
      }
      return json({}, 404)
    }
    if (url.pathname === '/api/v1/harness/usage')
      return config.spent === 0
        ? json({ code: 'harness_usage' }, 404)
        : json({ spend: config.spent, max_budget: 25, reset_at: null, matched: true })
    if (
      url.pathname === '/api/v1/harness/chat/completions' &&
      req.method === 'POST' &&
      req.headers['x-ams-request'] === '1'
    ) {
      config.requests.push(JSON.parse(input))
      if (config.denied) return json({ code: 'harness_limit' }, 429)
      config.spent += 0.001
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: {"choices":[{"delta":{"content":"收到"}}]}\n\n')
      res.end('data: [DONE]\n\n')
      return
    }
    json({}, 404)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('missing test port')
  origin = 'http://127.0.0.1:' + address.port
  const api = new AmsClient(origin, { issuer: origin, clientId, portal: origin + '/account' })
  let saved: AmsSession | null = null
  let settings: AmsServer | null = null
  const read = vi.fn(async (_service: string) => saved)
  const open = vi.fn(async (url: string) => {
    const params = new URL(url).searchParams
    if (
      params.get('audience') !== 'ams-sso' ||
      params.get('scope') !== 'openid offline_access' ||
      params.get('code_challenge_method') !== 'S256'
    )
      throw new Error('invalid authorization')
    callback = params.get('redirect_uri')!
    nonce = params.get('nonce')!
    challenge = params.get('code_challenge')!
    const target = callback + '?code=once&state=' + params.get('state')
    config.badState = (await fetch(target + 'bad')).status
    config.badIssuer = (await fetch(target + '&iss=https://wrong.invalid')).status
    await fetch(target)
  })
  const create = () => {
    const account = new AmsAccount({
      api,
      brand: { name: 'Harness' },
      open,
      changed: () => {},
      read,
      readServer: async () => settings,
      saveServer: async (value) => {
        if (config.failStorage) throw new Error('secure_storage_unavailable')
        settings = value
      },
      save: async (value) => {
        saved = structuredClone(value)
      },
    })
    onTestFinished(() => account.dispose())
    return account
  }
  const account = create()
  await account.restore()
  await vi.waitFor(() => expect(account.snapshot().brand.name).toBe('示例企业'))
  const login = async () => {
    await account.login()
    await vi.waitFor(() => expect(account.snapshot().phase).toBe('ready'))
    await account.quota()
  }
  const chat = (model: string) => {
    let text = ''
    return account
      .chat(
        JSON.stringify({ model, stream: true, messages: [{ role: 'user', content: '你好' }] }),
        new AbortController().signal,
        (chunk) => {
          text += chunk
        },
      )
      .then(() => text)
  }
  return { account, api, config, create, open, login, chat, read, saved: () => saved, settings: () => settings }
}

it('binds PKCE to the desktop callback, resolves a member model and reads billed usage after streaming', async () => {
  const { account, config, login, chat, saved, open } = await fixture()
  await login()
  const browser = new URL(open.mock.calls[0]![0]).searchParams
  for (const key of ['nonce', 'state', 'code_challenge']) expect(config.probe.get(key)).not.toBe(browser.get(key))
  expect(config.badState).toBe(400)
  expect(config.badIssuer).toBe(400)
  expect(saved()?.refresh).toContain('refresh-proof')
  expect(account.snapshot().ams).toMatchObject({ unbilled: true, plan: { rpm: 20, tpm: 40000 } })
  expect(account.catalog().models).toHaveLength(1)
  expect(account.catalog().models[0]?.capabilities).toEqual({
    max_input_tokens: 1000000, max_output_tokens: 393216, vision: null,
    structured_output: true, reasoning_effort_levels: ['low', 'high', 'max'],
  })
  const id = account.catalog().models[0]!.id
  expect(JSON.stringify([account.snapshot(), account.catalog()])).not.toMatch(/proof|private-skill|gateway\/route/)
  await expect(chat(id)).resolves.toContain('收到')
  await account.quota()
  expect(account.snapshot().quota.windows[0]?.used).toBe('0.001')
  expect(config.requests).toEqual([
    { model: 'gateway/route', messages: [{ role: 'user', content: '你好' }], stream: true },
  ])
  config.denied = true
  await expect(chat(id)).rejects.toThrow('harness_limit')
  expect(config.requests).toHaveLength(2)
  expect(account.snapshot().phase).toBe('ready')
  await account.logout(async () => true)
  expect(config.loggedOut).toBe(1)
  expect(saved()).toBeNull()
  expect(account.catalog().models).toEqual([])
})

it('suspends local mode, restores a rotated session and clears access immediately on revocation', async () => {
  const { account, config, create, login, saved } = await fixture()
  await login()
  const id = account.catalog().models[0]!.id
  account.useLocal()
  expect(account.catalog().models).toHaveLength(0)
  expect(account.snapshot().user).toBeUndefined()
  await account.resume()
  expect(account.snapshot().phase).toBe('ready')
  expect(account.catalog().models[0]?.id).toBe(id)
  account.useLocal()
  const old = saved()!
  old.expires = 0
  const next = create()
  await next.restore()
  expect(config.renewals).toBe(1)
  expect(saved()?.refresh).not.toBe(old.refresh)
  expect(next.catalog().models[0]?.id).toBe(id)
  config.offline = true
  await next.refresh()
  expect(next.snapshot().phase).toBe('offline')
  expect(saved()).toBeTruthy()
  expect(next.catalog().models).toEqual([])
  config.offline = false
  await next.refresh()
  expect(next.snapshot().phase).toBe('ready')
  config.permitted = false
  await next.refresh()
  expect(next.snapshot().error?.code).toBe('harness_access')
  expect(saved()).toBeNull()
  expect(next.catalog().models).toEqual([])
})

it('does not submit with another employee’s previous selection or without an assigned budget', async () => {
  const { account, config, login, chat, open } = await fixture()
  await login()
  const id = account.catalog().models[0]!.id
  config.member = 'bob'
  config.plan = false
  account.switchAccount()
  await vi.waitFor(() => expect(account.snapshot().user?.id).toBe('bob'))
  expect(new URL(open.mock.calls.at(-1)![0]).searchParams.get('prompt')).toBe('login')
  await expect(chat(id)).rejects.toThrow('harness_model')
  const current = account.catalog().models[0]!.id
  await expect(chat(current)).rejects.toThrow('harness_plan')
  expect(config.requests).toHaveLength(0)
  config.plan = true
  await expect(chat(current)).resolves.toContain('收到')
  expect(config.requests).toHaveLength(1)
})

it('rejects a valid signature with the wrong nonce without saving the grant', async () => {
  const { account, config, saved } = await fixture()
  config.brokenNonce = true
  await account.login()
  await vi.waitFor(() => expect(account.snapshot().error?.code).toBe('invalid_login'))
  expect(saved()).toBeNull()
  expect(account.catalog().models).toEqual([])
})

it('clears an expired session if AMS rejects its refresh grant', async () => {
  const { account, config, create, login, saved } = await fixture()
  await login()
  account.dispose()
  saved()!.expires = 0
  config.invalidGrant = true
  const restored = create()
  await restored.restore()
  expect(restored.snapshot().error?.code).toBe('session_expired')
  expect(saved()).toBeNull()
  expect(restored.catalog().models).toEqual([])
})

it('stops the loopback callback when a member continues locally', async () => {
  const { account, saved, open } = await fixture()
  open.mockImplementationOnce(async () => {})
  await account.login()
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce())
  const login = new URL(open.mock.calls[0]![0])
  account.useLocal()
  await expect(
    fetch(login.searchParams.get('redirect_uri')! + '?code=late&state=' + login.searchParams.get('state')),
  ).rejects.toThrow()
  expect(account.snapshot().phase).toBe('signed-out')
  expect(saved()).toBeNull()
})

it('reports an unregistered client before opening a browser and preserves the active account on a failed switch', async () => {
  const { account, config, open, login, saved } = await fixture()
  config.rejectClient = true
  await account.login()
  await vi.waitFor(() => expect(account.snapshot().error?.code).toBe('invalid_client'))
  expect(open).not.toHaveBeenCalled()
  config.rejectClient = false
  await login()
  const previous = saved()
  config.rejectClient = true
  account.switchAccount()
  await vi.waitFor(() => expect(account.snapshot().error?.code).toBe('invalid_client'))
  expect(open).toHaveBeenCalledOnce()
  expect(account.snapshot().user?.id).toBe('alice')
  expect(saved()).toEqual(previous)
})

it('validates a new server before saving and restores only its own service on restart', async () => {
  const first = await fixture()
  const second = await fixture()
  const next = second.api.server
  const initial = first.account.snapshot()
  expect(initial.brand.logoUrl).toBeUndefined()
  expect(await first.account.configure({ ...next, clientId: 'missing' })).toBe('invalid_client')
  expect(first.settings()).toBeNull()
  second.config.wrongProbeState = true
  expect(await first.account.configure(next)).toBe('untrusted_authorization')
  expect(first.settings()).toBeNull()
  second.config.wrongProbeState = false
  first.config.failStorage = true
  expect(await first.account.configure(next)).toBe('storage_unavailable')
  expect(first.account.snapshot()).toEqual(initial)
  first.config.failStorage = false
  expect(await first.account.configure(next)).toBeNull()
  expect(first.settings()).toEqual(next)
  expect(first.account.snapshot().baseUrl).toBe(next.baseUrl)
  expect(first.account.snapshot().ams?.connection).toEqual({ current: next, defaults: first.api.server })
  expect(first.open).not.toHaveBeenCalled()
  const restarted = first.create()
  await restarted.restore()
  expect(first.read).toHaveBeenLastCalledWith(second.api.service)
  expect(restarted.snapshot().baseUrl).toBe(next.baseUrl)
  expect(await restarted.configure(first.api.server)).toBeNull()
  expect(first.settings()).toBeNull()
})

it('rejects unsafe connection values, extra fields and reconfiguration during sign-in or a session', async () => {
  const { account, api, settings, login } = await fixture()
  for (const changes of [
    { baseUrl: 'https://example.test/path' }, { issuer: 'http://example.test' },
    { portal: 'https://user@example.test' }, { issuer: api.baseUrl + '?redirect=1' },
    { baseUrl: 'https://example.test' }, { portal: 'file:///tmp' }, { clientId: 'invalid client' }, { access: 'value' },
  ]) expect(await account.configure({ ...api.server, ...changes })).toBe('invalid_service')
  const pending = login()
  expect(await account.configure(api.server)).toBe('already_signed_in')
  await pending
  expect(await account.configure(api.server)).toBe('already_signed_in')
  expect(settings()).toBeNull()
})

it('keeps distribution in Main and refuses a request captured before sign-out', async () => {
  const { account, login, config } = await fixture()
  await login()
  const scope = account.market()!
  expect(scope.items).toEqual([{ kind: 'skill', source: 'private-skill', name: '演示', description: '', dependencies: [] }])
  const data = { resource: 'skill:private-skill' }
  await expect(account.distribution(scope, 'manifest', data)).resolves.toEqual({ revision: 8 })
  await account.logout(async () => true)
  expect(account.market()).toBeUndefined()
  await expect(account.distribution(scope, 'manifest', data)).rejects.toThrow()
  expect(config.distribution).toEqual([{ ...data, revision: 8 }])
})

it('renews the member credential mid-download without losing the selected version or exposing credentials', async () => {
  const { first, create, name } = await distributionFixture()
  const { account, login, config } = await fixture(first)
  await login()
  const market = create(account)
  const state = await market.dispatch('state') as LocalState
  const item = state.market![0]!
  expect(JSON.stringify(state)).not.toMatch(/access-proof|refresh-proof/)
  await market.dispatch('install', { id: item.id, version_id: item.current_version.id })
  expect(config.renewals).toBe(1)
  const selection = { resource: 'skill:' + name, revision: 8 }
  const preview = { ...selection, skill: name, stamp: first.part.edition.stamp }
  const download = { ...preview, digest: first.checksum }
  expect(config.distribution).toEqual([selection, preview, download, download])
  const [row] = await market.hostList()
  expect((await market.hostGet(row!.id, row!.versionId))?.content).toBe('first')
  await account.logout(async () => true)
  expect(await market.hostList()).toEqual([])
})

it.each(['call', 'disconnect'] as const)('routes MCP through the signed-in member and never replays %s after a 401', async (action) => {
  const { account, api, config, login, open } = await fixture()
  config.mcp = true
  await login()
  const { create } = await distributionFixture()
  const market = create(account)
  const [item] = await market.dispatch('applications') as { id: string; releaseKey: string }[]
  const id = item!.id
  open.mockResolvedValue(undefined)
  await market.dispatch('applicationAuthorize', { id, server: 'inventory', url: 'https://example.invalid' })
  expect(open).toHaveBeenLastCalledWith(api.registration.portal + '?tab=connections')
  await account.personalCenter()
  expect(open).toHaveBeenLastCalledWith(api.registration.portal)
  const view = await market.dispatch('applicationDetail', { id }) as { mcpReview: string }
  expect(JSON.stringify([account.market(), view])).not.toMatch(/private-field|access-proof|refresh-proof/)
  await market.dispatch('applicationInstall', { id, version_id: item!.releaseKey, review: view.mcpReview })
  const [row] = (await market.mcp.state('chat', [])).rows
  await market.mcp.state('chat', [{ ...row!, enabled: true }])
  const [snapshot] = market.mcp.snapshot(['chat'])
  const call = () => market.mcp.call(row!.id, 'chat', 'tools/call', { name: 'stock', arguments: { sku: 'A42' } },
    new AbortController().signal, snapshot!.binding)
  expect(await call()).toEqual({ content: [{ type: 'text', text: '32' }], isError: false })
  expect(config.distribution.at(-1)).toEqual({
    revision: 8, resource: 'mcp:inventory', server: 'inventory', auth_mode: 'personal_oauth',
    name: 'stock', arguments: { sku: 'A42' }, digest: 'sha256:' + '1'.repeat(64),
  })
  config.rejectWrite = true
  config.distribution.length = 0
  await expect(action === 'call' ? call() : market.dispatch('applicationDisconnect', { id, server: 'inventory' })).rejects.toThrow()
  expect(config.renewals).toBe(0)
  expect(config.distribution).toHaveLength(action === 'call' ? 1 : 2)
  expect(market.mcp.snapshot(['chat'])).toEqual([])
})
