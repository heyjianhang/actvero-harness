/** Desktop setup integrity, cancellation, release pinning and scoped invocation. */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, onTestFinished, vi } from 'vitest'
import { MemberCli } from '../src/actvero/installation/cli.ts'
import { cliPolicy } from '../src/actvero/installation/setup-policy.ts'
import { setupFixture } from './ams-setup-fixture.ts'

const unix = it.skipIf(process.platform === 'win32')
const fields = { token: 'private-fixture-value', team: 'QA', region: '华东' }

unix('installs a checked archive only on confirmation and reuses the verified tool without exporting form values', async () => {
  const f = await setupFixture()
  const { run, finish } = await f.begin()
  expect(await run(0, 'check')).toEqual({ status: 'missing' })
  await expect(run(0, 'install')).rejects.toThrow('application_setup_required')
  expect(f.download).not.toHaveBeenCalled()
  await expect(finish(fields, [f.source])).rejects.toThrow('application_cli_required')
  expect(await run(0, 'install', { confirmed: true, url: 'untrusted', executable: 'untrusted' }))
    .toEqual({ status: 'ready', version: '2.4.1' })
  expect(await run(0, 'check')).toEqual({ status: 'ready', version: '2.4.1' })
  expect(f.download).toHaveBeenCalledOnce()
  await expect(finish(fields)).rejects.toThrow('application_setup_required')
  expect(await run(2, 'verify')).toEqual({ status: 'ready' })
  await expect(finish({ region: 'other', team: 'QA' })).rejects.toThrow('application_form_invalid')
  await expect(finish({ team: '  ' })).rejects.toThrow('application_form_invalid')
  f.host.save.mockRejectedValueOnce(new Error('secure_storage_unavailable'))
  await expect(finish(fields)).rejects.toThrow('secure_storage_unavailable')
  expect((await f.app()).installation).toBeUndefined()
  await finish({ ...fields, ignored: 'unused' })
  expect(f.host.save).toHaveBeenLastCalledWith(expect.stringMatching(/setup\.enc$/), fields)
  const index = join(f.root, 'market', f.config.scope.owner, 'index.json')
  expect(await readFile(index, 'utf8')).not.toContain(fields.token)
  const restarted = f.create()
  const rows = await restarted.dispatch('applications') as { installation: { versionId: string } }[]
  const release = { id: f.id, versionId: rows[0]!.installation.versionId }
  const use = await restarted.dispatch('applicationUse', release) as { commands: { argv: string[] }[] }
  expect(use.commands).toHaveLength(1)
  const file = use.commands[0]!.argv[0]!
  expect(await readFile(file)).toEqual(f.binary)
  expect(JSON.stringify([use, rows, await f.detail(), await restarted.hostList()])).not.toContain(fields.token)
  await writeFile(file, 'replaced')
  await expect(restarted.dispatch('applicationUse', release)).rejects.toThrow('application_setup_required')
  expect(await restarted.hostList()).toEqual([])
  await restarted.dispatch('uninstall', { id: f.id })
  expect(await readdir(join(f.root, 'market', f.config.scope.owner))).not.toContain(release.versionId)
})

unix('rejects changed artifacts and releases without replacing a previously installed app', async () => {
  const f = await setupFixture()
  const { run, finish } = await f.begin(1)
  await run(0, 'help', { url: 'https://other.example.test' })
  expect(f.host.open).toHaveBeenCalledWith('https://docs.example.test/meetings')
  await run(1, 'install', { confirmed: true })
  await finish()
  const before = await f.app()
  const retry = await f.begin(1)
  f.download.mockResolvedValueOnce(new Response('corrupt'))
  expect(await retry.run(1, 'install', { confirmed: true })).toEqual({ status: 'checksum' })
  await expect(retry.finish()).rejects.toThrow('application_cli_required')
  expect(await retry.run(1, 'check')).toMatchObject({ status: 'ready' })
  f.tool.version = '9.1.1'
  await expect(retry.finish()).rejects.toThrow('skill_version_changed')
  await expect(retry.run(1, 'install', { confirmed: true })).rejects.toThrow('skill_version_changed')
  expect(await f.app()).toEqual(before)
  expect(await f.market.hostList()).toHaveLength(1)
})

