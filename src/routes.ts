
import { existsSync, realpathSync, statSync, type Stats } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import type { PetService } from './service.ts'
import type { PetInteraction } from './affinity.ts'
import { DECORATION_ASSET_PREFIX, petEntryView, petPackageRoot, type PetEntry, type PetRegistry } from './registry.ts'
import { isPetAllowed } from './access.ts'
import { dshHome } from './dsh-home.ts'
import { readJsonBody, writeJson } from './http.ts'

export const PET_API_PREFIX = '/api/pet'

export const PET_ASSET_PREFIX = '/pet'

const MANIFEST_FILE = 'pet.json'
const PREVIEW_DIR = 'previews'
const PREVIEW_PATTERN = /^[A-Za-z0-9._-]+$/

export const PET_ASSET_CAPS = {
  manifest: 64 * 1024,
  image: 20 * 1024 * 1024,
  model: 32 * 1024 * 1024,
} as const

export interface PetAssetCaps {
  manifest: number
  image: number
  model: number
}

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['.webp', '.png', '.gif', '.jpg', '.jpeg'])

function extensionOf(file: string): string {
  const dot = file.lastIndexOf('.')
  return dot < 0 ? '' : file.slice(dot).toLowerCase()
}

const REAL_BASE_CACHE = new Map<string, string>()

export function containedRealpath(base: string, candidate: string): string | undefined {
  try {
    let realBase = REAL_BASE_CACHE.get(base)
    if (realBase === undefined) {
      realBase = realpathSync(base)
      REAL_BASE_CACHE.set(base, realBase)
    }
    const realCandidate = realpathSync(candidate)
    return realCandidate === realBase || realCandidate.startsWith(realBase + sep)
      ? realCandidate
      : undefined
  } catch {
    return undefined
  }
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.json': 'application/json',
}

function mimeFor(file: string): string {
  const dot = file.lastIndexOf('.')
  if (dot < 0) return 'application/octet-stream'
  return MIME_BY_EXT[file.slice(dot).toLowerCase()] ?? 'application/octet-stream'
}

function weakEtag(stat: { size: number; mtimeMs: number }): string {
  return '"' + stat.size.toString(16) + '-' + Math.round(stat.mtimeMs).toString(16) + '"'
}

const STATIC_CACHE_MAX_BYTES = 64 * 1024 * 1024
const STATIC_CACHE_MAX_ENTRIES = 512
const STATIC_CACHE_MAX_ENTRY_BYTES = 16 * 1024 * 1024

interface StaticCacheEntry {
  resolved: string
  ino: number
  size: number
  mtimeMs: number
  ctimeMs: number
  etag: string
  contentType: string
  immutable: boolean
  body: Buffer
}

const BUILTIN_ASSETS_ROOT = join(petPackageRoot(import.meta.url), 'assets') + sep

function isBuiltinAssetDir(dir: string): boolean {
  return dir.startsWith(BUILTIN_ASSETS_ROOT)
}

interface StaticFileCache {
  get(key: string): StaticCacheEntry | undefined
  drop(key: string): void
  put(key: string, entry: StaticCacheEntry): void
}

function createStaticFileCache(): StaticFileCache {
  const entries = new Map<string, StaticCacheEntry>()
  let bytes = 0
  const drop = (key: string): void => {
    const existing = entries.get(key)
    if (existing === undefined) return
    entries.delete(key)
    bytes -= existing.body.byteLength
  }
  return {
    get(key) {
      const entry = entries.get(key)
      if (entry === undefined) return undefined
      entries.delete(key)
      entries.set(key, entry)
      return entry
    },
    drop,
    put(key, entry) {
      if (entry.body.byteLength > STATIC_CACHE_MAX_ENTRY_BYTES) return
      drop(key)
      entries.set(key, entry)
      bytes += entry.body.byteLength
      while (bytes > STATIC_CACHE_MAX_BYTES || entries.size > STATIC_CACHE_MAX_ENTRIES) {
        const oldest = entries.keys().next().value
        if (oldest === undefined) break
        drop(oldest)
      }
    },
  }
}

function matchesCachedStat(stat: Stats, entry: StaticCacheEntry): boolean {
  return stat.isFile()
    && stat.ino === entry.ino
    && stat.size === entry.size
    && stat.mtimeMs === entry.mtimeMs
    && stat.ctimeMs === entry.ctimeMs
}

