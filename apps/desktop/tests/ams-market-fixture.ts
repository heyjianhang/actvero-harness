import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, vi } from 'vitest'
import type { LocalState } from '@actvero/dsh-skills/contracts'
import { Skills } from '@actvero/dsh-skills/main'
import { digest, fail } from '@actvero/dsh-skills/package'
import type { AmsAccount } from '../src/actvero/account/session.ts'
import type { SetupHost } from '../src/actvero/installation/setup.ts'
import { AmsMarket } from '../src/actvero/ams/market.ts'
import type { MarketScope, MarketItem, DistributionAction, Selection } from '../src/actvero/ams/distribution.ts'

/** Create a temporary catalog with independent app and skill releases and real native persistence.
 * @returns Test-only publisher, member store and download controls.
 */
export async function distributionFixture() {
  const root = await mkdtemp(join(tmpdir(), 'harness-distribution-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const changed = vi.fn<() => void>()
  const check = vi.fn(async () => {})
  const skills = new Skills({
    root, identity: () => undefined, issue: async () => fail('unexpected_legacy_token'),
    syncHost: check, changed,
  })
  const name = 'meeting-minutes'
  function release(body: string, version: string) {
    const content = '---\nname: ' + name + '\ndescription: Summarize\n---\n' + body
    const bytes = skills.local.pack(new Map([['SKILL.md', Buffer.from(content)]]))
    const checksum = 'sha256:' + digest(bytes)
    const edition = { identity: digest(name), stamp: digest(body), version, category: '办公效率', author: '运营团队' }
    const part = { kind: 'skill', source: name, name: '会议摘要', version, edition, digest: checksum }
    const skill: MarketItem = {
      kind: 'skill', name: part.name, source: name, version, description: '提取会议中的决策、负责人和截止日期', edition, dependencies: [],
    }
    const app: MarketItem = {
      kind: 'app', name: '会议纪要', source: 'minutes', version, description: '整理会议记录，跟进决议和待办', dependencies: ['skill:' + name],
      icon: { key: 'MicLine', color: 'violet' },
      application: { category: '办公效率', details: '', examples: ['整理会议记录，按负责人列出待办事项。', '列出还需确认的决策和下一次会议的议题。'], entry_skill: name, guide: '' },
      release: {
        version, notes: version === '2.0' ? '新增按负责人整理待办的功能，未确定的截止日期会标为待确认。' : '',
        digest: 'sha256:' + digest('app' + body), published_at: '2026-12-23',
        pins: [{ source: name, version, stamp: edition.stamp, digest: checksum }],
      },
    }
    return { content, bytes, checksum, part, app, skill }
  }
  const first = release('first', '1.0')
  const second = release('second', '2.0')
  const config = {
    scope: { owner: digest('alice'), epoch: 1, revision: 1, items: [first.app, first.skill] } as MarketScope,
    app: first, skill: first, corrupt: false, stale: false, duringDownload: () => {},
  }
  const distribution = vi.fn(async (scope: MarketScope, action: DistributionAction, input: Selection) => {
    const isApp = input.resource === 'app:minutes'
    const data = isApp ? config.app : config.skill
    const item = isApp ? data.app : data.skill
    if (action === 'manifest') return {
      revision: scope.revision + Number(config.stale), entry: item,
      components: [isApp && item.release ? data.part : { ...data.part, digest: undefined }],
    }
    expect(input.skill).toBe(name)
    expect(input.stamp).toBe(data.part.edition.stamp)
    if (action === 'skill/preview') return { content: data.content, digest: data.checksum }
    expect(input.digest).toBe(data.checksum)
    config.duringDownload()
    return config.corrupt ? Buffer.from('partial') : data.bytes
  })
  const account = { market: () => config.scope, distribution, refresh: async () => {}, personalCenter: async () => {} }
  const create = (member: Pick<AmsAccount, 'market' | 'distribution' | 'refresh' | 'personalCenter'> = account, setupHost?: SetupHost) =>
    new AmsMarket({ root: join(root, 'market'), account: member, skills, changed, check, ...(setupHost ? { setupHost } : {}) })
  const market = create()
  type App = { id: string; releaseKey: string; skill: string; installation?: { enabled: boolean; version: string; update: boolean } }
  const app = async () => (await market.dispatch('applications') as App[])[0]!
  const state = () => market.dispatch('state') as Promise<LocalState>
  const installApp = async () => {
    const { id, releaseKey } = await app()
    return market.dispatch('applicationInstall', { id, version_id: releaseKey })
  }
  const installSkill = async () => {
    const skill = (await state()).market![0]!
    return market.dispatch('install', { id: skill.id, version_id: skill.current_version.id })
  }
  const publish = (app = first, skill = first) => {
    config.scope = { ...config.scope, revision: config.scope.revision + 1, items: [app.app, skill.skill] }
    config.app = app
    config.skill = skill
  }
  return {
    config, create, market, state, name, root, skills, app, first, second, publish, release,
    installApp, installSkill, distribution, changed,
  }
}
