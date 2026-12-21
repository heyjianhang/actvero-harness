/** Tool discovery and resource admission. */
import { describe, expect, it } from 'vitest'
import { documentOf, uiUri, visibleTo } from '../src/capture.ts'
import { markerOf, MAX_BYTES } from '../src/types.ts'

const uri = 'ui://report/view'
const mimeType = 'text/html;profile=mcp-app'

describe('discovery', () => {
  it('recognizes current and legacy resource metadata without treating web links as Apps', () => {
    expect(uiUri({ name: 'chart', _meta: { ui: { resourceUri: uri } } })).toBe(uri)
    expect(uiUri({ name: 'chart', _meta: { 'ui/resourceUri': uri } })).toBe(uri)
    expect(uiUri({ name: 'chart', _meta: { ui: { resourceUri: 'https://example.test/' } } })).toBeUndefined()
    expect(markerOf({ mcpApp: { ref: { attachmentId: 'file:///etc' } } })).toBeUndefined()
  })

  it('separates App-only calls from the model and rejects malformed visibility lists', () => {
    const tool = { name: 'detail', _meta: { ui: { visibility: ['app'] } } }
    expect(visibleTo(tool, 'model')).toBe(false)
    expect(visibleTo(tool, 'app')).toBe(true)
    expect(visibleTo({ name: 'normal' }, 'model')).toBe(true)
    expect(visibleTo({ name: 'normal', _meta: { ui: { visibility: ['model'] } } }, 'app')).toBe(false)
    expect(visibleTo({ name: 'bad', _meta: { ui: { visibility: 'model' } } }, 'app')).toBe(false)
  })

  it('reads only matching HTML App resources with a bounded decoded body', () => {
    const text = '<main>Report</main>'
    const blob = Buffer.from(text).toString('base64')
    expect(documentOf({ contents: [{ uri, mimeType, blob }] }, uri)?.html).toBe(text)
    expect(documentOf({ contents: [{ uri, mimeType: 'text/html; profile="mcp-app"', text }] }, uri)?.html).toBe(text)
    expect(documentOf({ contents: [{ uri, mimeType: 'text/html', text }] }, uri)).toBeUndefined()
    expect(documentOf({ contents: [{ uri, mimeType, text }] }, uri + '2')).toBeUndefined()
    expect(documentOf({ contents: [{ uri, mimeType, text: 'x'.repeat(MAX_BYTES + 1) }] }, uri)).toBeUndefined()
  })
})
