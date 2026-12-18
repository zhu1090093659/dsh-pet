import { describe, expect, it } from 'vitest'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { posix as posixPath } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { makePetRoutes } from '../src/routes.ts'
import { loadPetRegistry, type PetRegistry } from '../src/registry.ts'
import { PetService } from '../src/service.ts'
import { loadPetPersist, type PetDisplayConfig } from '../src/persist.ts'
import { asJsonObject, readBoundedJson, readJsonBody, withIdentityEncoding, writeJson } from '../src/http.ts'
import { isPairedOrLoopbackAllowed } from '../src/pair-access.ts'
import { isPetAllowed } from '../src/access.ts'
import {
  isIPv4Loopback,
  isLoopbackAddress,
  isLoopbackHostname,
  isLoopbackRequest,
  isProxiedRequest,
} from '../src/loopback.ts'
import { MAX_PANEL_ACTIONS, PanelActionRegistry } from '../src/panel-actions.ts'
import { mountOnce } from '../src/mount-once.ts'
import { expandHome, resolveDshHome } from '../src/dsh-home.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED_LOOPBACK = 0x1c2d3e4f
const SEED_PANEL = 0x2d3e4f50
const SEED_SERVICE = 0x3e4f5061

interface Captured {
  status: number
  headers: Record<string, unknown>
  body: unknown
  ended: boolean
}

