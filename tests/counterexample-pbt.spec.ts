import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebRoute } from '@deepseek-ai/dsh-host-webserver'
import { applyInteraction, applyTurnReward, affinityViewOf, emptyAffinity } from '../src/affinity.ts'
import { consumeTreat, emptyTreatLedger, normalizeTreatConfig, settleTreatGrants } from '../src/treats.ts'
import { PetLedger } from '../src/ledger.ts'
import { emptyPersist, loadPetPersist, savePetPersist } from '../src/persist.ts'
import { parsePetManifest } from '../src/manifest-v2.ts'
import { loadPetRegistry, petPackageRoot } from '../src/registry.ts'
import { makePetRoutes } from '../src/routes.ts'
import { PetService } from '../src/service.ts'
import { parseGameplayManifest } from '../src/gameplay.ts'
import { parseDecorationManifest } from '../src/decoration.ts'
import { collectModel3References, model3MotionGroups } from '../src/model3.ts'
import { mergeVoicePacks, normalizeVoicePack, VOICE_LABEL_MAX, VOICE_STAT_MAX } from '../src/voice-pack.ts'
import { emptyProjectionRuntime, projectOfficialEvent } from '../src/event-projection.ts'
import { normalizePetRemarks, RemarkPicker, REMARK_LINE_MAX } from '../src/remarks.ts'
import { looksLikeTestTool, WHISPER_CATEGORIES, WHISPER_RESULTS } from '../src/chatter.ts'
import { frames2dRenderer } from '../src/client/renderers/frames2d.ts'
import { createWorkTickGate, workTickWindowMs } from '../src/client/work-tick-gate.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED = 0x5eedc0de

function pngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(26)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  return buf
}

function writeFrames2dPet(root: string, id: string, dirName: string, files: readonly string[]): void {
  const dir = join(root, 'assets', id)
  mkdirSync(join(dir, dirName, 'idle'), { recursive: true })
  writeFileSync(join(dir, 'pet.json'), JSON.stringify({
    petManifestVersion: 2, id, displayName: id, license: 'MIT', renderer: 'frames2d',
    frames2d: { dir: dirName, tracks: { idle: {} }, phases: { idle: 'idle' } },
  }), 'utf8')
  for (const [index, name] of files.entries()) {
    writeFileSync(join(dir, dirName, 'idle', name), pngHeader(8 + index, 8))
  }
}

function writeSpritePet(root: string, id: string, manifest: Record<string, unknown> = {}): void {
  const dir = join(root, 'assets', id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'pet.json'), JSON.stringify({
    petManifestVersion: 2, id, displayName: id, license: 'MIT', renderer: 'sprite2d',
    sprite2d: { spritesheetPath: 'spritesheet.webp' },
    ...manifest,
  }), 'utf8')
  writeFileSync(join(dir, 'spritesheet.webp'), pngHeader(16, 16))
}

interface Captured {
  status: number
  headers: Record<string, unknown>
  body: Buffer | string | undefined
}

async function hit(route: WebRoute, url: string): Promise<Captured> {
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
    method: 'GET',
    url,
    headers: { host: '127.0.0.1:8099' },
    socket: { remoteAddress: '127.0.0.1' },
  } as unknown as IncomingMessage
  const ret = route.handler(req, res)
  if (ret !== undefined && typeof (ret as Promise<void>).then === 'function') await ret
  await done
  return captured
}

function subsets<T>(items: readonly T[]): T[][] {
  const out: T[][] = [[]]
  for (const item of items) {
    for (const existing of [...out]) out.push([...existing, item])
  }
  return out
}