function revalidated(req: IncomingMessage, res: ServerResponse, etag: string): boolean {
  if (req.headers['if-none-match'] !== etag) return false
  res.writeHead(304, { etag, 'cache-control': 'no-cache' })
  res.end()
  return true
}

function requireMethod(req: IncomingMessage, res: ServerResponse, method: string): boolean {
  if (req.method === method) return true
  writeJson(res, 405, { ok: false, error: 'method-not-allowed' })
  return false
}

function guard(ctx: Context, req: IncomingMessage, res: ServerResponse): boolean {
  if (isPetAllowed(ctx, req)) return true
  writeJson(res, 403, { ok: false, error: 'forbidden: loopback-only' })
  return false
}

function getRoute(ctx: Context, path: string, run: (req: IncomingMessage) => Promise<unknown>): WebRoute {
  return {
    kind: 'exact',
    path,
    auth: 'anonymous',
    handler: (req: IncomingMessage, res: ServerResponse): void => {
      if (!guard(ctx, req, res)) return
      if (!requireMethod(req, res, 'GET')) return
      run(req).then((value) => writeJson(res, 200, value), (error) => {
        writeJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
      })
    },
  }
}

function postRoute(ctx: Context, path: string, run: (body: Record<string, unknown>) => Promise<unknown>): WebRoute {
  return {
    kind: 'exact',
    path,
    auth: 'anonymous',
    handler: (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!guard(ctx, req, res)) return Promise.resolve()
      if (!requireMethod(req, res, 'POST')) return Promise.resolve()
      return readJsonBody(req, { maxBytes: 64 * 1024 }).then((parsed) => {
        const payload = parsed ?? {}
        const record = (typeof payload === 'object' && payload !== null) ? payload as Record<string, unknown> : {}
        return run(record).then(
          (value) => writeJson(res, 200, value),
          (error) => {
            writeJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
          },
        )
      }, (error) => {
        writeJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      })
    },
  }
}

function requestPath(req: IncomingMessage, base: string): string | undefined {
  const raw = req.url ?? '/'
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')) {
    const query = raw.indexOf('?')
    const hash = raw.indexOf('#')
    let end = raw.length
    if (query !== -1 && query < end) end = query
    if (hash !== -1 && hash < end) end = hash
    return raw.slice(0, end)
  }
  try {
    return new URL(raw, base).pathname
  } catch {
    return undefined
  }
}

function pathSegments(pathname: string): string[] {
  const segments: string[] = []
  let start = 0
  for (let index = 0; index <= pathname.length; index += 1) {
    if (index !== pathname.length && pathname.charCodeAt(index) !== 47) continue
    if (index > start) segments.push(pathname.slice(start, index))
    start = index + 1
  }
  return segments
}

function decodeSegment(segment: string): string | undefined {
  if (!segment.includes('%')) return segment
  try {
    return decodeURIComponent(segment)
  } catch {
    return undefined
  }
}

function dirAliases(registry: PetRegistry): Map<string, PetEntry> {
  const aliases = new Map<string, PetEntry>()
  for (const entry of registry.entries) {
    const alias = entry.dir.split(/[\\/]/).pop() ?? ''
    if (alias !== '' && !aliases.has(alias)) aliases.set(alias, entry)
  }
  return aliases
}

