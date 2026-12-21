/** Attach the MCP Apps presentation to both native and nested tool results. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { appNode } from './node.ts'
import remote from '@actvero/dsh-mcp-apps/remote'
import { AppResult } from './AppResult.tsx'
import { zh, en } from './locale.ts'

/** Runtime services for the standalone App node. */
export const inject = ['slots', 'locale', 'remote', 'uiConversation']

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap { mcpApps: keyof typeof zh }
}

/** @param ctx Client plugin scope.
 * @returns Cleanup for result slots and the owner Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  ctx.effect(() => ctx.locale.register('mcpApps', { zh, en }))
  const unmount = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.mcpApps'], (child) => {
    child.uiConversation.events.register(appNode)
    child.slots.inject('conversation.chat.node', () => child.slots.register({
      name: 'conversation.chat.node', key: 'mcp-app', locale: 'mcpApps',
      inject: sessionId => ({ sessionId, api: child.remote.mcpApps }),
    }, AppResult))
  })
  try { await ui } catch (error) { await ui.dispose(); await unmount(); throw error }
  return async () => { await ui.dispose(); await unmount() }
}
