/** Public AMS distribution metadata. Execution policies and credentials stay out of the catalog. */
import { z } from 'zod'
import { cliPolicy, setupProperties } from '../installation/setup-policy.ts'
import { AccountError } from '../account/policy.ts'

const source = z.string().min(1).max(1024)
const sha = z.string().regex(/^[0-9a-f]{64}$/)
const checksum = z.string().regex(/^sha256:[0-9a-f]{64}$/)
const edition = z.object({
  version: source, identity: sha, stamp: sha, updated_at: z.string().nullish(),
  author: z.string().nullish(), category: z.string().nullish(),
})
const icon = z.object({
  key: z.string().nullish(), color: z.string().nullish(),
  image: z.string().max(88000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/).nullish(),
})
const publication = z.object({
  version: source, digest: checksum, notes: z.string(), published_at: z.string(),
  pins: z.array(z.object({ source, version: source, stamp: sha, digest: checksum })),
})
const application = z.object({
  category: z.string(), details: z.string(), examples: z.array(z.string()).max(3),
  entry_skill: source.nullish(), guide: z.string(), ...setupProperties,
})
/** Allowlisted subset of an authorized app, skill or MCP service. */
export const marketItem = z.object({
  kind: z.enum(['app', 'skill', 'mcp']), source, name: source, description: z.string(),
  version: z.string().nullish(), dependencies: z.array(source), icon: icon.nullish(),
  application: application.nullish(), release: publication.nullish(), edition: edition.nullish(),
})
export type MarketItem = z.infer<typeof marketItem>
export interface MarketScope {
  owner: string
  epoch: number
  revision: number
  items: MarketItem[]
}

const component = z.object({
  kind: z.enum(['skill', 'mcp', 'cli']), source, name: source, version: z.string().nullish(),
  edition: edition.nullish(), cli: cliPolicy.nullish(), digest: checksum.nullish(), icon: icon.nullish(),
})
export type Component = z.infer<typeof component>
export const manifest = z.object({ revision: z.number().int(), entry: marketItem, components: z.array(component) })
export const preview = z.object({ content: z.string(), digest: checksum })
export type DistributionAction = 'manifest' | 'skill/preview' | 'skill' |
  'mcp/status' | 'mcp/tools' | 'mcp/call' | 'mcp/disconnect'
export type McpMode = 'none' | 'shared' | 'employee' | 'personal_oauth'
export interface Selection {
  resource: string
  server?: string
  auth_mode?: McpMode
  name?: string
  arguments?: Record<string, unknown>
  skill?: string
  stamp?: string
  digest?: string
}

/** Bound the decoded response, including chunked downloads, before parsing or inflating it.
 * @param response Successful AMS response.
 * @param action Fixed member API operation.
 * @returns ZIP bytes or untrusted JSON for the corresponding response schema.
 */
export async function readDistribution(response: Response, action: DistributionAction): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw new AccountError('invalid_response')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 20 * 1024 * 1024) {
        await reader.cancel()
        throw new AccountError('unsafe_package')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = Buffer.concat(chunks, size)
  if (action === 'skill') return bytes
  return JSON.parse(bytes.toString('utf8'))
}
