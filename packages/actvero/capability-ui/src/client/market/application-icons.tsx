/** Keep each application, skill, and MCP mark static and recognizable across the market and composer. */
import { useEffect, useState, type ComponentProps } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RailIcon, type IconProps } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { Application, IconSprite } from './application-directory.ts'
import styles from '../applications.module.css'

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
const SAFE_IMAGE = /^data:image\/(?:png|jpeg|webp|svg\+xml);base64,/
const SAFE_GLYPH = /^data:image\/svg\+xml;base64,/
const SAFE_WEBP = /^data:image\/webp;base64,/

/** Shared static icon renderer for remote AMS images, WebP sprite slices, SVG glyphs, and fallbacks.
 * @param props Remote icon data, optional color, size mode, and fallback slot.
 * @returns A static decorative mark matching AMS Admin styling.
 */
export function RemoteMark({
  image, glyph: glyphData, sprite, color, appId, small, serviceName, fallback,
}: {
  image?: string | null | undefined
  glyph?: string | null | undefined
  sprite?: IconSprite | undefined
  color?: string | null | undefined
  appId?: string | undefined
  small?: boolean | undefined
  serviceName?: string | undefined
  fallback?: ComponentProps<typeof RailIcon>['name'] | undefined
}) {
  const [failed, setFailed] = useState<string>()
  const validImage = image && image !== failed && SAFE_IMAGE.test(image) ? image : undefined
  if (validImage) {
    return <span className={styles.mark} data-app="service" data-small={small} aria-hidden="true">
      <img src={validImage} alt="" draggable={false} onError={() => setFailed(validImage)} />
    </span>
  }
  if (sprite && SAFE_WEBP.test(sprite.src) && sprite.side > 0) {
    const denom = Math.max(1, sprite.side - 1)
    return <span className={styles.mark} data-app="service" data-sprite-tone={sprite.dark ? 'dark' : 'light'}
      data-small={small} aria-hidden="true">
      <span className={styles.sprite} style={{
        backgroundImage: `url(${sprite.src})`,
        backgroundSize: `${sprite.side * 100}% ${sprite.side * 100}%`,
        backgroundPosition: `${(sprite.x * 100) / denom}% ${(sprite.y * 100) / denom}%`,
        ...(sprite.invert ? { filter: 'invert(1)' } : {}),
      }} />
    </span>
  }
  const validGlyph = glyphData && glyphData !== failed && SAFE_GLYPH.test(glyphData) ? glyphData : undefined
  if (validGlyph) {
    return <span className={styles.mark} data-app={appId ?? 'glyph'} data-color={color || undefined}
      data-small={small} aria-hidden="true">
      <img className={styles.glyph} src={validGlyph} alt="" draggable={false} onError={() => setFailed(validGlyph)} />
    </span>
  }
  if (serviceName !== undefined) {
    const initial = Array.from(serviceName.trim())[0]?.toUpperCase()
    const bg = swatches[Array.from(serviceName).reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) >>> 0, 0) % swatches.length]
    return <span className={styles.mark} data-app="service" data-small={small} aria-hidden="true"
      style={{ backgroundColor: bg }}>
      {initial}
    </span>
  }
  const id = appId ?? 'applications'
  const Icon = fallback ? glyph(fallback) : ((Object.hasOwn(marks, id) && marks[id]) || ApplicationsGlyph)
  return <span className={styles.mark} data-app={id} data-color={color || undefined} data-small={small} aria-hidden="true">
    <Icon size={small ? 13 : 23} />
  </span>
}

/** Display remote MCP artwork or a stable colored monogram badge.
 * @param props Public service identity, optional remote icon data, and compact layout flag.
 * @returns A static, decorative avatar.
 */
export function ServiceAvatar({
  name, icon, glyph: glyphData, color, sprite, small,
}: {
  name: string
  icon?: string | null | undefined
  glyph?: string | null | undefined
  color?: string | null | undefined
  sprite?: IconSprite | undefined
  small?: boolean | undefined
}) {
  return <RemoteMark image={icon} glyph={glyphData} sprite={sprite} color={color} small={small} serviceName={name} />
}

/** Render a compact or full-size application mark using remote AMS artwork when available.
 * @param props App metadata and compact presentation preference.
 * @returns A static decorative mark named by the adjacent text.
 */
export function AppIcon({ app, small }: { app: Application; small?: boolean }) {
  if (app.kind === 'service') {
    return <ServiceAvatar name={app.name} icon={app.icon} glyph={app.iconGlyph} color={app.iconColor}
      sprite={app.iconSprite} small={small} />
  }
  const id = symbols.get(app.iconKey ?? '') ?? app.id
  return <RemoteMark image={app.icon} glyph={app.iconGlyph} sprite={app.iconSprite}
    color={app.iconColor} appId={id} small={small} />
}

/** Render a static skill icon honoring remote AMS images, sprites, and SVG glyphs.
 * @param props Skill icon metadata and compact size flag.
 * @returns A static skill mark.
 */
export function SkillMark({
  icon, source, small,
}: {
  icon?: { image?: string; glyph?: string; color?: string; sprite?: IconSprite } | undefined
  source?: 'platform' | 'local' | undefined
  small?: boolean | undefined
}) {
  const defaultColor = source === 'local' ? 'green' : 'violet'
  return <RemoteMark image={icon?.image} glyph={icon?.glyph} sprite={icon?.sprite}
    color={icon?.color || defaultColor} appId="skill" fallback="skills" small={small} />
}

const menuIcons = new WeakMap<Application, typeof ApplicationsGlyph>()

/** Bind the same static mark to the command menu and mention picker.
 * @param app App listed in the menu.
 * @returns Sized menu icon component.
 */
export function applicationGlyph(app: Application) {
  const existing = menuIcons.get(app)
  if (existing) return existing
  function ApplicationGlyph({ size = 19, className }: IconProps) {
    const px = Math.max(size, 18)
    return <span className={`${styles.menuMark} ${className ?? ''}`} style={{ width: px, height: px }}>
      <AppIcon app={app} small />
    </span>
  }
  menuIcons.set(app, ApplicationGlyph)
  return ApplicationGlyph
}

/** Create a menu icon component for a skill row using its remote or default static avatar.
 * @param icon Skill icon metadata.
 * @param source Skill source determining the default tint.
 * @returns Sized menu icon component.
 */
export function skillMenuGlyph(
  icon?: { image?: string; glyph?: string; color?: string; sprite?: IconSprite },
  source?: 'platform' | 'local',
) {
  return function SkillMenuGlyph({ size = 19, className }: IconProps) {
    const px = Math.max(size, 18)
    return <span className={`${styles.menuMark} ${className ?? ''}`} style={{ width: px, height: px }}>
      <SkillMark icon={icon} source={source} small />
    </span>
  }
}

/** Create a menu icon component for an MCP row using its remote or monogram avatar.
 * @param row MCP display name and optional remote icon fields.
 * @returns Sized menu icon component.
 */
export function mcpMenuGlyph(row: {
  name: string
  icon?: string | null | undefined
  iconGlyph?: string | undefined
  iconColor?: string | undefined
  iconSprite?: IconSprite | undefined
}) {
  return function McpMenuGlyph({ size = 19, className }: IconProps) {
    const px = Math.max(size, 18)
    return <span className={`${styles.menuMark} ${className ?? ''}`} style={{ width: px, height: px }}>
      <ServiceAvatar name={row.name} icon={row.icon} glyph={row.iconGlyph} color={row.iconColor}
        sprite={row.iconSprite} small />
    </span>
  }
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
