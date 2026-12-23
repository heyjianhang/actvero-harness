/** Setup sessions keep verification results in Main and bind them to one installation attempt. */
import { homedir } from 'node:os'
import { join, sep } from 'node:path'
import { z } from 'zod'
import { fail } from '@actvero/dsh-skills/package'
import { checkedTool, cliSummary, MemberCli, unchanged } from './ams-cli.ts'
import type { MarketScope } from './ams-distribution.ts'
import { nativeConnector, type SetupPlan } from './ams-setup-policy.ts'
import type { Installation } from './ams-packages.ts'

const account = z.object({ account: z.string().optional(), connected: z.boolean(), linked: z.boolean() })
const values = z.record(z.string(), z.string().max(4096))
const request = z.object({
  session: z.uuid(), fingerprint: z.string(), method: z.number().int().nonnegative(),
})
const submit = request.extend({ values, skipped: z.array(z.string()).max(64) })
const action = request.extend({
  step: z.number().int().nonnegative(),
  operation: z.enum(['check', 'install', 'connector', 'verify', 'help', 'toolHelp']),
  confirmed: z.literal(true).optional(),
})

/** Public installation index contains only verification metadata. */
export const setupRecord = z.object({
  method: z.number().int().nonnegative(), connector: nativeConnector.nullish(), tools: z.array(checkedTool),
  configured: z.boolean(),
})
type RecordData = z.infer<typeof setupRecord>
type Attempt = {
  id: string
  fingerprint: string
  method: number
  controller: AbortController
  tools: Map<string, z.infer<typeof checkedTool>>
  verified: Set<number>
  busy: boolean
}

export interface SetupHost {
  save(path: string, value: unknown): Promise<void>
  read(path: string): Promise<unknown>
  connector(name: string): Promise<unknown>
  open(url: string): Promise<void>
}

/** Keep the download location, machine paths and local credentials out of public details.
 * @param plan Validated distribution instructions.
 * @returns Declarative steps and device-specific consent details.
 */
export function setupView(plan: SetupPlan) {
  return {
    fingerprint: plan.fingerprint, connector: plan.connector,
    methods: plan.methods.map(option => ({
      title: option.title, steps: option.steps.map(({ url, ...step }) => ({ ...step, help: url ? new URL(url).host : undefined })),
    })),
    tools: plan.targets.map(cliSummary),
  }
}

/** Validate local dependencies on use without probing arbitrary executables.
 * @param row Current device installation.
 * @returns False if a required tool was removed or replaced.
 */
export async function toolsReady(row: Installation) {
  for (const tool of row.setup?.tools ?? []) if (!tool.optional && !(await unchanged(tool))) return false
  return true
}

/** Installs are explicit. A new epoch invalidates every in-flight check and setup receipt. */
export class AmsSetup {
  private readonly attempts = new Map<string, Attempt>()
  constructor(private readonly root: string, private readonly host?: SetupHost) {}

  invalidate() {
    for (const attempt of this.attempts.values()) attempt.controller.abort()
    this.attempts.clear()
  }

  cancel(id: string, session: unknown) {
    if (typeof session !== 'string') return
    const attempt = this.attempts.get(session)
    if (attempt?.id !== id) return
    attempt.controller.abort()
    this.attempts.delete(session)
  }

  stop(id: string, session: unknown) {
    if (typeof session !== 'string') return
    const attempt = this.attempts.get(session)
    if (attempt?.id === id && attempt.busy) attempt.controller.abort()
  }

  private async connection(name: string) {
    const result = account.safeParse(await this.host?.connector(name))
    if (!result.success) return fail('connector_unavailable')
    return result.data
  }

  private attempt(id: string, data: z.infer<typeof request>) {
    let attempt = this.attempts.get(data.session)
    if (!attempt) {
      if (this.attempts.size >= 64) return fail('operation_in_progress')
      attempt = {
        id, fingerprint: data.fingerprint, method: data.method, tools: new Map(), verified: new Set(),
        controller: new AbortController(), busy: false,
      }
      this.attempts.set(data.session, attempt)
    }
    if (attempt.id !== id || attempt.fingerprint !== data.fingerprint || attempt.method !== data.method)
      return fail('skill_version_changed')
    if (attempt.busy) return fail('operation_in_progress')
    return attempt
  }

