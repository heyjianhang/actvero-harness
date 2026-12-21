/** Personal library seat in the ACTVERO navigation rail. */
import type { Context } from '@deepseek-ai/cordis'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-api-workspace-files/remote'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import { flushSync } from 'react-dom'
import { FolderOpen } from 'kineticons'
import { Library, type LibraryActions } from './Library.tsx'
import { mark, readPreferences, type Section } from './catalog.ts'
import { zh, en } from './locales.ts'
import type { AccountSnapshot } from '@actvero/dsh-client-account/protocol'

const namespace = 'actvero.library'
const panel = 'actvero-library' as MainPanelId

function LibraryIcon() {
  return <FolderOpen size={19} strokeWidth={1.7} aria-hidden="true" />
}

/**
 * Register personal navigation, session previews and local marks without changing conversation content.
 * @param ctx Renderer scope for the capability hub.
 */
export function registerLibrary(ctx: Context): void {
  ctx.effect(() => ctx.locale.register(namespace, { zh, en }))
  const t = ctx.locale.bind(namespace)
  const section = createSnapshotStore<Section>('all')
  const preferences = createSnapshotStore(readPreferences(null))
  const warn = (error: unknown) => {
    ctx.logger.warn('Library preferences unavailable: %s', error)
    ctx.capabilityHub.notify(t('storageError'))
  }
  let storageKey = ''
  const restore = (account?: AccountSnapshot | null) => {
    const key = 'actvero.library.v1.' + JSON.stringify([account?.baseUrl, account?.user?.id,
      account?.organization?.tenantId, account?.organization?.memberId])
    if (key === storageKey) return
    storageKey = key
    try { preferences.set(readPreferences(localStorage.getItem(key))) }
    catch (error) { preferences.set(readPreferences(null)); warn(error) }
  }
  const bridge = window.actveroAccount
  if (!bridge) restore()
  else ctx.effect(() => {
    let active = true
    const unsubscribe = bridge.subscribe((account) => { active = false; restore(account) })
    void bridge.snapshot().then((account) => { if (active) restore(account) }).catch((error: unknown) => {
      if (active) warn(error)
    })
    return () => { active = false; unsubscribe() }
  })

  const update: LibraryActions['update'] = (item, action) => {
    try {
      if (!storageKey) throw new Error('Account pending')
      const next = mark(preferences.getSnapshot(), item.key, action)
      localStorage.setItem(storageKey, JSON.stringify(next))
      preferences.set(next)
    } catch (error) { warn(error) }
  }
  const open: LibraryActions['open'] = (item, action) => {
    const { sessionId, path } = item
    try {
      // The conversation seat adopts its sidebar and composer during the navigation commit.
      flushSync(() => { ctx.uiWorkspace.openSession(sessionId) })
      if (action === 'preview') {
        if (ctx.sidebarRight.mounted.getSnapshot() !== sessionId) throw new Error('Session not displayed')
        ctx.sidebarRight.openResource(fileAddressFor(sessionId, undefined, path))
      } else if (action === 'ask') {
        const mention = formatFileMention({ path, kind: 'file' }, false)
        const scope = ctx.sessions.scope(sessionId)
        if (!scope || !mention) throw new Error('File reference unavailable')
        const input = ctx.conversation.input.for(scope)
        if (!input.addReferences([{ source: 'reference', ref: mention, appearance: 'file', label: item.name, clipboardText: mention }])) {
          throw new Error('Composer not editable')
        }
        input.focus()
      }
      update(item, 'recent')
    } catch (error) {
      ctx.logger.warn('Library navigation failed: %s', error)
      ctx.capabilityHub.notify(t(action === 'ask' ? 'draftFailed' : 'unavailable'))
    }
  }
  const actions: LibraryActions = {
    open, update, select: (value) => { section.set(value) },
    refresh: id => ctx.sessions.refreshProjections(id),
    readSite: async (sessionId, path, signal) => {
      const result = await ctx.remote.workspaceFiles.read(sessionId, path, { limit: 120 }, signal)
      return result.ok ? result.value.text : undefined
    },
  }
  ctx.inject(['panelHistory'], child => child.effect(() => child.panelHistory.register<Section>([panel], {
    getSnapshot: () => section.getSnapshot(), subscribe: listener => section.subscribe(listener), same: Object.is,
    getTitle: current => t(current), open: (current) => { section.set(current); ctx.layout.selectPanel(panel) },
  })))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: panel, order: -5, label: () => t('library'),
  }, LibraryIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main', key: panel, locale: namespace,
    inject: () => ({ hooks: { catalog: ctx.sessions.list, section, preferences }, actions }),
  }, Library))
}