function assetHandler(ctx: Context, registry: PetRegistry, caps: PetAssetCaps, cache: StaticFileCache): WebRoute['handler'] {
  const aliases = dirAliases(registry)
  const servableById = new Map<string, ReadonlySet<string>>(
    registry.entries.map(entry => [entry.id, new Set(entry.servable)]),
  )
  return ((req: IncomingMessage, res: ServerResponse) => {
    if (!guard(ctx, req, res)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    const pathname = requestPath(req, 'http://pet.local')
    if (pathname === undefined) {
      res.writeHead(400)
      res.end()
      return
    }
    const segments = pathSegments(pathname)
    if (segments[0] !== 'pet' || segments[1] === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    const id = decodeSegment(segments[1])
    if (id === undefined) {
      res.writeHead(400)
      res.end()
      return
    }
    const entry = registry.byId(id) ?? aliases.get(id)
    if (entry === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    const rest: string[] = []
    for (let index = 2; index < segments.length; index += 1) {
      const decoded = decodeSegment(segments[index]!)
      if (decoded === undefined) {
        res.writeHead(400)
        res.end()
        return
      }
      rest.push(decoded)
    }
    const rel = rest.join('/')
    let file: string | undefined
    let synthesized = false
    if (rest.length === 1 && rest[0] === MANIFEST_FILE) {
      const manifestFile = join(entry.dir, MANIFEST_FILE)
      file = existsSync(manifestFile) ? manifestFile : undefined
      if (file === undefined) synthesized = true
    } else if (rest.length > 0 && servableById.get(entry.id)?.has(rel)) {
      file = join(entry.dir, rel)
    } else if (rest.length === 2 && rest[0] === PREVIEW_DIR && PREVIEW_PATTERN.test(rest[1]!)) {
      const preview = join(entry.dir, PREVIEW_DIR, rest[1]!)
      file = existsSync(preview) ? preview : undefined
    }
    if (synthesized) {
      const body = Buffer.from(JSON.stringify(petEntryView(entry, registry.globalVoice), null, 2), 'utf8')
      if (body.byteLength > caps.manifest) {
        res.writeHead(413)
        res.end()
        return
      }
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(body.byteLength),
        'cache-control': 'no-cache',
      })
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(body)
      return
    }
    if (file === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    const cap = rest.length === 1 && rest[0] === MANIFEST_FILE
      ? caps.manifest
      : IMAGE_EXTENSIONS.has(extensionOf(rel)) ? caps.image : caps.model
    return sendStaticFile(req, res, { base: entry.dir, file, cap, immutable: isBuiltinAssetDir(entry.dir) }, cache)
  }) as WebRoute['handler']
}

const decorationServableCache = new WeakMap<readonly string[], Set<string>>()

function isServableDecoration(servable: readonly string[], rel: string): boolean {
  let cached = decorationServableCache.get(servable)
  if (cached === undefined) {
    cached = new Set(servable)
    decorationServableCache.set(servable, cached)
  }
  return cached.has(rel)
}

function sendStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  source: { base: string; file: string; cap: number; contentType?: string; immutable?: boolean },
  cache: StaticFileCache,
): Promise<void> | undefined {
  const cached = cache.get(source.file)
  if (cached !== undefined) {
    if (!cached.immutable) {
      let stat: Stats
      try {
        stat = statSync(cached.resolved)
      } catch {
        cache.drop(source.file)
        return resolveAndSendStaticFile(req, res, source, cache)
      }
      if (!matchesCachedStat(stat, cached) || stat.size > source.cap) {
        cache.drop(source.file)
        return resolveAndSendStaticFile(req, res, source, cache)
      }
    }
    if (revalidated(req, res, cached.etag)) return undefined
    const headers = {
      'content-type': cached.contentType,
      'content-length': String(cached.size),
      'cache-control': 'no-cache',
      etag: cached.etag,
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, headers)
      res.end()
      return undefined
    }
    res.writeHead(200, headers)
    res.end(cached.body)
    return undefined
  }
  return resolveAndSendStaticFile(req, res, source, cache)
}

function resolveAndSendStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  source: { base: string; file: string; cap: number; contentType?: string; immutable?: boolean },
  cache: StaticFileCache,
): Promise<void> | undefined {
  const resolved = containedRealpath(source.base, source.file)
  if (resolved === undefined) {
    res.writeHead(403)
    res.end()
    return undefined
  }
  let stat: Stats
  try {
    stat = statSync(resolved)
    if (!stat.isFile()) {
      res.writeHead(404)
      res.end()
      return undefined
    }
    if (stat.size > source.cap) {
      res.writeHead(413)
      res.end()
      return undefined
    }
  } catch {
    res.writeHead(404)
    res.end()
    return undefined
  }
  const etag = weakEtag(stat)
  if (revalidated(req, res, etag)) return undefined
  const contentType = source.contentType ?? mimeFor(resolved)
  const headers = {
    'content-type': contentType,
    'content-length': String(stat.size),
    'cache-control': 'no-cache',
    etag,
  }
  if (req.method === 'HEAD') {
    res.writeHead(200, headers)
    res.end()
    return undefined
  }
  return readFile(resolved).then((body) => {
    res.writeHead(200, { ...headers, 'content-length': String(body.byteLength) })
    res.end(body)
    if (body.byteLength <= STATIC_CACHE_MAX_ENTRY_BYTES) {
      cache.put(source.file, {
        resolved,
        ino: stat.ino,
        size: stat.size,
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
        etag,
        contentType,
        immutable: source.immutable === true && resolved.startsWith(BUILTIN_ASSETS_ROOT),
        body,
      })
    }
  }, () => {
    res.writeHead(404)
    res.end()
  })
}

