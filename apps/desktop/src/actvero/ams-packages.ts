/** Per-member package store. Only the atomic installed index makes a staged release visible. */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setupRecord } from './ams-setup.ts'
import { z } from 'zod'
import { LocalSkills } from '@actvero/dsh-skills/local'
import { digest, fail, unpack } from '@actvero/dsh-skills/package'
import type { MarketItem, MarketScope } from './ams-distribution.ts'

const installed = z.object({
  id: z.string().regex(/^ams-[a-f0-9]{64}$/),
  versionId: z.uuid(),
  version: z.string(),
  release: z.string(),
  enabled: z.boolean(),
  entry: z.string(),
  setup: setupRecord.optional(),
  mcp: z.object({
    servers: z.array(z.object({ source: z.string().min(1), name: z.string().min(1) })).min(1),
    approval: z.string().regex(/^[a-f0-9]{64}$/),
  }).optional(),
  skills: z.array(z.object({
    id: z.string().regex(/^local-[0-9a-f-]{36}$/),
    versionId: z.uuid(),
    name: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    source: z.string(),
  })),
}).refine(row => row.skills.length > 0 || !!row.mcp || !!row.setup)
export type Installation = z.infer<typeof installed>
type Part = Installation['skills'][number]

/** A recreated standalone source must not inherit a deleted skill's installation.
 * @param scope Signed-in service and member.
 * @param item Authorized directory entry.
 * @returns Device identifier partitioned by account, resource kind and source.
 */
export function packageId(scope: MarketScope, item: MarketItem) {
  return 'ams-' + digest(JSON.stringify([scope.owner, item.kind, item.source, item.edition?.identity]))
}

/** Application dependencies keep private, collision-free invocation names.
 * @param item Authorized resource.
 * @param id Installation identifier.
 * @param part Installed package member.
 * @returns Native command and exact skill locator.
 */
export function locator(item: MarketItem, id: string, part: Part) {
  const key = digest(JSON.stringify([id, part.source]))
  if (item.kind === 'skill') return { id, name: part.name }
  const name = part.name.slice(0, 47).replace(/-$/, '')
  return { id: 'ams-' + key, name: 'app-' + name + '-' + key.slice(0, 12) }
}

/** Owns verified files and serializes the atomic replacement of one member's index. */
export class AmsPackages {
  private queue = Promise.resolve()
  constructor(private readonly root: string) {}

  async read(scope: MarketScope): Promise<Installation[]> {
    let text: string
    try {
      text = await readFile(join(this.root, scope.owner, 'index.json'), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      return fail('local_state_invalid')
    }
    try {
      return z.array(installed).parse(JSON.parse(text))
    } catch {
      return fail('local_state_invalid')
    }
  }

  private directory(scope: MarketScope, versionId: string) {
    return join(this.root, scope.owner, versionId)
  }

  private local(scope: MarketScope, versionId: string) {
    return new LocalSkills({
      root: this.directory(scope, versionId),
      // Staging has no public provider. The caller publishes the complete release once.
      changed: () => undefined,
      syncHost: async () => undefined,
    })
  }

  async stage(scope: MarketScope, versionId: string, source: string, bytes: Uint8Array): Promise<Part> {
    const local = this.local(scope, versionId)
    const files = unpack(bytes)
    if (!files.has('SKILL.md')) return fail('invalid_skill')
    const { token, skill } = await local.previewFiles(files, source)
    if (skill.name !== source) return fail('invalid_skill')
    await local.install(token)
    return { id: skill.id, versionId: skill.current_version.id, name: skill.name, source }
  }

  async definition(scope: MarketScope, item: MarketItem, row: Installation, part: Part) {
    const local = this.local(scope, row.versionId)
    const data = await local.hostGet(part.id, part.versionId, true)
    if (!data || data.name !== part.name) return fail('local_state_invalid')
    const { name } = locator(item, row.id, part)
    const invocation = item.kind === 'skill' ? data.invocation : { ...data.invocation, modelInvocable: false }
    return { ...data, name, source: 'actvero' as const, invocation }
  }

  async discard(scope: MarketScope, versionId: string) {
    await rm(this.directory(scope, versionId), { recursive: true, force: true })
  }

  async mutate(
    scope: MarketScope, id: string, guard: () => void,
    prepare: (current: Installation | undefined) => Promise<Installation | undefined>,
  ) {
    const run = this.queue.then(async () => {
      guard()
      const directory = join(this.root, scope.owner)
      const records = await this.read(scope)
      const previous = records.find(row => row.id === id)
      const next = await prepare(previous)
      const list = records.filter(row => row.id !== id)
      if (next) list.push(next)
      const temp = join(directory, randomUUID() + '.tmp')
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 })
        await writeFile(temp, JSON.stringify(list), { mode: 0o600, flag: 'wx', flush: true })
        guard()
        await rename(temp, join(directory, 'index.json'))
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined)
        throw error
      }
      if (previous && previous.versionId !== next?.versionId) {
        // A cleanup failure cannot roll back an already published index.
        await this.discard(scope, previous.versionId).catch(() => undefined)
      }
    })
    this.queue = run.catch(() => undefined)
    return run
  }
}
