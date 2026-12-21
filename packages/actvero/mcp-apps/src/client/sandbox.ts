/** Opaque-origin document relay. Only the fixed outer document ever owns a Host port. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { Snapshot } from '../types.ts'

function domains(input: string[] = []) {
  return [...new Set(input.filter(value => /^https:\/\/(?:\*\.)?[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(value)))].join(' ')
}

/** Build a restrictive policy before any server markup is parsed.
 * @param snapshot Captured HTML and declared resource origins.
 * @returns Inner sandbox document with no surrounding application privileges.
 */
export function appDocument(snapshot: Snapshot): string {
  const resources = domains(snapshot.csp?.resourceDomains)
  const connections = domains(snapshot.csp?.connectDomains)
  const policy = [
    "default-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-src 'none'",
    "script-src 'unsafe-inline' " + resources, "style-src 'unsafe-inline' " + resources,
    'img-src data: blob: ' + resources, 'media-src data: blob: ' + resources, 'font-src data: ' + resources,
    'connect-src ' + (connections || "'none'"),
  ].join('; ')
  // Keyboard events inside the opaque frame do not bubble to the host dialog.
  const escape = `<script>window.addEventListener('keydown', event => {
    if (event.isTrusted && event.key === 'Escape' && !event.isComposing && !event.defaultPrevented)
      parent.postMessage('dsh:mcp-app:escape', '*');
  });</script>`
  return '<!DOCTYPE html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' +
    policy + '">' + snapshot.html + escape
}

const relay = `<!DOCTYPE html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; base-uri 'none'; form-action 'none'">
<style>:root{color-scheme:light dark}html,body,iframe{margin:0;border:0;width:100%;height:100%;display:block}</style>
<body><script>
const {port1,port2}=new MessageChannel();
const view=document.createElement('iframe');
view.setAttribute('sandbox','allow-scripts');
view.referrerPolicy='no-referrer';
let started=false,loaded=false;
view.onload=()=>{
  if(loaded){port1.postMessage({closed:true});port1.close();view.remove()}
  loaded=true;
};
window.addEventListener('message',event=>{
  if(started && event.source===view.contentWindow)port1.postMessage({rpc:event.data});
});
port1.onmessage=({data})=>{
  if(!started){
    started=true;
    view.srcdoc=data.document;
    document.body.append(view);
  } else if(view.isConnected) view.contentWindow.postMessage(data,'*');
};
parent.postMessage({channel:'mcp-app',nonce:'__NONCE__'},'*',[port2]);
</script>`

/** Connect a fixed relay to one immutable untrusted document.
 * @param frame Opaque outer iframe, mounted for the entire card lifetime.
 * @param snapshot Saved HTML and data.
 * @param receive Messages originating from this document.
 * @param failed Navigation or relay failure.
 * @param exitFullScreen Close only the sending view when Escape is unhandled.
 * @returns Dedicated transport and deterministic teardown.
 */
export function connectFrame(
  frame: HTMLIFrameElement,
  snapshot: Snapshot,
  receive: (message: unknown) => void,
  failed: () => void,
  exitFullScreen: () => void,
) {
  const nonce = randomUUID()
  let port: MessagePort | undefined
  let loaded = false
  function attach(event: MessageEvent<{ channel?: unknown; nonce?: unknown } | null>) {
    if (event.source !== frame.contentWindow || event.data?.channel !== 'mcp-app' || event.data.nonce !== nonce || !event.ports[0]) return
    window.removeEventListener('message', attach)
    port = event.ports[0]
    port.onmessage = ({ data }: MessageEvent<{ closed?: boolean; rpc?: unknown }>) => {
      if (data.closed) failed()
      else if (data.rpc === 'dsh:mcp-app:escape') exitFullScreen()
      else receive(data.rpc)
    }
    port.postMessage({ document: appDocument(snapshot) })
  }
  function navigation() {
    if (loaded) failed()
    loaded = true
  }
  window.addEventListener('message', attach)
  frame.addEventListener('load', navigation)
  frame.srcdoc = relay.replace('__NONCE__', nonce)
  return {
    post: (data: unknown) => port?.postMessage(data),
    dispose() {
      window.removeEventListener('message', attach)
      frame.removeEventListener('load', navigation)
      port?.close()
    },
  }
}
