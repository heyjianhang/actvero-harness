/** Resolve remote AMS resource icons (uploaded PNG, RemixIcon SVG glyph, or brand WebP sprite) with disk cache. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { amsIconCatalog } from './ams-icon-catalog.ts'

/** Sprite-sheet slice coordinates returned for remote AMS brand/app icons. */
export interface ResolvedIconSprite {
  src: string
  side: number
  x: number
  y: number
  dark?: boolean
  invert?: boolean
}

/** Sanitized icon payload ready for renderer display without exposing remote URLs. */
export interface ResolvedIcon {
  image?: string
  glyph?: string
  color?: string
  sprite?: ResolvedIconSprite
}

/** Raw AMS icon metadata attached to an app, skill, or MCP catalog item. */
export interface RemoteIconInput {
  key?: string | null | undefined
  color?: string | null | undefined
  image?: string | null | undefined
}

type Library = 'ai' | 'apps' | 'skills'
interface Cell {
  library: Library
  file: string
  side: number
  x: number
  y: number
}

const VALID_SHEET = /^(?:skill|apps|ai)-[0-9a-f]{16}\.(?:svg|webp)$/
const VALID_PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/
const VALID_VIEWBOX = /^[0-9.\s-]+$/
const UNSAFE_SVG = /<(?:script|foreignObject|iframe|object|embed|style|image|use)\b|on[a-z]+\s*=|xlink:href|href\s*=|url\s*\(/i
const DARK_TILES = new Set(amsIconCatalog.darkTiles)

const CELLS = (() => {
  const map = new Map<string, Cell>()
  const { side, sheets } = amsIconCatalog
  for (const library of ['ai', 'apps', 'skills'] as const) {
    const keys = amsIconCatalog[library]
    const files = sheets[library]
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index]
      const file = files[Math.floor(index / (side * side))]
      if (!key || !file || !VALID_SHEET.test(file)) continue
      map.set(key, { library, file, side, x: index % side, y: Math.floor(index / side) % side })
    }
  }
  return map
})()

