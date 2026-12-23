/** Explicit app selection in the composer. References grant no access during serialization. */
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { applicationGlyph, ApplicationsGlyph, ApplicationReferenceIcon } from './application-icons.tsx'
import type { CapabilityHub } from '../../contracts.ts'
import { applicationKey, applicationService, cliAvailable, type Application, type AppDirectory } from './application-directory.ts'
import { insertReference, nativeSkills } from '../selection.ts'

const source = 'actvero.application'

function revision(app: Application) {
  if (app.kind === 'service') return app.scope
  const row = app.installation
  return row?.serviceId ? JSON.stringify([row.versionId, row.scope, row.serviceId]) : row?.versionId
}

function mention(app: Application) {
  return '@' + app.name.replace(/[/\r\n]/g, ' ').trim()
}

function reference(app: Application, sessionId: SessionId): ReferenceInsert {
  const ref = JSON.stringify([sessionId, applicationKey(app), revision(app), app.name])
  return { source, ref, label: app.name, appearance: 'skill', clipboardText: '@' + app.name }
}

function decode(ref: string): [SessionId, string, string, string] | undefined {
  let data: unknown
  try { data = JSON.parse(ref) }
  catch (_error) { return undefined }
  if (Array.isArray(data) && data.length === 4 && data.every(value => typeof value === 'string')) {
    return [SessionId(data[0]), data[1], data[2], data[3]]
  }
}

/** Resolve each chip against the currently installed release or ready connection before sending.
 * @param ctx Client input and localized error services.
 * @param directory Main-backed sources of installed and enabled apps.
 * @returns Trigger source shared by menu picks and draft restoration.
 */
export function applicationSource(ctx: Context, directory: AppDirectory): InputTriggerSource {
  const t = ctx.locale.bind('actvero.hub')
  return {
    name: source, trigger: '@', order: -5, showGroupTitle: false,
    warm({ sessionId }) {
      if (ctx.sessions.subagentAddress(sessionId) !== undefined) return
      void directory.suggest(sessionId).catch(() => undefined)
    },
    async candidates({ sessionId }, { query, quoted, drilled, signal }) {
      if (quoted || drilled || ctx.sessions.subagentAddress(sessionId) !== undefined) return []
      const apps = await directory.suggest(sessionId)
      signal.throwIfAborted()
      const keyword = query.trim().toLocaleLowerCase()
      return apps.filter(app => app.name.toLocaleLowerCase().includes(keyword)).map(app => ({
        name: app.name, description: app.description, section: t('applications'),
        icon: applicationGlyph(app), value: reference(app, sessionId).ref,
      }))
    },
    onPick({ candidate, session }) {
      const ref = candidate.value
      if (!ref || decode(ref)?.[0] !== session.sessionId) return
      return { insert: { source, ref, label: candidate.name, appearance: 'skill', clipboardText: '@' + candidate.name } }
    },
    codec: {
      clipboardText: ref => '@' + (decode(ref)?.[3] ?? t('applications')),
      async serialize(ref, signal) {
        signal.throwIfAborted()
        const data = decode(ref)
        if (!data) throw new Error(t('appInvalid'))
        const [sessionId, key, expected] = data
        const rows = await (key.startsWith('package/') ? directory.packages() : directory.connected(sessionId))
        signal.throwIfAborted()
        const app = rows.find(item => applicationKey(item) === key)
        if (!app || revision(app) !== expected) throw new Error(t('appInvalid'))
        if (app.kind === 'service') return mention(app)
        if (!cliAvailable(app)) throw new Error(t('cliRequired'))
        if (app.installation?.enabled) {
          const { serviceId } = app.installation
          const linked = serviceId && (await directory.connected(sessionId)).find(row => row.id === serviceId)
          signal.throwIfAborted()
          if (serviceId && !linked) throw new Error(t('appInvalid'))
          const configured = app.installation.configured
          const context = configured ? await directory.useSetup(app).catch(() => { throw new Error(t('setupRequired')) }) : ''
          signal.throwIfAborted()
          const suffix = context ? ' (' + context + ')' : ''
          if (app.enterpriseMcp && !app.skill && linked) return mention(linked) + suffix
          if (!app.skill && configured) return mention(app) + suffix
          const catalog = await nativeSkills(ctx, sessionId, signal)
          if (catalog.some(skill => skill.name === app.skill && !skill.modelInvocable)) {
            return ' /' + app.skill + (linked ? ' ' + mention(linked) : '') + suffix + ' '
          }
        }
        throw new Error(t('appInvalid'))
      },
    },
  }
}

