import { createHash, randomBytes } from 'node:crypto'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { z } from 'zod'
import type { AmsServer } from '@actvero/dsh-client-account/protocol'
import type { BuildProduct } from '../runtime/build-product.ts'
import { marketItem, readDistribution, type DistributionAction, type Selection } from './distribution.ts'
import { listenCallback } from '../account/callback.ts'
import { AccountError, platformUrl, trustedUrl } from '../account/policy.ts'

export type AmsRegistration = NonNullable<BuildProduct['ams']>
const address = z.string().trim().min(1).max(2048).regex(/^[^?#\\\s]+$/)
const server = z.strictObject({
  baseUrl: address,
  issuer: address,
  clientId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/),
  portal: address,
})
const identifier = z.string().min(1).max(1024)
const tokens = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().int().positive(),
  token_type: z.string().regex(/^bearer$/i),
  id_token: z.string().optional(),
})
const member = z.object({ user_id: identifier, device_id: identifier, display_name: z.string(), client_id: identifier })
const capabilities = z.object({
  max_input_tokens: z.number().int().positive().nullish(),
  max_output_tokens: z.number().int().positive().nullish(),
  reasoning_effort_levels: z.array(z.string()).optional(),
  structured_output: z.boolean().nullish(),
  vision: z.boolean().nullish(),
})
const model = z.object({
  kind: z.literal('model'),
  source: identifier,
  name: identifier,
  default: z.boolean(),
  description: z.string(),
  capabilities: capabilities.nullish(),
})
const catalog = z.object({
  user_id: identifier,
  revision: z.number().int(),
  admitted: z.boolean(),
  gateway_ready: z.boolean(),
  plan: z
    .object({
      name: identifier,
      max_budget: z.number().positive(),
      budget_duration: identifier,
      rpm_limit: z.number().int(),
      tpm_limit: z.number().int(),
    })
    .nullable(),
  resources: z.array(model),
  market: z.array(marketItem).optional(),
})
export const savedSession = z.object({
  service: z.string(),
  member,
  catalog,
  access: z.string().min(1),
  refresh: z.string().min(1),
  expires: z.number(),
})
export type AmsSession = z.infer<typeof savedSession>
const usage = z.object({
  spend: z.number().nonnegative(),
  max_budget: z.number().positive(),
  reset_at: z.string().nullable(),
  matched: z.boolean(),
})
const branding = z.object({
  schema_version: z.literal(1),
  revision: z.number().int(),
  appearance: z.object({
    platform_name: identifier,
    accent: z.string().regex(/^#[0-9a-f]{6}$/i),
    layout: z.enum(['center', 'split']),
    background: z.enum(['plain', 'flow', 'image']),
    speed: z.enum(['normal', 'slow', 'fast', 'still']),
    welcome: z.string(),
    eyebrow: z.string(),
    headline: z.string(),
    subtitle: z.string(),
  }),
  assets: z.record(z.string(), z.string()),
})
const challenge = () => randomBytes(32).toString('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest('base64url')

async function request(url: string, signal: AbortSignal, init: RequestInit = {}, stream = false) {
  const response = await fetch(url, {
    ...init,
    redirect: 'error',
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(stream ? 600_000 : 12_000)]),
  })
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const parsed = z
      .object({ code: z.string().optional(), error: z.union([z.string(), z.object({ code: z.string() })]).optional() })
      .safeParse(body)
    const error = parsed.data?.error
    const code = parsed.data?.code ?? (typeof error === 'string' ? error : error?.code)
    const allowed = [
      'invalid_grant',
      'invalid_client',
      'harness_access',
      'harness_plan',
      'harness_limit',
      'harness_tpm',
      'harness_rpm',
      'harness_model',
      'harness_usage',
      'harness_gateway',
      'harness_size',
      'harness_mcp_changed',
      'harness_tools_changed',
      'employee_consent_required',
      'mcp_connection_required',
    ]
    throw new AccountError(code && allowed.includes(code) ? code : 'http_' + response.status, response.status)
  }
  return response
}

