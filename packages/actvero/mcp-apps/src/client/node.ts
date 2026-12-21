/** Keep App results visible when the completed tool process is folded. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationMatch, ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/types'
import { markerOf, type Marker } from '../types.ts'

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** Standalone App result with a session-authorized attachment pointer. */
    'mcp-app': Marker
  }
}

function presentation(event: ConversationMatch['event']) {
  if (event.type === 'tool/result' && isAppendSurfaceEvent(event) && !event.data.message.isError) return markerOf(event.data.meta)
  if (event.type === 'tool/ptc-dispatch' && !event.data.isError) return markerOf(event.data.meta)
}

/** A result is a complete node even if its originating call is outside the history window. */
export const appNode: ConversationNodeDefinition<Marker | undefined> = {
  kind: 'mcp-app', target: 'chat',
  match(event) {
    const marker = presentation(event)
    return marker ? { id: marker.id, role: 'start' } : null
  },
  start: (_context, match) => presentation(match.event),
  update: context => context.state,
  buildViewNode(context) {
    if (!context.state || !context.start) return null
    return {
      key: context.key, id: context.id, kind: 'mcp-app', target: 'chat',
      anchorSeq: context.start.event.seq, location: context.start.location,
      groupTree: 'turn', visibility: 'visible', data: context.state,
    }
  },
}
