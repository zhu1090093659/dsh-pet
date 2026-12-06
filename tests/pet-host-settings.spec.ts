
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, type Volatile, type VolatileSnapshot } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-settings'
import { apply } from '../src/index.ts'
import { loadPetPersist } from '../src/persist.ts'
import { resolvePetManifest, type PetRegistry } from '../src/registry.ts'

type LiveRef<T> = Volatile<T> & { set(value: T): void }

function liveRef<T extends string | number | boolean>(initial: T): LiveRef<T> {
  let value = initial
  return {
    get: () => value as unknown as VolatileSnapshot<T>,
    set: (next: T) => { value = next },
  }
}

function fixtureRegistry(): PetRegistry {
  const warnings: string[] = []
  const whale = resolvePetManifest({
    id: 'whale-girl',
    displayName: '鲸鱼娘',
    spritesheetPath: 'spritesheet.webp',
  }, join(tmpdir(), 'whale'), { warnings })
  const otter = resolvePetManifest({
    id: 'otter',
    displayName: '水獭',
    spritesheetPath: 'spritesheet.webp',
  }, join(tmpdir(), 'otter'), { warnings })
  const entries = [whale!, otter!]
  return {
    entries,
    warnings,
    diagnostics: [],
    byId: id => entries.find(entry => entry.id === id),
    defaultEntry: () => entries[0]!,
  }
}

let home: string
let ctx: Context
const served = new Set<string>()
const pagePolicies: Array<{ auto?: boolean }> = []
const updates: Array<{ ns: string, patch: object }> = []
const size: LiveRef<number> = liveRef<number>(160)
const right: LiveRef<number> = liveRef<number>(24)
const bottom: LiveRef<number> = liveRef<number>(20)
const petId: LiveRef<string> = liveRef<string>('whale-girl')
const enabled: LiveRef<boolean> = liveRef<boolean>(true)

beforeAll(() => {
  home = join(mkdtempSync(join(tmpdir(), 'dsh-pet-host-config-')), 'home')
  ctx = new Context()
  ctx.provide('webServer', {
    register: (route: { path: string }) => {
      served.add(route.path)
      return () => { served.delete(route.path) }
    },
  } as unknown as Context['webServer'])
  ctx.provide('settings', {
    configure: (presentation: { auto?: boolean }) => {
      pagePolicies.push(presentation)
      return () => {}
    },
    describe: () => [{ ns: 'web-ui-pet', user: {} }],
    update: (ns: string, patch: object) => {
      updates.push({ ns, patch })
      return Promise.resolve()
    },
  } as unknown as Context['settings'])
  apply(ctx, {
    persistDir: home,
    registry: fixtureRegistry(),
    visible: liveRef(true),
    size,
    right,
    bottom,
    bubbleScale: liveRef(1),
    petId,
    enabled,
    decorationEnabled: liveRef(true),
  })
})

afterAll(() => {
  rmSync(home, { recursive: true, force: true })
})

function commitSettings(): void {
  ctx.emit('loader/volatile-update', [])
}

describe('pet row configuration lifecycle', () => {
  it('operator gets the pet API routes while the entry leaves the plugin enabled', () => {
    // Given a mounted row whose own config leaves the plugin enabled
    // When the Host serves the pet
    // Then the pet's own JSON endpoints answer
    expect([...served]).toContain('/api/pet/state')
  })

  it('operator sees no auto-generated settings page for the entry that ships its own card', async () => {
    // Given the pet renders its own settings card in the browser half
    // When the Host resolves the page policy for this entry
    await Promise.resolve()
    // Then the automatic page is switched off
    expect(pagePolicies).toContainEqual({ auto: false })
  })

  it('user moves the pet in the settings page and the pet adopts the new layout', () => {
    // Given a settings edit the Host committed into the running config
    size.set(240)
    right.set(48)
    bottom.set(80)
    // When the Loader announces the volatile commit
    commitSettings()
    // Then the pet runs with the edited layout and has persisted it
    expect(loadPetPersist(home).display).toMatchObject({ size: 240, right: 48, bottom: 80 })
  })

  it('user keeps the dragged position when the row applies a config that commits no layout', () => {
    // Given a pet.json the user dragged the pet to
    expect(loadPetPersist(home).display).toMatchObject({ right: 48, bottom: 80 })
    right.set(24)
    bottom.set(20)
    // When the row applies that section
    commitSettings()
    // Then the pet keeps the position it was dragged to instead of snapping
    expect(loadPetPersist(home).display).toMatchObject({ right: 48, bottom: 80 })
  })

  it('user switches the pet in the settings page and the pet serves the new selection', () => {
    // Given a committed pet selection
    petId.set('otter')
    // When the Loader announces the volatile commit
    commitSettings()
    // Then the pet serves that selection
    expect(loadPetPersist(home).petId).toBe('otter')
  })

  it('user keeps an unknown pet selection and the mirror repairs the serving row', () => {
    // Given a stored selection naming a pet the registry no longer has
    petId.set('dragon')
    // When the Loader announces the volatile commit
    commitSettings()
    // Then the repair write addresses the row that serves this plugin's own
    const mirrored = updates[updates.length - 1]
    expect(mirrored?.ns).toBe('web-ui-pet')
    expect(mirrored?.patch).toMatchObject({ right: 48, bottom: 80 })
  })

  it('user turns the pet off in the settings page and the pet API stops serving', () => {
    // Given a committed config that switches the plugin off
    enabled.set(false)
    // When the Loader announces the volatile commit
    commitSettings()
    // Then the routes are withdrawn
    expect([...served]).toEqual([])

    enabled.set(true)
    commitSettings()
    expect([...served]).toContain('/api/pet/state')
  })
})
