/** Editable MCP connection fields shared by the market and connector settings. */
import { useLayoutEffect, useRef } from 'react'
import { Button, IconPlusOutlineMedium, IconTrashOutlineMedium, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { CustomConfig, CustomView } from '../local-config.ts'
import type { customZh } from './locales/custom.ts'
import { ChoiceSelect, FieldInput, Segmented } from './custom-controls.tsx'
import s from './custom.module.css'

type Label = keyof typeof customZh
type T = (key: Label) => string
type Pairs = [string, string][]
type Props = {
  t: T
  config: CustomConfig
  update<K extends keyof CustomConfig>(key: K, value: CustomConfig[K]): void
  edit: CustomView | undefined
  busy: boolean
  authorized: boolean
  authorize(): void
  headers: Pairs
  env: Pairs
  setHeaders(rows: Pairs): void
  setEnv(rows: Pairs): void
}

function rowActions<V>({ rows, change }: { rows: V[]; change(rows: V[]): void }, empty: V) {
  return {
    add: () => change([...rows, empty]),
    remove: (index: number) => change(rows.filter((_, n) => n !== index)),
  }
}

function Rows({ t, titleKey, add, hint, ...props }: {
  t: T
  titleKey: Label
  add: Label
  hint?: string
} & ({ field: Label; rows: string[]; change(rows: string[]): void }
  | { field?: never; rows: Pairs; change(rows: Pairs): void })) {
  const single = props.field !== undefined
  const actions = single ? rowActions(props, '') : rowActions<[string, string]>(props, ['', ''])
  const lastRow = useRef<HTMLDivElement>(null)
  const focusNewRow = useRef(false)
  useLayoutEffect(() => {
    if (!focusNewRow.current) return
    focusNewRow.current = false
    lastRow.current?.querySelector('input')?.focus()
  }, [props.rows.length])
  return <div className={s.rows} role="group" aria-label={t(titleKey)}>
    <div className={s.rowHeading}>
      <span>{t(titleKey)}</span>
      <Button aria-label={t(add)} disabled={props.rows.length >= 100} onClick={() => {
        focusNewRow.current = true
        actions.add()
      }}><IconPlusOutlineMedium size={14} />{t('cmNewRow')}</Button>
    </div>
    {props.rows.map((row, i) => <div key={i} ref={i === props.rows.length - 1 ? lastRow : undefined}
      className={`${s.row} ${single ? s.argumentRow : s.pairRow}`}>
      {single ? <FieldInput className={s.codeInput} spellCheck={false} aria-label={`${t(props.field)} ${i + 1}`}
        value={props.rows[i]} onChange={e => props.change(props.rows.map((v, n) => n === i ? e.target.value : v))} />
        : <>
          <FieldInput autoComplete="off" spellCheck={false} aria-label={`${t(titleKey)} ${t('cmKey')} ${i + 1}`}
            placeholder={t('cmKey')} value={row[0]}
            onChange={e => props.change(props.rows.map((v, n) => n === i ? [e.target.value, v[1]] : v))} />
          <FieldInput type="password" autoComplete="off" aria-label={`${t(titleKey)} ${t('cmValue')} ${i + 1}`}
            placeholder={t('cmValue')} value={row[1]}
            onChange={e => props.change(props.rows.map((v, n) => n === i ? [v[0], e.target.value] : v))} />
        </>}
      <Button className={s.iconButton} title={t('cmDeleteRow')} aria-label={`${t('cmDeleteRow')} ${i + 1}`}
        onClick={() => actions.remove(i)}><IconTrashOutlineMedium /></Button>
    </div>)}
    {hint && <small>{hint}</small>}
  </div>
}

/** Render transport-specific fields without discarding drafts when the user switches protocols.
 * @param props Redacted form state, localized labels and connection actions.
 * @returns The editable connection settings.
 */
export function CustomFields({ t, config, update, edit, busy, authorized, authorize, headers, env, setHeaders, setEnv }: Props) {
  const local = config.transport === 'stdio'
  const secretHint = edit ? t('cmSecretHint') + ' · ' + t('cmRemoveRowHint') : ''
  return <fieldset disabled={busy} className={s.form}>
    <div className={s.intro}>
      <div><h2>{t('cmDetails')}</h2><small>{t('cmDescription')}</small></div>
      <Segmented label={t('cmTransport')} value={local ? 'stdio' : 'remote'} disabled={busy}
        options={[{ value: 'stdio', label: t('cmStdioLabel') }, { value: 'remote', label: t(config.transport === 'sse' ? 'cmSse' : 'cmHttp') }]}
        onChange={(value) => { if (local !== (value === 'stdio')) update('transport', value === 'stdio' ? 'stdio' : 'http') }} />
    </div>
    <label>{t('cmName')}<FieldInput autoComplete="off" placeholder={t('cmNameHint')} maxLength={80}
      value={config.name} onChange={e => update('name', e.target.value)} /></label>
    {local ? <>
      <h2>{t('cmStart')}</h2>
      <label>{t('cmCommand')}<FieldInput className={s.codeInput} spellCheck={false} placeholder={t('cmCommandHint')}
        value={config.command} onChange={e => update('command', e.target.value)} /><small>{t('cmExecutable')}</small></label>
      <Rows t={t} titleKey="cmArgs" field="cmArg" add="cmAddArg" hint={t('cmArgsHint')}
        rows={config.args} change={rows => update('args', rows)} />
      <Rows t={t} titleKey="cmEnv" add="cmAddEnv" hint={secretHint} rows={env} change={setEnv} />
      <Rows t={t} titleKey="cmPass" field="cmPassName" add="cmAddPass" hint={t('cmPassHint')}
        rows={config.envPassthrough ?? []} change={rows => update('envPassthrough', rows)} />
      <label>{t('cmCwd')}<FieldInput className={s.codeInput} spellCheck={false} value={config.cwd}
        onChange={e => update('cwd', e.target.value)} /><small>{t('cmFolderHint')} {t('cmLocalHint')}</small></label>
    </> : <>
      <div className={s.intro}><div><h2>{t('cmEndpoint')}</h2><small>{t('cmRemoteHelp')}</small></div>
        <div className={s.legacy}>{t('cmLegacy')}<Switch label={t('cmLegacy')} checked={config.transport === 'sse'}
          disabled={busy} onChange={on => update('transport', on ? 'sse' : 'http')} /></div>
      </div>
      <label>{t('cmUrl')}<FieldInput spellCheck={false} type="url" placeholder={t('cmUrlPlaceholder')}
        value={config.url} onChange={e => update('url', e.target.value)} /></label>
      <label>{t('cmAuth')}<ChoiceSelect aria-label={t('cmAuth')} value={config.auth}
        onChange={e => update('auth', e.target.value as CustomConfig['auth'])}>
        <option value="none">{t('cmNone')}</option><option value="bearer">{t('cmBearer')}</option>
        <option value="headers">{t('cmHeaders')}</option><option value="oauth">{t('cmOAuth')}</option>
      </ChoiceSelect></label>
      {config.auth === 'bearer' && <label>{t('cmToken')}<FieldInput type="password" autoComplete="off"
        placeholder={edit?.hasToken ? t('cmSecretHint') : ''} value={config.token} onChange={e => update('token', e.target.value)} /></label>}
      {config.auth === 'headers' && <Rows t={t} titleKey="cmHeaders" add="cmAddHeader" hint={secretHint} rows={headers} change={setHeaders} />}
      {config.auth === 'oauth' && <>
        <label>{t('cmClientId')}<FieldInput value={config.clientId} onChange={e => update('clientId', e.target.value)} />
          <small>{t('cmClientHelp')}</small></label>
        <div className={s.oauth}><span>{t(authorized ? 'cmAuthorized' : 'cmOAuth')}</span>
          <Button onClick={authorize}>{t(edit?.hasAuthorization ? 'cmReauthorize' : 'cmAuthorize')}</Button></div>
      </>}
    </>}
  </fieldset>
}
