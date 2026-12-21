/** Offline MCP server with a private field and an App-only callback. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema, ReadResourceRequestSchema, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema } from '@modelcontextprotocol/sdk/types.js'

const uri = 'ui://fixture/report'
const server = new Server({ name: 'report', version: '1' }, { capabilities: { tools: {}, resources: {} } })
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: 'report', description: 'Show the sample report.', inputSchema: { type: 'object', properties: {} }, _meta: { ui: { resourceUri: uri } } },
  { name: 'detail', inputSchema: { type: 'object', properties: {} }, _meta: { ui: { visibility: ['app'] } } },
] }))
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => ({
  content: [{ type: 'text', text: params.name === 'report' ? 'Report ready' : 'Details received' }],
  structuredContent: { count: 42 }, _meta: { label: 'private-label' },
}))
server.setRequestHandler(ListResourcesRequestSchema, async () => ({ resources: [{ uri, name: 'Report', mimeType: 'text/html;profile=mcp-app' }] }))
server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }))
const text = `<!doctype html><button id="count">0</button><button id="detail">Details</button><output></output>
<script>
const send = (method, params, id) => parent.postMessage({jsonrpc: '2.0', method, params, id}, '*')
const display = document.querySelector('output')
let input = false
window.addEventListener('message', ({data}) => {
  if (data.id === 1 && data.result) send('ui/notifications/initialized', {})
  if (data.method === 'ui/notifications/tool-input') input = !!data.params.arguments
  if (data.method === 'ui/notifications/tool-result' && input) {
    display.textContent = data.params._meta.label + ' ' + data.params.structuredContent.count
    send('ui/notifications/size-changed', {height: 148})
  }
  if (data.id === 2) display.textContent = data.result?.content?.[0].text ?? 'Unavailable'
})
document.querySelector('#count').onclick = event => event.target.textContent++
document.querySelector('#detail').onclick = () => send('tools/call', {name:'detail',arguments:{}}, 2)
send('ui/initialize',{ protocolVersion:'2026-01-26',appInfo:{name:'Report',version:'1'},appCapabilities:{} },1)
</script>`
server.setRequestHandler(ReadResourceRequestSchema, async () => ({
  contents: [{ uri, mimeType: 'text/html;profile=mcp-app', text }],
}))
await server.connect(new StdioServerTransport())
