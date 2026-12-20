/** Input and service bindings live only as long as the permanent navigation rail. */
import type { Context } from '@deepseek-ai/cordis'
import type { ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PanelInfo } from './service.ts'
import { WindowHistory } from './window-history.ts'

function covered(): boolean {
  return document.querySelector('dialog[open], [role="dialog"]:not([hidden]), [role="alertdialog"], [role="menu"]:not([hidden])') !== null
}

/** Bind module histories and desktop gestures to one window.
 * @param ctx Layout plugin scope.
 * @param panel Current main panel selection.
 * @returns Releases input handlers, service and module subscriptions.
 */
export function registerWindowNavigation(ctx: Context, panel: HostObservable<PanelInfo>): () => void {
  const t = ctx.locale.bind('shortcuts.layout')
  return ctx.effect(function* () {
    const history = new WindowHistory(panel, error => ctx.logger.warn('Window navigation failed: %s', error))
    yield () => history.dispose()
    yield ctx.reflect.provide('panelHistory', history)
    for (const [key, direction, side] of [['back', -1, 'Left'], ['forward', 1, 'Right']] as const) {
      yield ctx.shortcuts.register({
        id: `navigation.${key}` as ShortcutCommandId,
        label: () => t(key), aliases: [key],
        defaults: {
          'desktop:macos': { code: `Bracket${side}`, modifiers: ['primary'] },
          'desktop:windows': { code: `Arrow${side}`, modifiers: ['alt'] },
        },
        regions: ['page'], modals: [],
        resolve: ({ modal, region, source }) => {
          if (modal !== null || region !== 'page' || source === 'webview' || source === 'iframe'
            || history.availability.getSnapshot()[key] === null || covered()) return { status: 'pass' }
          return { status: 'handled', run: () => history.go(direction) }
        },
      })
    }
    const mouse = (event: MouseEvent) => {
      if (event.defaultPrevented || (event.button !== 3 && event.button !== 4) || covered()) return
      const back = event.button === 3
      if (history.availability.getSnapshot()[back ? 'back' : 'forward'] === null) return
      event.preventDefault()
      history.go(back ? -1 : 1)
    }
    window.addEventListener('mouseup', mouse)
    yield () => window.removeEventListener('mouseup', mouse)
  })
}
