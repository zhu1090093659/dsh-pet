import type { IncomingMessage } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { isPetAllowed } from '../src/access.ts'

function request(options: { remoteAddress?: string; host?: string; cookie?: string } = {}): IncomingMessage {
  return {
    headers: {
      host: options.host ?? '127.0.0.1:3000',
      ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
    },
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
  } as IncomingMessage
}

const remoteRequest = () => request({ remoteAddress: '192.168.1.20', host: 'dsh.example:443', cookie: 'dsh_pair=dev-1' })

describe('isPetAllowed', () => {
  it('allows loopback without a connection service', () => {
    expect(isPetAllowed({} as never, request())).toBe(true)
  })

  it('refuses a LAN client when no official connection service is present', () => {
    const ctx = { get: () => undefined }
    expect(isPetAllowed(ctx as never, remoteRequest())).toBe(false)
  })

  it('never treats a paired-device-shaped service as connection admission', () => {
    const ctx = { get: () => ({ isPairedDevice: () => true }) }
    expect(isPetAllowed(ctx as never, remoteRequest())).toBe(false)
  })

  it('allows a remote client admitted by the official host connection service', () => {
    // Given an official host connection service that admits the remote browser
    const req = remoteRequest()
    const admit = vi.fn(() => ({ peer: { id: 'remote-1' } }))
    const ctx = { get: (name: string) => name === 'connection' ? { admit } : undefined }
    // When the pet access fence evaluates the request
    const allowed = isPetAllowed(ctx as never, req)
    // Then the admitted remote client is allowed through
    expect(allowed).toBe(true)
    expect(admit).toHaveBeenCalledWith(req)
  })

  it('refuses a remote client rejected by the official host connection service', () => {
    const req = request({ remoteAddress: '192.168.1.20', host: 'dsh.example:443' })
    const ctx = { get: (name: string) => name === 'connection' ? { admit: () => ({ rejection: { status: 401 } }) } : undefined }
    expect(isPetAllowed(ctx as never, req)).toBe(false)
  })

  it('fails closed when connection lookup or admission throws', () => {
    const throwingGet = { get: () => { throw new Error('service unavailable') } }
    const throwingAdmit = { connection: { admit: () => { throw new Error('missing inject') } } }
    expect(isPetAllowed(throwingGet as never, remoteRequest())).toBe(false)
    expect(isPetAllowed(throwingAdmit as never, remoteRequest())).toBe(false)
  })
})
