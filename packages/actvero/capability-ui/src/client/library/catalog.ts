/** Presentation of files already visible to the local session catalog. */
import type { SessionListState } from '@deepseek-ai/dsh-api-session-controller/client'
import { selectSessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { resolveWorkspacePath, isAbsoluteWorkspacePath } from '@deepseek-ai/dsh-util-workspace-path'
import { libraryKind, type LibraryFile, type LibraryKind } from '../../library.ts'

export type Section = 'all' | LibraryKind | 'favorites' | 'trash'
export interface Item extends LibraryFile {
  key: string
  kind: LibraryKind
  sessionId: SessionId
  title: string
  conversation: string
}
export interface Preferences { favorites: string[]; trash: string[]; recent: string[] }

/**
 * Resolve relative paths like the delivery card. A replacement at the same location keeps its personal marks.
 * @param snapshot Session list and any newer live projections.
 * @returns Newest delivery of each path, including files in the local trash.
 */
export function catalog(snapshot: SessionListState): Item[] {
  const items = new Map<string, Item>()
  for (const sessionId of snapshot.ids) {
    const row = snapshot.byId[sessionId]
    if (!row) continue
    const files = snapshot.projectionsBySession[sessionId]?.values?.actveroLibrary ?? row.projectionValues?.actveroLibrary
    if (!files?.length) continue
    const directory = selectSessionDirectory(snapshot, sessionId)
    for (const file of files) {
      const kind = libraryKind(file.name)
      if (!kind) continue
      const path = resolveWorkspacePath(directory, file.path)
      const key = JSON.stringify([isAbsoluteWorkspacePath(path) ? '' : sessionId, path])
      const existing = items.get(key)
      if (existing && existing.time >= file.time) continue
      const title = file.name.replace(/\.[^.]+$/, '') || file.name
      items.set(key, { ...file, title, kind, key, sessionId, path, conversation: row.title ?? '' })
    }
  }
  return [...items.values()].sort((a, b) => b.time - a.time)
}

/**
 * Parse only presentation preferences. A malformed browser value cannot introduce file paths into the catalog.
 * @param raw Serialized preferences for this account and local application origin.
 * @returns The recognized personal marks.
 */
export function readPreferences(raw: string | null): Preferences {
  if (!raw) return { favorites: [], trash: [], recent: [] }
  const value: unknown = JSON.parse(raw)
  const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every(item => typeof item === 'string')
  if (typeof value === 'object' && value && 'favorites' in value && 'trash' in value && 'recent' in value
    && strings(value.favorites) && strings(value.trash) && strings(value.recent)) {
    return { favorites: value.favorites, trash: value.trash, recent: value.recent }
  }
  throw new Error('Invalid library preferences')
}

/**
 * Update an individual mark. Trash hides a file from recents without changing its source or its star.
 * @param current Last saved preferences.
 * @param key Catalog identity.
 * @param action User action to record.
 * @returns A new value ready to persist.
 */
export function mark(current: Preferences, key: string, action: 'recent' | 'favorites' | 'trash'): Preferences {
  const rows = current[action].filter(id => id !== key)
  if (action === 'recent') return { ...current, recent: [key, ...rows].slice(0, 4) }
  if (current[action].includes(key)) return { ...current, [action]: rows }
  if (action === 'favorites') return { ...current, favorites: [...rows, key] }
  return { ...current, trash: [...rows, key], recent: current.recent.filter(id => id !== key) }
}
