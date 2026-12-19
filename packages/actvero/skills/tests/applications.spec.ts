/** Main-owned app install and native provider lifecycle with an isolated device directory. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { Skills } from '../src/main.ts'
import { applications } from '../src/applications.ts'

async function device() {
  const root = await mkdtemp(join(tmpdir(), 'actvero-apps-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return (syncHost = async () => {}, key?: string) => new Skills({
    root, identity: () => key ? { key, baseUrl: 'https://example.invalid', available: true } : undefined, changed: () => {}, syncHost,
    issue: async () => { throw new Error('local applications never request platform credentials') },
  })
}

it('installs a localized application as a user-invocable skill and persists its exact release across restarts', async () => {
  const open = await device()
  const main = open()
  const rows = await applications(main.local, 'zh')
  expect(new Set(rows.map(app => app.id)).size).toBe(rows.length)
  expect(rows.every(app => app.examples.length === 3 && !app.installation)).toBe(true)
  expect(await main.dispatch('applications', { language: 'en' })).toContainEqual(expect.objectContaining({ name: 'Meeting notes' }))
  await main.dispatch('applicationInstall', { id: 'minutes', instructions: 'untrusted input' })
  const restored = open()
  const [app] = await applications(restored.local, 'zh')
  const [skill] = await restored.hostList()
  expect(app).toMatchObject({ name: '会议纪要', installation: { id: skill!.id, enabled: true, versionId: skill!.versionId } })
  expect(skill).toMatchObject({ name: 'actvero-app-minutes', invocation: { userInvocable: true, modelInvocable: false } })
  const definition = await restored.hostGet(skill!.id, skill!.versionId)
  const preview = await main.dispatch('applicationDetail', { id: 'minutes' }) as { skills: { content: string }[] }
  expect(preview.skills[0]!.content).toContain(definition!.content)
  expect(definition?.content).toContain('decisions')
  expect(definition?.content).not.toContain('untrusted input')
  await restored.dispatch('enable', { id: skill!.id, enabled: false })
  expect(await restored.hostList()).toEqual([])
  expect((await applications(restored.local, 'zh'))[0]?.installation?.enabled).toBe(false)
  await restored.dispatch('enable', { id: skill!.id, enabled: true })
  await restored.dispatch('uninstall', { id: skill!.id })
  expect((await applications(open().local, 'zh'))[0]?.installation).toBeUndefined()
  expect(await restored.hostGet(skill!.id, skill!.versionId)).toBeUndefined()
})

it('stores the optional MCP link per account and rejects stale versions or invalid service identifiers', async () => {
  const open = await device()
  const main = open(undefined, 'first')
  const current = async (owner: Skills) => {
    const apps = await owner.dispatch('applications') as Awaited<ReturnType<typeof applications>>
    return apps[0]!.installation!
  }
  await main.dispatch('applicationInstall', { id: 'minutes' })
  const { scope, versionId } = await current(main)
  const link = { id: 'minutes', scope, versionId, serviceId: 'local-9faf3fe6-5cc2-4a21-8e19-7c5936febf2f' }
  await expect(main.dispatch('applicationLink', { ...link, serviceId: 'invalid' })).rejects.toThrow('invalid_input')
  await expect(main.dispatch('applicationLink', { ...link, versionId: 'stale' })).rejects.toThrow('invalid_input')
  await main.dispatch('applicationLink', link)
  const restored = open(undefined, 'first')
  expect((await current(restored)).serviceId).toBe(link.serviceId)
  const other = open(undefined, 'second')
  expect((await current(other)).serviceId).toBeUndefined()
  await expect(other.dispatch('applicationLink', link)).rejects.toThrow('invalid_input')
  await restored.dispatch('applicationLink', { ...link, serviceId: '' })
  expect((await current(open(undefined, 'first'))).serviceId).toBeUndefined()
})

it('rejects unknown IDs, rolls back failed registration and leaves same-name user packages alone', async () => {
  const open = await device()
  const blocked = open(async () => { throw new Error('registration_failed') })
  await expect(blocked.dispatch('applicationInstall', { id: 'missing' })).rejects.toThrow('invalid_input')
  await expect(blocked.dispatch('applicationInstall', { id: 'minutes' })).rejects.toThrow('registration_failed')
  const main = open()
  expect(await main.hostList()).toEqual([])
  const bytes = new TextEncoder().encode('---\nname: actvero-app-minutes\ndescription: Local notes\n---\nMy notes')
  const item = await main.local.previewFiles(new Map([['SKILL.md', bytes]]), 'notes')
  await main.local.install(item.token)
  const [app] = await applications(main.local, 'en')
  expect(app?.conflict).toBe(true)
  expect(app?.installation).toBeUndefined()
  await expect(main.dispatch('applicationInstall', { id: 'minutes' })).rejects.toThrow('skill_name_conflict')
  expect((await main.hostList())[0]?.description).toBe('Local notes')
})
