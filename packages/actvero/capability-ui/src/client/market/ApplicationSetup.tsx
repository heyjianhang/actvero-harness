/** Inline setup for the selected AMS release. Draft values never leave this pane until confirmation. */
import { type ChangeEvent, type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type {} from '@deepseek-ai/dsh-client-ui-connector-account/client'
import type { PropsLocale, PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, Input, Modal, RailIcon } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { AppDirectory, Application } from './application-directory.ts'
import type { Operation, SetupResult, SetupStep, SetupTool, SetupView } from './setup-types.ts'
import styles from '../setup.module.css'

type Locale = PropsLocale<'actvero.hub'>
type Props = Locale & PropsRenderFactories & Pick<AppDirectory, 'setup'> & {
  app: Extract<Application, { kind: 'package' }>
  plan: SetupView
  review?: string
  close(): void
  openConnector(name: string): void
}
const statuses = {
  ready: 'setupReady', recommended: 'setupRecommend', missing: 'setupMissing', unsupported: 'setupUnsupported',
  wrongVersion: 'setupWrong', managerMissing: 'setupNoManager', failed: 'setupFailed', checksum: 'setupChecksum',
  cancelled: 'setupCancelled', unreadable: 'setupCheckFailed', downloadFailed: 'setupDownload', extractFailed: 'setupArchive',
  connectorMissing: 'setupConnectorMissing', disconnected: 'setupDisconnected', mcpPending: 'setupMcp', opened: 'setupHelp',
} as const
const platforms = { macos: 'macOS', windows: 'Windows', linux: 'Linux' }
const complete = (result?: SetupResult) => result?.status === 'ready' || result?.status === 'recommended'

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/account_changed|skill_version_changed|skill_unavailable/.test(message)) return 'appChanged'
  if (message.includes('secure_storage')) return 'setupSecure'
  if (message.includes('application_form_invalid')) return 'setupFormInvalid'
  if (message.includes('mcp_review_required')) return 'mcpReviewChanged'
  if (/application_cli_required|application_setup_required|connector_unavailable/.test(message)) return 'setupRequired'
  return 'appFailed'
}

function Tool({ t, tool, result, busy, run, stop }: Locale & {
  tool: SetupTool
  result?: SetupResult
  busy?: Operation | 'finish'
  run(operation: Operation): void
  stop(): void
}) {
  const [confirm, setConfirm] = useState(false)
  const check = useCallback(() => run('check'), [run])
  const help = useCallback(() => run('toolHelp'), [run])
  const ask = useCallback(() => setConfirm(true), [])
  const dismiss = useCallback(() => setConfirm(false), [])
  const install = useCallback(() => {
    setConfirm(false)
    run('install')
  }, [run])
  const source = tool.manager ? tool.manager + ' · ' + tool.packageName :
    tool.install === 'download' ? tool.host ?? t('setupManaged') : t(tool.install === 'system' ? 'setupSystem' : 'setupManual')
  const requirement = tool.detect === 'presence' ? t('setupPresence') :
    t(tool.rule === 'exact' ? 'setupExact' : 'setupMinimum') + ' ' + tool.version
  return <>
    <div className={styles.tool}>
      <div className={styles.program}>
        <span className={styles.icon}><RailIcon name="cli" size={20} /></span>
        <div><strong>{tool.name}</strong><p>{tool.executable} · {requirement}</p></div>
      </div>
      <div className={styles.device}><span>{platforms[tool.platform]} · {tool.arch}</span><p>{source}</p></div>
    </div>
    {!tool.supported ? <p role="status">{t('setupUnsupported')}</p> : <>
      {tool.guide && <p>{tool.guide}</p>}
      {tool.install === 'download' && !tool.installable && <p>{t('setupNoBuild')}</p>}
      <div className={styles.buttons}>
        {busy === 'install' ? <Button variant="outline" onClick={stop}>{t('setupStop')}</Button> : <>
          <Button variant="outline" disabled={!!busy} onClick={check}>
            {t(result ? 'cliRecheck' : 'cliCheck')}
          </Button>
          {tool.installable && result && result.status !== 'ready' && <Button variant={complete(result) ? 'outline' : 'primary'}
            disabled={!!busy} onClick={ask}>{t('setupInstall')} {tool.name}</Button>}
          {tool.help && <Button disabled={!!busy} onClick={help}>{t('cliInstructions')} · {tool.help}</Button>}
        </>}
      </div>
    </>}
    {confirm && <Modal open title={t('setupInstallConfirm')} closeLabel={t('cancelApp')} onClose={dismiss}
      footer={<>
        <Button onClick={dismiss}>{t('cancelApp')}</Button>
        <Button variant="primary" onClick={install}>{t('setupInstallConfirm')}</Button>
      </>}>
      <div className={styles.consent}>
        <strong>{tool.name} · {tool.version}</strong>
        <span>{source}</span>
        <p>{t(tool.manager === 'brew' ? 'setupBrew' : 'setupLocal')}</p>
        {tool.checksum && <code>{t('setupHash')} {tool.checksum}</code>}
      </div>
    </Modal>}
  </>
}