/** Register the @ menu and the Add menu. Only explicit user actions can enable a service.
 * @param ctx Client plugin scope.
 * @param directory Application metadata and connection authority.
 * @param notify Localized operation feedback.
 * @returns Draft actions for app details and connector management.
 */
export function registerApplicationInput(ctx: Context, directory: AppDirectory, notify: CapabilityHub['notify']) {
  const t = ctx.locale.bind('actvero.hub')
  const resolve = async (sessionId: SessionId, ref: string) => {
    const data = decode(ref)
    if (!data || data[0] !== sessionId) return
    return (await directory.suggest(sessionId)).find(app => applicationKey(app) === data[1] && revision(app) === data[2])
  }
  ctx.slots.inject('conversation.input.reference.icon', () => ctx.slots.register({
    name: 'conversation.input.reference.icon', key: source, inject: () => ({ resolve }),
  }, ApplicationReferenceIcon))
  ctx.effect(() => ctx.inputTriggers.registerSource(applicationSource(ctx, directory)))
  ctx.effect(() => ctx.commandUi.register({
    name: 'application', section: 'add', launcherOnly: true, label: () => t('applications'), description: () => t('appHelp'),
    icon: ApplicationsGlyph, available: () => directory.available,
    ui: {
      kind: 'popupSelect',
      searchLabels: () => ({ placeholder: t('searchApps'), empty: t('empty'), noResults: t('appEmpty') }),
      async options({ sessionId }, signal) {
        const apps = await directory.enabled(sessionId)
        signal.throwIfAborted()
        return apps.map(app => ({ id: applicationKey(app), label: app.name, detail: app.description, icon: applicationGlyph(app) }))
      },
      async onSelect(option, { sessionId }) {
        const app = (await directory.enabled(sessionId)).find(item => applicationKey(item) === option.id)
        if (!app) throw new Error(t('appInvalid'))
        insertReference(ctx, sessionId, reference(app, sessionId))
      },
    },
  }))
  const current = () => Object.values(ctx.sessions.list.getSnapshot().byId).find(item => item.retainedBy.mainView)
  const insertService = async (id: string, prompt?: string) => {
    const session = current()
    if (!session?.cwd || ctx.sessions.subagentAddress(session.id) !== undefined) throw new Error('workspace_required')
    const service = await directory.enableService(session.id, id)
    if (!service || current()?.id !== session.id) throw new Error('connector_not_enabled')
    insertReference(ctx, session.id, reference(service, session.id), prompt)
  }
  const prepare = async (app: Application, prompt?: string) => {
    const sessionId = current()?.id
    if (!sessionId || ctx.sessions.subagentAddress(sessionId) !== undefined || (applicationService(app) && !current()?.cwd)) {
      notify(t('appWorkspace'))
      return
    }
    try {
      if (app.kind === 'service') return await insertService(app.id, prompt)
      const serviceId = applicationService(app)
      if (serviceId && !await directory.enableService(sessionId, serviceId)) { notify(t('appNotReady')); return }
      if (sessionId !== current()?.id) return
      insertReference(ctx, sessionId, reference(app, sessionId), prompt)
    } catch (_error) { notify(t(applicationService(app) ? 'appNotReady' : 'appDraft')) }
  }
  return { prepare, insertService }
}
