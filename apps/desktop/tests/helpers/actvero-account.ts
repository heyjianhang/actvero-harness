import { expect } from 'vitest'
import { z } from 'zod'
import type { DesktopHostReady } from '../../src/host-process.ts'

const boot = z.object({
  value: z.object({
    entries: z.array(z.object({ id: z.string() })),
    batches: z.array(z.object({ url: z.string(), entries: z.array(z.string()) })),
  }),
})

/**
 * Check the enabled account UI against the Host's boot entries and authenticated asset response.
 * @param ready Host URL, injections and local request cookie.
 * @param branded Whether the ACTVERO desktop profile is enabled.
 * @returns Plugin IDs loaded by the client, excluding references to optional dependencies.
 */
export async function checkAccountAssets(ready: DesktopHostReady, branded: boolean): Promise<string[]> {
  const injection = ready.injections?.find(
    row => row && typeof row === 'object' && 'name' in row && row.name === '__DSH_BOOT__',
  )
  const { entries, batches } = boot.parse(injection).value
  const ids = entries.map(entry => entry.id)
  const account = '@actvero/dsh-client-account'
  expect(ids.includes(account)).toBe(branded)
  for (const id of ['ui-settings-account', 'ui-account-notifications', 'ui-brand-official']) {
    expect(ids.includes('@deepseek-ai/dsh-client-' + id), id).toBe(!branded)
  }
  const batch = batches.find(row => row.entries.includes(account))
  if (!branded) {
    expect(batch).toBeUndefined()
    return ids
  }
  if (!batch) throw new Error('Missing account artifact')
  const response = await fetch(new URL(batch.url, ready.url), { headers: { cookie: ready.authenticationCookie } })
  expect(response.status).toBe(200)
  const asset = await response.text()
  expect(asset).toContain('actvero.account')
  expect(asset).toContain('settings.section')
  expect(asset).toContain('sidebar.brand.mark')
  expect(asset).toContain('{rpm} RPM')
  expect(asset).toContain('Budget update pending')
  return ids
}
