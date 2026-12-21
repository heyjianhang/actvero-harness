/** MCP Apps JSON-RPC lifecycle for a single immutable result. */
import { z } from 'zod'
import type { Snapshot } from '../types.ts'

const request = z.object({
  jsonrpc: z.literal('2.0'), method: z.string(),
  id: z.union([z.string().max(256), z.number()]).optional(),
  params: z.record(z.string(), z.unknown()).default({}),
})
const actions = new Set(['ui/open-link', 'ui/download-file', 'ui/message', 'ui/update-model-context', 'tools/call', 'resources/read'])

/** Host-controlled operations; the iframe never chooses a session, tool registration or server. */
interface Host {
  post(data: unknown): void
  context(): { displayMode: string }
  height(value: number): void
  fullscreen(value: boolean): void
  act(method: string, params: Record<string, unknown>): Promise<unknown>
}

/** @param snapshot Initial input and result.
 * @param host Transport, display and consent callbacks.
 * @returns An isolated handshake and notification state machine.
 */
export function createBridge(snapshot: Snapshot, host: Host) {
  let initialized = false
  let ready = false
  let disposed = false
  let busy = false
  function notify(method: string, params: unknown) {
    if (!disposed && ready) host.post({ jsonrpc: '2.0', method, params })
  }
  return {
    update() { notify('ui/notifications/host-context-changed', host.context()) },
    dispose() { disposed = true },
    async receive(value: unknown) {
      if (disposed) return
      const rpc = request.safeParse(value).data
      if (!rpc) return
      const { id, method, params } = rpc
      if (id === undefined) {
        if (method === 'ui/notifications/initialized' && initialized && !ready) {
          ready = true
          notify('ui/notifications/tool-input', { arguments: snapshot.input })
          notify('ui/notifications/tool-result', snapshot.result)
        }
        if (method === 'ui/notifications/size-changed' && ready &&
          typeof params.height === 'number' && Number.isFinite(params.height)) host.height(params.height)
        return
      }
      const reply = (result: unknown) => {
        if (!disposed) host.post({ jsonrpc: '2.0', id, result })
      }
      const reject = (code: number, message: string) => {
        if (!disposed) host.post({ jsonrpc: '2.0', id, error: { code, message } })
      }
      if (method === 'ping') return reply({})
      if (method === 'ui/initialize' && !initialized) {
        initialized = true
        return reply({
          protocolVersion: '2026-01-26', hostInfo: { name: 'DSH', version: '0.1.0' },
          hostCapabilities: { serverTools: {}, serverResources: {}, openLinks: {}, downloadFile: {},
            message: { text: {} }, updateModelContext: { text: {}, structuredContent: {} }, sandbox: { csp: snapshot.csp ?? {} } },
          hostContext: host.context(),
        })
      }
      if (!ready) return reject(-32600, 'App is not initialized')
      if (method === 'ui/request-display-mode') {
        if (params.mode === 'inline' || params.mode === 'fullscreen') host.fullscreen(params.mode === 'fullscreen')
        return reply({ mode: host.context().displayMode })
      }
      if (!actions.has(method)) return reject(-32601, 'Unsupported method')
      if (busy) return reject(-32000, 'Another request is pending')
      busy = true
      try { reply(await host.act(method, params)) }
      catch (_error) { reject(-32000, 'Request declined or unavailable') }
      finally { busy = false }
    },
  }
}
