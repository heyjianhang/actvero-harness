/** Isolated member, shell fixture and in-memory settings. No package repository or real accounts. */
import { randomUUID } from 'node:crypto'
import { onTestFinished, vi } from 'vitest'
import { digest } from '@actvero/dsh-skills/package'
import { marketItem, type Component, type DistributionAction, type MarketScope, type Selection } from '../src/actvero/ams/distribution.ts'
import { cliPolicy } from '../src/actvero/installation/setup-policy.ts'
import { distributionFixture } from './ams-market-fixture.ts'

/** Supply an authorized app with a tool, alternate steps and an encrypted-storage test double.
 * @returns Test publisher and Main request helpers.
 */
export async function setupFixture() {
  const base = await distributionFixture()
  const { config, first } = base
  const source = 'meeting-helper-fixture'
  const binary = Buffer.from('#!/bin/sh\nprintf "meeting-helper 2.4.1\\n"\n')
  const bytes = base.skills.local.pack(new Map([['bin/helper', binary]]))
  const url = 'https://downloads.example.test/meeting-helper-2.4.1.zip'
  const fetch = globalThis.fetch
  const download = vi.fn(async (_signal?: AbortSignal | null) => new Response(Buffer.from(bytes)))
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((target, init) =>
    target === url ? download(init?.signal) : fetch(target, init))
  onTestFinished(() => { spy.mockRestore() })
  const platform = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux'
  const policy = cliPolicy.parse({
    platforms: [platform], detect: 'version', version_rule: 'minimum', upgrade: 'required', install: 'download',
    artifacts: [{ platform, arch: process.arch, url, sha256: digest(bytes), format: 'zip', executable: 'bin/helper' }],
  })
  const tool: Component = { kind: 'cli', name: '会议助手', source, version: '2.4.1', cli: policy }
  const install = { type: 'install', cli: source, title: '准备会议助手', description: '检测本机工具，或安装企业提供的版本。' }
  const verify = { type: 'verify', title: '检查应用配置' }
  const form = { type: 'form', title: '配置会议服务', fields: [
    { key: 'team', type: 'text', label: '团队名称' },
    { key: 'region', type: 'select', label: '服务区域', options: ['华东', '华南'] },
    { key: 'token', type: 'password', label: '访问令牌', required: false },
  ] }
  const app = marketItem.parse({
    ...first.app, dependencies: [...first.app.dependencies, 'cli:' + source],
    application: { ...first.app.application, setup: [
      { title: '团队服务', steps: [install, form, verify] },
      { title: '本地处理', steps: [{ type: 'guide', title: '准备会议文件', url: 'https://docs.example.test/meetings' }, install] },
    ] },
  })
  config.scope = { ...config.scope, items: [app] }
  const parts: Component[] = [tool, { ...first.part, kind: 'skill' }]
  const distribution = vi.fn(async (scope: MarketScope, action: DistributionAction, input: Selection) => {
    if (action === 'manifest') return { revision: scope.revision, entry: app, components: parts }
    return base.distribution(scope, action, input)
  })
  const account = { market: () => config.scope, refresh: async () => {}, personalCenter: async () => {}, distribution }
  const storage = new Map<string, unknown>()
  const host = {
    save: vi.fn(async (path: string, value: unknown) => { storage.set(path, value) }),
    read: async (path: string) => storage.get(path), open: vi.fn(async (_url: string) => {}),
    connector: vi.fn(async (_name: string) => ({ account: 'test-account', connected: false, linked: false })),
  }
  const create = () => base.create(account, host)
  const market = create()
  const { id, releaseKey } = await base.app()
  const detail = () => market.dispatch('applicationDetail', { id }) as Promise<{ setup: { fingerprint: string } }>
  const begin = async (method = 0) => {
    const { setup: { fingerprint } } = await detail()
    const receipt = { session: randomUUID(), fingerprint, method }
    return {
      receipt,
      run: (step: number, operation: string, extras: Record<string, unknown> = {}) =>
        market.dispatch('applicationSetup', { id, ...receipt, step, operation, ...extras }),
      finish: (values: Record<string, string> = {}, skipped: string[] = []) =>
        market.dispatch('applicationInstall', { id, version_id: releaseKey, setup: { ...receipt, values, skipped } }),
    }
  }
  return { ...base, create, market, tool, parts, policy, source, item: app, download, detail, begin, host, id, binary }
}