const BUILTIN_BRAND_SVG: Readonly<Record<string, string>> = {
  dingtalk: 'data:image/svg+xml;base64,' + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#ffffff"/><path fill="#007fff" d="M12 3.2c-4.86 0-8.8 3.94-8.8 8.8 0 4.86 3.94 8.8 8.8 8.8 4.86 0 8.8-3.94 8.8-8.8 0-4.86-3.94-8.8-8.8-8.8Zm4.26 6.86-2.42 4.46h1.68l-4.96 4.78 1.24-3.78h-1.8c-1.5-.36-2.8-1.46-3.38-2.92l4.74 1.12-4.64-2.18c-.2-.56-.3-1.14-.32-1.74l5.3 1.46-4.76-2.82c.46-.44 1.02-.78 1.66-.98l7.66 2.6Z"/></svg>',
  ).toString('base64'),
  wechat: 'data:image/svg+xml;base64,' + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#ffffff"/><path fill="#07c160" d="M9.6 5.5c-3.54 0-6.4 2.38-6.4 5.32 0 1.66.92 3.14 2.36 4.12l-.6 1.82 2.1-.98c.8.24 1.66.36 2.54.36.22 0 .44-.01.66-.03-.16-.44-.26-.91-.26-1.41 0-2.62 2.52-4.74 5.64-4.74.24 0 .48.01.72.04-.48-2.56-3.32-4.5-6.76-4.5Zm5.84 5.46c-2.62 0-4.76 1.72-4.76 3.84 0 2.12 2.14 3.84 4.76 3.84.66 0 1.3-.11 1.88-.3l1.64.78-.46-1.44c1.04-.74 1.7-1.78 1.7-2.88 0-2.12-2.14-3.84-4.76-3.84Z"/></svg>',
  ).toString('base64'),
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractSymbolSvg(sheetText: string, key: string): string | undefined {
  const match = new RegExp(`<symbol\\s+id="${escapeRegExp(key)}"\\s+viewBox="([^"]+)">([\\s\\S]*?)<\\/symbol>`).exec(sheetText)
  if (!match) return
  const viewBox = match[1]?.trim() ?? ''
  const body = match[2] ?? ''
  if (!VALID_VIEWBOX.test(viewBox) || !body || UNSAFE_SVG.test(body)) return
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="#ffffff">${body}</svg>`
  return 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64')
}

function isWebp(bytes: Buffer): boolean {
  return bytes.length > 16
    && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
}

/** Fetches and disk-caches AMS icon sprite sheets on demand so apps, skills, and MCPs mirror remote AMS artwork. */
export class AmsIconResolver {
  private readonly sheetCache = new Map<string, Promise<Buffer | undefined>>()
  private readonly failedAt = new Map<string, number>()
  private readonly resolved = new Map<string, ResolvedIcon>()

  constructor(
    private readonly root: string,
    private readonly portalOrigin: () => string | undefined,
  ) {}

  private cacheDir(): string {
    return join(this.root, 'icon-cache')
  }

  private async loadSheet(origin: string, file: string): Promise<Buffer | undefined> {
    if (!VALID_SHEET.test(file)) return
    const cacheKey = `${origin}\0${file}`
    const existing = this.sheetCache.get(cacheKey)
    if (existing) return existing
    const lastFailure = this.failedAt.get(cacheKey)
    if (lastFailure && Date.now() - lastFailure < 60_000) return
    const task = (async () => {
      const diskPath = join(this.cacheDir(), file)
      try {
        const cached = await readFile(diskPath)
        if (cached.byteLength > 0) return cached
      } catch (_missing) {
        // Cache miss; fetch from the configured AMS web origin below.
      }
      try {
        const response = await fetch(`${origin}/gateway-icons/${file}`, {
          redirect: 'error',
          credentials: 'omit',
          signal: AbortSignal.timeout(5_000),
        })
        if (!response.ok) return
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.byteLength === 0 || bytes.byteLength > 2 * 1024 * 1024) return
        if (file.endsWith('.svg')) {
          const text = bytes.toString('utf8')
          if (!text.startsWith('<svg') || text.length > 512 * 1024) return
        } else if (!isWebp(bytes)) {
          return
        }
        await mkdir(this.cacheDir(), { recursive: true, mode: 0o700 })
        await writeFile(diskPath, bytes, { mode: 0o600 }).catch(() => undefined)
        return bytes
      } catch (_network) {
        return
      }
    })()
    this.sheetCache.set(cacheKey, task)
    const result = await task
    if (!result) {
      this.sheetCache.delete(cacheKey)
      this.failedAt.set(cacheKey, Date.now())
    }
    return result
  }

  /**
   * Resolve one AMS resource icon into renderer-ready artwork without leaking external URLs.
   * @param icon - Remote AMS icon descriptor (uploaded PNG or library key/color).
   * @returns Sanitized image, SVG glyph, or sprite slice; undefined when falling back to defaults.
   */
  async resolve(icon?: RemoteIconInput | null): Promise<ResolvedIcon | undefined> {
    if (!icon) return
    const color = icon.color ?? undefined
    if (icon.image && VALID_PNG.test(icon.image)) {
      return { image: icon.image, ...(color ? { color } : {}) }
    }
    const key = icon.key?.trim()
    if (!key) return color ? { color } : undefined
    const builtin = BUILTIN_BRAND_SVG[key]
    if (builtin) return { image: builtin }
    const cell = CELLS.get(key)
    if (!cell) return color ? { color } : undefined
    const origin = this.portalOrigin()
    if (!origin) return color ? { color } : undefined
    const memoKey = `${origin}\0${key}\0${color ?? ''}`
    const cached = this.resolved.get(memoKey)
    if (cached) return cached
    const bytes = await this.loadSheet(origin, cell.file)
    if (!bytes) return color ? { color } : undefined
    if (cell.library === 'skills') {
      const glyph = extractSymbolSvg(bytes.toString('utf8'), key)
      if (!glyph) return color ? { color } : undefined
      const out: ResolvedIcon = { glyph, ...(color ? { color } : {}) }
      this.resolved.set(memoKey, out)
      return out
    }
    const invert = key === 'github' || key === 'vercel'
    const dark = invert || DARK_TILES.has(key)
    const out: ResolvedIcon = {
      sprite: {
        src: 'data:image/webp;base64,' + bytes.toString('base64'),
        side: cell.side,
        x: cell.x,
        y: cell.y,
        ...(dark ? { dark: true } : {}),
        ...(invert ? { invert: true } : {}),
      },
    }
    this.resolved.set(memoKey, out)
    return out
  }
}
