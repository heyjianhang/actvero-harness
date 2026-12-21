/** Browser-only actions never accept executable URLs or server-provided filesystem paths. */
import { z } from 'zod'
import { MAX_BYTES } from '../types.ts'

const file = z.object({ type: z.literal('resource'), resource: z.object({
  uri: z.string(), text: z.string().optional(), blob: z.string().optional(), mimeType: z.string().optional(),
}) })
const download = z.object({ contents: z.array(file).min(1).max(8) })

/** @param params Download payload proposed by the App.
 * @returns Safe filenames and bounded in-memory files for owner review.
 */
export function downloads(params: unknown) {
  let bytes = 0
  return download.parse(params).contents.map(({ resource }) => {
    const name = resource.uri.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'download'
    const content = resource.text ?? Uint8Array.from(atob(resource.blob ?? ''), char => char.charCodeAt(0))
    const blob = new Blob([content], { type: 'application/octet-stream' })
    bytes += blob.size
    if (bytes > MAX_BYTES || resource.text === undefined && resource.blob === undefined) throw new DOMException('Invalid file', 'DataError')
    return { name, blob }
  })
}

/** @param files Owner-approved in-memory downloads. */
export function saveFiles(files: ReturnType<typeof downloads>) {
  for (const { blob, name } of files) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
}
