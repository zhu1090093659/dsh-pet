import { describe, expect, it } from 'vitest'
import type { IncomingMessage } from 'node:http'
import {
  isLoopbackAddress,
  isLoopbackHostname,
  isLoopbackRequest,
  isProxiedRequest,
} from '../src/loopback.ts'
import { mountOnce } from '../src/mount-once.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED = 0x5eed0b02

function wireRequest(options: { remoteAddress?: string; host?: string; headers?: Record<string, string> } = {}): IncomingMessage {
  return {
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
    headers: { host: options.host ?? '127.0.0.1:3000', ...(options.headers ?? {}) },
  } as unknown as IncomingMessage
}

const octets = arb.record({ a: arb.integer(0, 255), b: arb.integer(0, 255), c: arb.integer(0, 255) })

const loopbackTarget = arb.record({
  octets,
  form: arb.constantFrom<'v4' | 'mapped' | 'v6'>('v4', 'mapped', 'v6'),
})

function remoteOf(target: { octets: { a: number; b: number; c: number }; form: 'v4' | 'mapped' | 'v6' }): string {
  if (target.form === 'v6') return '::1'
  const v4 = '127.' + target.octets.a + '.' + target.octets.b + '.' + target.octets.c
  return target.form === 'mapped' ? '::ffff:' + v4 : v4
}

const hostTarget = arb.record({
  octets,
  form: arb.constantFrom<'v4' | 'localhost' | 'v6'>('v4', 'localhost', 'v6'),
  port: arb.integer(1, 65_535),
})

function hostOf(target: { octets: { a: number; b: number; c: number }; form: 'v4' | 'localhost' | 'v6'; port: number }): string {
  if (target.form === 'localhost') return 'localhost:' + target.port
  if (target.form === 'v6') return '[::1]:' + target.port
  return '127.' + target.octets.a + '.' + target.octets.b + '.' + target.octets.c + ':' + target.port
}

interface FakeFiber {
  ctx: { effect(callback: () => unknown): void }
  dispose(): void
}

function createFiber(): FakeFiber {
  const disposers: Array<() => void> = []
  let disposed = false
  return {
    ctx: {
      effect(callback: () => unknown): void {
        const disposer = callback()
        if (typeof disposer === 'function') disposers.push(disposer as () => void)
      },
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      for (const disposer of disposers.splice(0)) disposer()
    },
  }
}

function withMicrotaskQueue<T>(run: (flush: () => void) => T): T {
  const original = globalThis.queueMicrotask
  const queue: Array<() => void> = []
  globalThis.queueMicrotask = (callback: () => void): void => { queue.push(callback) }
  const flush = (): void => { while (queue.length > 0) queue.shift()!() }
  try {
    return run(flush)
  } finally {
    globalThis.queueMicrotask = original
  }
}

describe('loopback fence bug-fix properties', () => {
  it('operator on a loopback socket and host passes the fence unless a browser marker denies it', () => {
    // Given an arbitrary loopback address, loopback Host, optional same-host origin and optional cross-site marker.
    const input = arb.record({
      remote: loopbackTarget,
      host: hostTarget,
      origin: arb.boolean(),
      crossSite: arb.boolean(),
    })
    // When the request-level fence evaluates it.
    forAll(input, ({ remote, host, origin, crossSite }) => {
      const remoteAddress = remoteOf(remote)
      const hostHeader = hostOf(host)
      const headers: Record<string, string> = crossSite ? { 'sec-fetch-site': 'cross-site' } : {}
      if (origin) headers.origin = 'http://' + hostHeader
      const request = wireRequest({ remoteAddress, host: hostHeader, headers })
      // Then only the browser cross-site marker refuses a genuine loopback request.
      expect(isLoopbackAddress(remoteAddress)).toBe(true)
      expect(isLoopbackHostname(new URL('http://' + hostHeader).hostname)).toBe(true)
      expect(isProxiedRequest(request)).toBe(false)
      expect(isLoopbackRequest(request)).toBe(!crossSite)
    }, { seed: SEED, runs: 200 })
  })

  it('operator whose loopback request carries any forwarding header is refused as proxied', () => {
    // Given any forwarding header the fence treats as proof of a proxy hop, with any value including empty.
    const input = arb.record({
      remote: loopbackTarget,
      host: hostTarget,
      header: arb.constantFrom('cf-connecting-ip', 'x-forwarded-for', 'forwarded', 'x-real-ip', 'true-client-ip'),
      value: arb.string('abc0123-.,: ', 0, 12),
    })
    // When the request reaches the fence.
    forAll(input, ({ remote, host, header, value }) => {
      const request = wireRequest({
        remoteAddress: remoteOf(remote),
        host: hostOf(host),
        headers: { [header]: value },
      })
      // Then a loopback socket cannot borrow its trust across a proxy header.
      expect(isProxiedRequest(request)).toBe(true)
      expect(isLoopbackRequest(request)).toBe(false)
    }, { seed: SEED + 1, runs: 200 })
  })

  it('operator sending a malformed or empty Host header is refused even from a loopback socket', () => {
    // Given a Host header carrying whitespace, credentials, a path separator, a fragment or an empty value.
    const input = arb.record({
      remote: loopbackTarget,
      bad: arb.constantFrom(' ', '\t', '@', '/', '\\', '?', '#', '\n'),
      suffix: arb.string('abc0123.', 0, 6),
    })
    // When the fence parses the Host authority.
    forAll(input, ({ remote, bad, suffix }) => {
      const remoteAddress = remoteOf(remote)
      // Then the malformed authority never counts as loopback.
      expect(isLoopbackRequest(wireRequest({ remoteAddress, host: '127.0.0.1' + bad + suffix }))).toBe(false)
      expect(isLoopbackRequest(wireRequest({ remoteAddress, host: '' }))).toBe(false)
    }, { seed: SEED + 2, runs: 200 })
  })

  it('operator connecting from any non-loopback address is refused regardless of Host', () => {
    // Given an arbitrary address string and a valid loopback Host.
    const input = arb.record({
      address: arb.string('0123456789.:abcdef', 0, 24),
      host: hostTarget,
    })
    // When the fence evaluates the socket address first.
    forAll(input, ({ address, host }) => {
      if (isLoopbackAddress(address)) return
      // Then a non-loopback socket can never pass, even with a loopback Host header.
      expect(isLoopbackRequest(wireRequest({ remoteAddress: address, host: hostOf(host) }))).toBe(false)
    }, { seed: SEED + 3, runs: 200 })
  })

  it('operator presenting a foreign or application-scheme origin is refused unless it matches the loopback Host', () => {
    // Given a foreign origin on a web or application scheme, or the exact same-host origin.
    const input = arb.record({
      remote: loopbackTarget,
      host: hostTarget,
      scheme: arb.constantFrom('https', 'http', 'dsh-app', 'chrome-extension', 'file', 'blob'),
      sameHost: arb.boolean(),
    })
    // When the fence compares the Origin host against the Host header.
    forAll(input, ({ remote, host, scheme, sameHost }) => {
      const hostHeader = hostOf(host)
      const foreign = scheme === 'blob'
        ? 'blob:https://evil.example/x'
        : scheme === 'file' ? 'file://evil.example/x' : scheme + '://evil.example/x'
      const origin = sameHost ? 'http://' + hostHeader : foreign
      const request = wireRequest({
        remoteAddress: remoteOf(remote),
        host: hostHeader,
        headers: { origin },
      })
      // Then an application scheme or foreign host is refused, and a same-host origin passes.
      expect(isLoopbackRequest(request)).toBe(sameHost)
    }, { seed: SEED + 4, runs: 200 })
  })
})