it('cancels a pending download before executing it and permits a fresh check', async () => {
  const f = await setupFixture()
  const { run } = await f.begin()
  const requested = Promise.withResolvers<undefined>()
  f.download.mockImplementationOnce(signal => new Promise((_resolve, reject) => {
    requested.resolve(undefined)
    signal?.addEventListener('abort', () => reject(new Error('cancelled')))
  }))
  const pending = run(0, 'install', { confirmed: true })
  await requested.promise
  await run(0, 'stop')
  expect(await pending).toEqual({ status: 'cancelled' })
  expect(await run(0, 'check')).toEqual({ status: 'missing' })
  expect((await f.app()).installation).toBeUndefined()
})

it('allows optional tools to be skipped but cannot use another method to bypass a required tool', async () => {
  const f = await setupFixture()
  const app = f.item.application!
  app.setup![1]!.steps.pop()
  await expect(f.detail()).rejects.toThrow('invalid_response')
  app.optional_cli = [f.source]
  const wizard = await f.begin()
  await wizard.run(2, 'verify')
  await wizard.finish(fields, [f.source])
  expect(f.download).not.toHaveBeenCalled()
  expect((await f.app()).installation?.enabled).toBe(true)
})

it('rechecks the native account before publishing a connector-only application', async () => {
  const f = await setupFixture()
  f.item.dependencies = []
  f.parts.length = 0
  const app = f.item.application!
  app.entry_skill = null
  app.connector = 'feishu'
  app.setup = [{ title: '登录', steps: [
    { type: 'native', action: 'link-app', title: '关联应用', description: '' },
    { type: 'native', action: 'connect', title: '登录', description: '' },
  ] }]
  const wizard = await f.begin()
  f.host.connector.mockResolvedValueOnce({ account: 'test-account', connected: false, linked: true })
  expect(await wizard.run(0, 'connector')).toEqual({ status: 'ready', account: 'test-account' })
  expect(await wizard.run(1, 'connector')).toMatchObject({ status: 'disconnected' })
  await expect(wizard.finish()).rejects.toThrow('connector_unavailable')
  f.host.connector.mockResolvedValue({ account: 'test-account', connected: true, linked: true })
  await wizard.finish()
  expect(f.host.connector).toHaveBeenCalledWith('feishu')
  expect((await f.app()).installation?.enabled).toBe(true)
  app.connector = 'notion'
  app.setup = [{ title: 'OAuth', steps: [{ type: 'oauth', title: '授权', description: '' }] }]
  expect(await (await f.begin()).run(0, 'connector')).toMatchObject({ status: 'ready' })
  expect(f.host.connector).toHaveBeenCalledWith('notion')
})

it('refuses malformed package coordinates, arbitrary URLs and extraction paths', async () => {
  const f = await setupFixture()
  const artifact = f.policy.artifacts![0]!
  for (const url of ['file:///report', 'https://u:p@foo.com/app.zip', 'https://example.com/zip?key=a', 'http://example.com/a']) {
    expect(cliPolicy.safeParse({ ...f.policy, artifacts: [{ ...artifact, url }] }).success).toBe(false)
  }
  for (const executable of ['../bin', '/bin', 'file;id', '-x', 'bin\\a']) {
    expect(cliPolicy.safeParse({ ...f.policy, artifacts: [{ ...artifact, executable }] }).success).toBe(false)
  }
  for (const manager of ['npm', 'pip', 'brew']) {
    expect(cliPolicy.safeParse({ install: 'package', platforms: ['macos'], detect: 'presence',
      package: { manager, name: '--help', executable: 'helper' } }).success).toBe(false)
  }
})

unix('honors minimum, exact and recommended versions and never runs presence-only programs', async () => {
  const f = await setupFixture()
  const program = join(f.root, 'helper')
  const cli = new MemberCli(f.root, [f.root])
  const policy = cliPolicy.parse({ install: 'system', platforms: ['linux', 'macos'], detect: 'version' })
  const tool = { name: 'helper', source: 'helper', optional: false, policy, version: '1.2' }
  const check = () => cli.perform(tool, false, new AbortController().signal)
  await writeFile(program, '#!/bin/sh\necho "helper v1.3.0"\n', { mode: 0o700 })
  expect(await check()).toMatchObject({ status: 'ready' })
  policy.version_rule = 'exact'
  policy.upgrade = 'required'
  expect(await check()).toEqual({ status: 'wrongVersion', version: '1.3.0' })
  policy.upgrade = 'recommended'
  expect(await check()).toMatchObject({ status: 'recommended' })
  await writeFile(program, '#!/bin/sh\nexit 1\n')
  expect(await check()).toEqual({ status: 'unreadable' })
  tool.policy = cliPolicy.parse({ ...policy, detect: 'presence', version_rule: undefined, upgrade: undefined })
  expect(await check()).toMatchObject({ status: 'ready' })
})

