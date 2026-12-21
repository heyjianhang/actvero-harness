/** Optional UI host shared by MCP connection owners. */
import type { ToolDefinition, ToolExecution } from '@deepseek-ai/dsh-tools'

/** Tool fields used for UI discovery and app action authorization. */
export interface McpAppTool {
  name: string
  _meta?: unknown
  inputSchema?: unknown
  annotations?: unknown
}

/** Operations bound to one connection generation. */
export interface McpAppSource {
  /** Stable connection identity. Never included in model or client data. */
  identity: string
  /** Server label for consent. */
  server: string
  tools: readonly McpAppTool[]
  /** Resolve an exact public tool name for policy.
   * @param name Server tool name.
   * @returns Registered name.
   */
  publicName(name: string): string
  /** Read through this connection with the caller's current authority.
   * @param uri Requested resource.
   * @param exec Scoped execution.
   * @returns MCP read result.
   */
  read(uri: string, exec: ToolExecution): Promise<unknown>
  /** Invoke an app-visible tool through this connection.
   * @param name Server tool name.
   * @param args Validated arguments.
   * @param exec Scoped execution.
   * @returns MCP call result.
   */
  call(name: string, args: Record<string, unknown>, exec: ToolExecution): Promise<unknown>
}

/** The browser composition owns App discovery, storage and presentation. */
export interface McpAppHost {
  readonly capabilities: { extensions: Record<string, { mimeTypes: string[] }> }
  /** @param tool Discovered tool.
   * @returns Whether it may be offered to the model.
   */
  visible(tool: McpAppTool): boolean
  /** @param source Owning generation.
   * @param tool Discovered tool.
   * @param definition Model-facing entry.
   * @returns Entry with private presentation for UI-bearing tools.
   */
  bind(source: McpAppSource, tool: McpAppTool, definition: ToolDefinition): ToolDefinition
  /** @param exec Current registered tool invocation.
   * @param result Raw MCP result before text or program projection.
   * @returns Completion of optional snapshot storage.
   */
  capture(exec: ToolExecution, result: unknown): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context { mcpApps: McpAppHost }
}
