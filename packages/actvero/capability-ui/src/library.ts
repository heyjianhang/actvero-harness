/** File metadata used by the personal library. File contents stay with the original provider. */
export interface LibraryFile {
  path: string
  name: string
  time: number
  author: string | null
  uploaded: boolean
  description: string
}

/** Browsing categories independent of the underlying file formats. */
export type LibraryKind = 'documents' | 'sites' | 'images'

/**
 * Classify user-facing files. Ignore source, caches, executables and unsupported attachments.
 * @param name Leaf name of the delivery or upload.
 * @returns The single library section for this format, if supported.
 */
export function libraryKind(name: string): LibraryKind | undefined {
  if (/\.(?:html?|xhtml)$/i.test(name)) return 'sites'
  if (/\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico|heic|tiff?)$/i.test(name)) return 'images'
  if (/\.(?:pdf|docx?|xlsx?|pptx?|md|mdx|markdown|txt|csv|tsv|rtf|odt|ods|odp|pages|numbers|key|excalidraw)$/i.test(name)) return 'documents'
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap { actveroLibrary: LibraryFile[] }
}
