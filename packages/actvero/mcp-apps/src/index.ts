/** Owner-only MCP Apps Host shared by native MCP and ACTVERO connectors. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AttachmentId } from '@deepseek-ai/dsh-attachment/types'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { McpAppHost, McpAppSource, McpAppTool } from '@deepseek-ai/dsh-mcp-client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection'
import type { ToolDefinition, ToolExecution } from '@deepseek-ai/dsh-tools'
import { ToolExecutionPipeline } from '@deepseek-ai/dsh-tools/pipeline'
import { Remote, RemoteError, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import { z as schema } from 'zod'
import { captureSnapshot, fingerprint, uiUri, visibleTo, type Binding } from './capture.ts'
import { appProjection } from './projection.ts'
import { MAX_BYTES, resultSchema, type AppId, type Marker } from './types.ts'

/** Required Host services. */
export const inject = ['agents', 'tools', 'attachments', 'sessionProjections', 'typert']
/** Resource loading deadline, independent of the model tool's original budget. */
export interface Config { captureTimeoutMs: number }
export const Config: z<Config> = z.object({
  captureTimeoutMs: z.number().step(1).min(1).max(600000).default(15000),
})

const call = schema.object({ name: schema.string().min(1), arguments: schema.record(schema.string(), schema.unknown()).default({}) })
const read = schema.object({ uri: schema.string().min(1).max(2048) })
const message = schema.object({ content: schema.array(schema.object({ type: schema.literal('text'), text: schema.string() })).optional(),
  structuredContent: schema.record(schema.string(), schema.unknown()).optional() })

function unavailable(): never {
  throw new RemoteError('mcp-app/unavailable', 'MCP App operation unavailable.', {})
}

