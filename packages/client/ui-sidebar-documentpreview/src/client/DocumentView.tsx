/** Share the document renderers between a docked tab and a single document page. */
import { useMemo } from 'react'
import type { FactoryComponentPropsOf, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PaneId, SidebarRightTabInfo, TabId, UseSidebarRightTabInfo } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { fileAddressFor } from '@deepseek-ai/dsh-util-workspace-path'
import { TEXTPREVIEW_KIND } from './definition.ts'
import { documentTabInfoFactory } from './document/contract.ts'
import { TextPreview, type TextPreviewInjected } from './TextPreview.tsx'
import type { TextStore } from './store.ts'

/** Document extensions belong to the shared viewer so both hosts use the same providers. */
export const documentChildren = {
  'sidebar.right.tab.document': { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: documentTabInfoFactory } } },
  'sidebar.right.tab.document.actions': { kind: 'list', scope: 'session' },
  'sidebar.right.tab.document.unpreviewable': { kind: 'list', scope: 'session' },
  'sidebar.right.tab.document.action': { kind: 'keyed', scope: 'session', inject: { hooks: { tabInfo: documentTabInfoFactory } } },
} as const

/** The page owner aborts the document lifetime when leaving the page. */
export interface DocumentPage {
  readonly path: string
  readonly title: string
  readonly id: string
  readonly signal: AbortSignal
  readonly backLabel: string
  readonly onBack: () => void
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** One Session file with its registered renderers, loading state and controls. */
    'document.preview': {
      scope: 'session'
      props: { target: DocumentPage | UseSidebarRightTabInfo }
      children: typeof documentChildren
      locale: 'sidebarDocumentPreview'
      inject: TextPreviewInjected
      store: TextStore
    }
  }
}

/**
 * Render the view in the current docking occurrence.
 * @param props Sidebar navigation and renderer.
 * @returns The shared document view.
 */
export function DocumentTab({ useTabInfo, renderFactorySlot }: PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderFactories) {
  return renderFactorySlot('document.preview', { target: useTabInfo })
}

function noDock(): never {
  throw new Error('This document page has no docking surface')
}

/**
 * Give a standalone document a transient identity for renderer state without creating a docked tab.
 * @param props Viewer services and a page or tab host.
 * @returns The active document and its toolbar.
 */
export function DocumentView({ target, ...props }: FactoryComponentPropsOf<'document.preview'>) {
  const { sessionId } = props
  const useTabInfo = useMemo((): UseSidebarRightTabInfo => {
    if (typeof target === 'function') return target
    const address = fileAddressFor(sessionId, undefined, target.path)
    const info: SidebarRightTabInfo = {
      sidebar: { expanded: false, fullscreen: false },
      panel: { id: target.id as PaneId, isFloating: false },
      tab: {
        id: target.id as TabId, kind: TEXTPREVIEW_KIND, contentId: address, title: target.title,
        signal: target.signal, visible: true, navigation: { address, revision: 1, params: undefined },
        actions: {
          close: target.onBack, openTab: noDock, openResource: noDock,
          // Standalone controls refresh their own renderer. There is no docked shortcut target.
          bindCommands: () => () => {},
        },
      },
    }
    return () => info
  }, [sessionId, target])
  return <TextPreview {...props} useTabInfo={useTabInfo} page={typeof target === 'function' ? undefined : target} />
}