function Review({ t, steps, results, skipped }: Locale & {
  steps: SetupStep[]
  results: Record<number, SetupResult>
  skipped: string[]
}) {
  return <ul className={styles.review}>{steps.map((step, index) => {
    const skip = step.type === 'install' && skipped.includes(step.cli)
    return <li key={index} data-skipped={skip}>
      <RailIcon name={skip ? 'next' : 'check'} size={16} />
      <span>{step.title}</span>
      <span>{skip ? t('setupSkipped') : step.type === 'form' ? t('setupParameters') : results[index]?.version}</span>
    </li>
  })}</ul>
}

function Steps({ t, app, plan, method, setup, close, review, renderFactorySlot, openConnector, onBusy }: Props & {
  method: number
  onBusy(value: boolean): void
}) {
  const [session] = useState(() => randomUUID())
  const [index, setIndex] = useState(0)
  const [values, setValues] = useState<Record<string, string>>({})
  const [results, setResults] = useState<Record<number, SetupResult>>({})
  const [skipped, setSkipped] = useState<string[]>([])
  const [busy, setBusy] = useState<Operation | 'finish'>()
  const [error, setError] = useState<ReturnType<typeof failure>>()
  const { steps } = plan.methods[method]
  const step = steps[index]
  const tool = step?.type === 'install' ? plan.tools.find(tool => tool.source === step.cli) : undefined
  const result = results[index]
  const native = step?.type === 'native' || step?.type === 'oauth'
  const active = useRef(true)
  const title = useRef<HTMLHeadingElement>(null)
  const id = app.id
  const request = useMemo(() => ({ method, fingerprint: plan.fingerprint, session }), [method, plan.fingerprint, session])

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
      void setup(app, { operation: 'cancel', session }).catch(() => undefined)
    }
  }, [id, session, setup])

  const run = useCallback(async (operation: Operation | 'finish') => {
    if (busy) return
    setBusy(operation)
    onBusy(true)
    setError(undefined)
    try {
      if (operation === 'finish') {
        await setup(app, { ...request, operation, values, skipped, review })
        if (active.current) close()
      } else {
        const value = await setup(app, { ...request, operation, step: index, ...(operation === 'install' ? { confirmed: true } : {}) })
        if (!active.current || value.status === 'opened') return
        setResults((previous) => {
          const kept = Object.entries(previous).filter(([key]) => Number(key) < index || steps[Number(key)].type !== 'verify')
          return { ...Object.fromEntries(kept), [index]: value }
        })
      }
    } catch (error) {
      if (active.current) setError(failure(error))
    } finally {
      if (active.current) { setBusy(undefined); onBusy(false) }
    }
  }, [busy, onBusy, setup, app, request, values, skipped, review, close, index, steps])
  useEffect(() => {
    title.current?.focus({ preventScroll: true })
    title.current?.scrollIntoView({ block: 'nearest' })
    if (native) void run('connector')
  }, [index])

  const advance = useCallback((skip = false) => {
    if (tool) setSkipped(previous => skip ? [...new Set([...previous, tool.source])] : previous.filter(id => id !== tool.source))
    setError(undefined)
    setIndex(index + 1)
  }, [index, tool])
  const back = useCallback(() => { setError(undefined); setIndex(index - 1) }, [index])
  const skip = useCallback(() => advance(true), [advance])
  const next = useCallback(() => {
    if (step) advance()
    else void run('finish')
  }, [step, advance, run])
  const help = useCallback(() => void run('help'), [run])
  const stop = useCallback(() => {
    void setup(app, { ...request, operation: 'stop', step: index }).catch(error => setError(failure(error)))
  }, [setup, app, request, index])
  const change = useCallback((event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = event.currentTarget
    setValues(previous => ({ ...previous, [name]: value }))
  }, [])
  const connect = useCallback(() => {
    if (plan.connector) openConnector(plan.connector)
  }, [plan.connector, openConnector])
  const verify = useCallback(() => void run(native ? 'connector' : 'verify'), [run, native])
  const ready = !step ? !app.enterpriseMcp || !!review :
    step.type === 'guide' || (step.type === 'form' ? step.fields.every(field =>
      !field.required || (Object.hasOwn(values, field.key) && !!values[field.key]?.trim())) : complete(result))
  const waiting = busy === 'install' || busy === 'check' || busy === 'verify' || busy === 'connector'
  return <>
    <div className={styles.progress} aria-hidden="true">
      {Array.from({ length: steps.length + 1 }, (_, i) => <i key={i} data-filled={i <= index} />)}
    </div>
    <div className={styles.title}>
      <h3 ref={title} tabIndex={-1}>{step ? step.title : t('setupReview')}</h3>
      {tool?.optional && <span>{t('setupOptional')}</span>}
      <span className={styles.count}>{index + 1} / {steps.length + 1}</span>
    </div>
    {step?.description && <p>{step.description}</p>}
    {step?.help && <Button className={styles.help} disabled={!!busy} onClick={help}>{t('setupHelp')} · {step.help}</Button>}
    {tool && <Tool key={index} t={t} tool={tool} result={result} busy={busy} run={run} stop={stop} />}
    {step?.type === 'form' && <div className={styles.fields}>
      {step.fields.map((field) => {
        const value = Object.hasOwn(values, field.key) ? values[field.key] : ''
        return <label key={field.key}>
          <span>{field.label}{field.required && <b aria-hidden="true"> *</b>}</span>
          {field.type === 'select' ? <select aria-label={field.label} required={field.required} value={value}
            name={field.key} onChange={change}>
            <option value="">{t('setupSelect')}</option>
            {field.options.map(option => <option key={option} value={option}>{option}</option>)}
          </select> : <Input className={styles.input} type={field.type} aria-label={field.label}
            required={field.required} autoComplete={field.type === 'password' ? 'new-password' : 'off'}
            maxLength={4096} value={value} name={field.key} onChange={change} />}
          {field.help && <small>{field.help}</small>}
        </label>
      })}
      <p>{t('setupPrivate')}</p>
    </div>}
    {native && result?.account && renderFactorySlot('connector.account', { account: result.account, presentation: 'section' })}
    {(native || step?.type === 'verify') && <div className={styles.buttons}>
      {native && plan.connector && result?.status === 'connectorMissing' &&
        <Button variant="outline" onClick={connect}>{t('setupPlugins')}</Button>}
      <Button variant="outline" disabled={!!busy} onClick={verify}>
        {t(native || result ? 'mcpCheck' : 'setupCheck')}
      </Button>
    </div>}
    {!step && <>
      <Review t={t} steps={steps} results={results} skipped={skipped} />
      {app.enterpriseMcp && <p>{t(review ? 'setupReviewTools' : 'setupMcp')}</p>}
    </>}
    {waiting ? <p role="status">{t(busy === 'install' ? 'setupInstalling' : 'setupChecking')}</p>
      : result && <p className={styles.outcome} data-ready={complete(result)} role="status">
        {result.version && <strong>{result.version} · </strong>}{t(statuses[result.status])}
      </p>}
    {error && <p role="alert">{t(error)}</p>}
    <footer className={styles.buttons}>
      <Button disabled={busy === 'finish'} onClick={close}>{t('cancelApp')}</Button>
      <span className={styles.spacer} />
      {index > 0 && <Button disabled={!!busy} onClick={back}>{t('setupBack')}</Button>}
      {tool?.optional && <Button disabled={!!busy} onClick={skip}>{t('setupSkip')}</Button>}
      <Button variant="primary" disabled={!!busy || !ready} onClick={next}>
        {t(step ? 'setupNext' : busy ? 'appBusy' : app.installation ? 'setupSave' : 'setupConfirm')}
      </Button>
    </footer>
  </>
}

/** Choose one complete setup path. Switching methods discards its local draft and verification receipts.
 * @param props Current release and device actions.
 * @returns One setup step or the final review.
 */
export function ApplicationSetup(props: Props) {
  const { t, plan } = props
  const [method, choose] = useState(0)
  const [busy, setBusy] = useState(false)
  const select = useCallback((event: MouseEvent<HTMLButtonElement>) => choose(Number(event.currentTarget.dataset.index)), [])
  return <section className={styles.panel} aria-label={t('setupTitle')}>
    <header>
      <h2>{t('setupTitle')}</h2>
      {plan.methods.length > 1 && <div className={styles.methods} role="group" aria-label={t('setupMethod')}>
        {plan.methods.map((option, index) =>
          <Button size="sm" key={index} disabled={busy} data-index={index} aria-pressed={index === method} onClick={select}>
            {option.title}
          </Button>)}
      </div>}
    </header>
    <Steps {...props} key={method} method={method} onBusy={setBusy} />
  </section>
}
