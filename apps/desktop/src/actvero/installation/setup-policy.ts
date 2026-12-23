/** AMS publishes data, never shell fragments or executable UI. */
import { z } from 'zod'
import { digest, fail } from '@actvero/dsh-skills/package'
import type { Component, MarketItem, MarketScope } from '../ams/distribution.ts'

const code = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/)
const label = z.string().trim().min(1).max(256)
const link = z.string().max(500).regex(/^https:\/\/[^\s\\?\p{C}]+$/iu).refine((value) => {
  if (!URL.canParse(value)) return false
  const url = new URL(value)
  return !!url.hostname && !url.username && !url.password && !value.split('/')[2]?.includes('@')
})
const platform = z.enum(['macos', 'windows', 'linux'])
const artifact = z.object({
  platform, arch: z.enum(['arm64', 'x64']),
  url: link.refine(url => URL.canParse(url) && !url.includes('#') && !new URL(url).pathname.endsWith('/') && new URL(url).port !== '0'),
  sha256: z.string().regex(/^[0-9a-f]{64}$/i),
  format: z.enum(['binary', 'zip', 'tar.gz', 'tar.xz']),
  executable: z.string().max(512).nullish(),
}).refine(part => part.format === 'binary' ? part.executable == null :
  !!part.executable && part.executable.split('/').every(segment =>
    /^[a-zA-Z0-9_][a-zA-Z0-9_.+-]*$/.test(segment) && !segment.endsWith('.')))
const names = {
  npm: /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/,
  pip: /^[a-zA-Z0-9](?:[a-zA-Z0-9_.-]*[a-zA-Z0-9])?$/,
  brew: /^[a-z0-9][a-z0-9+._-]*(?:@[0-9]+(?:\.[0-9]+)*)?$/,
}
const manager = z.object({
  manager: z.enum(['npm', 'pip', 'brew']), name: z.string().max(214), executable: code,
}).refine(pkg => names[pkg.manager].test(pkg.name))

/** Allowlisted executable sources and detection policies from the member manifest. */
export const cliPolicy = z.object({
  platforms: z.array(platform).min(1).max(3),
  detect: z.enum(['presence', 'version']),
  version_rule: z.enum(['minimum', 'exact']).nullish(),
  upgrade: z.enum(['required', 'recommended']).nullish(),
  install: z.enum(['download', 'package', 'manual', 'system', 'managed']),
  artifacts: z.array(artifact).min(1).max(6).nullish(), package: manager.nullish(),
  guide: z.string().max(1000).default(''), url: link.nullish(),
}).refine(policy => (policy.install === 'download') === !!policy.artifacts &&
  (policy.install === 'package') === !!policy.package &&
  (policy.install !== 'manual' || !!policy.guide.trim() || !!policy.url) &&
  new Set(policy.platforms).size === policy.platforms.length &&
  !!policy.version_rule === !!policy.upgrade && (policy.detect === 'version' || !policy.upgrade) &&
  (!policy.artifacts || (new Set(policy.artifacts.map(file => file.platform + file.arch)).size === policy.artifacts.length &&
    policy.artifacts.every(file => policy.platforms.includes(file.platform)) &&
    policy.platforms.every(os => policy.artifacts?.some(file => file.platform === os)))))

const field = z.object({
  key: code, label, type: z.enum(['text', 'password', 'select']), required: z.boolean().default(true),
  help: z.string().max(300).default(''), options: z.array(label).max(30).default([]),
}).refine(input => (input.type === 'select') === !!input.options.length && new Set(input.options).size === input.options.length)
const common = { title: label, description: z.string().max(600).default(''), url: link.nullish() }
const step = z.discriminatedUnion('type', [
  z.object({ ...common, type: z.enum(['guide', 'verify', 'oauth']) }),
  z.object({ ...common, type: z.literal('install'), cli: code }),
  z.object({ ...common, type: z.literal('native'), action: z.enum(['link-app', 'connect']) }),
  z.object({ ...common, type: z.literal('form'), fields: z.array(field).min(1).max(12) }),
])
const method = z.object({ title: label, steps: z.array(step).min(1).max(16) })

/** Native connector identifiers and ordered alternatives supported by Harness. */
export const nativeConnector = z.enum(['feishu', 'wecom', 'dingtalk', 'tencent-meeting', 'notion', 'linear', 'tencent-docs'])

/** Optional wizard fields in both the member catalog and manifest. */
export const setupProperties = {
  optional_cli: z.array(code).optional(),
  connector: nativeConnector.nullish(),
  setup: z.array(method).max(4).optional(),
}

export interface CliTarget {
  source: string
  name: string
  version: string
  optional: boolean
  policy: z.infer<typeof cliPolicy>
}

/** Bind every selectable step to the current member, release and exact distribution policies.
 * @param scope Current catalog.
 * @param item Authorized application.
 * @param parts Validated manifest components.
 * @returns The complete plan kept by Main or undefined for one-click installations.
 */
export function setupPlan(scope: MarketScope, item: MarketItem, parts: Component[]) {
  if (item.kind !== 'app') return
  const { connector, setup, optional_cli: optional = [] } = item.application ?? {}
  const targets: CliTarget[] = []
  for (const part of parts) {
    if (part.kind !== 'cli') continue
    if (!part.cli || !code.safeParse(part.source).success || !code.safeParse(part.version).success || !part.version)
      return fail('application_setup_required')
    targets.push({
      source: part.source, name: part.name, version: part.version, optional: optional.includes(part.source), policy: part.cli,
    })
  }
  if (!targets.length && !setup?.length && !connector) return
  if (optional.length !== new Set(optional).size || optional.some(id => !targets.some(tool => tool.source === id)) ||
      (!setup?.length && (connector || targets.some(tool => !tool.optional)))) return fail('invalid_response')
  targets.sort((a, b) => a.source.localeCompare(b.source))
  const methods: z.infer<typeof method>[] = setup?.length ? setup : [{
    title: item.name, steps: targets.map(tool => ({ type: 'install', title: tool.name, cli: tool.source, description: '' })),
  }]
  const actions = !connector ? [] : connector === 'feishu' ? ['link-app', 'connect'] :
    ['notion', 'linear', 'tencent-docs'].includes(connector) ? ['oauth'] : ['connect']
  if (new Set(methods.map(option => option.title)).size !== methods.length) return fail('invalid_response')
  for (const option of methods) {
    const tools = option.steps.flatMap(step => step.type === 'install' ? [step.cli] : [])
    const keys = option.steps.flatMap(step => step.type === 'form' ? step.fields.map(field => field.key) : [])
    const native = option.steps.flatMap(step => step.type === 'native' ? [step.action] : step.type === 'oauth' ? ['oauth'] : [])
    if (new Set(tools).size !== tools.length || new Set(keys).size !== keys.length ||
        tools.some(id => !targets.some(tool => tool.source === id)) ||
        targets.some(tool => !tool.optional && !tools.includes(tool.source)) || actions.join() !== native.join())
      return fail('invalid_response')
  }
  const fingerprint = digest(JSON.stringify([scope.owner, scope.epoch, scope.revision, item.source,
    item.release?.digest, connector, methods, targets]))
  return { fingerprint, methods, connector, targets }
}
export type SetupPlan = NonNullable<ReturnType<typeof setupPlan>>
