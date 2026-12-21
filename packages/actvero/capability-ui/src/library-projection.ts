/** Rebuild the personal catalog from committed deliveries and human attachment references. */
import type { Context } from '@deepseek-ai/cordis'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-tool-present/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { libraryKind, type LibraryFile } from './library.ts'

const name = z.string().min(1)
const attachment = z.object({
  attachmentId: z.string().regex(/^sha256:[0-9a-f]{64}$/).transform(id => id as AttachmentId),
  bytes: z.number().int().nonnegative(),
})
const image = attachment.extend({
  mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  width: z.number().int().positive(), height: z.number().int().positive(), name: name.optional(),
})
const origin = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('delivery'), path: name, description: z.string(), author: name.nullable() }),
  z.object({ kind: z.literal('file'), ref: attachment.extend({ name }) }),
  z.object({ kind: z.literal('image'), ref: image }),
])
const entry = z.object({ name, time: z.number(), origin })
type Entry = z.infer<typeof entry>
const stateSchema = z.object({
  inherited: z.number().int().nonnegative(), author: name.nullable(), entries: z.array(entry),
})
const viewSchema = z.array(z.object({
  path: name, name, time: z.number(), author: name.nullable(), uploaded: z.boolean(), description: z.string(),
}))
type State = z.infer<typeof stateSchema>
declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap { actveroLibrary: State }
}

function identity(item: Entry): string {
  const source = item.origin
  if (source.kind === 'delivery') return source.path
  return JSON.stringify([source.kind, source.ref.attachmentId, item.name])
}

function viewFile(ctx: Context, { name, time, origin }: Entry): LibraryFile | undefined {
  if (origin.kind === 'delivery') {
    return { name, time, path: origin.path, author: origin.author, description: origin.description, uploaded: false }
  }
  // Resolve provider paths at publication, never retain machine-specific upload locations in checkpoints.
  const attachments = ctx.get('attachments')
  if (!attachments) return
  const hostPath = origin.kind === 'image' ? attachments.imageHostPath(origin.ref) : attachments.fileHostPath(origin.ref)
  if (hostPath === undefined) return
  const path = ctx.get('fs')?.processPathFromHostPath(hostPath)
  if (path) return { name, time, path, author: null, uploaded: true, description: '' }
}

/**
 * Retain one row per distinct file per conversation. Only actual deliveries or uploads rebuild the file list.
 * @param ctx Host scope providing the current attachment and filesystem mappings.
 * @returns A replayable unit with a metadata-only catalog for session list readers.
 */
export function libraryProjection(ctx: Context) {
  return {
    key: 'actveroLibrary', stateVersion: 1, stateSchema,
    init: (_header, inherited) => ({ inherited, author: null, entries: [] }),
    apply(state, event) {
      if (event.type === 'actvero/expert' || event.type === 'actvero/workbench') {
        const author = event.data.selection?.name || null
        return author === state.author ? state : { ...state, author }
      }
      if (event.seq < state.inherited) return state
      const incoming: Entry[] = []
      const time = event.time
      if (event.type === 'deliverables/presented') {
        for (const file of event.data.files) {
          const name = file.path.split(/[\\/]/).pop()
          if (name && libraryKind(name)) incoming.push({ name, time, origin: {
            kind: 'delivery', path: file.path, author: state.author, description: file.description ?? '',
          } })
        }
      } else if (event.type === 'user/message' && event.data.source.kind === 'user') {
        for (const block of event.data.content) {
          if (block.type === 'file' && libraryKind(block.attachment.name)) {
            incoming.push({ name: block.attachment.name, time, origin: { kind: 'file', ref: block.attachment } })
          } else if (block.type === 'image') {
            const ref = block.attachment
            const name = ref.name && libraryKind(ref.name) === 'images' ? ref.name
              : ref.attachmentId.slice(7, 15) + '.' + ref.mediaType.slice(6)
            incoming.push({ name, time, origin: { kind: 'image', ref } })
          }
        }
      }
      if (!incoming.length) return state
      const entries = new Map(state.entries.map(item => [identity(item), item]))
      for (const item of incoming) entries.set(identity(item), item)
      return { ...state, entries: [...entries.values()] }
    },
    wire: {
      viewSchema,
      view: state => state.entries.map(item => viewFile(ctx, item)).filter(file => file !== undefined),
    },
  } satisfies ProjectionDefinition<'actveroLibrary', State>
}
