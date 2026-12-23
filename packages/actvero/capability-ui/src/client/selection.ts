/** Shared directory discovery and atomic skill insertion for capability surfaces. */
import { appendSpan } from './input-span.ts'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@actvero/dsh-capability-ui/remote'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'

/** One skill returned by the effective Session catalog. */
export interface NativeSkill {
  /** Stable invocation name. */
  name: string
  /** Package description from SKILL.md. */
  description: string
  /** Original entrypoint when this skill exposes a file preview. */
  path?: string
  /** Whether the model may select this skill without an explicit user gesture. */
  modelInvocable: boolean
}

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** Retains the Session until native skill discovery settles. */
    actveroSkillCatalog: unknown
    /** Retains the creation draft until its Skill reference and editable prompt are inserted. */
    actveroCreation: true
  }
}

/** Prepare an editable creation draft with one native Skill reference; no message is sent.
 * @param ctx Client services for authoring, Session retention, navigation and composer editing.
 * @param skill User-invoked creation Skill.
 * @param prompt Editable request appended after the Skill reference.
 * @param foreground Optional conversation whose blank ordinary draft may be reused.
 * @returns The opened creation conversation identity.
 */
export async function prepareCreation(
  ctx: Context,
  skill: { name: string; label?: string; display_name?: string },
  prompt: string,
  foreground?: SessionId,
): Promise<SessionId> {
  const workbench = ctx.get('remote.actveroWorkbench')
  const uiWorkspace = ctx.get('uiWorkspace')
  if (!workbench || !uiWorkspace) throw new Error('workbench_unavailable')
  const result = await workbench.startAuthoring(foreground ? { sessionId: foreground } : {})
  if (!result.ok) throw result.error
  const sessionId = result.value.sessionId
  await ctx.sessions.refresh()
  return ctx.sessions.using(sessionId, { source: 'actveroCreation' }, (reference) => {
    uiWorkspace.openSession(sessionId)
    const scope = reference.binding.ctx
    const input = ctx.conversation.input.for(scope)
    if (!input.state.getSnapshot().occurrences.some(item => item.source === 'skill' && item.ref === `/${skill.name}` && !item.invalid)) {
      insertSkill(ctx, sessionId, skill)
    }
    const { draft, draftRev, occurrences } = input.state.getSnapshot()
    const end = draft.length - occurrences.reduce((sum, item) => sum + item.length - 1, 0)
    const text = (/\s$/.test(draft) ? '' : ' ') + prompt
    if (!scope.bail(scope, 'slash/input-insert-text', { text, span: { start: end, end, draftRev } })) throw new Error('draft_busy')
    requestAnimationFrame(() => { input.focus() })
    return sessionId
  })
}

/** Open or reuse a standard conversation with one Skill chip and an editable prompt; no message is sent.
 * @param ctx Client services for workspace navigation, Session retention and composer editing.
 * @param skill Creation Skill to pin as a composer reference chip.
 * @param prompt Editable guidance text appended after the Skill chip.
 * @param foreground Optional currently open conversation whose workspace is preferred.
 */
export async function prepareSkillCreation(
  ctx: Context,
  skill: { name: string; label?: string; display_name?: string },
  prompt: string,
  foreground?: SessionId,
): Promise<void> {
  const uiWorkspace = ctx.get('uiWorkspace')
  if (uiWorkspace) {
    const items = uiWorkspace.workspacesView.getSnapshot().items
    const target = (foreground ? items.find(item => item.sessionIds.includes(foreground)) : undefined) ?? items[0]
    if (target) {
      await uiWorkspace.openWorkspace(target.workspaceId, (sessionId) => {
        const scope = ctx.sessions.scope(sessionId)
        if (!scope) throw new Error('session_unavailable')
        const input = ctx.conversation.input.for(scope)
        if (!input.state.getSnapshot().occurrences.some(item => item.source === 'skill' && item.ref === `/${skill.name}` && !item.invalid)) {
          insertSkill(ctx, sessionId, skill, prompt)
        } else {
          requestAnimationFrame(() => { input.focus() })
        }
      })
      return
    }
  }
  if (!foreground) throw new Error('workspace_required')
  insertSkill(ctx, foreground, skill, prompt)
}

/**
 * Read the effective catalog, including directory skills and exact expert pins.
 * @param ctx - capability plugin context with the Session and skill Remote services.
 * @param sessionId - retained conversation whose workspace and expert determine the catalog.
 * @param signal - optional cancellation for a replaced query or closed panel.
 * @returns native user-invocable skill summaries.
 */
export async function nativeSkills(ctx: Context, sessionId: SessionId, signal?: AbortSignal): Promise<readonly NativeSkill[]> {
  return ctx.sessions.using(sessionId, { source: 'actveroSkillCatalog', ...(signal ? { signal } : {}) }, async () => {
    const result = await ctx.remote.skills.list({ sessionId }, signal)
    signal?.throwIfAborted()
    if (!result.ok) throw new Error('skill_catalog_unavailable')
    return result.value.skills
  })
}

/**
 * Append one atomic badge without discarding draft text, then restore composer focus.
 * @param ctx - capability plugin context with the Session, composer and layout services.
 * @param sessionId - live conversation that owns the draft.
 * @param skill - catalog-verified invocation name.
 */
export function insertSkill(
  ctx: Context,
  sessionId: SessionId,
  skill: { name: string; label?: string; display_name?: string },
  prompt?: string,
): void {
  insertReference(ctx, sessionId, {
    source: 'skill', ref: `/${skill.name}`, label: skill.label || skill.display_name || skill.name, appearance: 'skill', clipboardText: `/${skill.name}`,
  }, prompt)
}

/** Append a reference and optional editable example at the current draft's logical end.
 * @param ctx Client services.
 * @param sessionId Conversation that owns the draft.
 * @param reference Registered reference and clipboard projection.
 * @param prompt Optional text to place after the reference, without sending.
 */
export function insertReference(ctx: Context, sessionId: SessionId, reference: ReferenceInsert, prompt?: string): void {
  const scope = ctx.sessions.scope(sessionId)
  if (!scope) throw new Error('session_unavailable')
  const input = ctx.conversation.input.for(scope)
  const draft = input.state.getSnapshot()
  if (draft.draft && !/\s$/.test(draft.draft)) {
    if (!scope.bail(scope, 'slash/input-insert-text', { text: ' ', span: appendSpan(draft) })) throw new Error('draft_busy')
  }
  const span = () => appendSpan(input.state.getSnapshot())
  if (!scope.bail(scope, 'slash/input-insert-reference', { span: span(), reference })) throw new Error('draft_busy')
  if (prompt) {
    const text = (/\s$/.test(input.state.getSnapshot().draft) ? '' : ' ') + prompt
    if (!scope.bail(scope, 'slash/input-insert-text', { text, span: span() })) throw new Error('draft_busy')
  }
  ctx.layout.selectPanel(null)
  requestAnimationFrame(() => { input.focus() })
}
