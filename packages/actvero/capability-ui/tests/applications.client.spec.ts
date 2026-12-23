// @vitest-environment jsdom
/** App references validate the release and per-conversation access when sending. */
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@actvero/dsh-skills/contracts'
import type {} from '@actvero/dsh-connectors/contracts'
import { expect, it, onTestFinished } from 'vitest'
import { createDirectory, type CliSetup } from '../src/client/market/application-directory.ts'
import { applicationSource } from '../src/client/market/application-input.ts'

function setup(cli?: CliSetup, enterpriseMcp = false) {
  const ctx = new Context()
  const actions: string[] = []
  const installation = { configured: false, setupReady: true, id: 'local-1', enabled: true, versionId: 'first', scope: 'profile', serviceId: '' }
  const connection = { managed: enterpriseMcp, id: 'server', scope: 'account-1', name: 'Odoo', description: 'Orders', required: false }
  const selection = { enabled: ['server'], ready: ['server'], rows: [connection] }
  const subscription = new Set<() => void>()
  const subscribe = (fn: () => void) => { subscription.add(fn); return () => { subscription.delete(fn) } }
  const invalidate = () => { for (const fn of subscription) fn() }
  window.actveroSkills = { subscribe, request: async (action) => {
    actions.push(action)
    if (action === 'applicationUse') return { commands: [{ name: 'helper', argv: ['~/demo/meeting helper'] }] }
    return [{ id: 'minutes', name: 'Meeting notes', skill: enterpriseMcp ? '' : 'actvero-app-minutes', installation, cli, enterpriseMcp }]
  } }
  window.actveroConnectors = { subscribe, request: async (action) => {
    actions.push(action)
    return selection
  } }
  onTestFinished(async () => {
    delete window.actveroSkills
    delete window.actveroConnectors
    await ctx.fiber.dispose()
  })
  ctx.provide('locale', { bind: () => (key: string) => key, getSnapshot: () => ({ active: 'en' }) } as never)
  ctx.provide('sessions', {
    subagentAddress: () => undefined,
    using: async (_id: string, _options: object, operation: () => Promise<unknown>) => operation(),
  } as never)
  const skill = { name: 'actvero-app-minutes', modelInvocable: false }
  ctx.provide('remote', { skills: { list: async () => ({ ok: true, value: { skills: [skill] } }) } } as never)
  const directory = createDirectory(ctx, () => {})
  const source = applicationSource(ctx, directory)
  const session = { sessionId: SessionId('chat') }
  const signal = new AbortController().signal
  const candidates = (query: string) => source.candidates(session, { query, position: 'inline', signal, drilled: false })
  return { installation, selection, connection, actions, candidates, invalidate, skill,
    serialize: (ref: string) => source.codec!.serialize(ref, signal) }
}

it('resolves an @app to an explicit skill only while the same installation is enabled and available', async () => {
  const f = setup()
  const [app] = await f.candidates('meeting')
  expect(app!.name).toBe('Meeting notes')
  expect(await f.serialize(app!.value!)).toMatchInlineSnapshot('" /actvero-app-minutes "')
  f.skill.modelInvocable = true
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  f.skill.modelInvocable = false
  f.installation.enabled = false
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  f.installation.enabled = true
  f.installation.versionId = 'replacement'
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  await expect(f.serialize('broken')).rejects.toThrow('appInvalid')
})

it('adds the verified command only when the configured app is explicitly sent', async () => {
  const f = setup()
  f.installation.configured = true
  const [app] = await f.candidates('meeting')
  expect(f.actions).not.toContain('applicationUse')
  expect(await f.serialize(app!.value!)).toMatchInlineSnapshot('" /actvero-app-minutes (helper ["~/demo/meeting helper"]) "')
  f.installation.setupReady = false
  await expect(f.serialize(app!.value!)).rejects.toThrow('cliRequired')
  expect(f.actions.filter(action => action === 'applicationUse')).toHaveLength(1)
})

it('hides unavailable apps and rechecks dependencies before sending an existing reference', async () => {
  const cli: CliSetup = { name: 'FFmpeg', platform: 'darwin', status: 'ready' }
  const f = setup(cli)
  const [app] = await f.candidates('meeting')
  expect(await f.serialize(app!.value!)).toBe(' /actvero-app-minutes ')
  cli.status = 'missing'
  await expect(f.serialize(app!.value!)).rejects.toThrow('cliRequired')
  f.invalidate()
  expect(await f.candidates('meeting')).toEqual([])
})

it('shares suggestions across keystrokes and never selects a disconnected or cross-account server', async () => {
  const f = setup()
  const [app] = await f.candidates('od')
  expect(await f.candidates('Odoo')).toEqual([app])
  expect(f.actions).toEqual(['applications', 'state'])
  expect(await f.serialize(app!.value!)).toBe('@Odoo')
  f.connection.scope = 'account-2'
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  f.connection.scope = 'account-1'
  f.selection.ready = []
  f.invalidate()
  expect(await f.candidates('Odoo')).toEqual([])
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  f.selection.ready = ['server']
  f.selection.enabled = []
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  expect(f.actions).not.toContain('select')
})

it('uses a linked app only while the same account and conversation still provide its MCP server', async () => {
  const f = setup()
  f.installation.serviceId = f.connection.id
  const [app] = await f.candidates('meeting')
  expect(await f.serialize(app!.value!)).toMatchInlineSnapshot('" /actvero-app-minutes @Odoo "')
  f.installation.scope = 'another-profile'
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  f.installation.scope = 'profile'
  f.selection.enabled = []
  f.invalidate()
  expect(await f.candidates('meeting')).toEqual([])
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  f.installation.serviceId = ''
  await expect(f.serialize(app!.value!)).rejects.toThrow('appInvalid')
  expect(f.actions).not.toContain('select')
})

it('offers one MCP-only application and rechecks its managed connection before sending', async () => {
  const f = setup(undefined, true)
  f.installation.serviceId = f.connection.id
  f.connection.name = 'Meeting notes'
  const apps = await f.candidates('meeting')
  expect(apps).toHaveLength(1)
  const ref = apps[0]!.value!
  expect(await f.serialize(ref)).toBe('@Meeting notes')
  f.selection.ready = []
  await expect(f.serialize(ref)).rejects.toThrow('appInvalid')
  f.invalidate()
  expect(await f.candidates('meeting')).toEqual([])
})
