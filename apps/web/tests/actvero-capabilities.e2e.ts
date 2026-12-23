import { connectFreshWorkspaceZh, writeComposerDraft } from './support.ts'
/** Real shipped Host and browser, with public display fixtures only; no credentials or model calls. */
import { Skills } from '@actvero/dsh-skills/main'
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { chromium, type Locator } from 'playwright'
import { mcpFixture } from '../../desktop/tests/ams-mcp-fixture.ts'
import { setupFixture } from '../../desktop/tests/ams-setup-fixture.ts'
import { distributionFixture } from '../../desktop/tests/ams-market-fixture.ts'
import { DesktopHostProcess } from '../../desktop/src/host-process.ts'
import { DesktopProjectManager } from '../../desktop/src/project-manager.ts'
import { resolveDesktopPaths } from '../../desktop/src/paths.ts'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../../desktop/src/host-protocol.ts'
import { prepareDevelopmentProject } from '../../desktop/scripts/development-project.ts'

/** Playwright exposes this function in the page before installing the display fixtures. */
declare function applicationRequest(action: string, input: Record<string, unknown>): Promise<unknown>

/** Renderer-only display fixtures, isolated from Main, grants and upstream calls. */
function installDisplayFixtures({ serviceIcon, native, enterprise }: { serviceIcon: string; native: boolean; enterprise: boolean }): void {
  const rejectRemoval = (kind: string): never => {
    document.documentElement.dataset[kind] = String(Number(document.documentElement.dataset[kind] ?? 0) + 1)
    throw new Error('fixture_removal_failed')
  }
  const version = {
    id: 'v1',
    version: '1.0.0',
    sha256: 'a'.repeat(64),
    size: 64,
    published_at: '2026-10-06',
    release_notes: '',
  }
  const skill = {
    id: 'fixture-skill',
    name: 'fixture-skill',
    display_name: 'Fixture skill',
    description: 'A display fixture',
    category: { id: 'office', name: 'Office' },
    icon: { source: '', image: '', sha256: '' },
    revision: 1,
    current_version: version,
  }
  const connector = {
    id: '91c5b09d-b300-4102-9d18-8a65c4ed466b',
    name: 'fixture-connector',
    display_name: native ? '项目知识库' : 'Fixture connector',
    description: 'Tools, prompts and resources',
    icon: serviceIcon,
    examples: ['列出项目的待办事项'],
    auth_mode: 'none',
    credential_fields: [],
    connection: { status: 'connected', action: 'none', checked_at: null, error_code: null },
    counts: { tools: 1, prompts: 1, resources: 1, resourceTemplates: 1 },
    endpoint: '',
  }
  const expert = {
    manifest: {
      schemaVersion: 1,
      id: 'fixture-expert',
      version: '1.0.0',
      name: 'Fixture expert',
      description: 'A public display fixture',
      avatar:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGNwrDhHU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAMOnHFvmx7iTAAAAAElFTkSuQmCC',
      tags: ['Office'],
      category: 'office',
      instructions: '',
      conversationStarters: ['Review this project'],
      skills: [],
      connectors: [],
    },
    bindings: { skills: {}, connectors: {} },
    revision: 1,
  }
  const remoteExpert = { ...expert, manifest: { ...expert.manifest, id: 'remote-' + 'a'.repeat(64), name: 'Platform fixture' } }
  let expertFailure = '', plans = 0, remoteVersionPrepared = false, remoteSummons = 0, expertRefresh: Promise<void> | undefined
  window.addEventListener('actvero-fixture-expert-error', (event) => {
    expertFailure = (event as CustomEvent<string>).detail
  })
  const listeners = new Set<() => void>(),
    expertListeners = new Set<() => void>()
  window.addEventListener('actvero-fixture-expert-refresh', () => {
    expertRefresh = new Promise((resolve) =>{  window.addEventListener('actvero-fixture-expert-refresh-done', () =>{  resolve() }, { once: true }) })
    expertListeners.forEach((fn) =>{  fn() })
  })
  let fail = '',
    delay = false,
    optionalOn = true,
    expertSelected = true
  const rows = [
    { id: connector.id, name: connector.display_name, description: connector.description, icon: connector.icon, required: true },
    {
      id: 'optional-fixture',
      name: 'Optional connector',
      description: 'Can be disabled for this conversation',
      required: false,
    },
  ]
  let custom: { id: string; name: string; transport: string; enabled: boolean; status: string } | undefined
  const connectorState = () => ({
    added: rows.map(r => r.id),
    enabled: optionalOn ? rows.map(r => r.id) : [connector.id],
    ready: [connector.id],
    rows: rows.map(row => ({ ...row, scope: 'local' })),
  })
  window.addEventListener('actvero-fixture-refresh', () => {
    delay = true
    listeners.forEach((fn) =>{  fn() })
  })
  window.addEventListener('actvero-fixture-fail', () => {
    fail = 'network'
    listeners.forEach((fn) =>{  fn() })
  })
  window.addEventListener('actvero-fixture-storage', () => {
    fail = 'secure_storage_invalid'
    listeners.forEach((fn) =>{  fn() })
  })
  // The fixtures live in this test's browser context, never in application code.
  Object.assign(window, {
    actveroAccount: {
      snapshot: async () => ({
        phase: native ? 'ready' : 'local',
        ...(native ? {
          user: { id: 'member', name: '测试成员' }, organization: { name: '企业平台' },
          ams: { gatewayReady: true, models: 1 },
        } : {}),
        baseUrl: location.origin,
        brand: { name: 'ACTVERO' },
        organizations: [],
        quota: { phase: 'unconfigured', windows: [] },
      }),
      subscribe: () => () => {},
      login: async () => {},
      continueAccount: async () => {},
      switchAccount: async () => {},
      cancel: async () => {},
      reopen: async () => {},
      refresh: async () => {},
      quota: async () => {},
      logout: async () => {},
      configure: async () => {},
      selectOrganization: async () => {},
      personalCenter: async () => {},
      local: async () => {},
      show: async () => {},
    },
    actveroSkills: {
      subscribe: (listener: () => void) => {
        window.addEventListener('market-changed', listener)
        return () => window.removeEventListener('market-changed', listener)
      },
      request: async (action: string, input?: Record<string, unknown>) => {
        if (native) {
          const value = await applicationRequest(action, input ?? {})
          if (['localCreate', 'install', 'applicationInstall', 'applicationDisconnect', 'uninstall', 'enable'].includes(action))
            window.dispatchEvent(new Event('market-changed'))
          return value
        }
        if (action.startsWith('application') || String(input?.id).startsWith('local-')) {
          return applicationRequest(action, input ?? {})
        }
        if (action === 'uninstall') return rejectRemoval('skillRemovals')
        if (action === 'state')
          return {
            scope: 'fixture',
            available: true,
            items: [{ skill, version, enabled: true, status: 'current' }],
            busy: [],
            checkFailed: false,
          }
        if (action === 'catalog') return { items: [skill], total: 1, page: 1, page_size: 20 }
        if (action === 'categories') return [{ id: 'office', name: 'Office', count: 1 }]
        if (action === 'detail') return { ...skill, skill_md: '# Fixture', entrypoint: 'SKILL.md', files: [] }
        return null
      },
    },
    actveroConnectors: {
      subscribe: (fn: () => void) => {
        listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      },
      request: async (action: string, input?: Record<string, unknown>) => {
        if (enterprise && input?.sessionId && (action === 'state' || action === 'select'))
          return applicationRequest('connector-' + action, input)
        if (action === 'localTest') {
          document.documentElement.dataset.customTest = JSON.stringify(input?.config)
          return
        }
        if (action === 'localSave') {
          const config = input?.config as { name: string; transport: string }
          custom = { ...config, id: 'local-sample', enabled: true, status: 'connected' }
          return custom
        }
        if (custom && input?.id === custom.id) {
          if (action === 'detail') return { ...connector, id: custom.id, display_name: custom.name, icon: null }
          if (action === 'applicationDetail') return { skills: [], servers: [custom] }
        }
        if (action === 'applicationDetail') return { skills: [], servers: [{
          name: connector.display_name, transport: 'http', status: 'connected',
        }] }
        if (action === 'localRemove') return rejectRemoval('connectorRemovals')
        if (action === 'state') {
          if (input?.sessionId) Object.assign(window, { actveroFixtureSessionId: input.sessionId })
          return input?.sessionId ? connectorState() : {
            added: custom ? [connector.id, custom.id] : [connector.id], enabled: [], ready: [connector.id],
          }
        }
        if (action === 'select') {
          if (input?.id === 'optional-fixture') optionalOn = input.enabled === true
          return connectorState()
        }
        if (action === 'localList')
          return [
            ...(custom ? [custom] : []),
            {
              id: 'custom-fixture',
              name: 'Local fixture',
              transport: 'http',
              enabled: false,
              command: '',
              args: [],
              env: {},
              url: 'http://127.0.0.1:1/mcp',
              headers: {},
              status: 'disabled',
              error: null,
              counts: { tools: 0, prompts: 0, resources: 0, resourceTemplates: 0 },
            },
          ]
        if (action === 'detail') return connector
        if (action === 'catalog') {
          if (delay) {
            delay = false
            await new Promise(resolve => setTimeout(resolve, 700))
          }
          if (fail) throw new Error(fail)
          return { items: [connector], total: 1, page: 1, page_size: 20 }
        }
        return null
      },
    },
    actveroExperts: {
      subscribe: (fn: () => void) => {
        expertListeners.add(fn)
        return () => expertListeners.delete(fn)
      },
      request: async (action: string, input?: Record<string, unknown>) => {
        if (action === 'remove') return rejectRemoval('expertRemovals')
        if (action === 'select') {
          expertSelected = input?.id !== null
          if (input?.id === remoteExpert.manifest.id) {
            document.documentElement.dataset.expertRemoteSummons = String(++remoteSummons)
            document.documentElement.dataset.expertSummonedRelease = String(input.releaseProof)
          }
          expertListeners.forEach((fn) =>{  fn() })
          return { sessionId: input?.sessionId }
        }
        if (action === 'selection')
          return expertSelected
            ? {
              snapshotId: 'fixture-snapshot',
              id: expert.manifest.id,
              name: expert.manifest.name,
              version: expert.manifest.version,
              avatar: expert.manifest.avatar,
            }
            : null
        if (action === 'package-pick')
          return {
            kind: 'zip',
            plan: {
              token: 'fixture-preview',operation:'update',version:'1.1.0',previousVersion:'1.0.0',
              name: 'Package expert',
              description: 'Preview display fixture',
              rows: [
                { kind: 'skills', key: 'writer', name: 'Writer', required: true, status: 'reuse' },
                { kind: 'connectors', key: 'notes', name: 'Notes', required: true, status: 'install' },
              ],
              canImport: true,
            },
          }
        if (action === 'package-discard') return true
        if (action === 'sources') return { remote: true }
        if (action === 'remote-list') {
          if (expertRefresh) {
            const refresh = expertRefresh
            expertRefresh = undefined
            await refresh
          }
          return { items: [expert], total: 1, updates: { [expert.manifest.id]: { from:'0.9.0',to:'1.0.0' } } }
        }
        if (action === 'remote-categories') return [{ id: 'office', name: 'Office' }]
        if (action === 'remote-detail') { if (expertFailure) throw new Error(expertFailure); return remoteExpert }
        if (action === 'remote-plan') {
          plans++
          document.documentElement.dataset.expertPlanCount = String(plans)
          if (expertFailure) throw new Error(expertFailure)
          return { id: remoteExpert.manifest.id, name: remoteExpert.manifest.name, version:'1.1.0', releaseProof:'fixture-release',
            ...(remoteVersionPrepared ? {} : { previousVersion:'1.0.0' }), canPrepare: true, dependencies: [] }
        }
        if (action === 'remote-stage') {
          remoteVersionPrepared = true
          document.documentElement.dataset.expertStagedRelease = String(input?.releaseProof)
          return remoteExpert
        }
        if (action === 'list') return [expert]
        if (action === 'recent')
          return [
            expert,
            remoteExpert,
            {
              ...expert,
              manifest: { ...expert.manifest, id: 'fallback-expert', name: 'Default portrait expert', avatar: '' },
            },
          ]
        return null
      },
    },
  })
}

