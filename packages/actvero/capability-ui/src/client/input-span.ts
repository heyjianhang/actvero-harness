/** Locate the end of a draft with one editor position per reference chip.
 * @param state Current display text, reference occurrences and editor revision.
 * @returns A revision-checked insertion span after all existing content.
 */
export function appendSpan(state: {
  draft: string
  draftRev: number
  occurrences?: readonly { length: number }[]
}) {
  const end =
    state.draft.length -
    (state.occurrences ?? []).reduce((sum, item) => sum + item.length - 1, 0)
  return { start: end, end, draftRev: state.draftRev }
}