function bearer(access: string) {
  return { Authorization: 'Bearer ' + access }
}

function credential(value: z.infer<typeof tokens>) {
  return { access: value.access_token, refresh: value.refresh_token, expires: Date.now() + value.expires_in * 1000 }
}

/** Only the signed-in device process can acquire or use an AMS credential. */
export class AmsClient {
  readonly baseUrl: string
  readonly service: string
  constructor(
    baseUrl: string,
    readonly registration: AmsRegistration,
  ) {
    this.baseUrl = platformUrl(baseUrl)
    this.service = digest(JSON.stringify([this.baseUrl, registration.issuer, registration.clientId]))
  }

  /** Parse server settings from IPC or encrypted storage.
   * @param raw Untrusted settings without credentials.
   * @returns A client scoped to the validated deployment.
   */
  static fromServer(raw: unknown): AmsClient {
    const parsed = server.safeParse(raw)
    if (!parsed.success) throw new AccountError('invalid_service')
    const { baseUrl, clientId, issuer, portal } = parsed.data
    const auth = trustedUrl(issuer)
    const account = trustedUrl(portal)
    if (platformUrl(baseUrl).startsWith('https:') && (auth.protocol !== 'https:' || account.protocol !== 'https:'))
      throw new AccountError('invalid_service')
    return new AmsClient(baseUrl, { clientId, issuer: auth.href.replace(/\/$/, ''), portal: account.href })
  }

  get server(): AmsServer {
    return { baseUrl: this.baseUrl, ...this.registration }
  }

  async brand(signal: AbortSignal) {
    const response = await request(this.baseUrl + '/api/v1/branding', signal)
    const { appearance, assets, revision } = branding.parse(await response.json())
    const image = async (slot: string) => {
      const path = assets[slot]
      if (!path || !/^\/api\/v1\/branding\/assets\/[a-z_]+\/[a-f0-9]{64}$/.test(path)) return
      const result = await request(this.baseUrl + path, signal)
      if (result.headers.get('content-type')?.split(';')[0] !== 'image/webp' || !result.body) return
      const chunks: Uint8Array[] = []
      let total = 0
      for await (const bytes of result.body) {
        total += bytes.byteLength
        if (total > 4 * 1024 * 1024) return
        chunks.push(bytes)
      }
      return 'data:image/webp;base64,' + Buffer.concat(chunks).toString('base64')
    }
    const [logoUrl, wordmarkUrl, sidebarLogoUrl, background, darkLogoUrl] = await Promise.all(
      ['logo', 'wordmark', 'sidebar_logo', 'background', 'logo_dark'].map(slot => image(slot).catch(() => undefined)),
    )
    const { platform_name: name, ...rest } = appearance
    return {
      revision,
      brand: {
        name,
        ...(logoUrl ? { logoUrl } : {}),
        ...(wordmarkUrl ? { wordmarkUrl } : {}),
        ...(sidebarLogoUrl ? { sidebarLogoUrl } : {}),
      },
      appearance: { ...rest, ...(background ? { image: background } : {}), ...(darkLogoUrl ? { darkLogoUrl } : {}) },
    }
  }

  private async discovery(signal: AbortSignal) {
    const origin = trustedUrl(this.registration.issuer)
    const prefix = origin.href.replace(/\/$/, '')
    const response = await request(prefix + '/.well-known/openid-configuration', signal)
    const doc = z
      .object({
        issuer: identifier,
        authorization_endpoint: identifier,
        token_endpoint: identifier,
        jwks_uri: identifier,
        authorization_response_iss_parameter_supported: z.boolean().optional(),
      })
      .parse(await response.json())
    if (![prefix, prefix + '/'].includes(doc.issuer)) throw new AccountError('untrusted_authorization')
    for (const endpoint of [doc.authorization_endpoint, doc.token_endpoint, doc.jwks_uri]) {
      const target = trustedUrl(endpoint)
      if (target.origin !== origin.origin || !target.href.startsWith(prefix + '/') || target.search)
        throw new AccountError('untrusted_authorization')
    }
    return doc
  }

