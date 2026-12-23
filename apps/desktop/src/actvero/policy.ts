/** Trust and URL validation boundaries for the ACTVERO desktop AMS account. */

/** Coded desktop account failure with optional HTTP status and retry delay. */
export class AccountError extends Error {
  constructor(readonly code: string, readonly status = 0, readonly retryMs = 0) { super(code) }
}

/**
 * Parse a remote HTTPS URL or loopback HTTP URL without credentials or fragments.
 * @param raw - Untrusted URL text.
 * @returns Validated URL instance.
 */
export function trustedUrl(raw: string): URL {
  let url: URL
  try { url = new URL(raw) } catch { throw new AccountError('invalid_service') }
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))) throw new AccountError('invalid_service')
  return url
}

/**
 * Normalize an AMS base origin, rejecting paths and query strings.
 * @param raw - Untrusted origin text.
 * @returns Normalized origin string without trailing slash.
 */
export function platformUrl(raw: string): string {
  const url = trustedUrl(raw.trim())
  if (url.pathname !== '/' || url.search) throw new AccountError('invalid_service')
  return url.origin
}