describe('mount-once replay bug-fix properties', () => {
  it('operator reloading a package replays every live refused mount after the holder disposes', () => {
    // Given arbitrary waiters, some disposed before the holder releases and some after scheduling.
    const input = arb.record({
      earlyDrop: arb.array(arb.boolean(), 1, 5),
      lateDrop: arb.array(arb.boolean(), 1, 5),
    })
    let sequence = 0
    withMicrotaskQueue((flush) => {
      forAll(input, ({ earlyDrop, lateDrop }) => {
        sequence += 1
        const packageName = 'pbt-mount-replay-' + sequence
        const holder = createFiber()
        const waiters = earlyDrop.map(() => createFiber())
        const labels = new Map<object, string>([[holder.ctx, 'holder']])
        waiters.forEach((fiber, index) => labels.set(fiber.ctx, 'w' + index))
        const ran: string[] = []
        const plugin = mountOnce(packageName, (ctx: unknown) => {
          ran.push(labels.get(ctx as object) ?? 'unknown')
          return ran.length
        })
        // When the holder mounts and every waiter is refused, then fibers drop and the holder disposes.
        plugin(holder.ctx)
        for (const waiter of waiters) plugin(waiter.ctx)
        expect(ran).toEqual(['holder'])
        const liveIndexes: number[] = []
        for (let index = 0; index < waiters.length; index += 1) {
          if (earlyDrop[index]) waiters[index]!.dispose()
          else liveIndexes.push(index)
        }
        holder.dispose()
        const finalIndexes = liveIndexes.filter(index => lateDrop[index] !== true)
        for (const index of liveIndexes) {
          if (lateDrop[index] === true) waiters[index]!.dispose()
        }
        flush()
        expect(ran).toEqual(['holder', ...finalIndexes.slice(0, 1).map(index => 'w' + index)])
        for (const index of finalIndexes) {
          waiters[index]!.dispose()
          flush()
        }
        // Then every live waiter runs exactly once, in order, and no dropped waiter ever runs.
        expect(ran).toEqual(['holder', ...finalIndexes.map(index => 'w' + index)])
        for (const waiter of waiters) waiter.dispose()
        holder.dispose()
      }, { seed: SEED + 5, runs: 30 })
    })
  })

  it('operator on a mixed-version install keeps mounting when the shared registry holds a foreign value', () => {
    // Given a foreign value left under the shared mounted-plugins symbol by another build.
    const mountedKey = Symbol.for('dsh-web.mounted-plugins')
    const waitersKey = Symbol.for('dsh-web.mounted-plugins.waiters')
    const globals = globalThis as Record<symbol, unknown>
    const previousMounted = globals[mountedKey]
    const previousWaiters = globals[waitersKey]
    let sequence = 0
    try {
      const foreign = arb.constantFrom<unknown>(new Map([['x', 'y']]), { size: 1 }, 42, 'set', null)
      // When a package mounts over that value.
      forAll(foreign, (value) => {
        sequence += 1
        globals[mountedKey] = value
        const packageName = 'pbt-mount-foreign-' + sequence
        const fiber = createFiber()
        let calls = 0
        const plugin = mountOnce(packageName, (_ctx: unknown) => { calls += 1; return calls })
        plugin(fiber.ctx)
        // Then the guard replaces it with a Set instead of failing every mount.
        expect(calls).toBe(1)
        expect(globals[mountedKey]).toBeInstanceOf(Set)
        expect((globals[mountedKey] as Set<string>).has(packageName)).toBe(true)
        fiber.dispose()
      }, { seed: SEED + 6, runs: 25 })
    } finally {
      if (previousMounted === undefined) delete globals[mountedKey]
      else globals[mountedKey] = previousMounted
      if (previousWaiters === undefined) delete globals[waitersKey]
      else globals[waitersKey] = previousWaiters
    }
  })
})