describe('voice-pack merge and truncation counterexamples', () => {
  it('operator merging voice packs keeps every whisper category and result key with later layers winning', () => {
    // Given all subset combinations of three categories and two results across two layers
    const categories = WHISPER_CATEGORIES.slice(0, 3)
    const results = WHISPER_RESULTS.slice(0, 2)
    for (const globalCats of subsets(categories)) {
      for (const petCats of subsets(categories)) {
        for (const globalRes of subsets(results)) {
          for (const petRes of subsets(results)) {
            // When the two packs are normalized and merged
            const toPools = (keys: readonly string[], prefix: string) => Object.fromEntries(keys.map(key => [key, [prefix + '-' + key]]))
            const global = normalizeVoicePack({ whispers: { categories: toPools(globalCats, 'G'), results: toPools(globalRes, 'G') } })
            const pet = normalizeVoicePack({ whispers: { categories: toPools(petCats, 'P'), results: toPools(petRes, 'P') } })
            const merged = mergeVoicePacks(global, pet)
            // Then every key from either layer survives and the later layer wins per key
            for (const key of categories) {
              const expected = petCats.includes(key) ? ['P-' + key] : globalCats.includes(key) ? ['G-' + key] : undefined
              expect(merged?.overrides.whispers?.categories?.[key]).toEqual(expected)
            }
            for (const key of results) {
              const expected = petRes.includes(key) ? ['P-' + key] : globalRes.includes(key) ? ['G-' + key] : undefined
              expect(merged?.overrides.whispers?.results?.[key]).toEqual(expected)
            }
          }
        }
      }
    }
    const keyArb = arb.array(arb.constantFrom<string>(...WHISPER_CATEGORIES, ...WHISPER_RESULTS), 0, 8)
    forAll(arb.record({ global: keyArb, pet: keyArb }), ({ global, pet }) => {
      const catSet: ReadonlySet<string> = new Set(WHISPER_CATEGORIES)
      const resSet: ReadonlySet<string> = new Set(WHISPER_RESULTS)
      const build = (keys: string[], prefix: string) => ({
        categories: Object.fromEntries(keys.filter(key => catSet.has(key)).map(key => [key, [prefix + '-' + key]])),
        results: Object.fromEntries(keys.filter(key => resSet.has(key)).map(key => [key, [prefix + '-' + key]])),
      })
      const merged = mergeVoicePacks(normalizeVoicePack({ whispers: build(global, 'G') }), normalizeVoicePack({ whispers: build(pet, 'P') }))
      for (const key of WHISPER_CATEGORIES) {
        const g = global.includes(key)
        const p = pet.includes(key)
        const expected = p ? ['P-' + key] : g ? ['G-' + key] : undefined
        expect(merged?.overrides.whispers?.categories?.[key]).toEqual(expected)
      }
      for (const key of WHISPER_RESULTS) {
        const g = global.includes(key)
        const p = pet.includes(key)
        const expected = p ? ['P-' + key] : g ? ['G-' + key] : undefined
        expect(merged?.overrides.whispers?.results?.[key]).toEqual(expected)
      }
    }, { seed: SEED + 100, runs: 100 })
  })

  it('operator normalizing long panel stats and labels never leaves an unterminated placeholder', () => {
    // Given arbitrary text surrounding a stat placeholder or a long label
    const input = arb.record({ lead: arb.string('abcd', 0, 120), tail: arb.string('efgh', 0, 80) })
    forAll(input, ({ lead, tail }) => {
      // When the panel strings are normalized
      const pack = normalizeVoicePack({
        panel: {
          stats: { points: lead + '{points}' + tail },
          labels: { feed: lead + tail },
        },
      })
      // Then each kept line fits its field budget and never ends inside a placeholder brace
      const stat = pack?.panel?.stats?.points
      if (stat !== undefined) {
        expect(stat.length).toBeLessThanOrEqual(VOICE_STAT_MAX)
        const open = stat.lastIndexOf('{')
        if (open !== -1) expect(stat.indexOf('}', open)).toBeGreaterThan(-1)
      }
      const label = pack?.panel?.labels?.feed
      if (label !== undefined) expect(label.length).toBeLessThanOrEqual(VOICE_LABEL_MAX)
    }, { seed: SEED + 1, runs: 200 })
  })
})

