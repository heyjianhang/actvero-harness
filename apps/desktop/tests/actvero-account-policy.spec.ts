/** AMS URLs and loopback authentication callbacks are external input. */
import { describe, expect, it } from 'vitest'
import { listenCallback } from '../src/actvero/account/callback.ts'
import { platformUrl, trustedUrl } from '../src/actvero/account/policy.ts'

const baseUrl = 'https://ams.example'
const issuer = 'https://sso.example/oauth2'

describe('native AMS external inputs', () => {
  it('accepts safe AMS origins and refuses credentials, queries, paths, or insecure remote URLs', () => {
    expect(platformUrl('https://ams.example/')).toBe(baseUrl)
    expect(platformUrl('http://127.0.0.1:18601/')).toBe('http://127.0.0.1:18601')
    expect(trustedUrl('https://sso.example/oauth2').href).toBe(issuer)
    for (const url of [
      'http://ams.example',
      'https://user:password@ams.example',
      'https://ams.example/?token=x',
      'https://ams.example/api',
      'https://ams.example/#fragment',
    ])
      expect(() => platformUrl(url)).toThrow()
  })

  it('rejects callback replays and duplicate fields without consuming a valid callback', async () => {
    const listener = await listenCallback(),
      accepted: unknown[] = []
    listener.arm('synthetic-state', issuer, (result) => {
      accepted.push(result)
    })
    try {
      const query = new URLSearchParams({ state: 'synthetic-state', iss: issuer, code: 'synthetic-code' })
      const duplicate = await fetch(`${listener.redirect}?${query}&state=synthetic-state`)
      expect(duplicate.status).toBe(400)
      expect(accepted).toHaveLength(0)
      const wrong = new URLSearchParams(query)
      wrong.set('iss', 'https://other.example')
      expect((await fetch(`${listener.redirect}?${wrong}`)).status).toBe(400)
      const response = await fetch(`${listener.redirect}?${query}`)
      expect(response.status).toBe(200)
      expect(accepted).toEqual([{ code: 'synthetic-code' }])
      const html = await response.text()
      expect(html).not.toContain('synthetic-code')
      expect(html).not.toContain('synthetic-state')
      expect(response.headers.get('content-security-policy')).toContain("default-src 'none'")
      await expect(fetch(`${listener.redirect}?${query}`)).rejects.toThrow()
    } finally {
      listener.close()
    }
  })
})
