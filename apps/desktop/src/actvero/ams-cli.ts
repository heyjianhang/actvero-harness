/** Member-scoped CLI discovery, explicit version probes and assisted installations. */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import semver from 'semver'
import { z } from 'zod'
import { digest } from '@actvero/dsh-skills/package'
import type { CliTarget } from './ams-setup-policy.ts'

const windows = process.platform === 'win32'
const platform = windows ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
const maxFile = 256 * 1024 * 1024
const pathEntries = [...(process.env.PATH ?? '').split(delimiter),
  ...(windows ? [] : ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])]
const executable = (name: string) => windows && !/\.exe$/i.test(name) ? name + '.exe' : name
const toolName = (tool: CliTarget) => tool.policy.package?.executable ?? tool.source
const artifact = (tool: CliTarget) => tool.policy.artifacts?.find(file => file.platform === platform && file.arch === process.arch)
type Failure = 'unsupported' | 'missing' | 'wrongVersion' | 'managerMissing' | 'failed' | 'checksum' |
  'cancelled' | 'unreadable' | 'downloadFailed' | 'extractFailed'
class CliFailure extends Error {
  constructor(readonly status: Failure) { super(status) }
}

/** File identities are never accepted from the renderer. */
export const checkedTool = z.object({
  source: z.string(), optional: z.boolean(), file: z.string().refine(isAbsolute), stamp: z.string(),
  node: z.string().refine(isAbsolute).optional(), version: z.string().optional(),
})
type Pin = z.infer<typeof checkedTool>
type Probe = { status: 'ready' | 'recommended'; pin: Pin } | { status: Failure; version?: string }

async function stamp(file: string, node?: string) {
  const files = node ? [file, node] : [file]
  const marks = []
  for (const path of files) {
    const info = await stat(path)
    if (!info.isFile()) throw new CliFailure('missing')
    await access(path, node && path === file ? constants.R_OK : constants.X_OK)
    marks.push([path, info.dev, info.ino, info.size, info.ctimeMs])
  }
  return digest(JSON.stringify(marks))
}

/** Recheck file identities without executing anything while browsing or starting a conversation.
 * @param pin Previously checked executable.
 * @returns Whether the same executable is still usable.
 */
export async function unchanged(pin: Pin) {
  try { return await stamp(pin.file, pin.node) === pin.stamp }
  catch { return false }
}

/** Limit display data to the installation the user can authorize on this device.
 * @param tool Manifest dependency.
 * @returns Public detection and consent information.
 */
export function cliSummary(tool: CliTarget) {
  const { policy, source, name, optional, version } = tool
  const file = artifact(tool)
  const supported = policy.platforms.includes(platform) && !(windows && policy.package?.manager === 'brew')
  const installable = supported && (!!file || !!policy.package)
  return {
    source, name, optional, version, platform, arch: process.arch, supported, installable,
    executable: toolName(tool), detect: policy.detect, rule: policy.version_rule ?? 'minimum',
    upgrade: policy.upgrade ?? 'required', install: policy.install, guide: policy.guide,
    help: policy.url ? new URL(policy.url).host : undefined, manager: policy.package?.manager,
    packageName: policy.package?.name, host: file && new URL(file.url).host, checksum: file?.sha256,
  }
}

async function download(url: string, checksum: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error' })
    .catch(() => { throw new CliFailure('downloadFailed') })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxFile) {
    await response.body?.cancel()
    throw new CliFailure('downloadFailed')
  }
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    if (length > maxFile) throw new CliFailure('downloadFailed')
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks, length)
  if (!length || digest(bytes) !== checksum.toLowerCase()) throw new CliFailure('checksum')
  return bytes
}

/** No shell, terminal input, inherited API credentials or unbounded subprocess output. */
function run(file: string, args: string[], cwd: string, paths: string[], signal: AbortSignal, limit = 1024 * 1024) {
  signal.throwIfAborted()
  const env: NodeJS.ProcessEnv = { PATH: paths.join(delimiter), LANG: 'C', HOMEBREW_NO_AUTO_UPDATE: '1' }
  for (const key of ['HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LOCALAPPDATA', 'APPDATA'])
    if (process.env[key]) env[key] = process.env[key]
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, shell: false, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let bytes = 0
    let stopped = false
    const stop = () => {
      if (stopped || !child.pid) return
      stopped = true
      if (!windows) {
        try { process.kill(-child.pid, 'SIGKILL') }
        catch { child.kill('SIGKILL') }
      } else child.kill()
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stderr.resume()
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > limit) stop()
      else chunks.push(chunk)
    })
    child.once('error', () => reject(new CliFailure('failed')))
    child.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (stopped || code !== 0 || signal.aborted) reject(new CliFailure('failed'))
      else resolve(Buffer.concat(chunks, bytes))
    })
  })
}