describe('treats, ledger and affinity totality counterexamples', () => {
  const weird = arb.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -100, -1, -0.5, 0, 0.5, 1, 2, 30, 60, 1e9)

  it('operator settling treats keeps every ledger field finite and bounded for arbitrary configs and inputs', () => {
    // Given arbitrary non-finite, fractional and negative config/ledger/input numbers
    const input = arb.record({
      ledger: arb.record({ treats: weird, lastTreatGrantAt: weird, turnsAtLastTreatGrant: weird }),
      turns: weird,
      nowMs: weird,
      config: arb.record({ turnsPerTreat: weird, timeTreatMs: weird, maxTreats: weird }),
    })
    forAll(input, ({ ledger, turns, nowMs, config }) => {
      // When the settlement runs
      const effective = normalizeTreatConfig(config)
      const settled = settleTreatGrants(ledger, turns, nowMs, config)
      // Then every output field is a finite, non-negative integer within bounds
      expect(Number.isFinite(settled.gained)).toBe(true)
      expect(Number.isInteger(settled.gained)).toBe(true)
      expect(settled.gained).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(settled.ledger.treats)).toBe(true)
      expect(Number.isInteger(settled.ledger.treats)).toBe(true)
      expect(settled.ledger.treats).toBeGreaterThanOrEqual(0)
      expect(settled.ledger.treats).toBeLessThanOrEqual(effective.maxTreats)
      expect(Number.isFinite(settled.ledger.lastTreatGrantAt)).toBe(true)
      expect(settled.ledger.lastTreatGrantAt).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(settled.ledger.turnsAtLastTreatGrant)).toBe(true)
      expect(settled.ledger.turnsAtLastTreatGrant).toBeGreaterThanOrEqual(0)
    }, { seed: SEED + 2, runs: 300 })
  })

  it('operator consuming an arbitrary treat stock never yields a negative or non-finite balance', () => {
    forAll(weird, (treats) => {
      // Given a ledger whose stock may be fractional, negative or non-finite
      const result = consumeTreat({ treats, lastTreatGrantAt: 0, turnsAtLastTreatGrant: 0 })
      // When a treat is consumed
      if (result.ok) {
        expect(Number.isFinite(result.ledger.treats)).toBe(true)
        expect(Number.isInteger(result.ledger.treats)).toBe(true)
        expect(result.ledger.treats).toBeGreaterThanOrEqual(0)
      } else {
        expect(!Number.isFinite(treats) || treats < 1).toBe(true)
      }
    }, { seed: SEED + 3, runs: 100 })
  })

  it('operator mutating treat stock with arbitrary amounts never stores non-finite values', () => {
    forAll(arb.record({ start: arb.constantFrom(0, 1, 5, 20), amount: weird }), ({ start, amount }) => {
      const ledger = new PetLedger({ ...emptyPersist(), treats: { treats: start, lastTreatGrantAt: 0, turnsAtLastTreatGrant: 0 } })
      ledger.grantTreats(amount)
      expect(Number.isFinite(ledger.snapshot.treats.treats)).toBe(true)
      expect(Number.isInteger(ledger.snapshot.treats.treats)).toBe(true)
      expect(ledger.snapshot.treats.treats).toBeGreaterThanOrEqual(0)
      expect(ledger.snapshot.treats.treats).toBeLessThanOrEqual(ledger.treatMax)
      ledger.spendTreats(amount)
      expect(Number.isFinite(ledger.snapshot.treats.treats)).toBe(true)
      expect(Number.isInteger(ledger.snapshot.treats.treats)).toBe(true)
      expect(ledger.snapshot.treats.treats).toBeGreaterThanOrEqual(0)
    }, { seed: SEED + 4, runs: 200 })
  })

  it('operator interacting with corrupt affinity counters still gets a defined reaction and finite state', () => {
    forAll(weird, (count) => {
      const picker = new RemarkPicker()
      expect(typeof picker.pickAt('pet', count)).toBe('string')
      const out = applyInteraction({ ...emptyAffinity(), points: count, pets: count, petRejects: count }, 'pet', count)
      expect(typeof out.reaction).toBe('string')
      expect(Number.isFinite(out.affinity.points)).toBe(true)
      expect(Number.isFinite(out.affinity.pets)).toBe(true)
      expect(Number.isFinite(out.affinity.petRejects)).toBe(true)
      expect(Number.isFinite(out.affinity.lastPetAt)).toBe(true)
      const view = affinityViewOf({ ...emptyAffinity(), pets: count, feeds: count, turns: count }, count)
      expect(Number.isFinite(view.pets)).toBe(true)
      expect(Number.isFinite(view.feeds)).toBe(true)
      expect(Number.isFinite(view.turns)).toBe(true)
      const rewarded = applyTurnReward({ ...emptyAffinity(), turns: count })
      expect(Number.isFinite(rewarded.turns)).toBe(true)
    }, { seed: SEED + 5, runs: 100 })
  })

  it('operator rewarding a turn with non-finite turn numbers or clocks is ignored', () => {
    const ledger = new PetLedger(emptyPersist())
    expect(ledger.rewardTurn('s1', Number.NaN, 1000)).toBe(false)
    expect(ledger.rewardTurn('s1', 1, Number.NaN)).toBe(false)
    expect(ledger.rewardTurn('s1', 1, 1000)).toBe(true)
    expect(ledger.rewardTurn('s1', Number.POSITIVE_INFINITY, 2000)).toBe(false)
    expect(ledger.rewardLegacyTurn(Number.NaN)).toBe(false)
    expect(ledger.grantTreats(Number.NaN)).toBe(false)
    expect(ledger.grantTreats(Number.POSITIVE_INFINITY)).toBe(false)
    expect(ledger.spendTreats(Number.NaN).ok).toBe(false)
    expect(ledger.spendTreats(Number.POSITIVE_INFINITY).ok).toBe(false)
    expect(ledger.spendTreats(0.5).ok).toBe(false)
    expect(Number.isFinite(ledger.snapshot.treats.treats)).toBe(true)
    expect(settleTreatGrants(emptyTreatLedger(), Number.NaN, Number.NaN).gained).toBe(0)
  })
})

