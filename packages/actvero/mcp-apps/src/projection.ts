/** Only committed, successful invocations authorize reading an App attachment. */
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/types'
import { markerOf, markerSchema, type Marker } from './types.ts'

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap { mcpApps: Marker[] }
}

/** Index native and program-dispatched results without publishing a separate client view. */
export const appProjection = {
  key: 'mcpApps', stateVersion: 1, stateSchema: markerSchema.array(),
  init: () => [],
  apply(state, event) {
    if (event.type !== 'tool/result' && event.type !== 'tool/ptc-dispatch') return state
    if (event.type === 'tool/result' ? !isAppendSurfaceEvent(event) || event.data.message.isError : event.data.isError) return state
    const marker = markerOf(event.data.meta)
    return marker ? [...state, marker] : state
  },
} satisfies ProjectionDefinition<'mcpApps', Marker[]>
