/** Entry-scoped discovery. Only public tool descriptions cross into the renderer and Host. */
import { z } from 'zod'
import type { Inventory } from '@actvero/dsh-connectors/contracts'
import { digest } from '@actvero/dsh-skills/package'
import type { AmsAccount } from '../account/session.ts'
import type { MarketScope, McpMode } from '../ams/distribution.ts'
import { AccountError } from '../account/policy.ts'

const status = z.object({
  auth_mode: z.enum(['none', 'shared', 'employee', 'personal_oauth']),
  connected: z.boolean().nullish(), expired: z.boolean().nullish(),
  confirmation_required: z.boolean().nullish(), allowed_tools: z.array(z.string()).nullish(),
})
const tool = z.object({
  name: z.string().min(1).max(256), description: z.string().nullish(),
  inputSchema: z.record(z.string(), z.json()).refine(schema => schema.type === 'object'),
})
const catalog = z.object({
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  tools: z.array(tool).refine(rows => new Set(rows.map(row => row.name)).size === rows.length),
})
const result = z.object({
  content: z.array(z.record(z.string(), z.json())),
  structuredContent: z.record(z.string(), z.json()).nullish(),
  isError: z.boolean(),
})

type Api = Pick<AmsAccount, 'distribution'>
type Target = { source: string; name: string }
type Discovery = Target & {
  mode?: McpMode | undefined
  status: 'connected' | 'authorization_required' | 'reauthorization_required' | 'denied' | 'error'
  connected?: boolean | undefined
  catalog?: z.infer<typeof catalog>
}

async function inspect(api: Api, scope: MarketScope, resource: string, part: Target, signal?: AbortSignal): Promise<Discovery> {
  const target = { resource, server: part.source }
  let mode: McpMode | undefined
  let connected: boolean | undefined
  try {
    const state = status.parse(await api.distribution(scope, 'mcp/status', target, signal))
    mode = state.auth_mode
    connected = mode === 'personal_oauth' && state.connected === true
    if (state.confirmation_required || (mode === 'personal_oauth' && !connected))
      return { ...part, mode, status: 'authorization_required' }
    const allowed = state.allowed_tools && new Set(state.allowed_tools)
    if (allowed?.size === 0) return { ...part, mode, connected, status: 'denied' }
    const response = await api.distribution(scope, 'mcp/tools', { ...target, auth_mode: mode }, signal)
    const data = catalog.parse(response)
    const tools = allowed ? data.tools.filter(item => allowed.has(item.name)) : data.tools
    if (!tools.length) return { ...part, mode, connected, status: 'denied' }
    return { ...part, mode, connected, status: 'connected', catalog: { digest: data.digest, tools } }
  } catch (error) {
    signal?.throwIfAborted()
    const code = error instanceof AccountError ? error.code : ''
    if (code === 'account_changed') throw error
    if (code === 'mcp_connection_required' || code === 'employee_consent_required')
      return { ...part, mode, connected, status: 'reauthorization_required' }
    return { ...part, mode, connected, status: error instanceof AccountError && error.status === 403 ? 'denied' : 'error' }
  }
}

/** Collect a complete, reviewable tool set for one authorized entry.
 * @param api Main-owned member credential provider.
 * @param scope Current member and catalog.
 * @param resource Original standalone or application reference.
 * @param parts Verified server identifiers and public names.
 * @param signal Cancellation on retirement of the binding.
 * @returns Public summaries, approval fingerprint and private invocation routes.
 */
export async function discoverMcp(api: Api, scope: MarketScope, resource: string, parts: Target[], signal?: AbortSignal) {
  const entries = await Promise.all(parts.map(part => inspect(api, scope, resource, part, signal)))
  const servers = entries.map(row => ({
    id: row.source, name: row.name, mode: row.mode, status: row.status, canDisconnect: row.connected,
    tools: row.catalog?.tools.map(item => ({ name: item.name, description: item.description ?? '' })) ?? [],
  }))
  const routes = new Map<string, { server: string; name: string; auth_mode: McpMode; digest: string }>()
  const inventory: Inventory = { tools: [], prompts: [], resources: [], resourceTemplates: [], protocolVersion: '' }
  const pins = []
  for (const row of entries) {
    if (!row.catalog || !row.mode) return { servers }
    const { tools, digest: checksum } = row.catalog
    pins.push([row.source, row.mode, checksum, tools.map(item => item.name)])
    for (const item of tools) {
      const name = entries.length === 1 ? item.name : digest(row.source).slice(0, 12) + '_' + item.name
      if (routes.has(name)) throw new AccountError('invalid_response')
      routes.set(name, { server: row.source, name: item.name, auth_mode: row.mode, digest: checksum })
      const label = entries.length === 1 ? '' : row.name + ' · '
      inventory.tools.push({ name, description: label + (item.description || item.name), inputSchema: item.inputSchema })
    }
  }
  const approval = digest(JSON.stringify([resource, pins]))
  const review = digest(JSON.stringify([scope.owner, scope.epoch, scope.revision, approval]))
  return { servers, approval, review, inventory, routes }
}

/** Execute exactly one invocation with the original server name and digest.
 * @param api Main-owned member credential provider.
 * @param scope Original member and catalog.
 * @param resource Original entry.
 * @param discovered Complete tool inventory confirmed for this installation.
 * @param params Host request containing only the registered name and JSON arguments.
 * @param signal Session and invocation cancellation.
 * @returns Public MCP result without gateway transport metadata.
 */
export async function invokeMcp(api: Api, scope: MarketScope, resource: string,
  discovered: Awaited<ReturnType<typeof discoverMcp>>, params: unknown, signal: AbortSignal) {
  const parsed = z.strictObject({ name: z.string(), arguments: z.record(z.string(), z.json()) }).safeParse(params)
  const route = parsed.success && discovered.routes?.get(parsed.data.name)
  if (!parsed.success || !route) throw new AccountError('connector_tool_unavailable')
  const response = await api.distribution(scope, 'mcp/call', {
    resource, ...route, arguments: parsed.data.arguments,
  }, signal)
  const value = result.safeParse(response)
  if (!value.success) throw new AccountError('mcp_outcome_unknown')
  const { content, structuredContent, isError } = value.data
  return { content, isError, ...(structuredContent ? { structuredContent } : {}) }
}
