/** Protocol discovery, byte limits and immutable App snapshots. */
import { createHash, randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-attachment'
import type { McpAppSource, McpAppTool } from '@deepseek-ai/dsh-mcp-client'
import type { ToolDefinition, ToolExecution } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { markerSchema, MAX_BYTES, resultSchema, snapshotSchema, type Marker } from './types.ts'

const meta = z.object({
  'ui/resourceUri': z.string().optional(),
  ui: z.object({
    resourceUri: z.string().optional(), visibility: z.array(z.enum(['model', 'app'])).optional(),
  }).optional(),
})
const resource = z.object({
  uri: z.string(), mimeType: z.string(), text: z.string().optional(), blob: z.string().optional(),
  _meta: z.object({ ui: z.object({ csp: snapshotSchema.shape.csp }).optional() }).optional(),
})

/** @param tool Discovered server definition.
 * @param audience Recipient requesting the tool.
 * @returns Whether the server exposed the tool to this audience.
 */
export function visibleTo(tool: McpAppTool, audience: 'model' | 'app'): boolean {
  if (tool._meta === undefined) return true
  const parsed = meta.safeParse(tool._meta)
  return parsed.success && (parsed.data.ui?.visibility?.includes(audience) ?? true)
}

/** @param tool Server definition with current or legacy resource metadata.
 * @returns A bounded UI resource URI or undefined for ordinary tools.
 */
export function uiUri(tool: McpAppTool): string | undefined {
  const fields = meta.safeParse(tool._meta).data
  const value = fields?.ui?.resourceUri ?? fields?.['ui/resourceUri']
  if (value && /^ui:\/\/[^\s]+$/u.test(value) && value.length <= 2048) return value
}

/** Definition kept within the owning Host process. */
export interface Binding {
  source: McpAppSource
  tool: McpAppTool
  definition: ToolDefinition
  uri: string
}

/** @param source Connection parameters held by the server owner.
 * @returns Opaque fingerprint used to reject rebound server labels.
 */
export function fingerprint(source: McpAppSource): string {
  return createHash('sha256').update(source.identity).digest('hex')
}

/** @param response Resource read from the original connection.
 * @param uri Exact resource declared by the tool.
 * @returns HTML plus only the supported CSP fields.
 */
export function documentOf(response: unknown, uri: string) {
  const contents = z.object({ contents: z.array(z.unknown()) }).safeParse(response).data?.contents
  for (const item of contents ?? []) {
    const entry = resource.safeParse(item).data
    if (!entry || entry.uri !== uri || !/^text\/html\s*;\s*profile\s*=\s*(?:"mcp-app"|mcp-app)\s*$/i.test(entry.mimeType)) continue
    if (entry.blob && entry.blob.length > Math.ceil(MAX_BYTES / 3) * 4) return
    const html = entry.text ?? (entry.blob ? new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(entry.blob, 'base64')) : '')
    if (html && Buffer.byteLength(html) <= MAX_BYTES) return { html, csp: entry._meta?.ui?.csp }
  }
}

/** @param ctx Attachment owner.
 * @param binding Original server generation.
 * @param exec Tool invocation.
 * @param raw Unprojected MCP response.
 * @returns Compact, durable pointer for the successful result.
 */
export async function captureSnapshot(ctx: Context, binding: Binding, exec: ToolExecution, raw: unknown): Promise<Marker | undefined> {
  const result = resultSchema.safeParse(raw).data
  if (!result || result.isError) return
  const { source, uri, definition, tool } = binding
  const document = documentOf(await source.read(uri, exec), uri)
  if (!document) return
  const snapshot = snapshotSchema.parse({ ...document, input: exec.arguments, result })
  const data = Buffer.from(JSON.stringify(snapshot))
  if (data.length > MAX_BYTES) return
  exec.signal.throwIfAborted()
  const ref = await ctx.attachments.saveFile({ name: 'mcp-app.json', data })
  return markerSchema.parse({ id: randomUUID(), server: source.server, wire: definition.name,
    tool: tool.name, uri, identity: fingerprint(source), ref })
}
