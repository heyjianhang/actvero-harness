import { expect, it } from 'vitest'
import { mark, readPreferences } from '../src/client/library/catalog.ts'

it('preserves favorites on restore, deduplicates recent items and rejects corrupt preferences', () => {
  const state = mark(mark(readPreferences(null), 'a', 'favorites'), 'a', 'recent')
  expect(mark(state, 'a', 'recent').recent).toEqual(['a'])
  const removed = mark(state, 'a', 'trash')
  expect(removed.recent).toEqual([])
  const restored = mark(readPreferences(JSON.stringify(removed)), 'a', 'trash')
  expect(restored).toEqual({ favorites: ['a'], trash: [], recent: [] })
  expect(() => readPreferences('{"trash":false}')).toThrow()
})