const repository = fileURLToPath(new URL('../../../', import.meta.url))
function version(path: string): string {
  return (JSON.parse(readFileSync(path, 'utf8')) as { version: string }).version
}
describe.skipIf(!existsSync(join(repository, 'apps/desktop-host/lib/index.js')))('ACTVERO capability browser', () => {
  it.each([
    { name: 'filters enterprise models and selects an effort with the desktop slider', scenario: 'ams' },
    { name: 'animates the fixed rail and opens platform catalogs and settings directly', scenario: 'rail' },
    ...(process.platform === 'win32' ? [] : [{ name: 'sets up an AMS app with a verified CLI, a form and a review', scenario: 'setup' }]),
    { name: 'authorizes enterprise MCP and enables approved tools in the active conversation', scenario: 'enterprise' },
    { name: 'installs and upgrades member applications and skills independently and creates a local skill', scenario: 'distribution' },
    { name: 'installs applications, restores history and prepares editable app drafts', scenario: 'apps' },
    { name: 'offers expert creation choices before prefilling a request', scenario: 'create' },
    { name: 'loads managers, retains data on failed refresh and fits official selectors', scenario: 'catalog' },
  ])('$name', async ({ scenario }) => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'actvero-account-composition-')))
    mkdirSync(join(repository, '.artifacts'), { recursive: true })
    let host: DesktopHostProcess | undefined
    const submitted: Record<string, unknown>[] = []
    const controls = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
    const control = (action: 'connector-select' | 'connector-state', input: Record<string, unknown>) =>
      new Promise<unknown>((resolve, reject) => {
        const id = randomUUID()
        const timeout = setTimeout(() => {
          controls.delete(id)
          reject(new Error('control timeout'))
        }, 10000)
        controls.set(id, {
          resolve: (v) => {
            clearTimeout(timeout)
            resolve(v)
          },
          reject: (e) => {
            clearTimeout(timeout)
            reject(e)
          },
        })
        host!.sendCapabilityMessage({ type: 'actvero:experts:control', id, action, input })
      })
    try {
      for (const name of Object.keys(process.env))
        if (/KEY|TOKEN|SECRET|PASSWORD/u.test(name)) vi.stubEnv(name, undefined)
      const openedLinks: string[] = []
      const apps = new Skills({
        root: join(root, 'apps'), identity: () => undefined,
        cliPath: join(root, 'bin'), openExternal: async (url) => { openedLinks.push(url) },
        issue: async () => { throw new Error('unexpected network login') },
        changed: () => { host?.sendCapabilityMessage({ type: 'actvero:skills:changed' }) }, syncHost: async () => {},
      })
      const wizard = scenario === 'setup' ? await setupFixture() : undefined
      const distribution = scenario === 'distribution' ? await distributionFixture() : wizard
      distribution?.changed.mockImplementation(() => { host?.sendCapabilityMessage({ type: 'actvero:skills:changed' }) })
      const enterprise = scenario === 'enterprise' ? await mcpFixture('personal_oauth') : undefined
      if (enterprise) enterprise.gateway.connected = false
      const provider = enterprise?.market ?? distribution?.market ?? apps
      const home = join(root, 'home')
      mkdirSync(home)
      for (const [name, base] of [
        ['fixture-skill', join(home, 'skills')],
        ['directory-fixture', join(root, 'workspace', '.agents', 'skills')],
      ]) {
        const path = join(base!, name!)
        mkdirSync(path, { recursive: true })
        writeFileSync(
          join(path, 'SKILL.md'),
          `---\nname: ${name}\ndescription: Local skill for browser verification\n---\nRead only verification instructions.\n`,
        )
      }
      vi.stubEnv('DSH_HOME', home)
      vi.stubEnv('DSH_TELEMETRY_MODE', 'DISABLED')
      const clientVersion = version(join(repository, 'apps/desktop/package.json'))
      vi.stubEnv('DSH_CLIENT_VERSION', clientVersion)
      const project = prepareDevelopmentProject({
        projectDir: join(root, 'project'),
        cliDir: join(repository, 'apps/cli'),
        hostDir: join(repository, 'apps/desktop-host'),
        dependencyDir: join(repository, 'node_modules/.pnpm/node_modules'),
        release: {
          schemaVersion: 1,
          version: clientVersion,
          pnpmVersion: version(join(repository, 'apps/desktop/node_modules/pnpm/package.json')),
          nodeVersion: process.versions.node,
          hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
        },
        target: 'mac-x64',
      })
      cpSync(join(repository, 'packages/skill/skill-office/assets'), join(root, 'runtime/office-skills'), {
        recursive: true,
      })
      const nodeBin = join(root, 'runtime/primary-runtime/dependencies/node/bin')
      mkdirSync(nodeBin, { recursive: true })
      cpSync(process.execPath, join(nodeBin, process.platform === 'win32' ? 'node.exe' : 'node'))
      const paths = resolveDesktopPaths(home),
        manager = new DesktopProjectManager(paths, { dsh: project })
      await manager.applyRelease()
      writeFileSync(
        join(paths.profile, 'cordis.patch.yml'),
        "- id: webserver\n  config:\n    host: 127.0.0.1\n    port: 0\n- id: web-runtime\n  config:\n    printUrl: false\n    openBrowser: false\n- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: '2026-09-28.1'\n" +
          readFileSync(join(repository, 'apps/web/tests/pin-browse-picker.overlay.yml'), 'utf8'),
      )
      vi.stubEnv('ACTVERO_DESKTOP', '1')
      const createHost = () =>
        new DesktopHostProcess(
          process.execPath,
          project,
          paths.profile, {
            environment: process.env,
            onCapabilityMessage: (message) => {
              if (message.type === 'actvero:llm:request') {
                if (scenario === 'ams' && message.action === 'chat') {
                  const request = JSON.parse(message.input.body)
                  submitted.push(request)
                  for (const chunk of [
                    request.tools ? 'data: {"choices":[{"delta":{"content":"Enterprise "}}]}\n\n' : 'data: {"choices":[{"delta":{"content":"Title "}}]}\n\n',
                    'data: {"choices":[{"delta":{"content":"reply"},"finish_reason":"stop"}]}\n\n',
                    'data: {"choices":[],"usage":{"prompt_tokens":24,"completion_tokens":2,"total_tokens":26}}\n\n',
                    'data: [DONE]\n\n',
                  ]) host?.sendCapabilityMessage({ type:'actvero:llm:chunk',id:message.id,chunk })
                  host?.sendCapabilityMessage({ type:'actvero:llm:result',id:message.id,value:null })
                  return
                }
                if (scenario === 'ams' && message.action === 'resource-token') {
                  const models = ['DeepSeek V4 Pro','DeepSeek V4 Flash','Claude Sonnet','Gemini Flash','Qwen Plus'].map((name,i) => ({
                    name,id:'ams-'+String(i).repeat(64),default:i === 0,
                    capabilities:i === 0 ? { max_output_tokens:393216,reasoning_effort_levels:['low','medium','high'] }
                      : i === 4 ? { max_output_tokens:131072,reasoning_effort_levels:['none','low','medium','xhigh'] } : {},
                  }))
                  host?.sendCapabilityMessage({ type:'actvero:llm:result',id:message.id,value:{ kind:'ams',models } })
                  return
                }
                host?.sendCapabilityMessage({ type: 'actvero:llm:result', id: message.id, error: 'platform_model_unavailable' })
                return
              }
              if (message.type === 'actvero:workbench:request' && message.action === 'models') {
                host?.sendCapabilityMessage({ type: 'actvero:workbench:result', id: message.id, value: [] })
                return
              }
              if (message.type === 'actvero:experts:controlled') {
                const p = controls.get(message.id)
                if (p) {
                  controls.delete(message.id)
                  if (message.error) p.reject(new Error(message.error))
                  else p.resolve(message.value)
                }
                return
              }
              if (message.type === 'actvero:experts:request' && message.action === 'connector-state') {
                if (enterprise) {
                  const choices = message.input.choices as { id: string; scope: string; enabled: boolean }[]
                  void enterprise.market.mcp.state(String(message.input.sessionId), choices).then(value =>
                    host?.sendCapabilityMessage({ type: 'actvero:experts:result', id: message.id, value: {
                      ...value, added: value.rows.map(row => row.id),
                    } }))
                  return
                }
                const off =
                  Array.isArray(message.input.choices) &&
                message.input.choices.some(
                  c => c && c.scope === 'local' && c.id === 'public-connection' && c.enabled === false,
                )
                host?.sendCapabilityMessage({
                  type: 'actvero:experts:result',
                  id: message.id,
                  value: {
                    added: ['public-connection'],
                    enabled: off ? [] : ['public-connection'],
                    ready: [],
                    rows: [{ scope: 'local', id: 'public-connection', name: 'Public inert connection', required: false }],
                  },
                })
                return
              }
              if (enterprise && message.type === 'actvero:mcp:request' && message.action === 'snapshot') {
                host?.sendCapabilityMessage({ type: 'actvero:mcp:result', id: message.id,
                  value: enterprise.market.mcp.snapshot(message.input.sessions as string[]) })
                return
              }
              if ((scenario === 'apps' || distribution || enterprise) && message.type === 'actvero:skills:request') {
                const result = message.action === 'list' ? provider.hostList() : provider.hostGet(String(message.input.id), String(message.input.versionId))
                void result.then(value => host?.sendCapabilityMessage({ type: 'actvero:skills:result', id: message.id, value }))
                return
              }
              if (message.type === 'actvero:mcp:request' || message.type === 'actvero:skills:request')
                host?.sendCapabilityMessage({
                  type: message.type === 'actvero:mcp:request' ? 'actvero:mcp:result' : 'actvero:skills:result',
                  id: message.id,
                  value: [],
                })
              else if (message.type === 'actvero:experts:request')
                host?.sendCapabilityMessage({ type: 'actvero:experts:result', id: message.id, error: 'expert_not_found' })
            },
          })
      host = createHost()
      const ready = await host.start()
      const browser = await chromium.launch({ channel: 'chrome' })
      try {
        const context = await browser.newContext({
          locale: scenario === 'catalog' ? 'en-US' : 'zh-CN',
          viewport: { width: 1440, height: 1000 },
        })
        const separator = ready.authenticationCookie.indexOf('=')
        await context.addCookies([{ url: ready.url, name: ready.authenticationCookie.slice(0, separator),
          value: ready.authenticationCookie.slice(separator + 1), httpOnly: true }])
        await context.exposeFunction('applicationRequest', (action: string, input: Record<string, unknown>) =>
          action === 'connector-state' || action === 'connector-select' ? control(action, input) : provider.dispatch(action, input))
        const serviceIcon = 'data:image/png;base64,' + readFileSync(join(repository, 'apps/web/public/icon-192.png')).toString('base64')
        await context.addInitScript(installDisplayFixtures, {
          serviceIcon, native: !!distribution || !!enterprise, enterprise: !!enterprise,
        })
        const page = await context.newPage(),
          errors: string[] = [], messages: string[] = []
        page.setDefaultTimeout(10000)
        page.on('pageerror', e => errors.push(e.message))
        page.on('console', (message) => { if (['error', 'warning'].includes(message.type())) messages.push(message.text().split('\n')[0] ?? '') })
        try {
          await page.goto(ready.url)
          const setup = page.getByRole('dialog', { name: /工作区做什么|workspace for/i })
          await setup.getByRole('button', { name: /跳过设置|Skip setup/i }).press('Enter')
          await setup.waitFor({ state: 'hidden' })
          if (scenario === 'ams') {
            // This scenario uses the isolated profile's default workspace.
            const composer = page.locator('[data-composer-input][contenteditable="true"]')
            await composer.waitFor()
            await page.locator('[data-expert-badge]').waitFor()
            const trigger = page.getByRole('button',{ name:/^(请选择模型|选择模型)/ }).first()
            await trigger.click()
            const popup = page.locator('[data-model-menu]')
            const row = popup.getByRole('menuitemradio',{ name:'DeepSeek V4 Pro' })
            await row.waitFor()
            expect(await popup.getByText(/^(企业提供|个人配置)$/).count()).toBe(0)
            await row.click()
            await popup.waitFor({ state:'hidden' })
            await expect.poll(() => trigger.innerText()).toBe('DeepSeek V4 Pro')
            for (const theme of ['light','dark'] as const) {
              await page.emulateMedia({ colorScheme:theme })
              await trigger.click()
              const qwen = popup.getByRole('button',{ name:'Qwen',exact:true })
              await qwen.hover()
              await qwen.click()
              expect(await row.count()).toBe(0)
              await popup.getByRole('menuitemradio',{ name:'Qwen Plus' }).waitFor()
              const search = popup.getByRole('searchbox')
              const caret = () => search.evaluate(node => getComputedStyle(node).caretColor)
              expect(await caret()).toBe('rgba(0, 0, 0, 0)')
              await search.click()
              expect(await caret()).not.toBe('rgba(0, 0, 0, 0)')
              expect(await search.getAttribute('placeholder')).toBe('搜索模型…')
              await row.getByText('DeepSeek', { exact: true }).waitFor()
              await page.screenshot({ animations:'disabled',path:join(repository,'.artifacts','ams-search-'+theme+'.png') })
              await search.fill('Pro')
              await row.waitFor()
              await search.press('Escape')
              expect(await caret()).toBe('rgba(0, 0, 0, 0)')
              expect(await row.count()).toBe(0)
              await popup.getByRole('button',{ name:'全部模型' }).click()
              const team = popup.getByRole('switch', { name: '智能体团队' })
              if (theme === 'light') {
                await search.press('Tab')
                expect(await team.evaluate(node => node === document.activeElement)).toBe(true)
                await team.press('Space')
                await expect.poll(() => team.getAttribute('aria-checked')).toBe('true')
              } else {
                expect(await team.getAttribute('aria-checked')).toBe('true')
                await team.click()
                await expect.poll(() => team.getAttribute('aria-checked')).toBe('false')
              }
              await row.hover()
              await page.screenshot({ animations:'disabled',path:join(repository,'.artifacts','ams-menu-'+theme+'.png') })
              await popup.getByRole('button',{ name:/^推理强度/ }).click()
              const slider = popup.getByRole('slider')
              await slider.waitFor()
              const bounds = await slider.boundingBox()
              if (!bounds) throw new Error('Missing effort slider')
              const y = bounds.y + bounds.height / 2
              await page.mouse.move(bounds.x + 1, y)
              await page.mouse.down()
              for (const edge of ['left', 'right']) {
                if (edge === 'right') await page.mouse.move(bounds.x + bounds.width - 1, y, { steps: 8 })
                const endpoint = await slider.getAttribute(edge === 'left' ? 'min' : 'max')
                await expect.poll(() => slider.inputValue()).toBe(endpoint)
                const fill = await slider.evaluate(node => getComputedStyle(node.parentElement!).backgroundSize)
                expect(fill).toBe(edge === 'left' ? '0% 100%' : '100% 100%')
                await popup.screenshot({ animations:'disabled',path:join(repository,'.artifacts',`ams-slider-${edge}-${theme}.png`) })
              }
              await page.mouse.up()
              await popup.waitFor({ state:'hidden' })
              await page.getByRole('button',{ name:/选择模型.*DeepSeek V4 Pro.*高/ }).waitFor()
              await trigger.click()
              await popup.getByRole('button',{ name:/^推理强度/ }).click()
              await slider.waitFor()
              await page.screenshot({ animations:'disabled',path:join(repository,'.artifacts','ams-selector-'+theme+'.png') })
              if (theme === 'light') {
                await slider.press('End')
                await popup.waitFor({ state:'hidden' })
                await page.getByRole('button',{ name:/选择模型.*DeepSeek V4 Pro.*高/ }).waitFor()
              } else {
                await slider.press('Escape')
                await slider.waitFor({ state:'hidden' })
                await page.keyboard.press('Escape')
                await popup.waitFor({ state:'hidden' })
              }
            }
            await writeComposerDraft(page,composer,'Hello AMS')
            await expect.poll(() => composer.innerText()).toBe('Hello AMS')
            await page.keyboard.press('Enter')
            await page.getByText('Enterprise reply',{ exact:true }).first().waitFor({ timeout:20000 })
            // Title generation may use a lower effort than the conversation.
            const turn = submitted.find(body => Array.isArray(body.tools) && JSON.stringify(body.messages).includes('Hello AMS'))
            expect(turn).toMatchObject({ stream:true,model:'ams-'+'0'.repeat(64),reasoning_effort:'high',
              stream_options:{ include_usage:true } })
            expect(JSON.stringify(turn)).toContain('Hello AMS')
            expect(turn).not.toHaveProperty('max_completion_tokens')
            await expect.poll(() => submitted.some(body => !body.tools && body.max_completion_tokens === 256)).toBe(true)
            expect(errors).toEqual([])
            return
          }
          if (enterprise) {
            const market = page.locator('[data-navigation-column]').getByRole('button', { name: '市场', exact: true })
            await page.locator('[data-expert-badge]').waitFor()
            await page.emulateMedia({ colorScheme: 'light' })
            await market.click()
            const row = page.getByRole('article', { name: '库存查询' })
            await row.getByRole('button', { name: '接入', exact: true }).press('Enter')
            const approve = page.getByRole('button', { name: '确认接入' })
            const authorize = page.getByRole('button', { name: '去授权' })
            await authorize.hover()
            expect(await approve.isDisabled()).toBe(true)
            await page.screenshot({ path: join(repository, '.artifacts/market-mcp-auth.png') })
            await authorize.press('Enter')
            await expect.poll(() => enterprise.portal.mock.calls.length).toBe(1)
            enterprise.gateway.connected = true
            await page.emulateMedia({ colorScheme: 'dark' })
            await page.evaluate(() => window.dispatchEvent(new Event('focus')))
            await page.getByText('已授权', { exact: true }).waitFor()
            const tools = page.locator('summary').filter({ hasText: '可用工具' })
            const stock = page.getByText('查询商品库存', { exact: true })
            await stock.waitFor()
            await tools.press('Enter')
            await stock.waitFor({ state: 'hidden' })
            await tools.click()
            await stock.waitFor()
            await approve.hover()
            await page.screenshot({ path: join(repository, '.artifacts/market-mcp-tools.png') })
            await approve.click()
            const mine = page.getByRole('navigation', { name: '市场' }).getByRole('button', { name: '库存查询' })
            await mine.waitFor()
            expect(enterprise.gateway.call).not.toHaveBeenCalled()
            await page.getByRole('button', { name: '在对话中使用', exact: true }).click()
            await page.getByRole('button', { name: '在本对话中启用并使用' }).press('Enter')
            const chip = page.locator('[data-composer-chip="actvero.application"]')
            await chip.waitFor()
            expect(await chip.textContent()).toContain('库存查询')
            await market.click()
            await mine.click()
            await page.getByRole('button', { name: '断开授权' }).click()
            const confirm = page.getByRole('dialog', { name: '断开个人授权？' })
            await confirm.getByText(/所有使用此服务/).waitFor()
            await confirm.getByText('取消', { exact: true }).click()
            expect(enterprise.gateway.closed).toBe(false)
            await page.getByRole('button', { name: '断开授权' }).click()
            await confirm.getByRole('button', { name: '断开授权' }).click()
            await authorize.waitFor()
            expect(enterprise.gateway.closed).toBe(true)
            expect(errors).toEqual([])
            return
          }
          if (wizard) {
            await page.locator('[data-expert-badge]').waitFor()
            await page.emulateMedia({ colorScheme: 'light' })
            await page.locator('[data-navigation-column]').getByRole('button', { name: '市场', exact: true }).click()
            const row = page.getByRole('article', { name: '会议纪要', exact: true })
            await row.getByRole('button', { name: '设置', exact: true }).press('Enter')
            await page.getByRole('button', { name: '开始设置' }).click()
            const panel = page.getByRole('region', { name: '应用设置' })
            const next = panel.getByRole('button', { name: '下一步' })
            await panel.getByRole('button', { name: '本地处理' }).click()
            await panel.getByText('准备会议文件').waitFor()
            await panel.getByRole('button', { name: '团队服务' }).press('Enter')
            expect(await next.isDisabled()).toBe(true)
            await panel.getByRole('button', { name: '检测本机' }).press('Enter')
            const install = panel.getByRole('button', { name: '安装 会议助手' })
            await install.hover()
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-setup-cli.png') })
            await install.click()
            const confirm = page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ hasText: '确认安装' })
            await confirm.getByText('取消', { exact: true }).waitFor()
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-setup-confirm.png') })
            await confirm.getByText('取消', { exact: true }).click()
            expect(wizard.download).not.toHaveBeenCalled()
            await install.press('Enter')
            await confirm.getByRole('button', { name: '确认安装', exact: true }).click()
            await panel.getByText(/检查通过/).waitFor()
            await next.click()
            expect(await next.isDisabled()).toBe(true)
            await panel.getByLabel('团队名称').fill('产品工程部')
            await panel.getByLabel('服务区域').selectOption('华东')
            await panel.getByLabel('访问令牌').fill('placeholder')
            await page.emulateMedia({ colorScheme: 'dark' })
            await page.setViewportSize({ width: 1152, height: 820 })
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-setup-form.png') })
            await page.setViewportSize({ width: 810, height: 760 })
            expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
            await next.click()
            await panel.getByRole('button', { name: '检查配置' }).press('Enter')
            await next.click()
            expect(await panel.innerText()).not.toContain('placeholder')
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-setup-review.png') })
            await panel.getByRole('button', { name: '确认接入' }).click()
            await page.getByRole('button', { name: '在对话中使用' }).waitFor()
            await page.getByRole('button', { name: '重新配置' }).click()
            await panel.getByRole('button', { name: '取消' }).click()
            await page.getByRole('button', { name: '在对话中使用' }).click()
            await page.locator('[data-composer-chip="actvero.application"]').waitFor()
            expect(wizard.download).toHaveBeenCalledOnce()
            expect(errors).toEqual([])
            return
          }
          if (distribution) {
            const { first, second, publish } = distribution
            const accountMenu = page.getByRole('menu')
            await page.locator('[data-navigation-column]').getByRole('button', { name: '账户菜单' }).click()
            await accountMenu.getByText('测试成员').waitFor()
            expect(await accountMenu.getByText('企业平台').count()).toBe(0)
            await page.keyboard.press('Escape')
            await accountMenu.waitFor({ state: 'hidden' })
            const notify = () => page.evaluate(() => { window.dispatchEvent(new Event('market-changed')) })
            const open = page.locator('[data-navigation-column]').getByRole('button', { name: '市场', exact: true })
            await open.click()
            const sections = page.getByRole('navigation', { name: '市场' })
            const row = page.getByRole('article', { name: '会议纪要', exact: true })
            await row.getByRole('button', { name: '接入', exact: true }).press('Enter')
            const mine = sections.getByRole('button', { name: '会议纪要', exact: true })
            await mine.waitFor()
            await sections.getByRole('button', { name: '技能', exact: true }).click()
            const skill = page.getByRole('article', { name: '会议摘要', exact: true })
            await skill.getByRole('button', { name: '会议摘要' }).press('Enter')
            await page.getByText('SKILL.md', { exact: true }).waitFor()
            await page.getByText('first', { exact: true }).waitFor()
            await page.getByRole('button', { name: '查看原文' }).press('Enter')
            expect(await page.locator('pre').innerText()).toContain('name: meeting-minutes')
            await page.getByRole('button', { name: '安装 1.0' }).click()
            await page.getByText('已安装版本 1.0', { exact: true }).waitFor()
            await page.getByRole('button', { name: '技能', exact: true }).last().click()
            await page.getByRole('button', { name: '新建技能' }).press('Enter')
            const form = page.getByRole('dialog', { name: '新建本地技能' })
            await form.getByLabel('技能标识').fill('local-notes')
            await form.getByLabel('用途说明').fill('汇总我的笔记')
            await form.getByLabel('技能指令').fill('按日期排列笔记。')
            await form.getByRole('button', { name: '创建并启用' }).click()
            await page.getByRole('article', { name: 'local-notes' }).waitFor()
            publish(first, second)
            await notify()
            await skill.getByRole('button', { name: '有更新' }).hover()
            await page.getByText('已创建本地技能', { exact: true }).waitFor({ state: 'hidden' })
            await page.screenshot({ path: join(repository, '.artifacts/market-member-skills.png') })
            await skill.getByRole('button', { name: '有更新' }).press('Enter')
            await page.getByRole('button', { name: '更新 2.0' }).click()
            await page.getByText('已安装版本 2.0', { exact: true }).waitFor()
            await mine.click()
            await page.getByRole('button', { name: '在对话中使用' }).waitFor()
            expect(await page.getByRole('button', { name: '更新 2.0' }).count()).toBe(0)
            publish(second, second)
            await notify()
            await page.emulateMedia({ colorScheme: 'dark' })
            const update = page.getByRole('button', { name: '更新 2.0' })
            await update.hover()
            await page.getByText('更新完成', { exact: true }).waitFor({ state: 'hidden' })
            await page.screenshot({ path: join(repository, '.artifacts/market-member-update.png') })
            await update.press('Enter')
            await page.getByText('应用已更新', { exact: true }).waitFor()
            await page.getByText('已接入', { exact: true }).waitFor()
            expect((await distribution.app()).installation?.update).toBe(false)
            await page.getByRole('region', { name: '试试这些用法' }).getByRole('button').first().press('Enter')
            const composer = page.locator('[data-composer-input]')
            await composer.locator('[data-composer-chip="actvero.application"]').waitFor()
            expect(await composer.textContent()).toContain('整理会议')
            expect(errors).toEqual([])
            return
          }
          if (scenario === 'apps') {
            await page.locator('[data-navigation-column]').getByRole('button', { name: '市场', exact: true }).waitFor()
            const input = page.locator('[data-composer-input]')
            await page.locator('[data-expert-badge]').waitFor()
            await input.and(page.locator('[contenteditable="true"]')).click()
            await page.keyboard.insertText('原有草稿')
            await expect.poll(() => input.textContent()).toBe('原有草稿')
            const market = page.locator('[data-navigation-column]').getByRole('button', { name: '市场', exact: true })
            await market.click()
            const sections = page.getByRole('navigation', { name: '市场' })
            const search = page.getByRole('searchbox', { name: '搜索应用' })
            await search.fill('待办')
            const row = page.getByRole('article', { name: '会议纪要' })
            await row.getByRole('button', { name: '会议纪要' }).hover()
            const wave = row.locator('svg.ki-mic [data-p="wave-l"]')
            await expect.poll(() => wave.evaluate(el => getComputedStyle(el).opacity)).toBe('1')
            expect(await page.getByRole('article', { name: '文档审阅' }).count()).toBe(0)
            await row.getByRole('button', { name: '接入' }).press('Enter')
            const mine = sections.getByRole('button', { name: '会议纪要' })
            await mine.waitFor()
            expect((await apps.hostList()).map(app => app.name)).toEqual(['actvero-app-minutes'])
            await mine.click()
            const examples = page.getByRole('region', { name: '试试这些用法' })
            await examples.waitFor()
            const skills = page.getByRole('region', { name: '技能', exact: true })
            await skills.getByText('SKILL.md').waitFor()
            await page.getByText('此应用无需连接 MCP 服务。').waitFor()
            await skills.locator('summary').press('Enter')
            expect(await skills.locator('pre').innerText()).toContain('disable-model-invocation: true')
            await skills.locator('summary').click()
            await page.screenshot({ path: join(repository, '.artifacts/market-app-detail.png') })
            const history = page.locator('[data-window-history]')
            await history.getByRole('button', { name: /返回/ }).click()
            expect(await search.inputValue()).toBe('待办')
            await history.getByRole('button', { name: /前进/ }).click()
            await examples.waitFor()
            await skills.getByText('SKILL.md').waitFor()
            await page.emulateMedia({ colorScheme: 'dark' })
            await page.screenshot({ path: join(repository, '.artifacts/market-app-detail-dark.png') })
            await examples.getByRole('button').first().press('Enter')
            const chip = input.locator('[data-composer-chip="actvero.application"]')
            await chip.waitFor()
            await expect.poll(() => input.evaluate(el => el === document.activeElement)).toBe(true)
            expect(await input.textContent()).toContain('原有草稿')
            expect(await input.textContent()).toContain('把这份会议记录整理成决议和待办清单。')
            const option = page.getByRole('option', { name: /Fixture connector/ })
            const openAppMenu = async () => {
              await page.getByRole('button', { name: '添加文件或调用指令', exact: true }).click()
              await page.getByRole('option', { name: /^应用(?:\s|$)/ }).click()
              await option.locator('img').waitFor()
            }
            await openAppMenu()
            await option.click()
            await expect.poll(() => chip.count()).toBe(2)
            await expect.poll(() => chip.locator('img').evaluateAll(list => list.map(el => (el as HTMLImageElement).naturalWidth))).toEqual([192])
            expect(await chip.locator('img').getAttribute('src')).toBe(serviceIcon)
            await chip.locator('svg.ki-mic').waitFor()
            await page.getByText('应用已接入', { exact: true }).waitFor({ state: 'hidden' })
            await openAppMenu()
            await page.mouse.move(0, 0)
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-custom-avatar.png') })
            await page.keyboard.press('Escape')
            await option.waitFor({ state: 'hidden' })
            await input.press('End')
            await page.keyboard.insertText(' @Fixt')
            await option.locator('img').waitFor()
            await page.keyboard.press('Escape')
            for (let i = 0; i < 6; i++) await input.press('Backspace')
            await input.press('End')
            await expect.poll(() => input.evaluate(el => el === document.activeElement)).toBe(true)
            await page.keyboard.insertText(' @会议')
            await expect.poll(() => input.textContent()).toContain('@会议')
            await page.getByRole('option', { name: /会议纪要/ }).waitFor()
            await page.keyboard.press('Enter')
            await expect.poll(() => chip.count()).toBe(3)
            await market.click()
            await sections.getByRole('button', { name: 'Fixture connector' }).click()
            const services = page.getByRole('region', { name: 'MCP 服务' })
            const checkServiceSummary = async () => {
              await services.getByText('Fixture connector', { exact: true }).waitFor()
              await services.getByText('Streamable HTTP').waitFor()
              await services.getByText('已连接', { exact: true }).waitFor()
              expect(await services.locator('details').count()).toBe(0)
            }
            await checkServiceSummary()
            await page.screenshot({ path: join(repository, '.artifacts/market-app-service-dark.png') })
            await mine.click()
            await services.locator('summary').filter({ hasText: '关联 MCP 服务' }).press('Enter')
            await services.getByRole('button', { name: 'Fixture connector' }).click()
            await services.getByRole('button', { name: '解除关联' }).waitFor()
            await checkServiceSummary()
            await skills.getByText('SKILL.md').waitFor()
            await skills.locator('summary svg.ki-book-open').waitFor()
            await services.getByText('Fixture connector', { exact: true }).hover()
            await services.locator('img').waitFor()
            expect(await services.locator('svg.ki-plug').count()).toBe(0)
            await page.mouse.move(0, 0)
            await page.screenshot({ path: join(repository, '.artifacts/market-app-combined.png') })
            await page.emulateMedia({ colorScheme: 'light' })
            await checkServiceSummary()
            await page.screenshot({ path: join(repository, '.artifacts/market-app-combined-light.png') })
            await page.getByRole('button', { name: '在对话中使用' }).click()
            const confirm = page.getByRole('dialog', { name: '会议纪要' })
            await confirm.getByText('Fixture connector').waitFor()
            await confirm.getByRole('button', { name: '在本对话中启用并使用' }).click()
            await expect.poll(() => chip.count()).toBe(4)
            await market.click()
            await mine.click()
            await services.getByRole('button', { name: '解除关联' }).click()
            await services.getByText('此应用无需连接 MCP 服务。').waitFor()
            await page.getByRole('button', { name: '停用', exact: true }).click()
            await page.getByRole('button', { name: '启用', exact: true }).waitFor()
            expect(await apps.hostList()).toEqual([])
            await page.getByRole('button', { name: '启用', exact: true }).click()
            await page.getByRole('button', { name: '在对话中使用' }).waitFor()
            await page.getByRole('button', { name: '移除应用' }).click()
            await page.getByRole('dialog').getByRole('button', { name: '移除应用' }).click()
            await mine.waitFor({ state: 'hidden' })
            await sections.getByRole('button', { name: '应用', exact: true }).click()
            await search.fill('待办')
            await page.getByRole('button', { name: '添加自定义项' }).click()
            const form = page.getByRole('region', { name: '接入自定义 MCP' })
            await form.getByRole('radio', { name: 'STDIO', checked: true }).waitFor()
            await history.getByRole('button', { name: /返回/ }).click()
            expect(await search.inputValue()).toBe('待办')
            await history.getByRole('button', { name: /前进/ }).click()
            await form.getByPlaceholder('例如：项目知识库').fill('项目知识库')
            await form.getByPlaceholder(/例如 npx/).fill('npx')
            await form.getByRole('textbox', { name: '参数 1' }).fill('-y')
            const argsGroup = form.getByRole('group', { name: '启动参数' })
            const addArgument = argsGroup.getByRole('button', { name: '新增参数' })
            const bounds = await addArgument.boundingBox()
            const firstArg = await argsGroup.getByRole('textbox', { name: '参数 1' }).boundingBox()
            expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(firstArg!.y)
            expect(bounds!.x).toBeGreaterThan(firstArg!.x + firstArg!.width * 0.9)
            await addArgument.click()
            await expect.poll(() => argsGroup.getByRole('textbox', { name: '参数 2' }).evaluate(el => el === document.activeElement)).toBe(true)
            await form.getByRole('textbox', { name: '参数 2' }).fill('example-mcp')
            await form.getByRole('textbox', { name: '变量名 1' }).fill('PROJECT_HOME')
            await page.emulateMedia({ colorScheme: 'dark' })
            await page.mouse.move(0, 0)
            await page.getByText('应用已移除', { exact: true }).waitFor({ state: 'hidden' })
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-custom-stdio.png') })
            await form.getByRole('button', { name: '测试连接' }).click()
            await form.getByText('连接测试成功').waitFor()
            const tested = () => page.evaluate(() => JSON.parse(document.documentElement.dataset.customTest ?? '{}'))
            expect(await tested()).toMatchObject({ transport: 'stdio', args: ['-y', 'example-mcp'], env: {}, envPassthrough: ['PROJECT_HOME'] })
            await form.getByRole('radio', { name: 'Streamable HTTP' }).click()
            await form.getByRole('textbox', { name: '服务地址' }).fill('https://example.com/mcp')
            await form.getByRole('button', { name: '新增请求头' }).click()
            await form.getByRole('button', { name: '删除此行 2' }).click()
            await form.getByRole('textbox', { name: '自定义请求头 名称 1' }).fill('X-Project')
            await form.getByLabel('自定义请求头 值 1').fill('demo')
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts/market-custom-http.png') })
            await form.getByRole('button', { name: '测试连接' }).click()
            await form.getByText('连接测试成功').waitFor()
            expect(await tested()).toMatchObject({ transport: 'http', headers: { 'X-Project': 'demo' } })
            for (const key of ['command', 'args', 'env', 'envPassthrough', 'cwd']) expect(await tested()).not.toHaveProperty(key)
            await form.getByRole('combobox').selectOption('oauth')
            await form.getByRole('button', { name: '前往授权' }).waitFor()
            await form.getByRole('radio', { name: 'STDIO' }).click()
            expect(await form.getByRole('textbox', { name: '参数 2' }).inputValue()).toBe('example-mcp')
            await page.emulateMedia({ colorScheme: 'light' })
            await page.setViewportSize({ width: 390, height: 844 })
            await expect.poll(() => form.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
            await page.screenshot({ path: join(repository, '.artifacts/market-custom-narrow.png') })
            await page.setViewportSize({ width: 1440, height: 1000 })
            await form.getByRole('button', { name: '保存并启用' }).click()
            await page.getByRole('heading', { name: '项目知识库' }).waitFor()
            await services.getByText('项', { exact: true }).waitFor()
            await page.getByRole('button', { name: '管理自定义项' }).click()
            const edit = page.getByRole('region', { name: '配置 MCP' })
            expect(await edit.getByRole('textbox', { name: '变量名 1' }).inputValue()).toBe('PROJECT_HOME')
            await sections.getByRole('button', { name: '应用', exact: true }).click()
            await page.setViewportSize({ width: 390, height: 844 })
            await row.waitFor()
            await expect.poll(() => row.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
            await page.screenshot({ path: join(repository, '.artifacts/market-apps-mobile.png') })
            await page.setViewportSize({ width: 1440, height: 1000 })
            await search.fill('FFmpeg')
            const video = page.getByRole('article', { name: '视频处理' })
            await video.getByRole('button', { name: '设置', exact: true }).click()
            const device = page.getByRole('region', { name: '本机设置' })
            const guide = device.getByRole('button', { name: '安装指引' })
            const connect = page.getByRole('button', { name: '接入', exact: true })
            await guide.hover()
            await skills.getByText('actvero-app-video', { exact: true }).waitFor()
            expect(await connect.count()).toBe(0)
            expect(await examples.getByRole('button').first().isDisabled()).toBe(true)
            await page.getByText('应用已移除', { exact: true }).waitFor({ state: 'hidden' })
            await page.mouse.move(0, 0)
            await page.screenshot({ path: join(repository, '.artifacts/market-video-initial.png') })
            await guide.press('Enter')
            if (process.platform === 'darwin') {
              await page.evaluate(() => {
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                  writeText: async (text: string) => { document.documentElement.dataset.installClipboard = text },
                } })
              })
              await device.getByRole('button', { name: '复制安装命令' }).click()
              await expect.poll(() => page.evaluate(() => document.documentElement.dataset.installClipboard)).toBe('brew install ffmpeg')
            }
            await device.getByRole('button', { name: '打开 FFmpeg 下载页' }).click()
            await expect.poll(() => openedLinks).toEqual(['https://ffmpeg.org/download.html'])
            await page.mouse.move(0, 0)
            await page.screenshot({ path: join(repository, '.artifacts/market-video-setup.png') })
            await page.emulateMedia({ colorScheme: 'dark' })
            await device.getByRole('button', { name: '检测本机' }).click()
            await device.getByText(/未找到 FFmpeg/).waitFor()
            expect(await connect.count()).toBe(0)
            expect(await apps.hostList()).toEqual([])
            await page.mouse.move(0, 0)
            await page.screenshot({ path: join(repository, '.artifacts/market-video-missing.png') })
            await page.setViewportSize({ width: 390, height: 844 })
            await expect.poll(() => device.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
            await page.screenshot({ path: join(repository, '.artifacts/market-video-narrow.png') })
            if (process.platform !== 'win32') {
              await page.setViewportSize({ width: 1440, height: 1000 })
              mkdirSync(join(root, 'bin'), { recursive: true })
              const program = join(root, 'bin', 'ffmpeg')
              writeFileSync(program, '#!/bin/sh\nexit 1\n', { mode: 0o755 })
              const recheck = device.getByRole('button', { name: '重新检测' })
              await recheck.press('Enter')
              await device.getByText(/无法读取版本/).waitFor()
              writeFileSync(program, '#!/bin/sh\necho "ffmpeg version 7.1.1 fixture"\n')
              await recheck.click()
              await device.getByText('FFmpeg 7.1.1').waitFor()
              await connect.waitFor()
              await skills.getByText('actvero-app-video', { exact: true }).waitFor()
              await page.mouse.move(0, 0)
              await page.screenshot({ path: join(repository, '.artifacts/market-video-checked.png') })
              await connect.click()
              await sections.getByRole('button', { name: '视频处理' }).waitFor()
              await page.getByRole('button', { name: '在对话中使用' }).waitFor()
              await page.getByText('应用已接入', { exact: true }).waitFor({ state: 'hidden' })
              await page.mouse.move(0, 0)
              await page.screenshot({ path: join(repository, '.artifacts/market-video-ready.png') })
              await examples.getByRole('button').first().press('Enter')
              await expect.poll(() => input.textContent()).toContain('把这段视频压缩到 20 MB 以内')
              await expect.poll(() => chip.count()).toBe(5)
              await input.press('End')
              await page.keyboard.insertText(' @视频')
              await page.getByRole('option', { name: /视频处理/ }).waitFor()
              await page.keyboard.press('Escape')
            }
            for (const [index, action] of ['去试试', '列出项目的待办事项'].entries()) {
              if (!await sections.isVisible()) await market.click()
              await sections.getByRole('button', { name: 'Fixture connector' }).click()
              await page.getByRole('button', { name: '管理连接' }).click()
              await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click()
              await expect.poll(() => chip.locator('img').count()).toBe(2 + index)
              expect(await chip.last().locator('img').getAttribute('src')).toBe(serviceIcon)
            }
            expect(await input.textContent()).toContain('列出项目的待办事项')
            expect(errors).toEqual([])
            expect(messages.filter(message => message.includes('did not activate'))).toEqual([])
            return
          }
          if (scenario === 'rail') {
            const column = page.locator('[data-navigation-column]')
            const settings = column.getByRole('button', { name: '设置', exact: true })
            const market = column.getByRole('button', { name: '市场', exact: true })
            const account = column.getByRole('button', { name: '账户菜单', exact: true })
            await account.waitFor()
            const icons = column.locator('svg.ki[data-trigger="hover"]')
            const library = column.getByRole('button', { name: '资料库', exact: true })
            await library.locator('svg.ki[data-trigger="hover"]').waitFor()
            expect(await icons.count()).toBe(8)
            const teeth = settings.locator('[data-p="teeth"]')
            const rotation = () => teeth.evaluate(el => getComputedStyle(el).transform)
            expect(await rotation()).toBe('none')
            expect((await market.boundingBox())!.y).toBeLessThan((await settings.boundingBox())!.y)
            expect((await settings.boundingBox())!.y).toBeLessThan((await account.boundingBox())!.y)
            await market.hover()
            expect(await market.locator('[data-p="p0"]').evaluate((el) => {
              const { animationDuration, animationDelay } = getComputedStyle(el)
              return [animationDuration, animationDelay]
            })).toEqual(['0.7s', '0.08s'])
            await column.getByRole('button', { name: '插件', exact: true }).click()
            const plugins = page.locator('[data-plugin-panel]')
            await plugins.getByRole('tab', { name: '连接器', exact: true }).click()
            const feishu = plugins.locator('[data-connector="feishu"]')
            await feishu.getByRole('button', { name: '安装 飞书', exact: true }).waitFor()
            await feishu.getByRole('button', { name: '打开 飞书', exact: true }).press('Enter')
            await plugins.locator('[data-connector-page="feishu"]').waitFor()
            await plugins.getByRole('button', { name: '返回 连接器', exact: true }).click()
            await plugins.getByRole('button', { name: '添加 MCP 服务器', exact: true }).waitFor()
            await market.click()
            const sections = page.getByRole('navigation', { name: '市场', exact: true })
            await sections.waitFor()
            await page.getByRole('article', { name: '会议纪要' }).waitFor()
            const appsTab = sections.getByRole('button', { name: '应用', exact: true })
            await appsTab.hover()
            const tile = appsTab.locator('.ki-layout-grid [data-p="p1"]')
            const timing = () => tile.evaluate((el) => {
              const { animationDuration, animationDelay } = getComputedStyle(el)
              return [animationDuration, animationDelay]
            })
            expect(await timing()).toEqual(['0.45s', '0.06s'])
            await sections.getByRole('button', { name: '工作台', exact: true }).locator('svg.ki-grid-2x2-plus').waitFor()
            await page.emulateMedia({ reducedMotion: 'reduce' })
            expect(await timing()).toEqual(['0s', '0s'])
            await page.emulateMedia({ reducedMotion: 'no-preference' })
            await sections.getByRole('button', { name: '技能', exact: true }).click()
            await page.getByRole('heading', { name: '技能', exact: true }).waitFor()
            await page.getByText('Fixture skill', { exact: true }).first().waitFor()
            expect(await page.getByRole('button', { name: '添加技能', exact: true }).count()).toBe(0)
            await sections.getByRole('button', { name: '应用', exact: true }).click()
            await page.getByRole('article', { name: 'Fixture connector' }).waitFor()
            await settings.hover()
            await page.getByRole('tooltip').filter({ hasText: '设置' }).waitFor()
            await expect.poll(rotation).not.toBe('none')
            expect(await teeth.evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0.6s')
            await page.screenshot({ path: join(repository, '.artifacts/market-sidebar.png') })
            await settings.click()
            const dialog = page.locator('[data-shortcut-modal="settings"]')
            await dialog.waitFor()
            await page.keyboard.press('Escape')
            await dialog.waitFor({ state: 'hidden' })
            await sections.waitFor()
            await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
            await market.hover()
            await page.getByRole('tooltip').filter({ hasText: '市场' }).waitFor()
            await settings.hover()
            await page.getByRole('tooltip').filter({ hasText: '设置' }).waitFor()
            expect(await rotation()).toBe('none')
            expect(await settings.locator('svg').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
            await page.screenshot({ path: join(repository, '.artifacts/market-sidebar-dark.png') })
            await account.click()
            const accountMenu = page.getByRole('menu')
            await accountMenu.waitFor()
            await page.keyboard.press('Escape')
            await accountMenu.waitFor({ state: 'hidden' })
            await page.setViewportSize({ width: 390, height: 844 })
            await sections.waitFor({ state: 'hidden' })
            await page.locator('[data-navigation-toolbar] [aria-controls="sidebar-module"]').click()
            await sections.getByRole('button', { name: '技能', exact: true }).click()
            await sections.waitFor({ state: 'hidden' })
            await page.getByRole('heading', { name: '技能', exact: true }).waitFor()
            expect(errors).toEqual([])
            expect(messages.filter(message => message.includes('did not activate'))).toEqual([])
            return
          }
          if (scenario === 'create') {
            const capabilityCenter = page.getByRole('button', { name: '能力中心', exact: true })
            await capabilityCenter.waitFor()
            await connectFreshWorkspaceZh(page, root)
            const input = page.locator('[data-composer-input]')
            const prompt = '帮我创建一个【专家类型】专家，负责【主要工作】，输出【期望的结果】。'
            const checkToolbarAction = async (button: Locator, border: 'none' | 'solid') => {
              await button.waitFor()
              expect(await button.locator('svg').count()).toBe(0)
              expect(await button.evaluate((el) => {
                const style = getComputedStyle(el)
                return {
                  border: style.borderTopStyle,
                  filled: style.backgroundColor !== 'rgba(0, 0, 0, 0)',
                  height: el.getBoundingClientRect().height,
                }
              })).toEqual({ border, filled: border === 'none', height: 32 })
            }
            for (const theme of ['light', 'dark'] as const) {
              await page.emulateMedia({ colorScheme: theme })
              const prefix = theme === 'dark' ? 'Keep this draft' : ''
              await writeComposerDraft(page, input, prefix)
              await capabilityCenter.click()
              await page.getByRole('tab', { name: '技能', exact: true }).click()
              await checkToolbarAction(page.getByRole('button', { name: '添加技能', exact: true }), 'none')
              await page.getByRole('tab', { name: '连接器', exact: true }).click()
              await checkToolbarAction(page.getByRole('button', { name: '自定义 MCP', exact: true }), 'none')
              await page.getByRole('tab', { name: '专家', exact: true }).click()
              const createExpert = page.getByRole('button', { name: '创建专家', exact: true })
              await checkToolbarAction(page.getByRole('button', { name: '导入专家', exact: true }), 'solid')
              await checkToolbarAction(createExpert, 'none')
              if (theme === 'light') await createExpert.click()
              else await createExpert.press('Enter')
              const creator = page.getByRole('dialog', { name: '创建专家', exact: true })
              await creator.getByRole('button', { name: '在 Harness 中创建', exact: true }).waitFor()
              expect(await createExpert.isVisible()).toBe(true)
              await page.evaluate(() => {
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                  writeText: async (text: string) => { document.documentElement.dataset.expertCreationClipboard = text },
                } })
              })
              await creator.getByRole('button', { name: '交给其他 Agent', exact: true }).click()
              await expect.poll(() => page.evaluate(() => document.documentElement.dataset.expertCreationClipboard),
                { timeout: 10000 }).toBeTruthy()
              const handoff = await page.evaluate(() => document.documentElement.dataset.expertCreationClipboard)
              expect(handoff).toContain('ExpertManifest v1 JSON')
              expect(handoff).toContain('先提问并等待我的回答')
              expect(handoff).toContain('能力中心 → 专家 → 导入专家')
              const skillPath = handoff?.match(/专家创建 Skill：([^\n]+)/u)?.[1]
              expect(skillPath).toBeTruthy()
              expect(readFileSync(skillPath!, 'utf8')).toContain('name: expert-creator')
              expect(handoff).toContain('connection.json')
              expect(await createExpert.isVisible()).toBe(true)
              expect(await creator.isVisible()).toBe(true)
              await page.evaluate(() => {
                Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                  writeText: async () => { throw new Error('clipboard denied') },
                } })
              })
              await creator.getByRole('button', { name: '交给其他 Agent', exact: true }).click()
              await page.getByText('复制失败，请允许剪贴板访问后重试', { exact: true }).waitFor()
              expect(await creator.isVisible()).toBe(true)
              await page.setViewportSize({ width: 390, height: 844 })
              expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
              await page.screenshot({ animations: 'disabled', path: join(repository, `.artifacts/expert-creator-${theme}.png`) })
              await page.setViewportSize({ width: 1440, height: 1000 })
              await creator.getByRole('button', { name: '在 Harness 中创建', exact: true }).click()
              await creator.waitFor({ state: 'hidden' })
              const skillLabel = input.locator('[data-composer-chip="skill"]').getByText('expert-creator', { exact: true })
              await skillLabel.waitFor()
              const draft = `${prefix ? prefix + ' ' : ''}expert-creator ${prompt}`
              await expect.poll(() => input.textContent()).toBe(draft)
              await expect.poll(() => input.evaluate(el => el === document.activeElement)).toBe(true)
              await page.keyboard.insertText('请用中文。')
              await expect.poll(() => input.textContent()).toBe(`${draft}请用中文。`)
            }
            expect(errors).toEqual([])
            return
          }
          await page.getByRole('button', { name: 'Capability Center', exact: true }).waitFor()
          await page
            .getByRole('button', { name: 'Capability Center', exact: true })
            .click({ timeout: 20000 })
          await page.getByRole('button', { name: 'Fixture expert', exact: true }).waitFor()
          expect(await page.locator('[data-actvero-default-mark]').count()).toBe(0)
          expect(await page.locator('#sidebar-conversations').isVisible()).toBe(false)
          const catalog = page.locator('section > [aria-busy]').filter({ has: page.getByRole('button', { name: 'Fixture expert', exact: true }) })
          await page.evaluate(() => window.dispatchEvent(new Event('actvero-fixture-expert-refresh')))
          await expect.poll(() => catalog.getAttribute('aria-busy', { timeout: 500 })).toBe('true')
          expect(await page.getByRole('button', { name: 'Fixture expert', exact: true }).isVisible()).toBe(true)
          expect(await page.getByRole('status', { name: 'Loading…', exact: true }).count()).toBe(0)
          await page.evaluate(() => window.dispatchEvent(new Event('actvero-fixture-expert-refresh-done')))
          await expect.poll(() => catalog.getAttribute('aria-busy')).toBe('false')
          for (const theme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: theme })
            await page.getByRole('tab', { name: 'Skills', exact: true }).click()
            await page.getByRole('button', { name: /Fixture skill.*A display fixture/ }).waitFor()
            await page.getByRole('button', { name: /Fixture skill.*A display fixture/ }).click()
            await page.getByRole('dialog').waitFor()
            await page.keyboard.press('Escape')
            await page.getByRole('dialog').waitFor({ state: 'hidden' })
            await page.getByRole('tab', { name: 'Connectors', exact: true }).click()
            await page.locator('button:not([aria-haspopup])').getByText('Fixture connector', { exact: true }).waitFor()
            await page.evaluate(() => {
              window.dispatchEvent(new Event('actvero-fixture-refresh'))
            })
            await page.getByRole('status', { name: 'Loading…', exact: true }).waitFor()
            await page.getByRole('status', { name: 'Loading…', exact: true }).waitFor({ state: 'hidden' })
            await page.locator('button:not([aria-haspopup])').getByText('Fixture connector', { exact: true }).waitFor()
            await page.screenshot({
              animations: 'disabled',
              path: join(repository, '.artifacts', `actvero-connectors-${theme}.png`),
            })
            await page.getByRole('tab', { name: 'Local connectors', exact: true }).click()
            await page.getByRole('button', { name: 'Details Local fixture', exact: true }).waitFor()
            expect(
              await page
                .locator('button:not([aria-haspopup])')
                .getByText('Fixture connector', { exact: true })
                .isVisible(),
            ).toBe(false)
            expect(await page.getByRole('switch', { name: 'Enable Local fixture', exact: true }).isDisabled()).toBe(
              false,
            )
            await page.screenshot({
              animations: 'disabled',
              path: join(repository, '.artifacts', `actvero-local-connectors-${theme}.png`),
            })
            await page.getByRole('tab', { name: 'Platform connectors', exact: true }).click()
            await page.locator('button:not([aria-haspopup])').getByText('Fixture connector', { exact: true }).waitFor()
            await page.getByRole('tab', { name: 'Experts', exact: true }).click()
            await page.getByRole('button', { name: 'Fixture expert', exact: true }).waitFor()
          }
          // Verify the rendered menu anchor is inside the card, before its primary action.
          // A menu button can exist in the DOM but be clipped by a wrongly positioned wrapper.
          const checkMenu = async (
            name: string,
            primaryRole: 'button' | 'switch',
            primaryName: string,
            entries: string[],
            shot: string,
          ) => {
            const card = page
              .locator('article')
              .filter({ has: page.getByText(name, { exact: true }) })
              .first()
            const trigger = card.locator('button[aria-haspopup="menu"]')
            await card.hover()
            await expect.poll(() => trigger.evaluate(el => getComputedStyle(el.parentElement!).opacity)).toBe('1')
            const bounds = await card.boundingBox(),
              menu = await trigger.boundingBox(),
              primary = await card.getByRole(primaryRole, { name: primaryName, exact: true }).boundingBox()
            expect(bounds).not.toBeNull()
            expect(menu).not.toBeNull()
            expect(primary).not.toBeNull()
            expect(menu!.x).toBeGreaterThanOrEqual(bounds!.x)
            expect(menu!.y).toBeGreaterThanOrEqual(bounds!.y)
            expect(menu!.y + menu!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height)
            expect(menu!.x + menu!.width).toBeLessThanOrEqual(primary!.x)
            expect(Math.abs(menu!.y + menu!.height / 2 - primary!.y - primary!.height / 2)).toBeLessThanOrEqual(5)
            await trigger.click()
            for (const name of entries) await page.getByRole('menuitem', { name, exact: true }).waitFor()
            await page.screenshot({ animations: 'disabled', path: join(repository, '.artifacts', shot + '.png') })
            await page.keyboard.press('Escape')
            await page.getByRole('menu').waitFor({ state: 'hidden' })
            // Keyboard focus also reveals the auxiliary action without a mouse hover.
            await page.mouse.move(0, 0)
            await trigger.focus()
            await expect.poll(() => trigger.evaluate(el => getComputedStyle(el.parentElement!).opacity)).toBe('1')
          }
          const checkRemoval = async (name: string, action: string, counter: string, shot: string) => {
            const card = page.locator('article').filter({ has: page.getByText(name, { exact:true }) }).first()
            const trigger = card.locator('button[aria-haspopup="menu"]')
            const count = () => page.evaluate(key => Number(document.documentElement.dataset[key] ?? 0), counter)
            const before = await count()
            await trigger.click()
            await page.getByRole('menuitem', { name:action,exact:true }).click()
            const dialog = page.getByRole('dialog')
            await dialog.getByText(name, { exact:true }).waitFor()
            expect(await count()).toBe(before)
            await page.screenshot({ animations:'disabled',path:join(repository,'.artifacts',shot+'.png') })
            await page.keyboard.press('Escape')
            await dialog.waitFor({ state:'hidden' })
            expect(await count()).toBe(before)
            await trigger.press('Enter')
            await page.getByRole('menuitem', { name:action,exact:true }).click()
            await dialog.getByRole('button', { name:action,exact:true }).click()
            await expect.poll(count).toBe(before+1)
            await dialog.getByRole('button', { name:'Cancel',exact:true }).waitFor()
            expect(await card.isVisible()).toBe(true)
            await dialog.getByRole('button', { name:'Cancel',exact:true }).click()
          }
          for (const theme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: theme })
            await page.getByRole('tab', { name: 'Experts', exact: true }).click()
            await page.getByRole('tab', { name: 'My experts', exact: true }).click()
            await checkMenu(
              'Fixture expert',
              'button',
              'Summon expert Fixture expert',
              ['Details', 'Export', 'Delete'],
              `actvero-expert-menu-${theme}`,
            )
            await checkRemoval('Fixture expert','Delete','expertRemovals',`actvero-expert-confirmation-${theme}`)
            await page.getByRole('tab', { name: 'Skills', exact: true }).click()
            await page.getByRole('tab', { name: 'Local skills', exact: true }).click()
            await checkMenu(
              'Fixture skill',
              'switch',
              'Disable skill Fixture skill',
              ['View', 'Uninstall'],
              `actvero-skill-menu-${theme}`,
            )
            await checkRemoval('Fixture skill','Uninstall','skillRemovals',`actvero-skill-confirmation-${theme}`)
            await page.getByRole('tab', { name: 'Connectors', exact: true }).click()
            await page.getByRole('tab', { name: 'Local connectors', exact: true }).click()
            await checkMenu(
              'Local fixture',
              'switch',
              'Enable Local fixture',
              ['Configure MCP', 'Remove'],
              `actvero-connector-menu-${theme}`,
            )
            await checkRemoval('Local fixture','Remove','connectorRemovals',`actvero-connector-confirmation-${theme}`)
          }
          await page.getByRole('tab', { name: 'Experts', exact: true }).click()
          await page.getByRole('button', { name: 'Import expert', exact: true }).click()
          await page.getByRole('dialog', { name: 'Confirm expert import' }).waitFor()
          await page.getByText('Version 1.0.0 → 1.1.0', { exact: true }).waitFor()
          await page.getByRole('button', { name:'Confirm update',exact:true }).waitFor()
          await page.getByText('Reuse existing', { exact: true }).waitFor()
          await page.getByText('Install / save template', { exact: true }).waitFor()
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-expert-zip-preview.png'),
          })
          await page.getByRole('button', { name: 'Cancel', exact: true }).click()
          await page.getByRole('dialog').waitFor({ state: 'hidden' })
          await page.getByRole('tab', { name: 'Connectors', exact: true }).click()
          await page.getByRole('tab', { name: 'Platform connectors', exact: true }).click()
          await page.locator('button:not([aria-haspopup])').getByText('Fixture connector', { exact: true }).waitFor()
          await page.evaluate(() => {
            window.dispatchEvent(new Event('actvero-fixture-fail'))
          })
          await page.getByText('Operation failed. Try again.', { exact: true }).waitFor()
          expect(
            await page.locator('button:not([aria-haspopup])').getByText('Fixture connector', { exact: true }).count(),
          ).toBe(1)
          await page.evaluate(() => {
            window.dispatchEvent(new Event('actvero-fixture-storage'))
          })
          await page
            .getByText('Unable to decrypt local connector configuration. The original is preserved.', { exact: true })
            .waitFor()
          expect(
            await page.locator('button:not([aria-haspopup])').getByText('Fixture connector', { exact: true }).count(),
          ).toBe(1)
          await page.getByRole('button', { name: 'Home', exact: true }).click()
          await page.locator('#sidebar-conversations')
            .getByRole('button', { name: /^New Session$/i })
            .first()
            .click()
          if (await page.getByRole('textbox', { name: 'Choose workspace', exact: true }).count())
            await page.getByRole('textbox', { name: 'Choose workspace', exact: true }).click()
          else await page.getByRole('button', { name: 'Add workspace', exact: true }).click()
          const picker = page.getByRole('dialog', { name: 'Select Workspace Directory', exact: true })
          await picker.waitFor()
          await picker.getByRole('button', { name: 'Edit path', exact: true }).click()
          const pathInput = picker.getByRole('textbox', { name: 'Edit path', exact: true })
          await pathInput.fill(join(root, 'workspace'))
          await pathInput.press('Enter')
          await pathInput.waitFor({ state: 'hidden' })
          await picker.getByRole('button', { name: 'Open', exact: true }).click()
          await picker.waitFor({ state: 'hidden' })
          await page.locator('[data-composer-input]').waitFor()
          await page.getByRole('button', { name: 'Fixture expert', exact: true }).waitFor()
          const heading = page.getByRole('heading', { name: 'What shall we do together?', exact: true })
          await heading.waitFor()
          expect(await page.getByText('Preview', { exact: true }).count()).toBe(0)
          for (const theme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: theme })
            for (const width of [1440, 900, 650]) {
              await page.setViewportSize({ width, height: 700 })
              // Read both rectangles in one layout sample; sidebar transitions can run between two RPCs.
              const measure = () => heading.evaluate((element) => {
                const title = element.getBoundingClientRect(), card = document.querySelector('[data-composer-card]')!.getBoundingClientRect()
                return { title: { x:title.x,width:title.width },card:{ x:card.x,width:card.width } }
              })
              let geometry = await measure()
              await expect.poll(async () => {
                geometry = await measure()
                return Math.abs(geometry.title.x + geometry.title.width / 2 - geometry.card.x - geometry.card.width / 2)
              }).toBeLessThan(2)
              expect(geometry.title.x).toBeGreaterThanOrEqual(0)
              expect(geometry.title.x + geometry.title.width).toBeLessThanOrEqual(width)
              const styles = await heading.evaluate((element) => {
                const style = getComputedStyle(element)
                return { fontSize: style.fontSize, lineHeight: style.lineHeight, fontWeight: style.fontWeight }
              })
              expect(styles).toEqual({ fontSize: '26px', lineHeight: '32px', fontWeight: '500' })
              await page.screenshot({
                animations: 'disabled',
                path: join(repository, '.artifacts', `actvero-hero-${theme}-${width}.png`),
              })
            }
          }
          await page.setViewportSize({ width: 1440, height: 1000 })
          const permission = page.getByRole('button', { name: 'Access mode, current: Workspace Write', exact: true })
          const expertBadge = page.locator('[data-expert-badge]')
          await permission.waitFor()
          await expect
            .poll(() =>
              page.evaluate(() => {
                const expert = document.querySelector('[data-expert-badge]')?.getBoundingClientRect()
                const access = document
                  .querySelector('button[aria-label="Access mode, current: Workspace Write"]')
                  ?.getBoundingClientRect()
                return !!expert && !!access && access.right < expert.left
              }),
            )
            .toBe(true)
          await expect.poll(() => permission.getByText('Workspace Write', { exact: true }).isVisible()).toBe(true)
          await page.locator('[data-composer-input]').click()
          await page.keyboard.insertText('/')
          await page.getByRole('option', { name: /^Skills(?:\s|$)/ }).click()
          await page.getByRole('option', { name: /^Fixture skill/ }).waitFor()
          await page.getByRole('option', { name: /^directory-fixture/ }).waitFor()
          expect(await page.getByRole('option', { name: /Manage experts/ }).count()).toBe(0)
          await page.keyboard.press('Escape')
          await page.getByRole('option', { name: /^Fixture skill/ }).waitFor({ state: 'hidden' })
          // Both /skill and the native slash source insert the same badge; typing resumes to its right.
          await writeComposerDraft(page, page.locator('[data-composer-input]'), 'existing draft')
          await page.getByRole('button', { name: 'Add files or run commands', exact: true }).click()
          await page.getByRole('option', { name: /^Skills(?:\s|$)/ }).click()
          await page.getByRole('option', { name: /^directory-fixture/ }).click()
          await page.locator('[data-composer-chip="skill"]').waitFor()
          expect(
            await page
              .locator('[data-composer-chip="skill"] > span')
              .evaluate(element => getComputedStyle(element).color),
          ).toBe(await page.locator('[data-composer-input]').evaluate(element => getComputedStyle(element).color))
          await page.keyboard.insertText('right')
          await expect
            .poll(() => page.locator('[data-composer-input]').textContent())
            .toBe('existing draft directory-fixture right')
          await page.keyboard.insertText(' /fixture-skill')
          await page.getByRole('option', { name: /^fixture-skill(?:\s|$)/ }).click()
          await expect.poll(() => page.locator('[data-composer-chip="skill"]').count()).toBe(2)
          await page.keyboard.insertText('tail')
          await expect
            .poll(() => page.locator('[data-composer-input]').textContent())
            .toBe('existing draft directory-fixture right fixture-skill tail')
          const chip = page.locator('[data-composer-chip="skill"]').first()
          await chip.hover()
          await chip.getByRole('button', { name: 'directory-fixture ×', exact: true }).click()
          await expect.poll(() => page.locator('[data-composer-chip="skill"]').count()).toBe(1)
          await page.keyboard.press('ControlOrMeta+z')
          await expect.poll(() => page.locator('[data-composer-chip="skill"]').count()).toBe(2)
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-skill-badges.png'),
          })
          await writeComposerDraft(page, page.locator('[data-composer-input]'), '')
          // Directory skills are visible without import and expose original-file preview, not uninstall.
          await page.getByRole('button', { name: 'Capability Center', exact: true }).click()
          await page.getByRole('tab', { name: 'Skills', exact: true }).click()
          await page.getByRole('tab', { name: 'Local skills', exact: true }).click()
          await page.getByRole('button', { name: /^directory-fixture Local skill for browser verification/ }).click()
          const directoryDetails = page.getByRole('dialog', { name: 'directory-fixture', exact: true })
          await directoryDetails.waitFor()
          await directoryDetails.getByRole('button', { name: 'View file', exact: true }).waitFor()
          expect(await directoryDetails.getByRole('button', { name: 'Uninstall', exact: true }).count()).toBe(0)
          expect(
            await directoryDetails
              .getByText(realpathSync(join(root, 'workspace', '.agents', 'skills', 'directory-fixture', 'SKILL.md')), {
                exact: true,
              })
              .count(),
          ).toBe(1)
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-directory-skill.png'),
          })
          await directoryDetails.getByRole('button', { name: 'View file', exact: true }).click()
          await page.locator('[data-textpreview-body]').waitFor()
          await expect
            .poll(async () =>
              (await page.locator('[data-textpreview-body]').innerText()).includes(
                'Read only verification instructions.',
              ),
            )
            .toBe(true)
          await page.getByRole('button', { name: 'Capability Center', exact: true }).click()
          await page.getByRole('tab', { name: 'Skills', exact: true }).click()
          await page.getByRole('tab', { name: 'Local skills', exact: true }).click()
          await page.getByRole('button', { name: 'Use skill directory-fixture', exact: true }).click()
          await page.locator('[data-composer-input]').waitFor()
          await expect.poll(() => page.locator('[data-composer-chip="skill"]').count()).toBe(1)
          await page.keyboard.insertText('manager')
          await expect.poll(() => page.locator('[data-composer-input]').textContent()).toBe('directory-fixture manager')
          await writeComposerDraft(page, page.locator('[data-composer-input]'), '')
          const collapseRight = page.getByRole('button', { name: 'Collapse right sidebar', exact: true })
          if (await collapseRight.isVisible()) await collapseRight.click()
          await page.getByRole('button', { name: 'Add files or run commands', exact: true }).click()
          await page.getByRole('option', { name: /^Connectors(?:\s|$)/ }).click()
          await page.getByRole('option', { name: /^Fixture connector/ }).waitFor()
          expect(await page.getByRole('option', { name: /Manage experts/ }).count()).toBe(0)
          const required = page.getByRole('switch', { name: 'Fixture connector', exact: true }),
            optional = page.getByRole('switch', { name: 'Optional connector', exact: true })
          await expect.poll(() => required.getAttribute('aria-checked')).toBe('true')
          expect(await required.isDisabled()).toBe(true)
          await optional.click()
          await expect.poll(() => optional.getAttribute('aria-checked')).toBe('false')
          expect(await page.getByRole('listbox').count()).toBeGreaterThan(0)
          const rect = await page.getByRole('listbox').last().boundingBox()
          expect(rect?.x).toBeGreaterThanOrEqual(0)
          expect((rect?.x ?? 0) + (rect?.width ?? 0)).toBeLessThanOrEqual(1440)
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-selector.png'),
          })
          await page.mouse.click(1100, 150)
          await page.getByRole('option', { name: /^Fixture connector/ }).waitFor({ state: 'hidden' })
          await page.setViewportSize({ width: 900, height: 700 })
          await page.getByRole('button', { name: 'Add files or run commands', exact: true }).click()
          await page.getByRole('option', { name: /^Experts(?:\s|$)/ }).click()
          await page.getByRole('option', { name: /^Fixture expert/ }).waitFor()
          await page.getByText('Recently summoned', { exact: true }).waitFor()
          const avatar = page.getByRole('option', { name: 'Fixture expert', exact: true }).locator('img')
          await expect
            .poll(() =>
              avatar.evaluate(
                image => image instanceof HTMLImageElement && image.complete && image.naturalWidth === 32,
              ),
            )
            .toBe(true)
          const fallback = page
            .getByRole('option', { name: 'Default portrait expert', exact: true })
            .locator('[aria-hidden="true"]')
          expect(await fallback.innerText()).toBe('D')
          expect(await avatar.evaluate(image => image.parentElement!.getBoundingClientRect().width)).toBe(24)
          expect(await page.getByRole('option', { name: /Standard mode|Manage experts/ }).count()).toBe(0)
          const expertRect = await page.getByRole('listbox').last().boundingBox()
          expect(expertRect?.x).toBeGreaterThanOrEqual(0)
          expect(expertRect?.y).toBeGreaterThanOrEqual(0)
          expect((expertRect?.x ?? 0) + (expertRect?.width ?? 0)).toBeLessThanOrEqual(900)
          expect((expertRect?.y ?? 0) + (expertRect?.height ?? 0)).toBeLessThanOrEqual(700)
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-expert-selector-narrow.png'),
          })
          await page.keyboard.press('Escape')
          await page.getByRole('option', { name: /^Fixture expert/ }).waitFor({ state: 'hidden' })
          const updateDialog = page.getByRole('dialog', { name: 'Update expert', exact: true })
          for (const count of [1, 2, 3]) {
            await expertBadge.getByRole('button', { name: 'Fixture expert', exact: true }).click()
            await page.getByRole('option', { name: 'Platform fixture', exact: true }).click()
            await expect.poll(() => page.locator('html').getAttribute('data-expert-plan-count')).toBe(String(count))
            if (count <= 2) {
              await updateDialog.getByText('Version 1.0.0 → 1.1.0', { exact: true }).waitFor()
              expect(await page.locator('html').getAttribute('data-expert-staged-release')).toBeNull()
              expect(await page.locator('html').getAttribute('data-expert-remote-summons')).toBeNull()
              await updateDialog.getByRole('button', { name: count === 1 ? 'Cancel' : 'Update and summon', exact: true }).click()
              await updateDialog.waitFor({ state: 'hidden' })
            }
            await page.getByRole('option', { name: 'Platform fixture', exact: true }).waitFor({ state: 'hidden' })
          }
          expect(await page.locator('html').getAttribute('data-expert-staged-release')).toBe('fixture-release')
          expect(await page.locator('html').getAttribute('data-expert-summoned-release')).toBe('fixture-release')
          expect(await page.locator('html').getAttribute('data-expert-remote-summons')).toBe('2')
          for (const [code, message] of [
            ['expert_remote_cache_stale', 'Local expert preparation is outdated. Refresh platform experts and summon again.'],
            ['expert_remote_checksum', 'Expert release validation failed. Contact your administrator.'],
          ] as const) {
            await page.evaluate(code => window.dispatchEvent(new CustomEvent('actvero-fixture-expert-error', { detail: code })), code)
            await expertBadge.getByRole('button', { name: 'Fixture expert', exact: true }).click()
            await page.getByRole('option', { name: 'Platform fixture', exact: true }).click()
            await page.getByText(message, { exact: true }).waitFor()
            await page.keyboard.press('Escape')
          }
          await page.evaluate(() => window.dispatchEvent(new CustomEvent('actvero-fixture-expert-error', { detail: '' })))
          await page.setViewportSize({ width: 450, height: 700 })
          await expect.poll(() => permission.getByText('Workspace Write', { exact: true }).isVisible()).toBe(false)
          await expect.poll(() => expertBadge.getByText('Fixture expert', { exact: true }).isVisible()).toBe(false)
          const compactExpert = await expertBadge.boundingBox(),
            compactPermission = await permission.boundingBox()
          expect(compactExpert).toMatchObject({ width: 28, height: 28 })
          const compactGap = compactExpert!.x - compactPermission!.x - compactPermission!.width
          expect(compactGap).toBeGreaterThan(0)
          expect(compactGap).toBeLessThanOrEqual(6)
          expect(await permission.locator('svg:visible').count()).toBe(1)
          await permission.hover()
          await page.getByRole('tooltip', { name: 'Access mode, current: Workspace Write', exact: true }).waitFor()
          await permission.click()
          await page.getByRole('menuitem', { name: 'Read Only', exact: true }).waitFor()
          const menu = await page.getByRole('menu').boundingBox()
          expect(menu!.x).toBeGreaterThanOrEqual(0)
          expect(menu!.y).toBeGreaterThanOrEqual(0)
          expect(menu!.x + menu!.width).toBeLessThanOrEqual(450)
          expect(menu!.y + menu!.height).toBeLessThanOrEqual(700)
          await page.keyboard.press('Escape')
          await page.getByRole('menu').waitFor({ state: 'hidden' })
          await permission.click()
          await page.getByRole('menu').waitFor()
          await page.mouse.click(400, 100)
          await page.getByRole('menu').waitFor({ state: 'hidden' })
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-expert-permission-compact.png'),
          })
          await page.setViewportSize({ width: 900, height: 700 })
          await expect.poll(() => permission.getByText('Workspace Write', { exact: true }).isVisible()).toBe(true)
          const input = page.locator('[data-composer-input]')
          await writeComposerDraft(page, input, 'Keep this draft')
          await expect.poll(() => input.innerText()).toBe('Keep this draft')
          const badge = page.locator('[data-expert-badge]')
          const expertTrigger = badge.getByRole('button', { name: 'Fixture expert', exact: true })
          const expertName = badge.getByText('Fixture expert', { exact: true })
          const stopExpert = page.getByRole('option', { name: 'Stop using this expert', exact: true })
          for (const theme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: theme })
            await page.setViewportSize({ width: 900, height: 700 })
            await expertName.waitFor()
            expect((await expertTrigger.boundingBox())?.height).toBe((await permission.boundingBox())?.height)
            await expertTrigger.click()
            await page.getByRole('option', { name: /^Fixture expert/ }).waitFor()
            await page.getByRole('option', { name: /^Fixture expert/ }).click()
            await page.getByRole('option', { name: /^Fixture expert/ }).waitFor({ state: 'hidden' })
            expect(await input.innerText()).toBe('Keep this draft')
            await badge.hover()
            const remove = badge.getByRole('button', { name: 'Stop using this expert', exact: true })
            await expect
              .poll(() =>
                remove
                  .locator('[aria-hidden]')
                  .last()
                  .evaluate(element => getComputedStyle(element).opacity),
              )
              .toBe('1')
            await remove.hover()
            await page.getByRole('tooltip', { name: 'Stop using this expert', exact: true }).waitFor()
            await page.screenshot({
              animations: 'disabled',
              path: join(repository, '.artifacts', `actvero-expert-badge-${theme}.png`),
            })
            await page.mouse.move(0, 0)
            await page.setViewportSize({ width: 450, height: 700 })
            await expertName.waitFor({ state: 'hidden' })
            await expertTrigger.locator('img').waitFor()
            expect(await remove.isVisible()).toBe(false)
            await badge.hover()
            await remove.waitFor()
            expect(await remove.boundingBox()).toEqual(await expertTrigger.boundingBox())
            await expertTrigger.locator('img').waitFor({ state: 'hidden' })
            await page.getByRole('tooltip', { name: 'Stop using this expert', exact: true }).waitFor()
            await page.screenshot({
              animations: 'disabled',
              path: join(repository, '.artifacts', `actvero-expert-compact-${theme}.png`),
            })
            await page.mouse.move(0, 0)
            await expertTrigger.press('Enter')
            await stopExpert.waitFor()
            await page.keyboard.press('Escape')
            await stopExpert.waitFor({ state: 'hidden' })
            expect(await input.innerText()).toBe('Keep this draft')
          }
          await badge.hover()
          await badge.getByRole('button', { name: 'Stop using this expert', exact: true }).click()
          await badge.waitFor({ state: 'hidden' })
          expect(await input.innerText()).toBe('Keep this draft')
          expect(errors).toEqual([])
          const sessionId = await page.evaluate(() => Reflect.get(window, 'actveroFixtureSessionId'))
          expect(typeof sessionId).toBe('string')
          expect(
            await control('connector-select', { sessionId, id: 'public-connection', enabled: false }),
          ).toMatchObject({ enabled: [] })
          await host.stop()
          host = createHost()
          await host.start()
          expect(await control('connector-state', { sessionId })).toMatchObject({ enabled: [] })
        } catch (error) {
          await page.screenshot({
            animations: 'disabled',
            path: join(repository, '.artifacts', 'actvero-capabilities-failure.png'),
          })
          console.log({ errors, messages, body: (await page.locator('body').innerText()).slice(0, 4000) })
          throw error
        }
      } finally {
        await browser.close()
      }
    } finally {
      await host?.stop()
      vi.unstubAllEnvs()
      rmSync(root, { recursive: true, force: true })
    }
  }, process.platform === 'darwin' ? 240_000 : 90_000)
})
