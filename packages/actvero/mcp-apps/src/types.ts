/** Persisted tool presentation and owner-only App transport. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'

/** A single rendered tool invocation in one conversation. */
export type AppId = Branded<'McpAppId'>

/** Maximum bytes in a snapshot or live response. */
export const MAX_BYTES = 5 * 1024 * 1024
/** Presentation metadata never carries resource bodies or input values. */
export const markerSchema = z.object({
  id: z.uuid().transform(id => id as AppId),
  server: z.string().min(1), tool: z.string().min(1), wire: z.string().min(1),
  uri: z.string().startsWith('ui://').max(2048),
  identity: z.string().regex(/^[a-f0-9]{64}$/),
  ref: z.object({
    name: z.literal('mcp-app.json'), bytes: z.number().int().positive().max(MAX_BYTES),
    attachmentId: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  }),
})
/** Public App identity and content-addressed file reference. */
export type Marker = z.infer<typeof markerSchema>
/** Parse only App presentations from open-ended tool metadata.
 * @param meta Tool result metadata.
 * @returns Recognized marker when present.
 */
export function markerOf(meta: unknown): Marker | undefined {
  if (!meta || typeof meta !== 'object' || !('mcpApp' in meta)) return
  return markerSchema.safeParse(meta.mcpApp).data
}

/** Only protocol-defined fields are sent to the document. */
export const resultSchema = z.object({
  content: z.array(z.unknown()), structuredContent: z.record(z.string(), z.unknown()).optional(),
  isError: z.boolean().optional(), _meta: z.record(z.string(), z.unknown()).optional(),
})
/** Immutable data used to initialize a view after the document handshake. */
export const snapshotSchema = z.object({
  html: z.string().min(1), input: z.record(z.string(), z.unknown()), result: resultSchema,
  csp: z.object({
    resourceDomains: z.array(z.string()).optional(),
    connectDomains: z.array(z.string()).optional(),
  }).optional(),
})
/** Document and initial tool notifications. */
export type Snapshot = z.infer<typeof snapshotSchema>

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Wrong owner, missing snapshot, expired connection or invalid request. */
    'mcp-app/unavailable': Record<string, never>
  }
}
