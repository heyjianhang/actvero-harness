/** Keep each application recognizable across the market and both composer menus. */
import { useEffect, useState, type ComponentProps } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RailIcon, type IconProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Application } from './application-directory.ts'
import styles from './applications.module.css'

function glyph(name: ComponentProps<typeof RailIcon>['name']) {
  return function Glyph(props: IconProps) {
    return <RailIcon name={name} {...props} />
  }
}

/** Menu icon for the complete application directory. */
export const ApplicationsGlyph = glyph('applications')

const marks: Record<string, typeof ApplicationsGlyph> = {
  minutes: glyph('microphone'), weekly: glyph('checklist'), review: glyph('document'),
  research: glyph('globe'), sales: glyph('chart'), table: glyph('table'), video: glyph('video'),
}

const symbols = new Map([
  ['MicLine', 'minutes'], ['Mic2Line', 'minutes'], ['FileListLine', 'weekly'], ['TaskLine', 'weekly'],
  ['FileTextLine', 'review'], ['FileEditLine', 'review'], ['GlobalLine', 'research'], ['SearchLine', 'research'],
  ['BarChart2Line', 'sales'], ['LineChartLine', 'sales'], ['TableLine', 'table'], ['FileExcelLine', 'table'],
  ['VideoLine', 'video'], ['MovieLine', 'video'],
])

const swatches = ['#356bc1', '#206d78', '#8d4bb4', '#ae5353', '#43754e', '#6954c7']

/** Display only embedded artwork. Missing or unreadable images use a stable name badge.
 * @param props Public service identity and optional compact layout.
 * @returns A static, decorative avatar.
 */
export function ServiceAvatar({ name, icon, small }: { name: string; icon?: string | null | undefined; small?: boolean | undefined }) {
  const [failed, setFailed] = useState<string>()
  const image = icon && icon !== failed && /^data:image\/(png|jpeg|webp);base64,/.test(icon) ? icon : undefined
  const initial = Array.from(name.trim())[0]?.toUpperCase()
  const color = swatches[Array.from(name).reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 0) % swatches.length]
  return <span className={styles.mark} data-app="service" data-small={small} aria-hidden="true"
    style={image ? undefined : { backgroundColor: color }}>
    {image ? <img src={image} alt="" draggable={false} onError={() => setFailed(image)} /> : initial}
  </span>
}

function PackageIcon({ app, small }: { app: Extract<Application, { kind: 'package' }>; small?: boolean | undefined }) {
  const id = symbols.get(app.iconKey ?? '') ?? app.id
  const Icon = (Object.hasOwn(marks, id) && marks[id]) || ApplicationsGlyph
  return <span className={`ki-trigger ${styles.mark}`} data-app={id} data-color={app.iconColor} data-small={small} aria-hidden="true">
    <Icon size={small ? 13 : 23} />
  </span>
}

/** Render a compact or full-size application mark.
 * @param props App metadata and compact presentation preference.
 * @returns A decorative mark named by the adjacent text.
 */
export function AppIcon({ app, small }: { app: Application; small?: boolean }) {
  return app.kind === 'service' || app.icon ? <ServiceAvatar name={app.name} icon={app.icon} small={small} />
    : <PackageIcon app={app} small={small} />
}

const menuIcons = new WeakMap<Application, typeof ApplicationsGlyph>()

/** Bind the same mark to the command menu and mention picker.
 * @param app App listed in the menu.
 * @returns Sized menu component.
 */
export function applicationGlyph(app: Application) {
  const existing = menuIcons.get(app)
  if (existing) return existing
  function ApplicationGlyph({ size = 19, className }: IconProps) {
    return <span className={`${styles.menuMark} ${className ?? ''}`} style={{ width: size, height: size }}>
      <AppIcon app={app} small />
    </span>
  }
  menuIcons.set(app, ApplicationGlyph)
  return ApplicationGlyph
}

/** Resolve draft artwork from the active session without adding images to saved references.
 * @param props Slot identity and current application lookup.
 * @returns The installed application mark or a static fallback for a stale reference.
 */
export function ApplicationReferenceIcon({ reference, label, sessionId, resolve }: PropsRuntime<'conversation.input.reference.icon'> & {
  resolve(session: SessionId, ref: string): Promise<Application | undefined>
}) {
  const [resolved, setResolved] = useState<{ reference: string; sessionId: SessionId; app: Application }>()
  useEffect(() => {
    let active = true
    void resolve(sessionId, reference).then((app) => {
      if (active && app) setResolved({ reference, sessionId, app })
    }, () => { if (active) setResolved(undefined) })
    return () => { active = false }
  }, [reference, sessionId, resolve])
  return <span className={styles.referenceMark}>
    {resolved && resolved.sessionId === sessionId && resolved.reference === reference
      ? <AppIcon app={resolved.app} small /> : <ServiceAvatar name={label} small />}
  </span>
}
