/** Keep each application recognizable across the market and both composer menus. */
import type { ComponentProps } from 'react'
import { RailIcon, type IconProps } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Application } from './application-directory.ts'
import styles from './applications.module.css'

function glyph(name: ComponentProps<typeof RailIcon>['name']) {
  return function Glyph(props: IconProps) {
    return <RailIcon name={name} {...props} />
  }
}

/** Menu icon for the complete application directory. */
export const ApplicationsGlyph = glyph('applications')

const service = glyph('services')
const marks: Record<string, typeof service> = {
  minutes: glyph('microphone'), weekly: glyph('checklist'), review: glyph('document'),
  research: glyph('globe'), sales: glyph('chart'), table: glyph('table'), video: glyph('video'),
}

/** Get a stable component for a command or mention row.
 * @param app App listed in the menu.
 * @returns Shared animated glyph.
 */
export function applicationGlyph(app: Application) {
  return app.kind === 'package' ? marks[app.id] ?? ApplicationsGlyph : service
}

/** Render a compact or full-size mark, retaining the provider's own artwork when available.
 * @param props App metadata and compact presentation preference.
 * @returns A decorative mark named by the adjacent text.
 */
export function AppIcon({ app, small }: { app: Application; small?: boolean }) {
  const Icon = applicationGlyph(app)
  const image = app.kind === 'service' && app.icon && /^data:image\/(png|jpeg|webp);base64,/.test(app.icon) ? app.icon : undefined
  return <span className={`ki-trigger ${styles.mark}`} data-app={app.kind === 'package' ? app.id : 'service'}
    data-small={small} aria-hidden="true">
    {image ? <img src={image} alt="" /> : <Icon size={small ? 13 : 23} />}
  </span>
}
