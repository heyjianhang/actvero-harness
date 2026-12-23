/** Device setup for apps that depend on a local command. */
import { useState } from 'react'
import { Button, RailIcon, useClipboardCopy } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { CliSetup } from './application-directory.ts'
import styles from '../applications.module.css'

const installCommand = 'brew install ffmpeg'
const hints = {
  unchecked: 'cliVerifyHint', missing: 'cliMissing', failed: 'cliFailed', found: 'cliFound', ready: 'cliReady',
} as const

type Props = Pick<PropsLocale<'actvero.hub'>, 't'> & {
  cli: CliSetup
  busy: boolean
  run(action: 'check' | 'guide'): Promise<void>
}

/** Show installation help separately from the user-initiated version check.
 * @param props Status from Main, locale and actions for the selected app.
 * @returns Setup steps or the detected local version.
 */
export function CommandSetup({ cli, busy, run, t }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [checking, setChecking] = useState(false)
  const { copied, onCopy } = useClipboardCopy(installCommand)
  const ready = cli.status === 'ready' || cli.status === 'found'
  const warning = cli.status === 'missing' || cli.status === 'failed'
  const check = async () => {
    setChecking(true)
    try { await run('check') }
    finally { setChecking(false) }
  }
  return <section className={styles.setup} aria-label={t('cliSetup')}>
    <h2>{t('cliSetup')}</h2>
    <div className={styles.setupCard}>
      {!ready && <div className={styles.step}>
        <RailIcon name="cli" />
        <div>
          <strong>{t('cliInstall')}</strong>
          <p>{t('cliInstallHint')}</p>
        </div>
        <Button variant="outline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t('cliInstructions')}<RailIcon name="next" size={15} />
        </Button>
        {expanded && <div className={styles.guide}>
          <p>{t(cli.platform === 'darwin' ? 'cliMac' : cli.platform === 'win32' ? 'cliWindows' : 'cliLinux')}</p>
          {cli.platform === 'darwin' && <div className={styles.command}>
            <code>{installCommand}</code>
            <Button aria-label={t(copied ? 'cliCopied' : 'cliCopy')} title={t(copied ? 'cliCopied' : 'cliCopy')} onClick={onCopy}>
              <RailIcon name={copied ? 'check' : 'copy'} size={15} />
            </Button>
          </div>}
          <Button className={styles.download} disabled={busy} onClick={() => void run('guide')}>
            {t('cliDownload')}<RailIcon name="external" size={15} />
          </Button>
        </div>}
      </div>}
      <div className={styles.step} data-ready={ready}>
        <RailIcon name={ready ? 'check' : 'search'} />
        <div role="status">
          <strong>{ready ? <>{cli.name} {cli.version}</> : t('cliVerify')}</strong>
          <p data-warning={warning && !checking}>{t(checking ? 'cliChecking' : hints[cli.status])}</p>
        </div>
        <Button variant={ready ? 'outline' : 'primary'} disabled={busy} onClick={() => void check()}>
          <RailIcon name="refresh" size={15} />{t(cli.status === 'unchecked' || cli.status === 'found' ? 'cliCheck' : 'cliRecheck')}
        </Button>
      </div>
    </div>
  </section>
}
