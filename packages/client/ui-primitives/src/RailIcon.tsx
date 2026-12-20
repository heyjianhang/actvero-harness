/** Kineticons shared by the module rail and the application directory. */
import {
  ArrowRight, BookOpen, ChartLine, Check, ChevronLeft, ChevronRight, Clapperboard, Clock, Copy, ExternalLink, FilePen, FileText, Globe,
  Grid2x2Plus, House, LayoutGrid, ListChecks, Mic, Plug, Plus, Puzzle, RefreshCw, Search, Settings, Store, Table2, Terminal,
} from 'kineticons'
import type { IconProps } from './icons/props.ts'
import css from './RailIcon.module.css'

const icons = {
  home: House, workbenches: Grid2x2Plus, capabilities: FileText, plugins: Puzzle,
  schedules: Clock, market: Store, settings: Settings,
  applications: LayoutGrid, skills: BookOpen, services: Plug,
  video: Clapperboard, cli: Terminal, refresh: RefreshCw, external: ExternalLink, copy: Copy,
  microphone: Mic, checklist: ListChecks, document: FilePen, globe: Globe, chart: ChartLine, table: Table2,
  add: Plus, check: Check, search: Search, previous: ChevronLeft, next: ChevronRight, arrow: ArrowRight,
}

/**
 * The button owns the accessible name and triggers each icon's native Kineticons timing on hover or keyboard focus.
 * @param props - Glyph and optional sizing for compact surfaces.
 * @returns A decorative outline with the rail's stroke weight and native timing.
 */
export function RailIcon({ name, size = 19, className }: IconProps & { name: keyof typeof icons }) {
  const Icon = icons[name]
  return <Icon className={[css.glyph, className].filter(Boolean).join(' ')} size={size} strokeWidth={1.7} aria-hidden="true" />
}
