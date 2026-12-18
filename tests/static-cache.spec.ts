import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { PetService } from '../src/service.ts'
import { makePetRoutes } from '../src/routes.ts'
import { loadPetRegistry, petPackageRoot } from '../src/registry.ts'

const WEBP_A = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.from('AAAA')])
const WEBP_B = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.from('BBBBBBBBBB')])

function writePet(root: string): void {
  const dir = join(root, 'assets', 'plain')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pet.json'), JSON.stringify({
    id: 'plain-pet', displayName: 'Plain', spritesheetPath: 'spritesheet.webp',
  }), 'utf8')
  writeFileSync(join(dir, 'spritesheet.webp'), WEBP_A)
}

function serve(root: string): { assetRoute: WebRoute; cleanup: () => void } {
  const ctx = new Context()
  const registry = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
  const service = new PetService(ctx, { persistDir: join(root, 'home'), registry })
  const assetRoute = makePetRoutes({ service, ctx }).find(route => route.path === '/pet')!
  return { assetRoute, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}

interface Captured {
  status: number
  headers: Record<string, unknown>
  body: Buffer | string | undefined
}

async function hit(route: WebRoute, url: string, method: 'GET' | 'HEAD' = 'GET', extra: Record<string, string> = {}): Promise<Captured> {
  let resolveEnd!: () => void
  const done = new Promise<void>(resolve => { resolveEnd = resolve })
  const captured: Captured = { status: 0, headers: {}, body: undefined }
  const res = {
    writeHead(status: number, headers?: Record<string, unknown>) {
      captured.status = status
      captured.headers = headers ?? {}
    },
    end(body?: Buffer | string) {
      captured.body = body
      resolveEnd()
    },
  } as unknown as ServerResponse
  const req = {
    method,
    url,
    headers: { host: '127.0.0.1:8099', ...extra },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage
  const ret = route.handler(req, res)
  if (ret !== undefined && typeof (ret as Promise<void>).then === 'function') await ret
  await done
  return captured
}

describe('static asset response cache', () => {
  it('operator repeating an asset request gets the same bytes and etag and a conditional 304', async () => {
    // Given a pet asset served twice from the same route
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-cache-'))
    writePet(root)
    const { assetRoute, cleanup } = serve(root)
    try {
      // When the asset is requested twice and then revalidated
      const first = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      const second = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      const revalidated = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp', 'GET', { 'if-none-match': String(first.headers.etag) })
      // Then both served bodies match and the cached etag still answers 304
      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      expect(second.headers.etag).toBe(first.headers.etag)
      expect(Buffer.compare(second.body as Buffer, WEBP_A)).toBe(0)
      expect(revalidated.status).toBe(304)
      expect(revalidated.body).toBeUndefined()
    } finally {
      cleanup()
    }
  })

  it('operator replacing a user pet asset reads the new bytes instead of a stale entry', async () => {
    // Given a cached asset that is then replaced on disk
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-cache-'))
    writePet(root)
    const { assetRoute, cleanup } = serve(root)
    try {
      const before = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      writeFileSync(join(root, 'assets', 'plain', 'spritesheet.webp'), WEBP_B)
      // When the replacement is requested and revalidated with the old etag
      const after = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      const stale = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp', 'GET', { 'if-none-match': String(before.headers.etag) })
      // Then the stat fingerprint invalidates the cache and serves the new bytes
      expect(after.status).toBe(200)
      expect(Buffer.compare(after.body as Buffer, WEBP_B)).toBe(0)
      expect(after.headers.etag).not.toBe(before.headers.etag)
      expect(stale.status).toBe(200)
    } finally {
      cleanup()
    }
  })

  it('operator swapping a cached asset for an outside symlink gets 403 instead of cached bytes', async () => {
    // Given a cached asset replaced by a symlink escaping the pet directory
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-cache-'))
    const outside = mkdtempSync(join(tmpdir(), 'dsh-pet-cache-outside-'))
    writePet(root)
    const { assetRoute, cleanup } = serve(root)
    try {
      const first = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      expect(first.status).toBe(200)
      writeFileSync(join(outside, 'secret.webp'), WEBP_B)
      rmSync(join(root, 'assets', 'plain', 'spritesheet.webp'))
      symlinkSync(join(outside, 'secret.webp'), join(root, 'assets', 'plain', 'spritesheet.webp'))
      // When the symlinked path is requested
      const escaped = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      // Then containment rejects it instead of serving the cached or outside bytes
      expect(escaped.status).toBe(403)
    } finally {
      cleanup()
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('operator asking HEAD for a cached asset gets metadata without a body', async () => {
    // Given a cached asset
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-cache-'))
    writePet(root)
    const { assetRoute, cleanup } = serve(root)
    try {
      const get = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp')
      // When a HEAD request arrives for the same file
      const head = await hit(assetRoute, '/pet/plain-pet/spritesheet.webp', 'HEAD')
      // Then the metadata matches the cached entry and no body is written
      expect(head.status).toBe(200)
      expect(head.headers.etag).toBe(get.headers.etag)
      expect(head.headers['content-length']).toBe(String(WEBP_A.byteLength))
      expect(head.body).toBeUndefined()
    } finally {
      cleanup()
    }
  })

  it('operator loading a built-in atlas twice gets identical bytes on the second request', async () => {
    // Given the shipped built-in registry
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-cache-builtin-'))
    const ctx = new Context()
    const registry = loadPetRegistry({ packageRoot: petPackageRoot(import.meta.url), petsDir: '', dshPetsDir: '' })
    const service = new PetService(ctx, { persistDir: root, registry })
    const assetRoute = makePetRoutes({ service, ctx }).find(route => route.path === '/pet')!
    try {
      // When the built-in atlas is requested twice
      const first = await hit(assetRoute, '/pet/whale-girl/spritesheet.webp')
      const second = await hit(assetRoute, '/pet/whale-girl/spritesheet.webp')
      // Then the immutable fast path serves the same bytes and etag
      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      expect(second.headers.etag).toBe(first.headers.etag)
      expect(Buffer.compare(second.body as Buffer, first.body as Buffer)).toBe(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