  async perform(scope: MarketScope, id: string, input: Record<string, unknown>,
    load: () => Promise<{ plan: SetupPlan; review(): Promise<boolean> }>, guard: () => void) {
    const parsed = action.safeParse(input)
    if (!parsed.success) return fail('invalid_input')
    const data = parsed.data
    const attempt = this.attempt(id, data)
    const signal = attempt.controller.signal
    attempt.busy = true
    try {
      const { plan, review } = await load()
      guard()
      if (signal.aborted) return { status: 'cancelled' }
      if (plan.fingerprint !== data.fingerprint) return fail('skill_version_changed')
      const method = plan.methods[data.method]
      const step = method?.steps[data.step]
      if (!step || !method) return fail('invalid_input')
      const tool = step.type === 'install' ? plan.targets.find(row => row.source === step.cli) : undefined
      if (data.operation === 'help' || data.operation === 'toolHelp') {
        const url = data.operation === 'help' ? step.url : tool?.policy.url
        if (!url || !this.host) return fail('invalid_input')
        await this.host.open(url)
        return { status: 'opened' }
      }
      if (data.operation === 'connector' && plan.connector && (step.type === 'native' || step.type === 'oauth')) {
        const result = await this.connection(plan.connector)
        guard()
        const ready = step.type === 'native' && step.action === 'link-app' ? result.linked : result.connected
        return { account: result.account, status: ready ? 'ready' : result.account ? 'disconnected' : 'connectorMissing' }
      }
      if (data.operation === 'verify' && step.type === 'verify') {
        attempt.verified.delete(data.step)
        const previous = method.steps.slice(0, data.step)
        for (const target of plan.targets) {
          if (target.optional || !previous.some(s => s.type === 'install' && s.cli === target.source)) continue
          const pin = attempt.tools.get(target.source)
          if (!pin || !(await unchanged(pin))) return { status: 'missing' }
        }
        if (plan.connector && previous.some(s => s.type === 'oauth' || (s.type === 'native' && s.action === 'connect')) &&
            !(await this.connection(plan.connector)).connected) return { status: 'disconnected' }
        if (!(await review())) return { status: 'mcpPending' }
        guard()
        attempt.verified.add(data.step)
        return { status: 'ready' }
      }
      if (!tool || (data.operation !== 'check' && data.operation !== 'install')) return fail('invalid_input')
      if (data.operation === 'install' && !data.confirmed) return fail('application_setup_required')
      for (const index of attempt.verified) if (index > data.step) attempt.verified.delete(index)
      attempt.tools.delete(tool.source)
      const cli = new MemberCli(join(this.root, scope.owner, 'tools'))
      const result = await cli.perform(tool, data.operation === 'install', signal)
      guard()
      if (signal.aborted) return { status: 'cancelled' }
      if ('pin' in result) {
        attempt.tools.set(tool.source, result.pin)
        return { status: result.status, version: result.pin.version }
      }
      return result
    } finally {
      if (signal.aborted) attempt.controller = new AbortController()
      attempt.busy = false
    }
  }

  async finish(scope: MarketScope, id: string, versionId: string, plan: SetupPlan, input: unknown): Promise<RecordData> {
    const parsed = submit.safeParse(input)
    if (!parsed.success) return fail('application_setup_required')
    const data = parsed.data
    const method = plan.methods[data.method]
    if (!method || plan.fingerprint !== data.fingerprint) return fail('skill_version_changed')
    const attempt = this.attempt(id, data)
    const entries: [string, string][] = []
    const tools = []
    for (const [index, step] of method.steps.entries()) {
      if (step.type === 'verify' && !attempt.verified.has(index)) return fail('application_setup_required')
      if (step.type === 'form') for (const field of step.fields) {
        const value = Object.hasOwn(data.values, field.key) ? data.values[field.key] : undefined
        if (!value?.trim()) {
          if (field.required) return fail('application_form_invalid')
          continue
        }
        if (field.type === 'select' && !field.options.includes(value)) return fail('application_form_invalid')
        entries.push([field.key, value])
      }
      if (step.type !== 'install') continue
      if (plan.targets.some(tool => tool.source === step.cli && tool.optional) && data.skipped.includes(step.cli)) continue
      const pin = attempt.tools.get(step.cli)
      if (!pin || !(await unchanged(pin))) return fail('application_cli_required')
      tools.push(pin)
    }
    if (plan.connector && !(await this.connection(plan.connector)).connected) return fail('connector_unavailable')
    if (entries.length) {
      if (!this.host) return fail('secure_storage_unavailable')
      await this.host.save(join(this.root, scope.owner, versionId, 'setup.enc'), Object.fromEntries(entries))
    }
    if (attempt.controller.signal.aborted) return fail('account_changed')
    return { method: data.method, connector: plan.connector, tools, configured: entries.length > 0 }
  }

  async use(scope: MarketScope, row: Installation) {
    const setup = row.setup
    if (!setup || !row.enabled || !(await toolsReady(row))) return fail('application_setup_required')
    if (setup.connector && !(await this.connection(setup.connector)).connected) return fail('connector_unavailable')
    if (setup.configured) {
      const payload = await this.host?.read(join(this.root, scope.owner, row.versionId, 'setup.enc'))
      if (!values.safeParse(payload).success) return fail('secure_storage_unavailable')
    }
    const commands = []
    const home = homedir() + sep
    const display = (file: string) => file.startsWith(home) ? '~' + sep + file.slice(home.length) : file
    for (const pin of setup.tools) {
      if (pin.optional && !(await unchanged(pin))) continue
      commands.push({ name: pin.source, argv: pin.node ? [display(pin.node), display(pin.file)] : [display(pin.file)] })
    }
    return { commands, connector: setup.connector }
  }
}