export const PET_RUNTIME_PREFIX = PET_API_PREFIX + '/runtime'

const RUNTIME_FILES: Readonly<Record<string, { root: 'runtimeDir' | 'vendorDir' }>> = {
  'live2dcubismcore.min.js': { root: 'runtimeDir' },
  'live2d-vendor.js': { root: 'vendorDir' },
  'live2d-vendor.js.map': { root: 'vendorDir' },
}

export const PET_RUNTIME_CAP = 16 * 1024 * 1024

export interface PetRuntimeRoots {
  runtimeDir?: string
  vendorDir?: string
}

function runtimeHandler(ctx: Context, roots: { runtimeDir: string; vendorDir: string }, cache: StaticFileCache): WebRoute['handler'] {
  return ((req: IncomingMessage, res: ServerResponse) => {
    if (!guard(ctx, req, res)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    let pathname: string
    try {
      pathname = new URL(req.url ?? '/', 'http://pet.local').pathname
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const rest = pathname.slice(PET_RUNTIME_PREFIX.length).replace(/^\/+/, '')
    let name: string
    try {
      name = decodeURIComponent(rest)
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const spec = RUNTIME_FILES[name]
    if (spec === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    const base = spec.root === 'runtimeDir' ? roots.runtimeDir : roots.vendorDir
    const file = join(base, name)
    if (!existsSync(file)) {
      writeJson(res, 404, { ok: false, error: 'runtime-file-missing', file: name })
      return
    }
    const contentType = name.endsWith('.map') ? 'application/json' : 'application/javascript; charset=utf-8'
    return sendStaticFile(req, res, { base, file, cap: PET_RUNTIME_CAP, contentType }, cache)
  }) as WebRoute['handler']
}

function decorationHandler(ctx: Context, registry: PetRegistry, caps: PetAssetCaps, cache: StaticFileCache): WebRoute['handler'] {
  return (req: IncomingMessage, res: ServerResponse): void => {
    if (!guard(ctx, req, res)) return
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    const pathname = requestPath(req, 'http://pet.local')
    if (pathname === undefined) {
      res.writeHead(400)
      res.end()
      return
    }
    const segments = pathSegments(pathname)
    const prefixSegments = pathSegments(DECORATION_ASSET_PREFIX)
    if (segments.length < prefixSegments.length + 2) {
      res.writeHead(404)
      res.end()
      return
    }
    for (let i = 0; i < prefixSegments.length; i += 1) {
      if (segments[i] !== prefixSegments[i]) {
        res.writeHead(404)
        res.end()
        return
      }
    }
    const id = decodeSegment(segments[prefixSegments.length]!)
    if (id === undefined) {
      res.writeHead(400)
      res.end()
      return
    }
    const entry = registry.decorationById?.(id)
    if (entry === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    const rest: string[] = []
    for (let index = prefixSegments.length + 1; index < segments.length; index += 1) {
      const decoded = decodeSegment(segments[index]!)
      if (decoded === undefined) {
        res.writeHead(400)
        res.end()
        return
      }
      rest.push(decoded)
    }
    const rel = rest.join('/')
    if (!isServableDecoration(entry.servable, rel)) {
      res.writeHead(404)
      res.end()
      return
    }
    const file = join(entry.dir, rel)
    const cap = rel === 'decoration.json' ? caps.manifest : caps.image
    void sendStaticFile(req, res, { base: entry.dir, file, cap, immutable: isBuiltinAssetDir(entry.dir) }, cache)
  }
}

export function makePetRoutes(deps: { service: PetService; ctx: Context; assetCaps?: PetAssetCaps } & PetRuntimeRoots): WebRoute[] {
  const { service, ctx } = deps
  const staticCache = createStaticFileCache()
  const apiRoutes: WebRoute[] = [
    getRoute(ctx, PET_API_PREFIX + '/state', (req) => {
      const current = new URL(req.url ?? '/', 'http://pet.local').searchParams.get('current')
      return service.state(current === null || current === '' ? undefined : current)
    }),
    getRoute(ctx, PET_API_PREFIX + '/pets', () => service.pets()),
    getRoute(ctx, PET_API_PREFIX + '/diagnostics', () => service.diagnostics()),
    postRoute(ctx, PET_API_PREFIX + '/interact', (body) => {
      const kind = body.kind as PetInteraction | undefined
      if (kind !== 'pet' && kind !== 'feed') return Promise.reject(new Error('invalid-kind'))
      return service.interact(kind)
    }),
    postRoute(ctx, PET_API_PREFIX + '/set-visible', (body) => {
      const visible = body.visible
      if (typeof visible !== 'boolean') return Promise.reject(new Error('invalid-visible'))
      return service.setVisible(visible)
    }),
    postRoute(ctx, PET_API_PREFIX + '/set-config', (body) => service.setConfig({
      ...(typeof body.size === 'number' ? { size: body.size } : {}),
      ...(typeof body.right === 'number' ? { right: body.right } : {}),
      ...(typeof body.bottom === 'number' ? { bottom: body.bottom } : {}),
      ...(typeof body.visible === 'boolean' ? { visible: body.visible } : {}),
    })),
    postRoute(ctx, PET_API_PREFIX + '/set-name', (body) => {
      const name = body.name
      if (typeof name !== 'string') return Promise.reject(new Error('invalid-name'))
      return service.setName(name)
    }),
    postRoute(ctx, PET_API_PREFIX + '/set-skin', (body) => {
      const skin = body.skin
      if (skin !== undefined && typeof skin !== 'string') return Promise.reject(new Error('invalid-skin'))
      return service.setSkin(skin === undefined || skin === '' ? undefined : skin)
    }),
    postRoute(ctx, PET_API_PREFIX + '/set-pet', (body) => {
      const petId = body.petId
      if (typeof petId !== 'string') return Promise.reject(new Error('invalid-pet'))
      return service.setPetId(petId)
    }),
    postRoute(ctx, PET_API_PREFIX + '/panel-action', (body) => {
      const id = body.id
      if (typeof id !== 'string') return Promise.reject(new Error('invalid-panel-action'))
      return service.selectPanelAction(id)
    }),
    postRoute(ctx, PET_API_PREFIX + '/gameplay/touch', (body) => {
      const zone = body.zone
      if (zone !== undefined && typeof zone !== 'string') return Promise.reject(new Error('invalid-zone'))
      return service.gameplayTouch(zone)
    }),
    postRoute(ctx, PET_API_PREFIX + '/gameplay/mode', (body) => {
      const mode = body.mode
      if (mode !== null && typeof mode !== 'string') return Promise.reject(new Error('invalid-mode'))
      return service.gameplaySetMode(mode)
    }),
    postRoute(ctx, PET_API_PREFIX + '/gameplay/work-tick', () => service.gameplayWorkTick()),
    postRoute(ctx, PET_API_PREFIX + '/gameplay/buy', (body) => {
      const item = body.item
      if (typeof item !== 'string') return Promise.reject(new Error('invalid-item'))
      return service.gameplayBuy(item)
    }),
  ]

  const assetRoute: WebRoute = {
    kind: 'prefix',
    path: PET_ASSET_PREFIX,
    auth: 'anonymous',
    handler: assetHandler(ctx, service.registrySnapshot(), deps.assetCaps ?? PET_ASSET_CAPS, staticCache),
  }

  const runtimeRoute: WebRoute = {
    kind: 'prefix',
    path: PET_RUNTIME_PREFIX,
    auth: 'anonymous',
    handler: runtimeHandler(ctx, {
      runtimeDir: deps.runtimeDir ?? join(dshHome(), 'pets', '.runtime'),
      vendorDir: deps.vendorDir ?? join(petPackageRoot(import.meta.url), 'lib'),
    }, staticCache),
  }

  const decorationRoute: WebRoute = {
    kind: 'prefix',
    path: DECORATION_ASSET_PREFIX,
    auth: 'anonymous',
    handler: decorationHandler(ctx, service.registrySnapshot(), deps.assetCaps ?? PET_ASSET_CAPS, staticCache),
  }

  return [...apiRoutes, assetRoute, runtimeRoute, decorationRoute]
}

export { petPackageRoot } from './registry.ts'
