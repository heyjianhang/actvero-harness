/** Animated artwork for the permanent module rail. */
import { Clock, FileText, Grid2x2Plus, House, Puzzle, Settings, Store } from 'kineticons'
import css from './RailIcon.module.css'

const icons = {
  home: House, workbenches: Grid2x2Plus, capabilities: FileText, plugins: Puzzle,
  schedules: Clock, market: Store, settings: Settings,
}

/**
 * The button owns the accessible name and triggers each icon's native Kineticons timing on hover or keyboard focus.
 * @param props - Destination in the fixed navigation column.
 * @returns The decorative outline at the rail's shared size and weight.
 */
export function RailIcon({ name }: { name: keyof typeof icons }) {
  const Icon = icons[name]
  return <Icon className={css.glyph ?? ''} size={19} strokeWidth={1.7} aria-hidden="true" />
}
