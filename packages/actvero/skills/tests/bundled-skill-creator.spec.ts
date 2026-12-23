import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'
import { Skills } from '../src/main.ts'
import { BUNDLED_SKILL_CREATOR_ID, BUNDLED_SKILL_CREATOR_NAME } from '../src/bundled.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!()
})

test('bundles skill-creator enabled by default, persists toggle, blocks uninstall, and installs created folders', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bundled-skills-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const make = () => new Skills({
    root: join(dir, 'skills'),
    bundled: true,
    identity: () => undefined,
    issue: () => Promise.reject(new Error('offline')),
    changed: () => {},
    syncHost: async () => {},
  })

  const skills = make()
  const initial = await skills.state()
  const creator = initial.items.find(row => row.skill.id === BUNDLED_SKILL_CREATOR_ID)
  assert(creator)
  assert.equal(creator.skill.name, BUNDLED_SKILL_CREATOR_NAME)
  assert.equal(creator.enabled, true)

  const detail = await skills.detail(BUNDLED_SKILL_CREATOR_ID)
  assert(detail.skill_md.includes('install_local_skill'))

  const listed = await skills.hostList()
  assert(listed.some(row => row.name === BUNDLED_SKILL_CREATOR_NAME))
  const def = await skills.hostGet(BUNDLED_SKILL_CREATOR_ID, creator.version.id)
  assert(def && def.name === BUNDLED_SKILL_CREATOR_NAME && def.content.includes('install_local_skill'))

  await assert.rejects(() => skills.dispatch('uninstall', { id: BUNDLED_SKILL_CREATOR_ID }), /invalid_action/)

  await skills.dispatch('enable', { id: BUNDLED_SKILL_CREATOR_ID, enabled: false })
  assert.equal((await make().state()).items.find(r => r.skill.id === BUNDLED_SKILL_CREATOR_ID)?.enabled, false)
  assert.equal((await make().hostList()).some(r => r.name === BUNDLED_SKILL_CREATOR_NAME), false)

  // Install a newly created workspace skill folder directly via installLocalPath and update it with replace=true.
  const createdDir = join(dir, 'workspace-skills', 'daily-summary')
  await mkdir(createdDir, { recursive: true })
  await writeFile(join(createdDir, 'SKILL.md'), '---\nname: daily-summary\ndescription: Summarize daily work updates.\n---\n\n# Daily Summary\nVersion 1.\n')
  const first = await skills.installLocalPath(createdDir)
  assert.equal(first.name, 'daily-summary')
  assert.equal(first.updated, false)
  assert((await skills.state()).items.some(row => row.skill.name === 'daily-summary' && row.enabled))

  await writeFile(join(createdDir, 'SKILL.md'), '---\nname: daily-summary\ndescription: Summarize daily work updates.\n---\n\n# Daily Summary\nVersion 2.\n')
  const second = await skills.installLocalPath(createdDir, true)
  assert.equal(second.updated, true)
  const updatedDetail = await skills.detail(second.id)
  assert(updatedDetail.skill_md.includes('Version 2.'))
})
