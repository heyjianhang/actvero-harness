/** Standalone animation for the local browser login receipt. */
import { mountAtmosphere } from '@actvero/login-atmosphere'

const host = document.querySelector<HTMLElement>('[data-actvero-atmosphere]')
if (host) {
  const atmosphere = mountAtmosphere(host)
  window.addEventListener('pagehide', atmosphere.close, { once: true })
}
