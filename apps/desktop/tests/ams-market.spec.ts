import { writeFile } from 'node:fs/promises'
import { expect, it, vi } from 'vitest'
import { digest } from '@actvero/dsh-skills/package'
import type { SkillDetail } from '@actvero/dsh-skills/contracts'
import { distributionFixture as fixture } from './ams-market-fixture.ts'

it('keeps an app on the administrator pin while a standalone skill changes at the same version label', async () => {
  const { market, installApp, installSkill, app, name, first, second, state, create, publish, release } = await fixture()
  await installApp()
  await installSkill()
  const entry = await app()
  expect(entry.skill).not.toBe(name)
  expect((await market.dispatch('applicationDetail', { id: entry.id }))).toMatchObject({ skills: [{ content: first.content }] })
  const changed = release('edited', '1.0')
  publish(first, changed)
  expect((await state()).items[0]?.status).toBe('update_available')
  expect((await app()).installation?.update).toBe(false)
  const detail = await market.dispatch('detail', { id: (await state()).market![0]!.id }) as SkillDetail
  expect(detail.skill_md).toBe(changed.content)
  await installSkill()
  const restarted = create()
  const rows = await restarted.hostList()
  expect(rows).toHaveLength(2)
  for (const row of rows) {
    const def = await restarted.hostGet(row.id, row.versionId)
    expect(def?.content).toBe(row.name === name ? 'edited' : 'first')
    expect(def?.invocation.modelInvocable).toBe(row.name === name)
  }
  publish(second, changed)
  expect((await app()).installation).toMatchObject({ update: true, version: '1.0' })
  await expect(market.dispatch('applicationInstall', { id: entry.id, version_id: entry.releaseKey })).rejects.toThrow('skill_version_changed')
  await installApp()
  expect((await app()).installation).toMatchObject({ update: false, version: '2.0' })
  const old = rows.find(row => row.name === entry.skill)!
  expect(await restarted.hostGet(old.id, old.versionId)).toBeUndefined()
})

it('preserves the installed release on corrupt or stale downloads and checks files at invocation', async () => {
  const { market, config, second, installApp, installSkill, publish, name } = await fixture()
  await installApp()
  const row = (await market.hostList())[0]!
  publish(second)
  config.stale = true
  await expect(installApp()).rejects.toThrow('skill_version_changed')
  config.stale = false
  config.corrupt = true
  await expect(installApp()).rejects.toThrow('package_checksum_mismatch')
  const current = await market.hostGet(row.id, row.versionId)
  expect(current?.content).toBe('first')
  config.corrupt = false
  await installSkill()
  await writeFile(current!.path, 'changed')
  await expect(market.hostGet(row.id, row.versionId)).rejects.toThrow('local_changes')
  using warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect((await market.hostList()).map(item => item.name)).toEqual([name])
  expect(warning).toHaveBeenCalledWith('AMS package unavailable', expect.objectContaining({ code: 'local_changes' }))
})

it('hides revoked grants and isolates cached installations across account switches during a download', async () => {
  const { market, config, app, installApp, installSkill, state } = await fixture()
  await installApp()
  const row = (await market.hostList())[0]!
  const alice = config.scope
  config.duringDownload = () => { config.scope = { ...alice, owner: digest('bob'), epoch: 2 } }
  await expect(installSkill()).rejects.toThrow('account_changed')
  expect(await market.hostList()).toEqual([])
  expect((await app()).installation).toBeUndefined()
  expect(await market.hostGet(row.id, row.versionId)).toBeUndefined()
  config.scope = { ...alice, epoch: 3, items: [] }
  expect(await market.hostList()).toEqual([])
  config.scope = { ...alice, epoch: 4 }
  expect((await state()).items).toEqual([])
  const id = (await app()).id
  await market.dispatch('enable', { id, enabled: false })
  expect(await market.hostList()).toEqual([])
  await market.dispatch('enable', { id, enabled: true })
  expect(await market.hostList()).toHaveLength(1)
  await market.dispatch('uninstall', { id })
  expect(await market.hostList()).toEqual([])
})

it('obtains a checksum for an unpinned app, waits for publication, and blocks required external setup', async () => {
  const { app, installApp, market, publish, first, distribution } = await fixture()
  const { release: _release, ...unpublished } = first.app
  publish({ ...first, app: unpublished })
  await installApp()
  expect(distribution.mock.calls.map(call => call[1])).toEqual(['manifest', 'skill/preview', 'skill'])
  publish({ ...first, app: unpublished })
  expect((await app()).installation?.update).toBe(false)
  publish()
  expect((await app()).installation?.update).toBe(true)
  publish({ ...first, app: { ...first.app, dependencies: [...first.app.dependencies, 'mcp:inventory'] } })
  await expect(installApp()).rejects.toThrow('application_setup_required')
  expect(await market.hostList()).toHaveLength(1)
})
