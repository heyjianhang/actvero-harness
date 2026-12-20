// @vitest-environment jsdom
/**
 * ReferenceChip visual face: icon selection per appearance, the trigger
 * marker fallback, label truncation container, and invalid styling.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { ReferenceChip, ReferenceIconSlot } from '../src/client/input/editor/ReferenceChip.tsx'

afterEach(cleanup)

describe('ReferenceChip', () => {
  it('renders the domain icon and the label', () => {
    const { container, getByTitle } = render(
      <ReferenceChip label="Research notes" appearance="session" invalid={false} />,
    )
    expect(getByTitle('Research notes')).toBeTruthy()
    expect(container.querySelector('svg')).not.toBeNull()
    expect(container.textContent).toBe('Research notes')
  })

  it('uses the reference source for the inline mark and keeps the remove control', () => {
    const { container, getByRole } = render(
      <ReferenceIconSlot.Provider value={(_key, owner, options) =>
        <span data-owner={options?.entryKey}>{JSON.stringify(owner)}</span>}>
        <ReferenceChip source="apps" reference="notes" label="Notebook" appearance="skill" invalid={false} onRemove={() => {}} />
      </ReferenceIconSlot.Provider>,
    )
    expect(container.querySelector('[data-owner="apps"]')?.textContent).toBe(JSON.stringify({ reference: 'notes', label: 'Notebook' }))
    expect(getByRole('button', { name: 'Notebook ×' })).toBeTruthy()
  })

  it('falls back to the trigger marker without an appearance', () => {
    const { container } = render(<ReferenceChip label="commit-helper" invalid={false} />)
    expect(container.querySelector('svg')).toBeNull()
    expect(container.textContent).toBe('@commit-helper')
  })

  it('applies the invalid styling bit', () => {
    const { container } = render(<ReferenceChip label="gone" appearance="folder" invalid />)
    const chip = container.firstElementChild
    expect(chip).not.toBeNull()
    expect([...(chip?.classList ?? [])].some(name => name.includes('invalid'))).toBe(true)
  })
})
