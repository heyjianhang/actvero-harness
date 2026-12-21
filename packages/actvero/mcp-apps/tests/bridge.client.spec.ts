/** Sandboxed App document and handshake lifetime. */
import { describe, expect, it, vi } from 'vitest'
import { createBridge } from '../src/client/bridge.ts'
import { appDocument } from '../src/client/sandbox.ts'
import type { Snapshot } from '../src/types.ts'

const snapshot: Snapshot = {
  html: '<main>Report</main>', input: { page: 2 },
  result: { content: [], structuredContent: { count: 8 }, _meta: { label: 'private' } },
}

describe('App document', () => {
  it('allows explicit HTTPS origins without admitting injected policy directives', () => {
    const html = appDocument({ ...snapshot, csp: {
      resourceDomains: ['https://cdn.example.test', 'https://evil.test; connect-src *', 'http://insecure.test'],
    } })
    expect(html).toContain('https://cdn.example.test')
    expect(html).toContain("connect-src 'none'")
    expect(html).not.toContain('evil.test')
    expect(html).not.toContain('insecure.test')
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<main>'))
  })
})

describe('App bridge', () => {
  it('gates requests, sends input before result exactly once, and closes pending replies on teardown', async () => {
    const post = vi.fn()
    const act = vi.fn().mockResolvedValue({})
    const bridge = createBridge(snapshot, { post, act, context: () => ({ displayMode: 'inline' }), height: vi.fn(), fullscreen: vi.fn() })
    const send = (method: string, id?: number) => bridge.receive({ jsonrpc: '2.0', method, id })
    await send('tools/call', 1)
    expect(act).not.toHaveBeenCalled()
    await send('ui/initialize', 2)
    expect(post.mock.lastCall?.[0]).toMatchObject({ result: { hostCapabilities: { serverTools: {} } } })
    post.mockClear()
    await send('ui/notifications/initialized')
    await send('ui/notifications/initialized')
    expect(post.mock.calls.map(row => row[0])).toEqual([
      { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: snapshot.input } },
      { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: snapshot.result },
    ])
    await send('shell/execute', 3)
    expect(act).not.toHaveBeenCalled()
    post.mockClear()
    const pending = send('resources/read', 4)
    bridge.dispose()
    await pending
    await send('tools/call', 5)
    expect(act).toHaveBeenCalledTimes(1)
    expect(post).not.toHaveBeenCalled()
  })
})