/** Scoped App snapshots and live, policy-checked requests. */
export class McpApps extends TypertRemoteService implements McpAppHost {
  readonly capabilities = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }
  private readonly bindings = new WeakMap<ToolDefinition, Binding>()
  private readonly pending = new WeakMap<ToolExecution, Marker>()

  /** @param ctx Host service scope.
   * @param projection Committed App presentations.
   * @param config Resource loading deadline.
   */
  constructor(ctx: Context, private readonly projection: ProjectionHandle<Marker[]>, private readonly config: Config) {
    super(ctx, 'mcpApps', { namespace: 'mcpApps' })
  }

  visible(tool: McpAppTool): boolean { return visibleTo(tool, 'model') }

  bind(source: McpAppSource, tool: McpAppTool, definition: ToolDefinition): ToolDefinition {
    const uri = uiUri(tool)
    const bound = uri ? { ...definition, takePresentationMeta: (exec: ToolExecution) => {
      const marker = this.pending.get(exec)
      this.pending.delete(exec)
      return marker ? { mcpApp: marker } : definition.takePresentationMeta?.(exec)
    } } : definition
    this.bindings.set(bound, { source, tool, definition: bound, uri: uri ?? '' })
    return bound
  }

  async capture(exec: ToolExecution, result: unknown): Promise<void> {
    const binding = exec.definition && this.bindings.get(exec.definition)
    if (!binding?.uri) return
    try {
      const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(this.config.captureTimeoutMs)])
      const marker = await captureSnapshot(this.ctx, binding, { ...exec, signal }, result)
      if (marker && !signal.aborted) this.pending.set(exec, marker)
    } catch (error) {
      exec.signal.throwIfAborted()
      // The completed MCP call remains usable even when its optional resource is unavailable.
      this.ctx.logger('mcp-apps').warn('Unable to store App snapshot (%s)', error instanceof Error ? error.name : 'unknown')
    }
  }

  private resolve(sessionId: SessionId, id: AppId) {
    const invocation = this.ctx.invocation
    if (!invocation?.peer || principalOf(invocation)) unavailable()
    const agent = this.ctx.agents.get(sessionId)
    if (!agent) unavailable()
    const marker = this.projection.stateOf(agent.session).find(item => item.id === id)
    if (!marker) unavailable()
    return { agent, marker }
  }

  private current(agent: Agent, marker: Marker) {
    const definition = this.ctx.tools.registered(marker.wire, agent)
    const binding = definition && this.bindings.get(definition)
    if (!binding || binding.tool.name !== marker.tool || binding.uri !== marker.uri ||
      binding.source.server !== marker.server || fingerprint(binding.source) !== marker.identity) unavailable()
    return binding.source
  }

  /** Read a specific committed result without contacting its server.
   * @param sessionId Open owner conversation.
   * @param id Invocation marker.
   * @param signal Client lifetime.
   * @returns Verified JSON document and tool notifications.
   */
  @Remote
  async open(sessionId: SessionId, id: AppId, signal: AbortSignal): Promise<string> {
    const { marker: { ref } } = this.resolve(sessionId, id)
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
      for await (const chunk of this.ctx.attachments.readFileStream({ ...ref, attachmentId: ref.attachmentId as AttachmentId }, signal)) {
        bytes += chunk.length
        if (bytes > ref.bytes) unavailable()
        chunks.push(chunk)
      }
      if (bytes !== ref.bytes) unavailable()
      return Buffer.concat(chunks).toString('utf8')
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof RemoteError) throw error
      return unavailable()
    }
  }

  /** Perform an owner-confirmed request for the original server only.
   * @param sessionId Open owner conversation.
   * @param id Invocation marker.
   * @param method Supported App method.
   * @param payload JSON request parameters.
   * @param signal Client lifetime.
   * @returns A bounded JSON result.
   */
  @Remote
  async request(sessionId: SessionId, id: AppId, method: string, payload: string, signal: AbortSignal): Promise<string> {
    const { agent, marker } = this.resolve(sessionId, id)
    if (Buffer.byteLength(payload) > 65536) unavailable()
    const source = this.current(agent, marker)
    signal.throwIfAborted()
    try {
      const input: unknown = JSON.parse(payload)
      if (method === 'ui/message' || method === 'ui/update-model-context') {
        if (Buffer.byteLength(payload) > 16384) unavailable()
        const data = message.parse(input)
        if (!data.content?.length && !data.structuredContent) unavailable()
        const text = JSON.stringify({ mcpApp: marker.server, tool: marker.tool, untrustedContent: data })
        const item = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text }] })
        if (method === 'ui/message') agent.followup(item)
        else agent.inject(item)
        return '{}'
      }
      if (method !== 'tools/call' && method !== 'resources/read') unavailable()
      const target = method === 'tools/call' ? call.parse(input) : undefined
      const uri = target ? undefined : read.parse(input).uri
      const tool = target && source.tools.find(entry => entry.name === target.name)
      if (target && (!tool || !visibleTo(tool, 'app'))) unavailable()
      const name = source.publicName(target?.name ?? 'resource_read')
      const allowed = () => {
        if (this.current(agent, marker) !== source) return false
        if (!tool || !this.visible(tool)) return true
        const entry = this.ctx.tools.registered(name, agent)
        return entry && this.bindings.get(entry)?.source === source
      }
      const definition: ToolDefinition = {
        name, description: marker.server,
        parameters: (tool?.inputSchema ?? { type: 'object', properties: { uri: { type: 'string' } } }) as ToolDefinition['parameters'],
        output: { schema: {}, render: () => [] },
        async execute(_args, exec) {
          if (!allowed()) unavailable()
          if (target) return resultSchema.parse(await source.call(target.name, target.arguments, exec))
          if (uri) return source.read(uri, exec)
          return unavailable()
        },
      }
      const pipeline = new ToolExecutionPipeline(this.ctx, { get: requested => requested === name && allowed() ? definition : undefined })
      const stage = await pipeline.prepare({
        name, arguments: target?.arguments ?? { uri }, agent, signal, callId: ToolCallId(randomUUID()),
      })
      const outcome = stage.kind === 'dispatch' ? await pipeline.dispatch(stage.exec) : stage
      const result = await pipeline.complete(stage.exec, outcome)
      if (result.isError) unavailable()
      const encoded = JSON.stringify(result.value)
      if (Buffer.byteLength(encoded) > MAX_BYTES) unavailable()
      return encoded
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof RemoteError) throw error
      return unavailable()
    }
  }
}

/** @param ctx Host plugin scope.
 * @param config Validated capture settings.
 * @returns Registration completion.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const projection = await ctx.sessionProjections.register(appProjection)
  new McpApps(ctx, projection, config)
}