function makeResponse(): { res: ServerResponse; out: Captured } {
  const out: Captured = { status: 0, headers: {}, body: undefined, ended: false }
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

function makeRequest(
  method: string,
  url: string,
  remoteAddress = '127.0.0.1',
  headers: Record<string, string> = { host: '127.0.0.1:3000' },
): IncomingMessage {
  return { method, url, headers, socket: { remoteAddress } } as unknown as IncomingMessage
}

async function hitRoute(route: { handler: (req: IncomingMessage, res: ServerResponse) => unknown }, req: IncomingMessage): Promise<Captured> {
  const { res, out } = makeResponse()
  const result = route.handler(req, res)
  if (result !== undefined && typeof (result as Promise<void>).then === 'function') await result
  return out
}

const EMPTY_REGISTRY = {
  entries: [],
  warnings: [],
  diagnostics: [],
  byId: () => undefined,
  defaultEntry: () => { throw new Error('empty registry') },
  decorations: [],
  decorationById: () => undefined,
} as unknown as PetRegistry

describe('route invariants', () => {
  it('operator hitting any pet route off loopback gets 403 before method or body is inspected', async () => {
    // Given the complete route family built over an empty registry
    const routes = makePetRoutes({
      service: { registrySnapshot: () => EMPTY_REGISTRY } as unknown as PetService,
      ctx: {} as never,
      runtimeDir: '/tmp',
      vendorDir: '/tmp',
    })
    // When every route receives a non-loopback request
    for (const route of routes) {
      const url = route.kind === 'prefix' ? route.path + '/whatever' : route.path
      const req = makeRequest('POST', url, '192.168.1.9', { host: '192.168.1.9:3080' })
      const out = await hitRoute(route, req)
      // Then the fence answers 403 before dispatching to the service
      expect(out.status, route.path).toBe(403)
      expect(route.auth, route.path).toBe('anonymous')
      expect(String(out.body)).toContain('loopback-only')
    }
  })

  it('operator using the wrong method on any pet route gets 405 without dispatching', async () => {
    // Given the complete route family
    const routes = makePetRoutes({
      service: { registrySnapshot: () => EMPTY_REGISTRY } as unknown as PetService,
      ctx: {} as never,
      runtimeDir: '/tmp',
      vendorDir: '/tmp',
    })
    const getPaths = new Set(['/api/pet/state', '/api/pet/pets', '/api/pet/diagnostics'])
    for (const route of routes) {
      if (route.kind === 'exact') {
        const method = getPaths.has(route.path) ? 'POST' : 'GET'
        const out = await hitRoute(route, makeRequest(method, route.path))
        // Then exact routes answer JSON method-not-allowed
        expect(out.status, route.path).toBe(405)
        expect(JSON.parse(String(out.body))).toEqual({ ok: false, error: 'method-not-allowed' })
      } else {
        const out = await hitRoute(route, makeRequest('PUT', route.path + '/x'))
        // Then static routes answer an empty 405
        expect(out.status, route.path).toBe(405)
        expect(out.body).toBeUndefined()
      }
    }
  })
})

describe('http invariants', () => {
  it('operator reading bounded JSON bodies gets parsed values, null on lenient failures and refusal past the cap', async () => {
    // Given payloads spanning valid JSON, non-objects, invalid text and oversized bodies
    const payloads = ['', '{}', '{"a":1}', '[]', 'null', '42', '"x"', 'not json', '{"pad":"' + 'x'.repeat(70) + '"}']
    const caps = [0, 1, 2, 10, 64, 1000]
    const splits = [1, 3]
    for (const payload of payloads) {
      const bytes = Buffer.byteLength(payload)
      for (const cap of caps) {
        for (const split of splits) {
          const makeReq = () => {
            const state = { destroyed: false }
            const chunks = [Buffer.from(payload.slice(0, split)), Buffer.from(payload.slice(split))]
            const req = {
              [Symbol.asyncIterator]: async function* () {
                for (const chunk of chunks) {
                  if (chunk.length > 0) yield chunk
                }
              },
              destroy() { state.destroyed = true },
            } as unknown as IncomingMessage
            return { req, state }
          }
          const lenient = makeReq()
          const lenientValue = await readJsonBody(lenient.req, { maxBytes: cap })
          let expected: unknown | null = null
          if (bytes <= cap && payload !== '') {
            try { expected = JSON.parse(payload) } catch { expected = null }
          }
          // Then the lenient reader returns the parsed value, null on failure and destroys only past the cap
          expect(lenientValue, payload + ' cap=' + cap).toEqual(expected)
          expect(lenient.state.destroyed).toBe(bytes > cap)
          const lenientObject = makeReq()
          const objectValue = await readJsonBody(lenientObject.req, { maxBytes: cap, objectOnly: true })
          const expectedObject = expected !== null && typeof expected === 'object' && !Array.isArray(expected)
            ? expected
            : null
          expect(objectValue).toEqual(expectedObject)
          const strict = makeReq()
          if (bytes > cap) {
            await expect(readBoundedJson(strict.req, cap)).rejects.toThrow(/body too large/)
          } else {
            try {
              const parsed = await readBoundedJson(strict.req, cap)
              expect(parsed).toEqual(JSON.parse(payload))
            } catch (error) {
              expect(error).toBeInstanceOf(SyntaxError)
            }
          }
        }
      }
    }
  })

  it('operator using the shared JSON helpers gets narrow objects, default headers and forced identity encoding', () => {
    // Given every JSON value shape
    const object = { a: 1 }
    const values: unknown[] = [object, {}, [], [1], null, undefined, 1, 'x', true]
    for (const value of values) {
      const narrowed = asJsonObject(value)
      // Then only non-array objects narrow through
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) expect(narrowed).toBe(value)
      else expect(narrowed).toBeUndefined()
    }
    const { res, out } = makeResponse()
    // When JSON is written with and without header overrides
    writeJson(res, 200, { ok: true })
    expect(out.status).toBe(200)
    expect(out.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(out.headers['referrer-policy']).toBe('no-referrer')
    expect(out.body).toBe('{"ok":true}')
    writeJson(res, 201, { ok: false }, { 'referrer-policy': 'same-origin', 'x-extra': '1' })
    expect(out.status).toBe(201)
    expect(out.headers['referrer-policy']).toBe('same-origin')
    expect(out.headers['x-extra']).toBe('1')
    expect(out.body).toBe('{"ok":false}')
    // When request init headers already carry an encoding
    const callerHeaders = new Headers({ 'accept-encoding': 'gzip', 'x-trace': 't1' })
    const init = withIdentityEncoding({ method: 'POST', headers: callerHeaders, body: 'x', signal: undefined })
    // Then accept-encoding is forced to identity and caller headers survive without mutation
    const resultHeaders = new Headers(init.headers)
    expect(resultHeaders.get('accept-encoding')).toBe('identity')
    expect(resultHeaders.get('x-trace')).toBe('t1')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('x')
    expect(callerHeaders.get('accept-encoding')).toBe('gzip')
    const plain = { method: 'GET', headers: { 'accept-encoding': 'br', 'x-a': '1' } }
    const converted = withIdentityEncoding(plain)
    expect(new Headers(converted.headers).get('accept-encoding')).toBe('identity')
    expect(new Headers(converted.headers).get('x-a')).toBe('1')
    expect(plain.headers['accept-encoding']).toBe('br')
  })
})

describe('loopback fence invariants', () => {
  it('operator from any address or Host gets loopback admission only inside the RFC loopback fence', () => {
    // Given a table of socket addresses and hostnames
    const addressCases: Array<[string | undefined, boolean]> = [
      [undefined, false],
      ['127.0.0.1', true],
      ['127.255.255.254', true],
      ['127.0.0.256', false],
      ['126.0.0.1', false],
      ['::1', true],
      ['::ffff:127.0.0.1', true],
      ['::FFFF:127.8.9.10', true],
      ['::ffff:192.168.1.2', false],
      ['192.168.1.2', false],
      ['localhost', false],
    ]
    for (const [address, expected] of addressCases) expect(isLoopbackAddress(address)).toBe(expected)
    const hostCases: Array<[string, boolean]> = [
      ['localhost', true],
      ['[::1]', true],
      ['127.0.0.1', true],
      ['127.1.2.3', true],
      ['LOCALHOST', false],
      ['localhost.', false],
      ['::1', false],
      ['evil.example', false],
    ]
    for (const [hostname, expected] of hostCases) expect(isLoopbackHostname(hostname)).toBe(expected)
    expect(isIPv4Loopback('127.0.0.1')).toBe(true)
    expect(isIPv4Loopback('127.0.0')).toBe(false)
    expect(isIPv4Loopback('127.0.0.1.1')).toBe(false)
    const proxyHeaders = ['cf-connecting-ip', 'x-forwarded-for', 'forwarded', 'x-real-ip', 'true-client-ip']
    for (const header of proxyHeaders) {
      const req = makeRequest('GET', '/', '127.0.0.1', { host: '127.0.0.1:3000', [header]: '' })
      expect(isProxiedRequest(req)).toBe(true)
      expect(isLoopbackRequest(req)).toBe(false)
    }
    expect(isProxiedRequest(makeRequest('GET', '/'))).toBe(false)
  })

  it('operator sending an arbitrary loopback request passes only when every fence clause holds', () => {
    // Given randomized socket, host, proxy, fetch-site and origin combinations
    const input = arb.record({
      address: arb.constantFrom('127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '10.0.0.1', '192.168.1.2', undefined),
      host: arb.constantFrom('127.0.0.1:3000', 'localhost:3000', '[::1]:3000', '192.168.1.2:3000', 'evil.example', '', 'local host', 'local@host', 'localhost/x', 'localhost\\x'),
      proxy: arb.constantFrom<string | undefined>(undefined, 'x-forwarded-for', 'cf-connecting-ip', 'forwarded', 'x-real-ip', 'true-client-ip'),
      fetchSite: arb.constantFrom<string | undefined>(undefined, 'same-origin', 'cross-site', 'none'),
      origin: arb.constantFrom<string | undefined>(undefined, 'http://127.0.0.1:3000', 'http://localhost:3000', 'https://evil.example', 'http://127.0.0.1:4000', 'not a url'),
    })
    // When the request-level fence evaluates
    forAll(input, ({ address, host, proxy, fetchSite, origin }) => {
      const headers: Record<string, string> = { host }
      if (proxy !== undefined) headers[proxy] = '1'
      if (fetchSite !== undefined) headers['sec-fetch-site'] = fetchSite
      if (origin !== undefined) headers.origin = origin
      const req = { method: 'GET', url: '/', headers, socket: { remoteAddress: address } } as unknown as IncomingMessage
      const allowed = isLoopbackRequest(req)
      // Then admission implies every fence clause, and any violation refuses
      expect(typeof allowed).toBe('boolean')
      if (allowed) {
        expect(isLoopbackAddress(address)).toBe(true)
        expect(isProxiedRequest(req)).toBe(false)
        expect(host.length).toBeGreaterThan(0)
        expect(/[\s@/\\?#]/.test(host)).toBe(false)
        expect(fetchSite).not.toBe('cross-site')
        if (origin !== undefined) {
          expect(new URL(origin).host).toBe(new URL('http://' + host).host)
        }
      }
      if (!isLoopbackAddress(address)) expect(allowed).toBe(false)
      if (proxy !== undefined) expect(allowed).toBe(false)
      if (fetchSite === 'cross-site') expect(allowed).toBe(false)
      if (host === '' || host === 'local host' || host === 'local@host' || host === 'localhost/x' || host === 'localhost\\x') {
        expect(allowed).toBe(false)
      }
      if (origin === 'https://evil.example' || origin === 'not a url') expect(allowed).toBe(false)
      if (address === '127.0.0.1' && host === '127.0.0.1:3000' && proxy === undefined && fetchSite === undefined && origin === undefined) {
        expect(allowed).toBe(true)
      }
    }, { seed: SEED_LOOPBACK, runs: 300 })
  })
})

describe('pair access invariants', () => {
  it('operator admitted through pair access only by loopback, a complete connection admission or a boolean true pairing', () => {
    // Given loopback and LAN requests and a table of context shapes
    const loopback = makeRequest('GET', '/')
    const lan = makeRequest('GET', '/', '192.168.1.20', { host: 'dsh.example:443' })
    const admitting = { admit: () => ({ peer: { id: 'remote-1' } }) }
    const rejecting = { admit: () => ({ rejection: { status: 401 } }) }
    const throwing = { admit: () => { throw new Error('admit failed') } }
    const incomplete = { admit: () => ({ peer: undefined }) }
    const paired = { isPairedDevice: () => true }
    const unpaired = { isPairedDevice: () => false }
    const truthy = { isPairedDevice: () => 1 }
    const throwingCtx = Object.defineProperty({}, 'remoteWebUiPairing', {
      get(): never { throw new Error('un-injected service') },
    })
    const cases: Array<[string, unknown, IncomingMessage, boolean]> = [
      ['loopback with empty ctx', {}, loopback, true],
      ['loopback short-circuits a throwing get', { get: () => { throw new Error('boom') } }, loopback, true],
      ['LAN without services', {}, lan, false],
      ['LAN admitted by connection.peer', { get: (name: string) => name === 'connection' ? admitting : undefined }, lan, true],
      ['LAN rejected by connection.rejection', { get: (name: string) => name === 'connection' ? rejecting : undefined }, lan, false],
      ['LAN with incomplete admission object', { get: (name: string) => name === 'connection' ? incomplete : undefined }, lan, false],
      ['LAN with throwing admit', { get: (name: string) => name === 'connection' ? throwing : undefined }, lan, false],
      ['LAN with throwing admit falls back to pairing', { get: (name: string) => name === 'connection' ? throwing : name === 'remoteWebUiPairing' ? paired : undefined }, lan, true],
      ['LAN paired device true', { get: (name: string) => name === 'remoteWebUiPairing' ? paired : undefined }, lan, true],
      ['LAN paired device false', { get: (name: string) => name === 'remoteWebUiPairing' ? unpaired : undefined }, lan, false],
      ['LAN paired device truthy non-boolean', { get: (name: string) => name === 'remoteWebUiPairing' ? truthy : undefined }, lan, false],
      ['LAN ctx.get answers undefined and property is not consulted', { get: () => undefined, remoteWebUiPairing: paired }, lan, false],
      ['LAN property pairing works without ctx.get', { remoteWebUiPairing: paired }, lan, true],
      ['LAN property getter throwing counts as unpaired', throwingCtx, lan, false],
      ['LAN connection service via property', { connection: admitting }, lan, true],
    ]
    // When the shared fence and the pet wrapper evaluate each context
    for (const [name, ctx, req, expected] of cases) {
      // Then both entry points agree with the table
      expect(isPairedOrLoopbackAllowed(ctx as never, req), name).toBe(expected)
      expect(isPetAllowed(ctx as never, req), name).toBe(expected)
    }
  })
})

describe('panel action invariants', () => {
  it('plugin registering arbitrary panel actions keeps ids unique, capacity and sorted views', () => {
    // Given random register, dispose and clear operation sequences
    const opArb = arb.array(arb.record({
      kind: arb.constantFrom('register', 'register', 'register', 'dispose', 'clear'),
      id: arb.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'bad id'),
      order: arb.constantFrom(-1, 0, 1, 2),
      label: arb.constantFrom('L', 'L', ''),
      slot: arb.integer(0, 40),
    }), 1, 25)
    // When the registry processes each operation
    forAll(opArb, (ops) => {
      const registry = new PanelActionRegistry()
      const model = new Map<string, { order: number; version: number }>()
      const disposers: Array<{ id: string; version: number; dispose: () => void }> = []
      let version = 0
      for (const op of ops) {
        if (op.kind === 'register') {
          const valid = op.id !== 'bad id' && op.label !== ''
          if (!valid) {
            expect(() => registry.register({ id: op.id, label: op.label, order: op.order, onSelect: () => {} })).toThrow(/invalid panel action/)
            continue
          }
          if (!model.has(op.id) && model.size >= MAX_PANEL_ACTIONS) {
            expect(() => registry.register({ id: op.id, label: op.label, order: op.order, onSelect: () => {} })).toThrow(/limit/)
            continue
          }
          version += 1
          const dispose = registry.register({ id: op.id, label: op.label, order: op.order, onSelect: () => {} })
          model.set(op.id, { order: op.order, version })
          disposers.push({ id: op.id, version, dispose })
        } else if (op.kind === 'dispose') {
          if (disposers.length === 0) continue
          const entry = disposers[op.slot % disposers.length]!
          entry.dispose()
          if (model.get(entry.id)?.version === entry.version) model.delete(entry.id)
        } else {
          registry.clear()
          model.clear()
        }
        // Then views mirror the model, never exceed the cap and stay sorted by order then id
        const views = registry.views()
        expect(views.length).toBe(model.size)
        expect(views.length).toBeLessThanOrEqual(MAX_PANEL_ACTIONS)
        const expected = [...model.entries()]
          .map(([id, value]) => ({ id, order: value.order }))
          .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
        expect(views.map((view) => ({ id: view.id, order: view.order }))).toEqual(expected)
      }
    }, { seed: SEED_PANEL, runs: 120 })
  })
})

describe('mount-once invariants', () => {
  it('plugin mounting the same package from several fibers keeps one live copy and replays queued mounts', async () => {
    // Given every valid order of mount and dispose operations over three fibers
    const ops = ['m0', 'm1', 'm2', 'd0', 'd1', 'd2']
    const permutations: string[][] = []
    const build = (prefix: string[], rest: string[]): void => {
      if (rest.length === 0) { permutations.push(prefix); return }
      for (let index = 0; index < rest.length; index += 1) {
        build([...prefix, rest[index]!], [...rest.slice(0, index), ...rest.slice(index + 1)])
      }
    }
    build([], ops)
    const sequences = permutations.filter((seq) => [0, 1, 2].every((index) => seq.indexOf('m' + index) < seq.indexOf('d' + index)))
    expect(sequences.length).toBe(90)
    let packageCounter = 0
    for (const sequence of sequences) {
      const packageName = 'inv-mount-' + packageCounter
      packageCounter += 1
      const started: string[] = []
      const startStep = new Map<string, number>()
      const disposeStep = new Map<string, number>()
      const disposed = [false, false, false]
      const contexts = [0, 1, 2].map(() => {
        const disposers: Array<() => void> = []
        return {
          ctx: {
            effect(callback: () => unknown) {
              const dispose = callback()
              if (typeof dispose === 'function') disposers.push(dispose as () => void)
            },
          },
          dispose() {
            while (disposers.length > 0) disposers.pop()!()
          },
        }
      })
      const wrapper = mountOnce(packageName, (_ctx: unknown, fiber: number) => {
        const name = String(fiber)
        started.push(name)
        if (!startStep.has(name)) startStep.set(name, currentStep)
      })
      let currentStep = 0
      for (const op of sequence) {
        const fiber = Number(op.slice(1))
        if (op.startsWith('m')) {
          wrapper(contexts[fiber]!.ctx, fiber)
        } else {
          disposeStep.set(String(fiber), currentStep)
          disposed[fiber] = true
          contexts[fiber]!.dispose()
        }
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
        currentStep += 1
        // Then no fiber starts twice, no disposed fiber starts late and at most one live copy exists
        expect(new Set(started).size).toBe(started.length)
        const live = started.filter((name) => !disposed[Number(name)])
        expect(live.length).toBeLessThanOrEqual(1)
        for (const name of started) {
          const disposedAt = disposeStep.get(name)
          if (disposedAt !== undefined) expect(startStep.get(name)!).toBeLessThan(disposedAt)
        }
      }
      // Then every fiber is released after the sequence drains
      expect(started.some((name) => !disposed[Number(name)])).toBe(false)
      const registry = (globalThis as Record<symbol, unknown>)[Symbol.for('dsh-web.mounted-plugins')]
      if (registry instanceof Set) expect(registry.has(packageName)).toBe(false)
    }
  })

  it('plugin mounting against a foreign shared registry shape keeps working', () => {
    // Given several foreign values stored under the shared cross-repo symbol
    const symbol = Symbol.for('dsh-web.mounted-plugins')
    const holder = globalThis as Record<symbol, unknown>
    const original = holder[symbol]
    const foreignValues: unknown[] = [new Map(), {}, 'str', 42, null]
    try {
      for (const [index, foreign] of foreignValues.entries()) {
        holder[symbol] = foreign
        const packageName = 'inv-mount-shape-' + index
        const started: string[] = []
        const disposers: Array<() => void> = []
        const ctx = { effect(callback: () => unknown) { const dispose = callback(); if (typeof dispose === 'function') disposers.push(dispose as () => void) } }
        // When the package mounts
        mountOnce(packageName, (_ctx: unknown) => { started.push(packageName) })(ctx)
        // Then the registry is coerced to a Set holding the package and releases it on dispose
        expect(holder[symbol]).toBeInstanceOf(Set)
        expect((holder[symbol] as Set<string>).has(packageName)).toBe(true)
        expect(started).toEqual([packageName])
        while (disposers.length > 0) disposers.pop()!()
        expect((holder[symbol] as Set<string>).has(packageName)).toBe(false)
      }
    } finally {
      if (original === undefined) delete holder[symbol]
      else holder[symbol] = original
    }
  })
})

describe('dsh-home invariants', () => {
  it('operator resolving DSH_HOME gets the env override expanded and an absolute fallback', () => {
    // Given a posix platform home and every env shape
    const home = '/home/tester'
    const fallback = posixPath.join(home, '.dsh')
    const cases: Array<[string | undefined, string]> = [
      [undefined, fallback],
      ['', fallback],
      ['   ', fallback],
      ['/tmp/dsh-home', '/tmp/dsh-home'],
      ['  /tmp/dsh-home  ', '/tmp/dsh-home'],
      ['tmp/dsh', posixPath.join(process.cwd(), 'tmp/dsh')],
      ['~/pets', posixPath.join(home, 'pets')],
      ['~', home],
      ['~other', posixPath.join(process.cwd(), '~other')],
    ]
    for (const [value, expected] of cases) {
      const resolved = resolveDshHome(value === undefined ? {} : { DSH_HOME: value }, home)
      // Then the result is the expected absolute path
      expect(resolved, String(value)).toBe(expected)
      expect(resolved.startsWith('/')).toBe(true)
    }
    // When expandHome receives tilde and plain paths
    expect(expandHome('~', home)).toBe(home)
    expect(expandHome('~/a', home)).toBe(posixPath.join(home, 'a'))
    expect(expandHome('~\\a', home)).toBe(posixPath.join(home, 'a'))
    expect(expandHome('a/b', home)).toBe('a/b')
    expect(expandHome('~other/x', home)).toBe('~other/x')
    expect(expandHome('~/a/../b', home)).toBe(posixPath.join(home, 'a/../b'))
  })
})

function makeService(): { service: PetService; persistDir: string; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'dsh-pet-inv-svc-'))
  const dir = join(root, 'assets', 'plain')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pet.json'), JSON.stringify({ id: 'plain-pet', displayName: 'Plain', spritesheetPath: 'spritesheet.webp' }), 'utf8')
  writeFileSync(join(dir, 'spritesheet.webp'), 'x', 'utf8')
  const registry = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
  const ctx = new Context()
  const persistDir = join(root, 'home')
  const service = new PetService(ctx, { persistDir, registry })
  return { service, persistDir, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

describe('service invariants', () => {
  it('operator applying arbitrary finite display patches keeps the display inside its bounds', () => {
    // Given a live service and random finite display patches
    const { service, persistDir, cleanup } = makeService()
    const numPatch = arb.oneOf<number | undefined>(
      arb.constantFrom<undefined>(undefined),
      arb.constantFrom(-100, -1, 0, 1.5, 32, 160, 1024, 2000, 10_000, 20_000),
    )
    const input = arb.record({
      size: numPatch, right: numPatch, bottom: numPatch, bubbleScale: numPatch,
      visible: arb.oneOf<boolean | undefined>(arb.constantFrom<undefined>(undefined), arb.boolean()),
    })
    try {
      // When each patch is applied
      forAll(input, (g) => {
        const before = service.display()
        const patch: Partial<PetDisplayConfig> = {}
        if (g.size !== undefined) patch.size = g.size
        if (g.right !== undefined) patch.right = g.right
        if (g.bottom !== undefined) patch.bottom = g.bottom
        if (g.bubbleScale !== undefined) patch.bubbleScale = g.bubbleScale
        if (g.visible !== undefined) patch.visible = g.visible
        void service.setConfig(patch)
        const after = service.display()
        // Then every field stays clamped and untouched fields keep their value
        expect(Number.isInteger(after.size)).toBe(true)
        expect(after.size).toBeGreaterThanOrEqual(32)
        expect(after.size).toBeLessThanOrEqual(1024)
        expect(after.size).toBe(g.size === undefined ? before.size : Math.round(Math.min(1024, Math.max(32, g.size))))
        for (const key of ['right', 'bottom'] as const) {
          expect(Number.isInteger(after[key])).toBe(true)
          expect(after[key]).toBeGreaterThanOrEqual(0)
          expect(after[key]).toBeLessThanOrEqual(10_000)
          expect(after[key]).toBe(g[key] === undefined ? before[key] : Math.round(Math.min(10_000, Math.max(0, g[key]!))))
        }
        expect(Number.isFinite(after.bubbleScale)).toBe(true)
        expect(after.bubbleScale).toBeGreaterThanOrEqual(0.5)
        expect(after.bubbleScale).toBeLessThanOrEqual(2)
        expect(after.bubbleScale).toBe(g.bubbleScale === undefined ? before.bubbleScale : Math.min(2, Math.max(0.5, g.bubbleScale)))
        expect(after.visible).toBe(g.visible === undefined ? before.visible : g.visible)
        expect(loadPetPersist(persistDir).display).toEqual(after)
      }, { seed: SEED_SERVICE, runs: 120, maxShrinks: 20 })
    } finally {
      cleanup()
    }
  })

  it('operator renaming with arbitrary text gets trimmed acceptance only for 1..20 characters', async () => {
    // Given a live service and names of every length with and without padding
    const { service, persistDir, cleanup } = makeService()
    try {
      let lastAccepted = (await service.state()).name
      for (let length = 0; length <= 25; length += 1) {
        for (const text of ['x'.repeat(length), '  ' + 'y'.repeat(length) + '  ']) {
          const trimmed = text.trim()
          // When the rename is requested
          const result = await service.setName(text)
          // Then only trimmed lengths 1..20 are accepted and stored
          if (trimmed === '') {
            expect(result).toEqual({ ok: false, error: 'name-empty' })
          } else if (trimmed.length > 20) {
            expect(result).toEqual({ ok: false, error: 'name-too-long' })
          } else {
            expect(result).toEqual({ ok: true, name: trimmed })
            lastAccepted = trimmed
          }
          expect((await service.state()).name).toBe(lastAccepted)
        }
      }
      const persisted = loadPetPersist(persistDir)
      expect(persisted.names[persisted.petId]).toBe(lastAccepted)
    } finally {
      cleanup()
    }
  })
})