function comparison(version: string, expected: string) {
  const actual = semver.parse(version, { loose: true }) ?? semver.coerce(version)
  const target = semver.parse(expected, { loose: true }) ?? semver.coerce(expected)
  return actual && target ? actual.compare(target) : undefined
}

/** Only approved manifests supply program names, package coordinates and artifact URLs. */
export class MemberCli {
  private readonly paths: string[]
  constructor(private readonly root: string, paths = pathEntries) {
    this.paths = [...new Set(paths.filter(path => isAbsolute(path) && resolve(path) !== process.cwd()))]
  }

  private async find(name: string) {
    for (const path of this.paths) {
      const file = join(path, executable(name))
      try { await stamp(file); return file }
      catch { continue }
    }
  }

  private async inspect(tool: CliTarget, file: string, node: string | undefined, signal: AbortSignal): Promise<Probe> {
    const pin: Pin = { file, node, source: tool.source, optional: tool.optional, stamp: await stamp(file, node) }
    if (tool.policy.detect === 'presence') return { status: 'ready', pin }
    const flag = /^ff(mpeg|probe)(\.exe)?$/i.test(toolName(tool)) ? '-version' : '--version'
    const version = await run(node ?? file, node ? [file, flag] : [flag], tmpdir(), this.paths,
      AbortSignal.any([signal, AbortSignal.timeout(8000)]), 65536)
      .then(bytes => bytes.toString().split(/\r?\n/)[0]?.match(/\b[vn]?(\d+(?:\.\d+){0,3}(?:-[\da-z.-]+)?)\b/i)?.[1])
      .catch(() => undefined)
    signal.throwIfAborted()
    if (!version || !(await unchanged(pin))) return { status: 'unreadable' }
    const order = comparison(version, tool.version)
    if (order === undefined) return { status: 'unreadable' }
    pin.version = version
    if (order === 0 || (tool.policy.version_rule !== 'exact' && order > 0)) return { status: 'ready', pin }
    return tool.policy.upgrade === 'recommended' ? { status: 'recommended', pin } : { status: 'wrongVersion', version }
  }

  private async unpack(tool: CliTarget, dir: string, signal: AbortSignal) {
    const file = artifact(tool)
    if (!file) throw new CliFailure('unsupported')
    let bytes: Buffer = await download(file.url, file.sha256, signal)
    signal.throwIfAborted()
    if (file.format !== 'binary' && file.executable) {
      const archive = join(dir, '.archive')
      await writeFile(archive, bytes, { mode: 0o600, flag: 'wx', signal })
      // Only stdout becomes a new regular file. No archive paths, symlinks or modes reach disk.
      const zip = file.format === 'zip' && platform === 'linux'
      const reader = windows ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') :
        zip ? '/usr/bin/unzip' : '/usr/bin/tar'
      const args = zip ? ['-p', archive, file.executable] : ['-xOf', archive, '--', file.executable]
      bytes = await run(reader, args, dir, windows ? [dirname(reader)] : ['/usr/bin', '/bin'], signal, maxFile)
        .catch(() => { throw new CliFailure('extractFailed') })
      await rm(archive)
      if (!bytes.length) throw new CliFailure('extractFailed')
    }
    const target = join(dir, executable(tool.source))
    await writeFile(target, bytes, { mode: 0o700, flag: 'wx', signal })
    return { file: target }
  }