  // A cookie-free OIDC request distinguishes a registration error from a required browser sign-in.
  private async checkRegistration(url: URL, signal: AbortSignal) {
    const probe = new URL(url)
    probe.searchParams.set('prompt', 'none')
    probe.searchParams.set('state', challenge())
    probe.searchParams.set('nonce', challenge())
    probe.searchParams.set('code_challenge', digest(challenge()))
    const response = await fetch(probe, {
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    })
    const location = response.headers.get('location')
    const target = location && [302, 303, 307, 308].includes(response.status) ? new URL(location, url) : null
    let error = target?.searchParams.get('error') ?? null
    if (!target && !response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const body: unknown = await response.json().catch(() => null)
      error = z.object({ error: z.string() }).safeParse(body).data?.error ?? null
    }
    if (!response.bodyUsed) await response.body?.cancel()
    if (error === 'invalid_client' || error === 'unauthorized_client') throw new AccountError('invalid_client')
    if (error === 'invalid_request' || error === 'invalid_scope') throw new AccountError('invalid_registration')
    if (!target || !error || !['login_required', 'interaction_required', 'consent_required', 'account_selection_required'].includes(error))
      throw new AccountError('identity_unavailable')
    if (target.searchParams.getAll('state').length !== 1 || target.searchParams.get('state') !== probe.searchParams.get('state'))
      throw new AccountError('untrusted_authorization')
    target.search = ''
    if (target.href !== probe.searchParams.get('redirect_uri')) throw new AccountError('invalid_registration')
  }

  private async exchange(url: string, fields: Record<string, string>, signal: AbortSignal) {
    const result = await request(url, signal, {
      method: 'POST',
      body: new URLSearchParams({ client_id: this.registration.clientId, ...fields }),
    })
    return tokens.parse(await result.json())
  }

  async renew(refresh: string, signal: AbortSignal) {
    const doc = await this.discovery(signal)
    return credential(
      await this.exchange(doc.token_endpoint, { grant_type: 'refresh_token', refresh_token: refresh }, signal),
    )
  }

