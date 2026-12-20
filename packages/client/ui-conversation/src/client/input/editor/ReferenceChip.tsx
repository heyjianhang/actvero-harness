/**
 * Visual body of one inline reference chip: the DecoratorNode's React
 * face. Pure display — identity, invalidation, and lifecycle live on the
 * ReferenceChipNode; this component renders whatever the node carries.
 */
import clsx from 'clsx'
import { IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { createContext, useContext, type ReactNode } from 'react'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ReferenceIconRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ReferenceIconKind } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './ReferenceChip.module.css'
import referenceCss from './composer-editor.module.css'

/** Carry the composer's slot renderer through editor portals without storing UI objects in drafts. */
export const ReferenceIconSlot = createContext<
  PropsRenderSlots<'conversation.input.reference.icon'>['renderSlot'] | undefined
>(undefined)

/** Display inputs of one chip (the node's cached owner projections). */
export interface ReferenceChipProps {
  readonly label: string
  readonly source?: string
  readonly reference?: string
  readonly onRemove?: () => void
  /** Domain glyph; absent renders the trigger marker instead of an icon. */
  readonly appearance?: ReferenceIconKind | undefined
  /** Owner-resolution failure styling bit. */
  readonly invalid: boolean
}

/**
 * Render one inline reference chip.
 * @param props - label, optional domain glyph, and the invalid bit.
 * @returns the chip body (icon + truncating label).
 */
export function ReferenceChip({ label, source, reference, appearance, invalid, onRemove }: ReferenceChipProps): ReactNode {
  const render = useContext(ReferenceIconSlot)
  const fallback = appearance && <ReferenceIconRegular kind={appearance} size={14} />
  const icon = render && source && reference && appearance === 'skill'
    ? render('conversation.input.reference.icon', { reference, label }, { entryKey: source, fallback })
    : fallback
  return (
    <span className={clsx(referenceCss.reference, css.chip, appearance === 'skill' && css.skill, appearance === 'file' && !invalid && referenceCss.openable, invalid && css.invalid)} title={label}>
      {appearance === undefined
        ? <span className={css.marker} aria-hidden>@</span>
        : <span className={css.glyph}><span className={css.icon}>{icon}</span>{appearance==='skill'&&onRemove&&<button type="button" data-remove-reference aria-label={`${label} ×`} className={css.remove} onPointerDown={(event)=>{ event.preventDefault() }} onClick={(event)=>{event.preventDefault();event.stopPropagation();onRemove()}}><IconCloseOutlineRegular size={14}/></button>}</span>}
      <span className={css.label}>{label}</span>
    </span>
  )
}
