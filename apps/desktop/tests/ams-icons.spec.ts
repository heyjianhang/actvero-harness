import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'
import { AmsIconResolver } from '../src/actvero/ams/icons.ts'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!()
})

test('resolves remote RemixIcon SVG glyphs, WebP brand sprites, disk cache, and falls back safely offline', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ams-icons-'))
  cleanup.push(() => rm(dir, { recursive: true, force: true }))
  let requests = 0
  const svgSheet = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="FileTextLine" viewBox="0 0 24 24"><path d="M4 2h16v20H4z"/></symbol></svg>'
  const webpHeader = Buffer.concat([Buffer.from('RIFF\x20\x00\x00\x00WEBP'), Buffer.alloc(32)])
  const server = createServer((req, res) => {
    requests++
    if (req.url?.endsWith('.svg')) {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
      res.end(svgSheet)
      return
    }
    if (req.url?.endsWith('.webp')) {
      res.writeHead(200, { 'Content-Type': 'image/webp' })
      res.end(webpHeader)
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(() => new Promise<void>(resolve => server.close(() => resolve())))
  const address = server.address()
  assert(address && typeof address === 'object')
  const origin = `http://127.0.0.1:${address.port}`

  const resolver = new AmsIconResolver(dir, () => origin)
  const skillGlyph = await resolver.resolve({ key: 'FileTextLine', color: 'blue' })
  assert(skillGlyph)
  assert(skillGlyph.glyph?.startsWith('data:image/svg+xml;base64,'))
  assert.equal(skillGlyph.color, 'blue')
  assert.equal(requests, 1)

  // A fresh resolver reading the same cache directory reuses disk cache without another HTTP hit.
  const second = new AmsIconResolver(dir, () => origin)
  const cachedGlyph = await second.resolve({ key: 'FileTextLine', color: 'blue' })
  assert.equal(cachedGlyph?.glyph, skillGlyph.glyph)
  assert.equal(requests, 1)

  const brand = await resolver.resolve({ key: 'github' })
  assert(brand?.sprite)
  assert(brand.sprite.src.startsWith('data:image/webp;base64,'))
  assert.equal(brand.sprite.invert, true)
  assert.equal(brand.sprite.dark, true)

  // Keys absent from the AMS catalog carry no built-in brand art; the UI falls back to its default icon.
  assert.equal(await resolver.resolve({ key: 'dingtalk' }), undefined)

  const offline = new AmsIconResolver(join(dir, 'cold'), () => undefined)
  assert.deepEqual(await offline.resolve({ key: 'FileTextLine', color: 'teal' }), { color: 'teal' })
})