unix('runs only the approved npm package in its own directory with no install scripts or inherited keys', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-test-manager-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  vi.stubEnv('TEST_PARENT_SECRET', 'forbidden')
  onTestFinished(() => { vi.unstubAllEnvs() })
  await writeFile(join(root, 'node'), '#!/bin/sh\necho "tool 1.2.3"\n', { mode: 0o700 })
  await writeFile(join(root, 'npm'), [
    '#!/bin/sh', 'set -eu', 'test -z "${TEST_PARENT_SECRET-}"',
    'test "$1" = install', 'test "$2" = --prefix', 'test "$3" -ef .', 'test "$6" = --ignore-scripts',
    'test "$9" = @fixtures/helper@1.2.3', '/bin/mkdir -p node_modules/@fixtures/helper',
    'echo \'{"bin":{"helper":"run.js"},"version":"1.2.3"}\' >node_modules/@fixtures/helper/package.json',
    'echo ok >node_modules/@fixtures/helper/run.js',
  ].join('\n'), { mode: 0o700 })
  const policy = cliPolicy.parse({ install: 'package', platforms: ['linux', 'macos'], detect: 'version',
    package: { manager: 'npm', name: '@fixtures/helper', executable: 'helper' } })
  const tool = { name: 'test', source: 'helper', policy, optional: false, version: '1.2.3' }
  expect(await new MemberCli(root, [root]).perform(tool, true, new AbortController().signal))
    .toMatchObject({ status: 'ready', pin: { version: '1.2.3', node: join(root, 'node') } })
})

unix('installs pinned wheels inside a private Python environment and rechecks the saved command', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-venv-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'python3'), [
    '#!/bin/sh', 'set -eu', 'test "$1 $2" = "-I -m"',
    'if [ "$3" = venv ]; then', '  test "$4" -ef .', '  /bin/mkdir bin', '  /bin/cp "$0" bin/python', '  exit 0', 'fi',
    'test "$3 $4 $5" = "pip --isolated install"', 'test "$8" = "--only-binary=:all:"', 'test "$9" = "helper==1.2.3"',
    'printf "#!/bin/sh\\necho helper 1.2.3\\n" > bin/helper', '/bin/chmod 700 bin/helper',
  ].join('\n'), { mode: 0o700 })
  const policy = cliPolicy.parse({ install: 'package', platforms: ['linux', 'macos'], detect: 'version',
    package: { manager: 'pip', name: 'helper', executable: 'helper' } })
  const tool = { name: 'test', source: 'helper', policy, optional: false, version: '1.2.3' }
  const cli = new MemberCli(root, [root])
  const { signal } = new AbortController()
  const installed = await cli.perform(tool, true, signal)
  expect(installed).toMatchObject({ status: 'ready', pin: { version: '1.2.3' } })
  expect(await cli.perform(tool, false, signal)).toEqual(installed)
})

unix('resolves a versioned Homebrew formula outside PATH after installation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'harness-brew-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'brew'), [
    '#!/bin/sh', 'set -eu', 'prefix="$(/usr/bin/dirname "$0")/formula"',
    'case "$1" in', 'list) exit 1 ;;', 'install) test "$2" = helper@3', '  /bin/mkdir -p "$prefix/bin"',
    '  printf "#!/bin/sh\\necho helper 3.0.0\\n" > "$prefix/bin/helper"', '  /bin/chmod 700 "$prefix/bin/helper" ;;',
    '--prefix) test "$2" = helper@3', '  echo "$prefix" ;;', '*) exit 1 ;;', 'esac',
  ].join('\n'), { mode: 0o700 })
  const policy = cliPolicy.parse({ install: 'package', platforms: ['linux', 'macos'], detect: 'version',
    package: { manager: 'brew', name: 'helper@3', executable: 'helper' } })
  const tool = { name: 'test', source: 'helper', policy, optional: false, version: '3.0.0' }
  const cli = new MemberCli(root, [root])
  const { signal } = new AbortController()
  expect(await cli.perform(tool, false, signal)).toEqual({ status: 'missing' })
  const installed = await cli.perform(tool, true, signal)
  expect(installed).toMatchObject({ status: 'ready', pin: { version: '3.0.0' } })
  expect(await cli.perform(tool, false, signal)).toEqual(installed)
})
