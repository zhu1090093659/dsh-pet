
import { existsSync, realpathSync, statSync } from 'node:fs'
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

function dirAliases(registry: PetRegistry): Map<string, PetEntry> {
  const aliases = new Map<string, PetEntry>()
  for (const entry of registry.entries) {
    const alias = entry.dir.split(/[\\/]/).pop() ?? ''
    if (alias !== '' && !aliases.has(alias)) aliases.set(alias, entry)
  }
  return aliases
}

function assetHandler(ctx: Context, registry: PetRegistry, caps: PetAssetCaps): WebRoute['handler'] {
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
    let pathname: string
    try {
      pathname = new URL(req.url ?? '/', 'http://pet.local').pathname
    } catch {
      res.writeHead(400)
      res.end()
      return
    }
    const segments = pathname.split('/').filter(segment => segment !== '')
    if (segments[0] !== 'pet' || segments[1] === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    let id: string
    try {
      id = decodeURIComponent(segments[1])
    } catch {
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
    for (const segment of segments.slice(2)) {
      let decoded: string
      try {
        decoded = decodeURIComponent(segment)
      } catch {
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
    const resolved = containedRealpath(entry.dir, file)
    if (resolved === undefined) {
      res.writeHead(403)
      res.end()
      return
    }
    const cap = rest.length === 1 && rest[0] === MANIFEST_FILE
      ? caps.manifest
      : IMAGE_EXTENSIONS.has(extensionOf(rel)) ? caps.image : caps.model
    let stat: ReturnType<typeof statSync>
    try {
      stat = statSync(resolved)
      if (stat.size > cap) {
        res.writeHead(413)
        res.end()
        return
      }
    } catch {
      res.writeHead(404)
      res.end()
      return
    }
    const etag = weakEtag(stat)
    if (revalidated(req, res, etag)) return
    const headers = {
      'content-type': mimeFor(resolved),
      'content-length': String(stat.size),
      'cache-control': 'no-cache',
      etag,
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, headers)
      res.end()
      return
    }
    return readFile(resolved).then((body) => {
      res.writeHead(200, { ...headers, 'content-length': String(body.byteLength) })
      res.end(body)
    }, () => {
      res.writeHead(404)
      res.end()
    })
  }) as WebRoute['handler']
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

function runtimeHandler(ctx: Context, roots: { runtimeDir: string; vendorDir: string }): WebRoute['handler'] {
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
    const resolved = containedRealpath(base, file)
    if (resolved === undefined) {
      res.writeHead(403)
      res.end()
      return
    }
    let stat: ReturnType<typeof statSync>
    try {
      stat = statSync(resolved)
      if (stat.size > PET_RUNTIME_CAP) {
        res.writeHead(413)
        res.end()
        return
      }
    } catch {
      res.writeHead(404)
      res.end()
      return
    }
    const etag = weakEtag(stat)
    if (revalidated(req, res, etag)) return
    const headers = {
      'content-type': name.endsWith('.map') ? 'application/json' : 'application/javascript; charset=utf-8',
      'content-length': String(stat.size),
      'cache-control': 'no-cache',
      etag,
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, headers)
      res.end()
      return
    }
    return readFile(resolved).then((body) => {
      res.writeHead(200, { ...headers, 'content-length': String(body.byteLength) })
      res.end(body)
    }, () => {
      res.writeHead(404)
      res.end()
    })
  }) as WebRoute['handler']
}

function decorationHandler(ctx: Context, registry: PetRegistry, caps: PetAssetCaps): WebRoute['handler'] {
  return (req: IncomingMessage, res: ServerResponse): void => {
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
    const segments = pathname.split('/').filter(segment => segment !== '')
    const prefixSegments = DECORATION_ASSET_PREFIX.split('/').filter(segment => segment !== '')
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
    let id: string
    try {
      id = decodeURIComponent(segments[prefixSegments.length])
    } catch {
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
    for (const segment of segments.slice(prefixSegments.length + 1)) {
      let decoded: string
      try {
        decoded = decodeURIComponent(segment)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      rest.push(decoded)
    }
    const rel = rest.join('/')
    if (!entry.servable.includes(rel)) {
      res.writeHead(404)
      res.end()
      return
    }
    const file = join(entry.dir, rel)
    const resolved = containedRealpath(entry.dir, file)
    if (resolved === undefined) {
      res.writeHead(403)
      res.end()
      return
    }
    const cap = rel === 'decoration.json' ? caps.manifest : caps.image
    let stat: ReturnType<typeof statSync>
    try {
      stat = statSync(resolved)
      if (stat.size > cap) {
        res.writeHead(413)
        res.end()
        return
      }
    } catch {
      res.writeHead(404)
      res.end()
      return
    }
    const etag = weakEtag(stat)
    if (revalidated(req, res, etag)) return
    const headers = {
      'content-type': mimeFor(resolved),
      'content-length': String(stat.size),
      'cache-control': 'no-cache',
      etag,
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, headers)
      res.end()
      return
    }
    readFile(resolved).then((body) => {
      res.writeHead(200, { ...headers, 'content-length': String(body.byteLength) })
      res.end(body)
    }, () => {
      res.writeHead(404)
      res.end()
    })
  }
}

export function makePetRoutes(deps: { service: PetService; ctx: Context; assetCaps?: PetAssetCaps } & PetRuntimeRoots): WebRoute[] {
  const { service, ctx } = deps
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
    handler: assetHandler(ctx, service.registrySnapshot(), deps.assetCaps ?? PET_ASSET_CAPS),
  }

  const runtimeRoute: WebRoute = {
    kind: 'prefix',
    path: PET_RUNTIME_PREFIX,
    auth: 'anonymous',
    handler: runtimeHandler(ctx, {
      runtimeDir: deps.runtimeDir ?? join(dshHome(), 'pets', '.runtime'),
      vendorDir: deps.vendorDir ?? join(petPackageRoot(import.meta.url), 'lib'),
    }),
  }

  const decorationRoute: WebRoute = {
    kind: 'prefix',
    path: DECORATION_ASSET_PREFIX,
    auth: 'anonymous',
    handler: decorationHandler(ctx, service.registrySnapshot(), deps.assetCaps ?? PET_ASSET_CAPS),
  }

  return [...apiRoutes, assetRoute, runtimeRoute, decorationRoute]
}

export { petPackageRoot } from './registry.ts'