describe('persist, gameplay and manifest validation counterexamples', () => {
  it('operator loading a persisted file with array maps ignores them instead of importing numeric keys', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-persist-'))
    try {
      writeFileSync(join(dir, 'pet.json'), JSON.stringify({
        names: ['zero'],
        skins: ['skin-zero'],
        gameplay: [{ stats: [], currencies: [] }],
      }), 'utf8')
      const loaded = loadPetPersist(dir)
      expect(loaded.names).toEqual({})
      expect(loaded.skins).toEqual({})
      expect(loaded.gameplay).toEqual({})
      writeFileSync(join(dir, 'pet.json'), JSON.stringify({
        gameplay: { otter: { stats: [], currencies: [] } },
      }), 'utf8')
      const partial = loadPetPersist(dir)
      expect(partial.gameplay.otter?.stats).toEqual({})
      expect(partial.gameplay.otter?.currencies).toEqual({})
      writeFileSync(join(dir, 'pet.json'), JSON.stringify({ treats: { treats: 0.5 } }), 'utf8')
      expect(loadPetPersist(dir).treats.treats).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('operator parsing arbitrary gameplay objects gets undefined whenever any error is reported', () => {
    const rawArb = arb.oneOf(
      arb.constantFrom<unknown>(null, 1, 'x', [], {}, { unknown: true }),
      arb.record({ unknown: arb.string('abc', 1, 5) }),
      arb.record({ stats: arb.constantFrom<unknown>([], { mood: { max: -1 } }, { mood: { max: 'x' } }) }),
      arb.constantFrom<unknown>({ modes: { rest: { state: 'bogus', restore: { stat: 'nope', amount: 1, intervalMs: 1000 } } } }),
      arb.constantFrom<unknown>({ shop: { items: [{ id: 'x', label: 'X', price: -1, effects: [{ currency: 'coins', amount: 1 }] }] } }),
      arb.record({ passiveIncome: arb.constantFrom<unknown>({ currency: 'coins', amount: 0, intervalMs: 1 }, 'bad') }),
    )
    forAll(rawArb, (raw) => {
      const errors: string[] = []
      const parsed = parseGameplayManifest(raw, { stateNames: new Set(['idle']), error: message => errors.push(message) })
      if (errors.length > 0) expect(parsed).toBeUndefined()
      else if (parsed !== undefined) expect(errors).toEqual([])
    }, { seed: SEED + 6, runs: 200 })
  })

  it('operator parsing arbitrary sequence animation arrays keeps only all-known animations', () => {
    const known = new Set(['idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review'])
    const seqArb = arb.array(arb.constantFrom('idle', 'running', 'waving', 'not-an-animation', 'bogus', 'Tool'), 5, 8)
    forAll(seqArb, (sequence) => {
      const parsed = parsePetManifest({
        petManifestVersion: 2, id: 'seq-pet', displayName: 'Seq', license: 'MIT', renderer: 'sprite2d',
        sprite2d: { spritesheetPath: 'spritesheet.webp' },
        sequences: { thinking: sequence },
      }, 'test')
      expect(parsed.ok).toBe(true)
      if (!parsed.ok) return
      if (sequence.every(animation => known.has(animation))) {
        expect(parsed.manifest.sequences?.thinking).toEqual(sequence)
      } else {
        expect(parsed.manifest.sequences?.thinking).toBeUndefined()
      }
    }, { seed: SEED + 7, runs: 100 })
  })

  it('operator parsing arbitrary decoration durations accepts only an exact-length all-valid array', () => {
    const columns = 4
    const durationArb = arb.array(arb.constantFrom<unknown>(120, 0, -1, 1.5, 2001, 'x', Number.NaN, Number.POSITIVE_INFINITY), 0, 7)
    forAll(durationArb, (durations) => {
      const result = parseDecorationManifest({
        decorationManifestVersion: 1, id: 'whale', displayName: 'W', license: 'MIT',
        entry: 'whale.png', cell: { width: 64, height: 48 }, columns, frameMs: 140, durations,
        phases: { idle: 'hide' },
      }, 'decoration.json')
      expect(result.ok).toBe(true)
      if (!result.ok) return
      const valid = durations.length === columns
        && durations.every(value => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2000)
      if (valid) expect(result.manifest.durations).toEqual(durations)
      else expect(result.manifest.durations).toEqual([140, 140, 140, 140])
    }, { seed: SEED + 8, runs: 200 })
  })

  it('operator collecting references from arbitrary array FileReferences gets an error instead of an empty closure', () => {
    const items = arb.array(arb.constantFrom<unknown>('Moc', 'Textures', { Moc: 'a.moc3' }), 0, 5)
    forAll(items, (fileReferences) => {
      const result = collectModel3References({ FileReferences: fileReferences })
      expect(result.references).toEqual([])
      expect(result.errors.length).toBeGreaterThan(0)
    }, { seed: SEED + 9, runs: 100 })
  })
})

describe('registry scan, route and client counterexamples', () => {
  it('operator scanning a mixed numeric and named frame directory gets a deterministic total order', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-order-'))
    try {
      writeFrames2dPet(root, 'mixed', 'frames', ['frame_10.png', 'frame_1_final.png', 'frame_2.png'])
      const registry = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      const frames = registry.byId('mixed')!.frames2d!.tracks.idle!.frames
      expect(frames.map(url => url.split('/').pop())).toEqual(['frame_2.png', 'frame_10.png', 'frame_1_final.png'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('operator adding a frame file after a built-in frames2d scan sees it on the next load', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-watch-'))
    try {
      const dir = join(root, 'assets', 'watcher')
      writeFrames2dPet(root, 'watcher', 'frames', ['f_1.png'])
      const first = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      expect(first.byId('watcher')!.frames2d!.tracks.idle!.frames).toHaveLength(1)
      writeFileSync(join(dir, 'frames', 'idle', 'f_2.png'), pngHeader(10, 10))
      const second = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      expect(second.byId('watcher')!.frames2d!.tracks.idle!.frames).toHaveLength(2)
      writeFileSync(join(dir, 'pet.json'), JSON.stringify({
        petManifestVersion: 2, id: 'watcher', displayName: 'Renamed Watcher', license: 'MIT', renderer: 'frames2d',
        frames2d: { dir: 'frames', tracks: { idle: {} }, phases: { idle: 'idle' } },
      }), 'utf8')
      const third = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      expect(third.byId('watcher')!.displayName).toBe('Renamed Watcher')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('operator editing a built-in live2d model closure sees the new references on the next load', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-live2d-watch-'))
    try {
      const dir = join(root, 'assets', 'watcher-live')
      mkdirSync(join(dir, 'tex'), { recursive: true })
      writeFileSync(join(dir, 'pet.json'), JSON.stringify({
        petManifestVersion: 2, id: 'watcher-live', displayName: 'Watcher Live', license: 'MIT', renderer: 'live2d',
        live2d: { model: 'm.model3.json', motions: { idle: 'Idle' } },
      }), 'utf8')
      const model = (textures: string[]) => JSON.stringify({ FileReferences: { Moc: 'a.moc3', Textures: textures } })
      writeFileSync(join(dir, 'm.model3.json'), model(['tex/a.png']), 'utf8')
      writeFileSync(join(dir, 'a.moc3'), Buffer.from([1]))
      writeFileSync(join(dir, 'tex', 'a.png'), pngHeader(8, 8))
      const first = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      expect(first.byId('watcher-live')!.servable).toContain('tex/a.png')
      writeFileSync(join(dir, 'm.model3.json'), model(['tex/a.png', 'tex/b.png']), 'utf8')
      writeFileSync(join(dir, 'tex', 'b.png'), pngHeader(8, 8))
      const second = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      expect(second.byId('watcher-live')!.servable).toContain('tex/b.png')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('operator requesting every frames2d frame URL gets the frame bytes even for space, percent and unicode names', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-urls-'))
    const home = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-urls-home-'))
    try {
      writeFrames2dPet(root, 'weird', 'frames', ['frame 1.png', 'fr%20ame.png', 'café.png'])
      const registry = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      const frames = registry.byId('weird')!.frames2d!.tracks.idle!.frames
      expect(frames).toHaveLength(3)
      expect(frames.some(url => url.includes('%20'))).toBe(true)
      expect(frames.some(url => url.includes('%25'))).toBe(true)
      const ctx = new Context()
      const service = new PetService(ctx, { persistDir: home, registry })
      const assetRoute = makePetRoutes({ service, ctx }).find(route => route.path === '/pet')!
      for (const url of frames) {
        const response = await hit(assetRoute, url)
        expect(response.status).toBe(200)
        expect((response.body as Buffer).byteLength).toBeGreaterThan(0)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('operator requesting a synthesized pet manifest larger than the manifest cap gets 413', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-cap-'))
    const home = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-cap-home-'))
    try {
      const ctx = new Context()
      const registry = loadPetRegistry({
        packageRoot: join(root, 'missing'),
        petsDir: '',
        dshPetsDir: '',
        extra: [{ id: 'extra-pet', displayName: 'Extra '.repeat(40), spritesheetPath: 'spritesheet.webp' }],
      })
      const service = new PetService(ctx, { persistDir: home, registry })
      const routes = makePetRoutes({ service, ctx, assetCaps: { manifest: 32, image: 1024, model: 1024 } })
      const assetRoute = routes.find(route => route.path === '/pet')!
      const oversized = await hit(assetRoute, '/pet/extra-pet/pet.json')
      expect(oversized.status).toBe(413)
      const wideRoutes = makePetRoutes({ service, ctx, assetCaps: { manifest: 4096, image: 4096, model: 4096 } })
      const wideRoute = wideRoutes.find(route => route.path === '/pet')!
      const served = await hit(wideRoute, '/pet/extra-pet/pet.json')
      expect(served.status).toBe(200)
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('operator validating arbitrary frames2d durations rejects non-finite and over-range values', () => {
    const durationArb = arb.constantFrom(120, 0, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2_147_483_648, 2_147_483_647, Number.MAX_VALUE)
    forAll(durationArb, (duration) => {
      const config = { tracks: { idle: { frames: ['/pet/x/1.webp'], durations: [duration], loop: true } }, phases: { idle: 'idle' } }
      if (Number.isFinite(duration) && duration > 0 && duration <= 2_147_483_647) {
        expect(frames2dRenderer.validateConfig(config).tracks.idle?.durations).toEqual([duration])
      } else {
        expect(() => frames2dRenderer.validateConfig(config)).toThrow()
      }
    }, { seed: SEED + 10, runs: 100 })
  })

  it('operator resetting the work tick gate allows the next tick on any finite clock epoch', () => {
    const input = arb.record({
      start: arb.constantFrom(-1e9, -1, 0, 1, 999, 1000, 59_999, 1e12),
      tickMs: arb.constantFrom<number | undefined>(undefined, -5, 0, 500, 1000, 10_000, 60_000, 120_000, Number.NaN, Number.POSITIVE_INFINITY),
    })
    forAll(input, ({ start, tickMs }) => {
      let clock = start
      const gate = createWorkTickGate(() => clock)
      expect(gate.allow(tickMs)).toBe(true)
      expect(gate.allow(tickMs)).toBe(false)
      gate.reset()
      expect(gate.allow(tickMs)).toBe(true)
      gate.reset()
      clock += workTickWindowMs(tickMs)
      expect(gate.allow(tickMs)).toBe(true)
    }, { seed: SEED + 11, runs: 200 })
    let clock = Number.NaN
    const gate = createWorkTickGate(() => clock)
    expect(gate.allow(10_000)).toBe(false)
    clock = 0
    expect(gate.allow(10_000)).toBe(true)
  })

  it('operator searching for a test command in grep patterns is not classified as running tests', () => {
    const patternArb = arb.string('abtnpes -_/', 1, 40)
    forAll(patternArb, (pattern) => {
      expect(looksLikeTestTool('grep', JSON.stringify({ pattern: 'pnpm test -- ' + pattern }))).toBe(false)
      expect(looksLikeTestTool('read', JSON.stringify({ file_path: '/repo/pytest/' + pattern }))).toBe(false)
    }, { seed: SEED + 12, runs: 100 })
    expect(looksLikeTestTool('bash', JSON.stringify({ command: 'pnpm test -- x' }))).toBe(true)
    expect(looksLikeTestTool('run_code', JSON.stringify({ code: 'pytest -q' }))).toBe(true)
    expect(looksLikeTestTool('bash', JSON.stringify({ command: 'echo hi', pattern: 'pytest' }))).toBe(false)
  })

  it('operator configuring display values with non-finite numbers keeps every clamped field finite', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-config-'))
    const home = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-config-home-'))
    try {
      writeSpritePet(root, 'config-pet')
      const ctx = new Context()
      const registry = loadPetRegistry({ packageRoot: root, petsDir: '', dshPetsDir: '' })
      const service = new PetService(ctx, { persistDir: home, registry })
      const before = (await service.state()).display
      const set = await service.setConfig({ size: Number.NaN, right: Number.POSITIVE_INFINITY, bottom: Number.NEGATIVE_INFINITY, bubbleScale: Number.NaN })
      expect(set.display.size).toBe(before.size)
      expect(set.display.right).toBe(before.right)
      expect(set.display.bottom).toBe(before.bottom)
      expect(set.display.bubbleScale).toBe(before.bubbleScale)
      service.applySettingsSection({
        visible: true, size: Number.NaN, right: Number.POSITIVE_INFINITY,
        bottom: Number.NEGATIVE_INFINITY, bubbleScale: Number.POSITIVE_INFINITY,
      })
      const after = (await service.state()).display
      expect(Number.isFinite(after.size)).toBe(true)
      expect(Number.isFinite(after.right)).toBe(true)
      expect(Number.isFinite(after.bottom)).toBe(true)
      expect(Number.isFinite(after.bubbleScale)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
      rmSync(home, { recursive: true, force: true })
    }
  })

  it('operator normalizing arbitrary remark lines is idempotent and free of edge whitespace', () => {
    forAll(arb.string('ab c', 0, 200), (text) => {
      const once = normalizePetRemarks({ pet: [text] })
      const twice = normalizePetRemarks(once)
      expect(twice).toEqual(once)
      const line = once?.pet?.[0]
      if (line !== undefined) {
        expect(line).toBe(line.trim())
        expect(line.length).toBeLessThanOrEqual(REMARK_LINE_MAX)
      }
    }, { seed: SEED + 20, runs: 200 })
  })

  it('operator round-tripping an overlong persisted name is idempotent and drops the cut trailing space', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-name-'))
    try {
      writeFileSync(join(dir, 'pet.json'), JSON.stringify({ names: { otter: 'a'.repeat(19) + ' b' } }), 'utf8')
      const first = loadPetPersist(dir)
      expect(first.names.otter).toBe('a'.repeat(19))
      savePetPersist(first, dir)
      const second = loadPetPersist(dir)
      expect(second).toEqual(first)
      savePetPersist(second, dir)
      expect(loadPetPersist(dir)).toEqual(second)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('operator collecting references from malformed Textures or Motions containers gets errors', () => {
    forAll(arb.constantFrom<unknown>('a.png', 7, true, { File: 'x' }), (textures) => {
      const result = collectModel3References({ FileReferences: { Textures: textures } })
      expect(result.errors.length).toBeGreaterThan(0)
    }, { seed: SEED + 21, runs: 50 })
    const motions = collectModel3References({ FileReferences: { Moc: 'a.moc3', Motions: ['x'] } })
    expect(motions.errors.length).toBeGreaterThan(0)
    expect(model3MotionGroups({ FileReferences: { Motions: ['x'] } })).toEqual([])
    expect(model3MotionGroups({ FileReferences: [] })).toEqual([])
  })

  it('operator starting a new step drops stale test call ids from the previous step', () => {
    const runtime = emptyProjectionRuntime()
    projectOfficialEvent({
      type: 'tool/call',
      data: { turn: 1, step: 1, callId: 'c1', name: 'bash', arguments: JSON.stringify({ command: 'pnpm test' }) },
    } as never, runtime, 1000)
    expect(runtime.testCalls.has('c1')).toBe(true)
    projectOfficialEvent({ type: 'step/start', data: { turn: 1, step: 2 } } as never, runtime, 2000)
    expect(runtime.testCalls.size).toBe(0)
    projectOfficialEvent({
      type: 'tool/call',
      data: { turn: 1, step: 2, callId: 'c1', name: 'bash', arguments: JSON.stringify({ command: 'echo ok' }) },
    } as never, runtime, 3000)
    expect(runtime.testCalls.has('c1')).toBe(false)
  })
})