  private async prepare(switching: boolean, signal: AbortSignal) {
    const doc = await this.discovery(signal)
    signal.throwIfAborted()
    const listener = await listenCallback(doc.authorization_response_iss_parameter_supported !== true)
    const verifier = challenge(),
      state = challenge(),
      nonce = challenge()
    const clientId = this.registration.clientId
    const url = new URL(doc.authorization_endpoint)
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: listener.redirect,
      scope: 'openid offline_access',
      audience: 'ams-sso',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: digest(verifier),
      ...(switching ? { prompt: 'login' } : {}),
    }).toString()
    try {
      await this.checkRegistration(url, signal)
      signal.throwIfAborted()
      return { doc, listener, verifier, state, nonce, clientId, url }
    } catch (error) {
      listener.close()
      throw error
    }
  }

  /** Check the issuer, loopback registration and AMS branding without starting a browser session.
   * @param signal Cancels pending server checks.
   * @returns The validated server's public branding.
   */
  async checkServer(signal: AbortSignal) {
    const { listener } = await this.prepare(false, signal)
    listener.close()
    return this.brand(signal)
  }

  async login(switching: boolean, signal: AbortSignal, open: (url: string) => Promise<void>, exchanging: () => void) {
    const { doc, listener, verifier, state, nonce, clientId, url } = await this.prepare(switching, signal)
    try {
      signal.throwIfAborted()
      const code = await new Promise<string>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new AccountError('login_cancelled')), { once: true })
        listener.arm(state, doc.issuer, (result) => {
          if (result.code) resolve(result.code)
          else reject(new AccountError('login_cancelled'))
        })
        void open(url.href).catch(reject)
      })
      signal.throwIfAborted()
      exchanging()
      const result = await this.exchange(
        doc.token_endpoint,
        {
          grant_type: 'authorization_code',
          redirect_uri: listener.redirect,
          code_verifier: verifier,
          code,
        },
        signal,
      )
      if (!result.id_token) throw new AccountError('invalid_login')
      const keys = await request(doc.jwks_uri, signal)
      const jwks = z.object({ keys: z.array(z.looseObject({ kty: z.string() })) }).parse(await keys.json())
      try {
        const { payload } = await jwtVerify(result.id_token, createLocalJWKSet(jwks), {
          algorithms: ['RS256'],
          issuer: doc.issuer,
          audience: clientId,
          requiredClaims: ['iss', 'sub', 'aud', 'exp', 'iat', 'nonce'],
          maxTokenAge: '5m',
          clockTolerance: 15,
        })
        if (
          !payload.sub ||
          (Array.isArray(payload.aud) && payload.aud.length !== 1) ||
          payload.nonce !== nonce ||
          (payload.azp !== undefined && payload.azp !== clientId)
        )
          throw new AccountError('invalid_login')
      } catch {
        throw new AccountError('invalid_login')
      }
      return credential(result)
    } finally {
      listener.close()
    }
  }

  async directory(access: string, signal: AbortSignal, previous?: AmsSession) {
    const headers = bearer(access)
    const me = member.parse(await (await request(this.baseUrl + '/sso/me', signal, { headers })).json())
    if (
      me.client_id !== this.registration.clientId ||
      (previous && (previous.member.user_id !== me.user_id || previous.member.device_id !== me.device_id))
    )
      throw new AccountError('invalid_credential')
    const response = await request(this.baseUrl + '/api/v1/harness/bootstrap', signal, { headers })
    const raw = catalog.extend({ resources: z.array(z.looseObject({ kind: z.string() })) }).parse(await response.json())
    if (!raw.admitted || me.user_id !== raw.user_id) throw new AccountError('harness_access')
    const resources = raw.resources.filter(row => row.kind === 'model').map(row => model.parse(row))
    resources.sort((a, b) => Number(b.default) - Number(a.default))
    const market = raw.resources.flatMap((row) => {
      if (row.kind !== 'app' && row.kind !== 'skill' && row.kind !== 'mcp') return []
      const parsed = marketItem.safeParse(row)
      return parsed.success ? [parsed.data] : []
    })
    return { member: me, catalog: { ...raw, resources, market } }
  }

  async distribution(access: string, signal: AbortSignal, revision: number, action: DistributionAction, input: Selection) {
    const response = await request(this.baseUrl + '/api/v1/harness/distribution/' + action, signal, {
      method: 'POST', headers: { ...bearer(access), 'Content-Type': 'application/json', 'X-AMS-Request': '1' },
      body: JSON.stringify({ ...input, revision }),
    }, action === 'mcp/call')
    return readDistribution(response, action)
  }

  async usage(access: string, signal: AbortSignal) {
    const response = await request(this.baseUrl + '/api/v1/harness/usage', signal, { headers: bearer(access) })
    return usage.parse(await response.json())
  }

  async logout(access: string, signal: AbortSignal) {
    await request(this.baseUrl + '/sso/logout', signal, {
      method: 'POST',
      headers: { ...bearer(access), 'X-AMS-Request': '1' },
    })
  }

  async chat(access: string, body: string, signal: AbortSignal, send: (text: string) => void) {
    const response = await request(
      this.baseUrl + '/api/v1/harness/chat/completions',
      signal,
      {
        method: 'POST',
        headers: {
          ...bearer(access),
          'X-AMS-Request': '1',
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body,
      },
      true,
    )
    if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream'))
      throw new AccountError('invalid_response')
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      signal.throwIfAborted()
      send(chunk)
    }
  }
}
