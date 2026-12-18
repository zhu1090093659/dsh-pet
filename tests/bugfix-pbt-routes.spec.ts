import { describe, expect, it } from 'vitest'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makePetRoutes, PET_ASSET_PREFIX, PET_RUNTIME_PREFIX } from '../src/routes.ts'
import { DECORATION_ASSET_PREFIX, type DecorationEntry, type PetEntry, type PetRegistry } from '../src/registry.ts'
import type { PetService } from '../src/service.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED = 0x5eed0d04
const CAPS = { manifest: 8, image: 16, model: 32 } as const

interface RecordedResponse {
  status: number
  headers: Record<string, unknown>
  body: unknown
  ended: boolean
}

function makeRequest(method: string, url: string, headers: Record<string, string> = {}): IncomingMessage {
  return {
    method,
    url,
    headers: { host: '127.0.0.1:3000', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage
}

function makeResponse(): { res: ServerResponse; out: RecordedResponse } {
  const out: RecordedResponse = { status: 0, headers: {}, body: undefined, ended: false }
  const res = {
    writeHead(status: number, headers?: Record<string, unknown>): unknown {
      out.status = status
      if (headers !== undefined) Object.assign(out.headers, headers)
      return res
    },
    end(body?: unknown): unknown {
      if (body !== undefined) out.body = body
      out.ended = true
      return res
    },
  }
  return { res: res as unknown as ServerResponse, out }
}

function routesFor(registry: PetRegistry, dir: string): ReturnType<typeof makePetRoutes> {
  const service = { registrySnapshot: () => registry } as unknown as PetService
  return makePetRoutes({
    service,
    ctx: {} as never,
    assetCaps: { ...CAPS },
    runtimeDir: dir,
    vendorDir: dir,
  })
}

function prefixHandler(routes: ReturnType<typeof makePetRoutes>, path: string): (req: IncomingMessage, res: ServerResponse) => unknown {
  const route = routes.find(candidate => candidate.kind === 'prefix' && candidate.path === path)
  if (route === undefined) throw new Error('missing prefix route ' + path)
  return route.handler as (req: IncomingMessage, res: ServerResponse) => unknown
}

function registryFor(entry: PetEntry, decoration?: DecorationEntry): PetRegistry {
  return {
    entries: [entry],
    warnings: [],
    diagnostics: [],
    byId: (id) => id === entry.id ? entry : undefined,
    defaultEntry: () => entry,
    ...(decoration === undefined ? {} : { decorationById: (id: string) => id === decoration.id ? decoration : undefined }),
  }
}

describe('static route bug-fix properties (directories, HEAD and confinement)', () => {
  it('operator requesting a declared static path that is a directory gets 404 for GET and HEAD', () => {
    // Given every declared static payload class (pet asset, decoration strip, runtime file) present as a directory.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-routes-dir-'))
    try {
      const petDir = join(dir, 'probe-dir')
      mkdirSync(join(petDir, 'atlas.webp'), { recursive: true })
      const decoDir = join(dir, 'deco')
      mkdirSync(join(decoDir, 'strip.png'), { recursive: true })
      mkdirSync(join(dir, 'live2d-vendor.js'), { recursive: true })
      const entry = { id: 'probe', dir: petDir, servable: ['atlas.webp'] } as unknown as PetEntry
      const decoration = { id: 'deco', dir: decoDir, servable: ['strip.png'] } as unknown as DecorationEntry
      const routes = routesFor(registryFor(entry, decoration), dir)
      const asset = prefixHandler(routes, PET_ASSET_PREFIX)
      const decorated = prefixHandler(routes, DECORATION_ASSET_PREFIX)
      const runtime = prefixHandler(routes, PET_RUNTIME_PREFIX)
      const targets = {
        asset: { handler: asset, url: '/pet/probe/atlas.webp' },
        assetAlias: { handler: asset, url: '/pet/probe-dir/atlas.webp' },
        decoration: { handler: decorated, url: DECORATION_ASSET_PREFIX + '/deco/strip.png' },
        runtime: { handler: runtime, url: PET_RUNTIME_PREFIX + '/live2d-vendor.js' },
      } as const
      // When GET or HEAD targets it through an arbitrary loopback host and query string.
      const input = arb.record({
        method: arb.constantFrom('GET', 'HEAD'),
        target: arb.constantFrom<'asset' | 'assetAlias' | 'decoration' | 'runtime'>('asset', 'assetAlias', 'decoration', 'runtime'),
        host: arb.constantFrom('127.0.0.1:3000', 'localhost:8080', '[::1]:443'),
        query: arb.string('abc=&012', 0, 6),
      })
      forAll(input, ({ method, target, host, query }) => {
        const chosen = targets[target]
        const url = chosen.url + (query === '' ? '' : '?' + query)
        const { res, out } = makeResponse()
        const result = chosen.handler(makeRequest(method, url, { host }), res)
        // Then the request ends with 404 and no body instead of serving the directory.
        expect(result).toBeUndefined()
        expect(out.ended).toBe(true)
        expect(out.status).toBe(404)
        expect(out.body).toBeUndefined()
      }, { seed: SEED, runs: 120 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('operator issuing HEAD on an arbitrary declared image gets a bodyless response within the size cap', () => {
    // Given arbitrary file bytes, some under the image cap and some over it.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-routes-head-'))
    try {
      const petDir = join(dir, 'probe')
      mkdirSync(petDir, { recursive: true })
      let sequence = 0
      const input = arb.record({
        bytes: arb.bytes(0, 48),
        host: arb.constantFrom('127.0.0.1:3000', 'localhost:8080', '[::1]:443'),
      })
      // When HEAD requests the declared image with each payload.
      forAll(input, ({ bytes, host }) => {
        sequence += 1
        const name = 'frame-' + sequence + '.png'
        writeFileSync(join(petDir, name), bytes)
        const entry = { id: 'probe', dir: petDir, servable: [name] } as unknown as PetEntry
        const routes = routesFor(registryFor(entry), dir)
        const asset = prefixHandler(routes, PET_ASSET_PREFIX)
        const url = '/pet/probe/' + name
        const first = makeResponse()
        const result = asset(makeRequest('HEAD', url, { host }), first.res)
        // Then HEAD settles synchronously with no body, 413 past the cap and 200 with the exact length below it.
        expect(result).toBeUndefined()
        expect(first.out.ended).toBe(true)
        if (bytes.byteLength > CAPS.image) {
          expect(first.out.status).toBe(413)
          expect(first.out.body).toBeUndefined()
        } else {
          expect(first.out.status).toBe(200)
          expect(first.out.body).toBeUndefined()
          expect(first.out.headers['content-length']).toBe(String(bytes.byteLength))
          expect(first.out.headers['content-type']).toBe('image/png')
          const etag = first.out.headers.etag
          expect(typeof etag).toBe('string')
          const second = makeResponse()
          const revalidated = asset(makeRequest('HEAD', url, { host, 'if-none-match': etag as string }), second.res)
          expect(revalidated).toBeUndefined()
          expect(second.out.status).toBe(304)
          expect(second.out.body).toBeUndefined()
        }
      }, { seed: SEED + 1, runs: 120 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('operator using a non-read method on a static route gets 405 without a body', () => {
    // Given files behind the asset, decoration and runtime routes.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-routes-method-'))
    try {
      const petDir = join(dir, 'probe')
      mkdirSync(petDir, { recursive: true })
      writeFileSync(join(petDir, 'atlas.webp'), Buffer.from([1, 2, 3]))
      const decoDir = join(dir, 'deco')
      mkdirSync(decoDir, { recursive: true })
      writeFileSync(join(decoDir, 'strip.png'), Buffer.from([4, 5, 6]))
      writeFileSync(join(dir, 'live2d-vendor.js'), Buffer.from([7, 8, 9]))
      const entry = { id: 'probe', dir: petDir, servable: ['atlas.webp'] } as unknown as PetEntry
      const decoration = { id: 'deco', dir: decoDir, servable: ['strip.png'] } as unknown as DecorationEntry
      const routes = routesFor(registryFor(entry, decoration), dir)
      const asset = prefixHandler(routes, PET_ASSET_PREFIX)
      const decorated = prefixHandler(routes, DECORATION_ASSET_PREFIX)
      const runtime = prefixHandler(routes, PET_RUNTIME_PREFIX)
      const targets = {
        asset: { handler: asset, url: '/pet/probe/atlas.webp' },
        decoration: { handler: decorated, url: DECORATION_ASSET_PREFIX + '/deco/strip.png' },
        runtime: { handler: runtime, url: PET_RUNTIME_PREFIX + '/live2d-vendor.js' },
      } as const
      // When any method other than GET or HEAD reaches the handler.
      const input = arb.record({
        method: arb.constantFrom('POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'),
        target: arb.constantFrom<'asset' | 'decoration' | 'runtime'>('asset', 'decoration', 'runtime'),
      })
      forAll(input, ({ method, target }) => {
        const chosen = targets[target]
        const { res, out } = makeResponse()
        const result = chosen.handler(makeRequest(method, chosen.url), res)
        // Then the route refuses the method with 405 and an empty body.
        expect(result).toBeUndefined()
        expect(out.ended).toBe(true)
        expect(out.status).toBe(405)
        expect(out.body).toBeUndefined()
      }, { seed: SEED + 2, runs: 80 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('operator requesting a traversal path or an escaping symlink never receives 200', () => {
    // Given a legitimate asset, a traversal-shaped path alphabet and a symlink that leaves the pet directory.
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-routes-escape-'))
    try {
      const petDir = join(dir, 'probe')
      mkdirSync(petDir, { recursive: true })
      writeFileSync(join(petDir, 'ok.png'), Buffer.from([1, 2, 3]))
      writeFileSync(join(dir, 'outside.png'), Buffer.from([9, 9, 9]))
      symlinkSync(join(dir, 'outside.png'), join(petDir, 'escape.png'))
      const entry = { id: 'probe', dir: petDir, servable: ['ok.png', 'escape.png'] } as unknown as PetEntry
      const routes = routesFor(registryFor(entry), dir)
      const asset = prefixHandler(routes, PET_ASSET_PREFIX)
      const input = arb.record({
        method: arb.constantFrom('GET', 'HEAD'),
        segments: arb.array(arb.constantFrom('..', '.', '%2e', '%2e%2e', 'missing.png', 'probe', 'etc', 'passwd'), 1, 4),
        symlink: arb.boolean(),
      })
      // When GET or HEAD requests either the symlink or an arbitrary traversal segment list.
      forAll(input, ({ method, segments, symlink }) => {
        const url = symlink ? '/pet/probe/escape.png' : '/pet/probe/' + segments.join('/')
        const { res, out } = makeResponse()
        const result = asset(makeRequest(method, url), res)
        // Then an escaping symlink is 403, traversal never reaches 200, and no body is written.
        expect(result).toBeUndefined()
        expect(out.ended).toBe(true)
        expect(out.status).not.toBe(200)
        expect(out.body).toBeUndefined()
        if (symlink) expect(out.status).toBe(403)
        else expect([403, 404]).toContain(out.status)
      }, { seed: SEED + 3, runs: 120 })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