  private async package(tool: CliTarget, dir: string, signal: AbortSignal): Promise<{ file: string; node?: string }> {
    const pkg = tool.policy.package
    if (!pkg) throw new CliFailure('unsupported')
    const required = async (name: string) => {
      const file = await this.find(name)
      if (!file) throw new CliFailure('managerMissing')
      return file
    }
    const execute = (file: string, args: string[]) => run(file, args, dir, this.paths, signal)
    if (pkg.manager === 'brew') {
      const brew = await required('brew')
      const installed = await execute(brew, ['list', '--versions', pkg.name]).then(out => !!out.length, () => false)
      await execute(brew, [installed ? 'upgrade' : 'install', pkg.name])
      const prefix = (await execute(brew, ['--prefix', pkg.name])).toString().trim()
      if (!isAbsolute(prefix)) throw new CliFailure('failed')
      return { file: join(prefix, 'bin', pkg.executable) }
    }
    if (pkg.manager === 'pip') {
      const python = await required(windows ? 'python' : 'python3')
      await execute(python, ['-I', '-m', 'venv', dir])
      const bin = join(dir, windows ? 'Scripts' : 'bin')
      await execute(join(bin, executable('python')), ['-I', '-m', 'pip', '--isolated', 'install',
        '--no-input', '--disable-pip-version-check', '--only-binary=:all:', pkg.name + '==' + tool.version])
      return { file: join(bin, executable(pkg.executable)) }
    }
    if (!semver.valid(tool.version)) throw new CliFailure('wrongVersion')
    const node = await required('node')
    const npm = windows ? node : await required('npm')
    const prefix = windows ? [join(dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js')] : []
    await execute(npm, [...prefix, 'install', '--prefix', dir, '--no-fund', '--no-audit', '--ignore-scripts',
      '--no-update-notifier', '--', pkg.name + '@' + tool.version])
    const base = join(dir, 'node_modules', pkg.name)
    const meta = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]), version: z.string() })
      .parse(JSON.parse(await readFile(join(base, 'package.json'), 'utf8')))
    const relative = typeof meta.bin === 'string' ? (pkg.name.split('/').at(-1) === pkg.executable ? meta.bin : undefined) :
      Object.hasOwn(meta.bin, pkg.executable) ? meta.bin[pkg.executable] : undefined
    if (!relative || !resolve(base, relative).startsWith(base + sep) || semver.valid(meta.version) !== semver.valid(tool.version))
      throw new CliFailure('wrongVersion')
    return { file: resolve(base, relative), node }
  }

  private directory(tool: CliTarget) {
    return join(this.root, digest(JSON.stringify([tool.source, tool.version, tool.policy, platform, process.arch])))
  }

  private async check(tool: CliTarget, signal: AbortSignal): Promise<Probe> {
    const root = this.directory(tool)
    const cached = await readFile(join(root, 'current.json'), 'utf8')
      .then(data => checkedTool.parse(JSON.parse(data))).catch(() => undefined)
    if (cached && cached.file.startsWith(root + sep) && await unchanged(cached))
      return this.inspect(tool, cached.file, cached.node, signal)
    if (tool.policy.package?.manager === 'brew') {
      const brew = await this.find('brew')
      if (brew) {
        const prefix = await run(brew, ['--prefix', tool.policy.package.name], tmpdir(), this.paths, signal)
          .then(data => data.toString().trim(), () => '')
        if (isAbsolute(prefix)) {
          const program = join(prefix, 'bin', tool.policy.package.executable)
          if (await stamp(program).catch(() => undefined)) return this.inspect(tool, program, undefined, signal)
        }
      }
    }
    const file = await this.find(toolName(tool))
    return file ? this.inspect(tool, file, undefined, signal) : { status: 'missing' }
  }

  private async install(tool: CliTarget, signal: AbortSignal): Promise<Probe> {
    const root = this.directory(tool)
    const id = randomUUID()
    const dir = join(root, id)
    const pending = join(root, id + '.json')
    let keep = false
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      const target: { file: string; node?: string } = tool.policy.install === 'download' ? await this.unpack(tool, dir, signal) : await this.package(tool, dir, signal)
      const result = await this.inspect(tool, target.file, target.node, signal)
      signal.throwIfAborted()
      if ('pin' in result && target.file.startsWith(dir + sep)) {
        await writeFile(pending, JSON.stringify(result.pin), { flag: 'wx', mode: 0o600, signal })
        signal.throwIfAborted()
        await rename(pending, join(root, 'current.json'))
        keep = true
      }
      return result
    } finally {
      if (!keep) await Promise.all([rm(dir, { recursive: true, force: true }), rm(pending, { force: true })])
    }
  }

  /** Run a bounded, explicitly requested operation and reduce failures to public statuses.
   * @param tool Authorized dependency.
   * @param install Whether the member confirmed installation.
   * @param cancel Aborted when the member leaves or cancels the operation.
   * @returns Local file identity on success, never untrusted process output.
   */
  async perform(tool: CliTarget, install: boolean, cancel: AbortSignal): Promise<Probe> {
    const summary = cliSummary(tool)
    if (!summary.supported || (install && !summary.installable)) return { status: 'unsupported' }
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(install ? 300000 : 20000)])
    try {
      signal.throwIfAborted()
      return await (install ? this.install(tool, signal) : this.check(tool, signal))
    } catch (error) {
      return { status: cancel.aborted ? 'cancelled' : error instanceof CliFailure ? error.status : 'failed' }
    }
  }
}
