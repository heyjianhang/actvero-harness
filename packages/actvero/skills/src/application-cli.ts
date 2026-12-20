/** Local dependencies for bundled apps. Only an explicit check starts a program. */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const executable = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
const defaults = process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : []
type Check = { status: 'ready'; version: string } | { status: 'failed' }
type Result = Check | { status: 'unchecked' | 'missing' | 'found' }

async function findProgram(directories: readonly string[]) {
  for (const dir of directories) {
    if (!isAbsolute(dir) || resolve(dir) === process.cwd()) continue
    const file = join(dir, executable)
    try {
      const info = await stat(file)
      if (!info.isFile()) continue
      await access(file, constants.X_OK)
      return { file, fingerprint: JSON.stringify([file, info.dev, info.ino, info.size, info.ctimeMs]) }
    } catch (error) {
      if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) continue
      return null
    }
  }
}

/** Keep the verified version only while the same executable is on the desktop search path. */
export class ApplicationCli {
  private readonly directories: string[]
  private checked?: { fingerprint: string; result: Check }
  private pending?: Promise<void>
  private inspected = false

  constructor(path?: string) {
    this.directories = path === undefined
      ? [...new Set([...(process.env.PATH ?? '').split(delimiter), ...defaults])]
      : path.split(delimiter)
  }

  /** Read the current availability without executing the command.
   * @param installed Whether an installed app already needs this dependency.
   * @returns Public setup information, never paths or command output.
   */
  async view(installed: boolean) {
    const status = await this.status(installed)
    return { name: 'FFmpeg', platform: process.platform, ...status }
  }

  private async status(installed: boolean): Promise<Result> {
    if (!installed && !this.inspected) return { status: 'unchecked' }
    const program = await findProgram(this.directories)
    if (program === null) return { status: 'failed' }
    if (!program) return { status: 'missing' }
    if (this.checked?.fingerprint === program.fingerprint) return this.checked.result
    return { status: this.inspected ? 'unchecked' : 'found' }
  }

  /** Coalesce concurrent requests for the same version check.
   * @returns Completion after the status is available for the next catalog read.
   */
  check(): Promise<void> {
    return this.pending ??= this.probe().finally(() => { this.pending = undefined })
  }

  private async probe() {
    this.inspected = true
    this.checked = undefined
    const program = await findProgram(this.directories)
    if (!program) return
    const { file, fingerprint } = program
    let result: Check = { status: 'failed' }
    try {
      const { stdout } = await run(file, ['-version'], {
        cwd: dirname(file), windowsHide: true, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 65536,
        env: { SystemRoot: process.env.SystemRoot, LC_ALL: 'C' },
      })
      const version = /^ffmpeg version ([a-zA-Z0-9._+:~-]{1,80})\s/u.exec(stdout)?.[1]
      if (version) result = { status: 'ready', version }
    } catch (_error) {
      // A blocked, invalid or timed-out binary is unusable. Its output stays in Main.
    }
    this.checked = { fingerprint, result }
  }
}
