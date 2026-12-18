import { describe, expect, it } from 'vitest'
import { imageDimensions } from '../src/image-dimensions.ts'
import { collectModel3References, model3HitAreas, model3MotionGroups } from '../src/model3.ts'
import { parseDecorationManifest } from '../src/decoration.ts'
import { PET_ACTIVITY_PHASES, parsePetManifest, safeManifestPath } from '../src/manifest-v2.ts'
import { resolvePetManifest } from '../src/registry.ts'
import { REMARK_KINDS } from '../src/remarks.ts'
import {
  PANEL_ACTIONS,
  PANEL_LABEL_KEYS,
  PANEL_STAT_KEYS,
  mergeVoicePacks,
  normalizeVoicePack,
} from '../src/voice-pack.ts'
import {
  STATUS_POOLS,
  STATUS_SCENES,
  TOOL_CATEGORIES,
  TOOL_POOLS,
  TOOL_REMAINING_POOL,
  WHISPER_CATEGORIES,
  WHISPER_CATEGORY_POOLS,
  WHISPER_RESULTS,
  WHISPER_RESULT_POOLS,
  WhisperEngine,
  toolArgHint,
  toolCategory,
  whisperCategoryOf,
  type ToolCategory,
  type WhisperCategory,
  type WhisperResult,
} from '../src/chatter.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED_PATH = 0x11aa22bb
const SEED_MANIFEST = 0x22bb33cc
const SEED_REGISTRY = 0x33cc44dd
const SEED_DECORATION = 0x44dd55ee
const SEED_MODEL3 = 0x55ee66ff
const SEED_DIMENSIONS = 0x66ff7700
const SEED_VOICE = 0x77008811
const SEED_MERGE = 0x88119922
const SEED_TOOLNAME = 0x9922aa33
const SEED_HINT = 0xaa33bb44
const SEED_WHISPER = 0xbb44cc55

const ANIMATIONS = ['idle', 'running-right', 'running-left', 'waving', 'jumping', 'failed', 'waiting', 'running', 'review']

function safeSegment(segment: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(segment)
}

describe('manifest-v2 invariants', () => {
  it('author normalizing arbitrary manifest paths gets either undefined or an idempotent safe relative path', () => {
    // Given path-like strings assembled from safe and unsafe segments
    const atoms = ['', '.', '..', 'a', 'b.png', 'bad name', 'C:', 'x\\y', '中']
    const candidates: string[] = ['', '/', '//', 'a/', './', '/a', 'a//b', 'http://x/a', 'a\\b', 'a b']
    for (const left of atoms) {
      for (const right of atoms) candidates.push(left + '/' + right)
    }
    // When each candidate is normalized
    for (const candidate of candidates) {
      const out = safeManifestPath(candidate)
      // Then an accepted path is normalized, safe and idempotent
      if (out === undefined) continue
      expect(out.startsWith('/')).toBe(false)
      expect(out.endsWith('/')).toBe(false)
      expect(out.includes('\\')).toBe(false)
      for (const segment of out.split('/')) {
        expect(segment).not.toBe('')
        expect(segment).not.toBe('.')
        expect(segment).not.toBe('..')
        expect(safeSegment(segment)).toBe(true)
      }
      expect(safeManifestPath(out)).toBe(out)
    }
    for (const bad of ['/etc/passwd', '../evil.png', 'a\\b.png', 'https://evil.example/x.png', 'a/bad name.png', '.', 'a/./b.png', '', ' ']) {
      expect(safeManifestPath(bad)).toBeUndefined()
    }
    expect(safeManifestPath('spritesheet.webp')).toBe('spritesheet.webp')
    expect(safeManifestPath('motions//idle.motion3.json')).toBe('motions/idle.motion3.json')
  })

  it('author parsing arbitrary v2 manifest mutations never gets a manifest that breaks the v2 structural contract', () => {
    // Given randomized v2 manifests with invalid ids, paths, blocks and sequences
    const input = arb.record({
      renderer: arb.constantFrom<'sprite2d' | 'live2d' | 'frames2d'>('sprite2d', 'live2d', 'frames2d'),
      id: arb.constantFrom('ok-pet', 'ok-pet', 'Bad_Id', '', 'a'.repeat(70)),
      displayName: arb.constantFrom('Pet', 'Pet', '  ', ''),
      license: arb.constantFrom<string | undefined>('MIT', 'MIT', undefined),
      version: arb.constantFrom<unknown>(2, 2, 2, 3, '2'),
      unknown: arb.boolean(),
      mixed: arb.boolean(),
      spritePath: arb.constantFrom('spritesheet.webp', 'spritesheet.webp', '../evil.webp', '/abs.webp'),
      liveModel: arb.constantFrom('m.model3.json', 'm.model3.json', 'm.json', '../m.model3.json'),
      liveMotions: arb.constantFrom('valid', 'valid', 'no-idle', 'missing'),
      liveScale: arb.constantFrom(1, 10, 0, -1, 11),
      framesState: arb.constantFrom('valid', 'valid', 'bad-phase', 'dangling', 'empty-track', 'bad-name'),
      seqState: arb.constantFrom('none', 'valid', 'valid', 'short', 'bad-phase', 'bad-type'),
    })
    // When the manifest is parsed
    forAll(input, (g) => {
      const raw: Record<string, unknown> = {
        petManifestVersion: g.version,
        id: g.id,
        displayName: g.displayName,
        renderer: g.renderer,
      }
      if (g.license !== undefined) raw.license = g.license
      if (g.unknown) raw.mystery = true
      if (g.seqState === 'valid') raw.sequences = { thinking: ['running', 'running-right', 'running', 'running-left', 'waiting'] }
      else if (g.seqState === 'short') raw.sequences = { tool: ['running'] }
      else if (g.seqState === 'bad-phase') raw.sequences = { bogus: ['idle', 'idle', 'idle', 'idle', 'idle'] }
      else if (g.seqState === 'bad-type') raw.sequences = { idle: [1, 2, 3, 4, 5] }
      if (g.renderer === 'sprite2d') {
        raw.sprite2d = { spritesheetPath: g.spritePath }
      } else if (g.renderer === 'live2d') {
        const block: Record<string, unknown> = { model: g.liveModel, scale: g.liveScale }
        if (g.liveMotions === 'valid') block.motions = { idle: 'Idle' }
        else if (g.liveMotions === 'no-idle') block.motions = { thinking: 'Think' }
        raw.live2d = block
      } else {
        const block: Record<string, unknown> = { tracks: {}, phases: { idle: 'idle' } }
        if (g.framesState === 'valid') block.tracks = { idle: { frames: ['a.webp'], frameMs: [100], loop: true } }
        else if (g.framesState === 'bad-phase') { block.tracks = { idle: {} }; block.phases = { idle: 'ghost' } }
        else if (g.framesState === 'dangling') block.tracks = { idle: { frames: ['a.webp'], fallback: 'ghost' } }
        else if (g.framesState === 'bad-name') block.tracks = { Bad: { frames: ['a.webp'] } }
        raw.frames2d = block
      }
      if (g.mixed) {
        if (g.renderer === 'sprite2d') raw.live2d = { model: 'm.model3.json', motions: { idle: 'Idle' } }
        else raw.sprite2d = { spritesheetPath: 'x.webp' }
      }
      const result = parsePetManifest(raw, 'inv')
      // Then failures always carry an error diagnostic and successes satisfy the v2 contract
      if (!result.ok) {
        expect(result.diagnostics.some((d) => d.level === 'error')).toBe(true)
        return
      }
      const manifest = result.manifest
      expect(manifest.petManifestVersion).toBe(2)
      expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9-]*$/)
      expect(manifest.id.length).toBeLessThanOrEqual(64)
      expect(manifest.displayName.trim().length).toBeGreaterThan(0)
      expect((manifest.license ?? '').trim().length).toBeGreaterThan(0)
      expect(['sprite2d', 'live2d', 'frames2d']).toContain(manifest.renderer)
      const blocks = ['sprite2d', 'live2d', 'frames2d'] as const
      expect(blocks.filter((key) => manifest[key] !== undefined)).toEqual([manifest.renderer])
      if (manifest.renderer === 'sprite2d') {
        expect(safeManifestPath(manifest.sprite2d?.spritesheetPath)).toBe(manifest.sprite2d?.spritesheetPath)
      } else if (manifest.renderer === 'live2d') {
        expect(manifest.live2d?.model.endsWith('.model3.json')).toBe(true)
        expect(typeof manifest.live2d?.motions.idle).toBe('string')
        expect(manifest.live2d?.motions.idle.length).toBeGreaterThan(0)
        if (manifest.live2d?.scale !== undefined) {
          expect(manifest.live2d.scale).toBeGreaterThan(0)
          expect(manifest.live2d.scale).toBeLessThanOrEqual(10)
        }
      } else {
        const frames = manifest.frames2d!
        const trackNames = Object.keys(frames.tracks)
        expect(trackNames.length).toBeGreaterThanOrEqual(1)
        expect(trackNames.length).toBeLessThanOrEqual(64)
        expect(frames.phases.idle).toBeDefined()
        expect(trackNames).toContain(frames.phases.idle)
        for (const [name, track] of Object.entries(frames.tracks)) {
          expect(name.length).toBeLessThanOrEqual(32)
          const frameList = track.frames ?? []
          expect(frameList.length).toBeGreaterThanOrEqual(1)
          expect(frameList.length).toBeLessThanOrEqual(64)
          for (const frame of frameList) {
            expect(frame.includes('/')).toBe(false)
            expect(frame.includes('\\')).toBe(false)
            expect(frame.length).toBeGreaterThan(0)
          }
          if (track.frameMs !== undefined) {
            expect(track.frameMs.length).toBe(frameList.length)
            for (const ms of track.frameMs) {
              expect(Number.isInteger(ms)).toBe(true)
              expect(ms).toBeGreaterThanOrEqual(16)
              expect(ms).toBeLessThanOrEqual(5000)
            }
          }
          if (track.fallback !== undefined) expect(trackNames).toContain(track.fallback)
        }
        if (frames.skins !== undefined) {
          expect(frames.skins.length).toBeLessThanOrEqual(16)
          const ids = frames.skins.map((skin) => skin.id)
          expect(new Set(ids).size).toBe(ids.length)
          for (const skin of frames.skins) {
            expect(trackNames).toContain(skin.idleTrack)
            for (const action of skin.clickActions ?? []) {
              expect(trackNames).toContain(action.track)
              expect(action.probability).toBeGreaterThan(0)
              expect(action.probability).toBeLessThanOrEqual(1)
            }
          }
        }
      }
      if (manifest.sequences !== undefined) {
        expect(Object.keys(manifest.sequences)).toEqual(expect.arrayContaining([]))
        for (const [phase, list] of Object.entries(manifest.sequences)) {
          expect(PET_ACTIVITY_PHASES).toContain(phase)
          expect(Array.isArray(list)).toBe(true)
          expect(list!.length).toBeGreaterThanOrEqual(5)
          for (const item of list!) expect(typeof item).toBe('string')
        }
      }
    }, { seed: SEED_MANIFEST, runs: 250 })
  })
})

describe('registry invariants', () => {
  it('author resolving arbitrary legacy manifests gets either undefined or consistent geometry and track tables', () => {
    // Given random legacy manifests with wild geometry, paths and track durations
    const input = arb.record({
      id: arb.constantFrom('ok', 'ok', 'Bad Id', '', 'a'.repeat(70)),
      spritesheet: arb.constantFrom('spritesheet.webp', 'atlas/main.webp', '../evil.webp', '/abs.webp', 'a\\b.webp'),
      columns: arb.constantFrom<unknown>(undefined, 0, 1, 2, 8, 32, 33, 1.5),
      cellWidth: arb.constantFrom<unknown>(undefined, 0, 64, 2048, 2049, 3.7),
      cellHeight: arb.constantFrom<unknown>(undefined, 0, 48, 2048, 4096),
      frames: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined),
        arb.array(arb.constantFrom<unknown>(-1, 0, 1, 3, 9, 40, 1.5), 0, 12),
      ),
      durations: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined),
        arb.array(arb.constantFrom(0, -5, 100, 400, 1000), 0, 5),
      ),
      trackName: arb.constantFrom<'idle' | 'waving' | 'ghost'>('idle', 'waving', 'ghost'),
      sequences: arb.constantFrom('none', 'valid', 'valid', 'short', 'bad-anim'),
      remarks: arb.constantFrom('none', 'valid', 'valid', 'bad'),
    })
    // When the resolver runs
    forAll(input, (g) => {
      const raw: Record<string, unknown> = { id: g.id, displayName: 'X', spritesheetPath: g.spritesheet }
      if (g.columns !== undefined) raw.columns = g.columns
      if (g.cellWidth !== undefined || g.cellHeight !== undefined) raw.cell = { width: g.cellWidth, height: g.cellHeight }
      if (g.frames !== undefined) raw.frames = g.frames
      if (g.durations !== undefined) raw.tracks = { [g.trackName]: { durations: g.durations } }
      if (g.sequences === 'valid') raw.sequences = { thinking: ['running', 'running-right', 'running', 'running-left', 'waiting'] }
      else if (g.sequences === 'short') raw.sequences = { tool: ['running'] }
      else if (g.sequences === 'bad-anim') raw.sequences = { idle: ['bogus', 'bogus', 'bogus', 'bogus', 'bogus'] }
      if (g.remarks === 'valid') raw.remarks = { pet: ['hi'] }
      else if (g.remarks === 'bad') raw.remarks = 'nope'
      const entry = resolvePetManifest(raw, '/tmp/dsh-pet-inv')
      if (entry === undefined) return
      // Then identity, path and geometry stay inside the resolver contract
      expect(entry.id).toMatch(/^[a-z0-9][a-z0-9-]*$/)
      expect(entry.spritesheetPath.startsWith('/')).toBe(false)
      expect(entry.spritesheetPath.includes('\\')).toBe(false)
      expect(entry.spritesheetPath.split('/')).not.toContain('..')
      expect(Number.isInteger(entry.columns)).toBe(true)
      expect(entry.columns).toBeGreaterThanOrEqual(1)
      expect(entry.columns).toBeLessThanOrEqual(32)
      for (const side of [entry.cell.width, entry.cell.height]) {
        expect(Number.isInteger(side)).toBe(true)
        expect(side).toBeGreaterThanOrEqual(1)
        expect(side).toBeLessThanOrEqual(2048)
      }
      expect(entry.rows.length).toBe(9)
      for (const row of entry.rows) {
        expect(Number.isInteger(row)).toBe(true)
        expect(row).toBeGreaterThanOrEqual(1)
      }
      expect(Object.keys(entry.tracks).sort()).toEqual([...ANIMATIONS].sort())
      for (const track of Object.values(entry.tracks)) {
        const count = track.frames.length
        expect(count).toBeGreaterThanOrEqual(1)
        expect(count).toBeLessThanOrEqual(entry.columns)
        expect(track.frames).toEqual(Array.from({ length: count }, (_, index) => index))
        expect(track.durations.length).toBe(count)
        for (const duration of track.durations) {
          expect(Number.isFinite(duration)).toBe(true)
          expect(duration).toBeGreaterThan(0)
        }
        expect(typeof track.loop).toBe('boolean')
        if (track.fallback !== undefined) expect(ANIMATIONS).toContain(track.fallback)
      }
      if (entry.sequences !== undefined) {
        for (const [phase, list] of Object.entries(entry.sequences)) {
          expect(PET_ACTIVITY_PHASES).toContain(phase)
          expect(list!.length).toBeGreaterThanOrEqual(5)
          for (const animation of list!) expect(ANIMATIONS).toContain(animation)
        }
      }
      if (entry.remarks !== undefined) {
        for (const key of Object.keys(entry.remarks)) expect(REMARK_KINDS).toContain(key)
      }
    }, { seed: SEED_REGISTRY, runs: 200 })
  })
})

describe('decoration invariants', () => {
  it('author parsing arbitrary decoration descriptors gets either rejection or a bounded manifest', () => {
    // Given descriptors with wild versions, geometry, entries and phases
    const input = arb.record({
      version: arb.constantFrom(1, 1, 1, 2),
      id: arb.constantFrom('whale', 'whale', 'Bad Id', ''),
      license: arb.constantFrom<string | undefined>('MIT', 'MIT', '', 'x'.repeat(129), undefined),
      entry: arb.constantFrom('frames.png', 'frames.webp', 'a/b.png', '../evil.png', '/abs.png', 'a.svg', 'x\\y.png', ''),
      cellWidth: arb.constantFrom<unknown>(undefined, 0, 1, 64, 256, 257, 3.5),
      cellHeight: arb.constantFrom<unknown>(undefined, 0, 48, 256, 300),
      columns: arb.constantFrom<unknown>(undefined, 0, 1, 4, 16, 17, 2.5),
      durations: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined),
        arb.array(arb.constantFrom<unknown>(0, 1, 100, 2000, 2001, 'x'), 0, 6),
      ),
      frameMs: arb.constantFrom<unknown>(undefined, 0, 120, 2000, 3000),
      loop: arb.oneOf<unknown>(arb.boolean(), arb.constantFrom('yes')),
      phases: arb.constantFrom('valid', 'valid', 'hide-all', 'bad-segment', 'unknown-phase', 'nonobject'),
    })
    // When the descriptor is parsed
    forAll(input, (g) => {
      const raw: Record<string, unknown> = {
        decorationManifestVersion: g.version,
        id: g.id,
        entry: g.entry,
        cell: { width: g.cellWidth, height: g.cellHeight },
        columns: g.columns,
      }
      if (g.license !== undefined) raw.license = g.license
      if (g.durations !== undefined) raw.durations = g.durations
      if (g.frameMs !== undefined) raw.frameMs = g.frameMs
      raw.loop = g.loop
      if (g.phases === 'valid') raw.phases = { idle: 'hide', thinking: { from: 0, to: 0 } }
      else if (g.phases === 'hide-all') raw.phases = { idle: 'hide' }
      else if (g.phases === 'bad-segment') raw.phases = { thinking: { from: 99, to: 99 } }
      else if (g.phases === 'unknown-phase') raw.phases = { bogus: { from: 0, to: 0 } }
      else raw.phases = ['bad']
      const verdict = parseDecorationManifest(raw, 'inv')
      // Then rejections carry errors and accepted manifests stay inside every bound
      if (!verdict.ok) {
        expect(verdict.diagnostics.some((d) => d.level === 'error')).toBe(true)
        return
      }
      const manifest = verdict.manifest
      expect(manifest.decorationManifestVersion).toBe(1)
      expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9-]*$/)
      expect(manifest.id.length).toBeLessThanOrEqual(64)
      expect(manifest.license.length).toBeGreaterThanOrEqual(1)
      expect(manifest.license.length).toBeLessThanOrEqual(128)
      expect(manifest.entry.startsWith('/')).toBe(false)
      expect(manifest.entry.includes('\\')).toBe(false)
      const entrySegments = manifest.entry.split('/')
      for (const segment of entrySegments) {
        expect(segment).not.toBe('')
        expect(segment).not.toBe('.')
        expect(segment).not.toBe('..')
        expect(safeSegment(segment)).toBe(true)
      }
      const last = entrySegments[entrySegments.length - 1]!
      expect(['.png', '.webp']).toContain(last.slice(last.lastIndexOf('.')))
      for (const side of [manifest.cell.width, manifest.cell.height]) {
        expect(Number.isInteger(side)).toBe(true)
        expect(side).toBeGreaterThanOrEqual(1)
        expect(side).toBeLessThanOrEqual(256)
      }
      expect(Number.isInteger(manifest.columns)).toBe(true)
      expect(manifest.columns).toBeGreaterThanOrEqual(1)
      expect(manifest.columns).toBeLessThanOrEqual(16)
      expect(manifest.durations.length).toBe(manifest.columns)
      for (const duration of manifest.durations) {
        expect(Number.isInteger(duration)).toBe(true)
        expect(duration).toBeGreaterThanOrEqual(1)
        expect(duration).toBeLessThanOrEqual(2000)
      }
      expect(typeof manifest.loop).toBe('boolean')
      expect(manifest.displayName.length).toBeGreaterThanOrEqual(1)
      expect(manifest.displayName.length).toBeLessThanOrEqual(64)
      for (const [phase, bind] of Object.entries(manifest.phases)) {
        expect(PET_ACTIVITY_PHASES).toContain(phase)
        if (bind === 'hide') continue
        expect(bind).toBeDefined()
        expect(Number.isInteger(bind.from)).toBe(true)
        expect(Number.isInteger(bind.to)).toBe(true)
        expect(bind.from).toBeGreaterThanOrEqual(0)
        expect(bind.to).toBeLessThan(manifest.columns)
        expect(bind.from).toBeLessThanOrEqual(bind.to)
      }
    }, { seed: SEED_DECORATION, runs: 200 })
  })
})

describe('model3 invariants', () => {
  it('author collecting arbitrary model3 references gets a sorted unique safe closure or explicit errors', () => {
    // Given arbitrary model3 roots and FileReferences containers
    const refString = arb.constantFrom('a.model3.json', 'textures/t.png', '../evil.png', '/abs.png', 'a\\b.png', 'http://x/y', '', 'ok/ref.json')
    const input = arb.record({
      rootKind: arb.constantFrom('object', 'object', 'array', 'null', 'string'),
      fileRefsKind: arb.constantFrom('object', 'object', 'array', 'null', 'string'),
      moc: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined), refString),
      textures: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined), arb.array(refString, 0, 3), refString),
      expressions: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined),
        arb.array(arb.record({ File: refString }), 0, 2),
        refString,
      ),
      motions: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined),
        arb.record({ idle: arb.array(arb.record({ File: refString }), 0, 2), broken: arb.constantFrom<unknown>(7, 'x', refString) }),
      ),
      physics: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined), refString),
      hitAreas: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined),
        arb.array(arb.oneOf<unknown>(arb.string('abc ', 0, 5), arb.constantFrom<unknown>(null, 7)), 0, 3),
      ),
    })
    // When references and diagnostic views are extracted
    forAll(input, (g) => {
      let model3: unknown
      if (g.rootKind === 'null') model3 = null
      else if (g.rootKind === 'string') model3 = 'nope'
      else if (g.rootKind === 'array') model3 = []
      else if (g.fileRefsKind === 'null') model3 = { FileReferences: null }
      else if (g.fileRefsKind === 'string') model3 = { FileReferences: 'nope' }
      else if (g.fileRefsKind === 'array') model3 = { FileReferences: [] }
      else {
        const refs: Record<string, unknown> = {}
        if (g.moc !== undefined) refs.Moc = g.moc
        if (g.textures !== undefined) refs.Textures = g.textures
        if (g.expressions !== undefined) refs.Expressions = g.expressions
        if (g.motions !== undefined) refs.Motions = g.motions
        if (g.physics !== undefined) refs.Physics = g.physics
        model3 = { FileReferences: refs, HitAreas: g.hitAreas }
      }
      const result = collectModel3References(model3)
      // Then references stay sorted, unique and safe while helper views stay sorted strings
      expect(Array.isArray(result.references)).toBe(true)
      expect(Array.isArray(result.errors)).toBe(true)
      expect(result.references).toEqual([...result.references].sort())
      expect(new Set(result.references).size).toBe(result.references.length)
      for (const reference of result.references) {
        expect(reference.includes('\\')).toBe(false)
        expect(reference.startsWith('/')).toBe(false)
        expect(safeManifestPath(reference)).toBe(reference)
      }
      for (const error of result.errors) expect(typeof error).toBe('string')
      const groups = model3MotionGroups(model3)
      expect(groups).toEqual([...groups].sort())
      for (const group of groups) expect(typeof group).toBe('string')
      const hitAreas = model3HitAreas(model3)
      expect(hitAreas).toEqual([...hitAreas].sort())
      for (const area of hitAreas) expect(typeof area).toBe('string')
    }, { seed: SEED_MODEL3, runs: 200 })
  })
})

describe('image-dimensions invariants', () => {
  it('author probing arbitrary image headers decodes only matching dimensions', () => {
    // Given generated PNG, WebP and raw byte buffers
    const input = arb.record({
      format: arb.constantFrom('png', 'vp8x', 'vp8l', 'vp8', 'raw'),
      width: arb.integer(0, 16_383),
      height: arb.integer(0,16_383),
      extra: arb.bytes(0, 40),
    })
    // When the header is decoded
    forAll(input, ({ format, width, height, extra }) => {
      if (format === 'raw') {
        const dims = imageDimensions(Buffer.from(extra))
        if (dims !== undefined) {
          expect(Number.isInteger(dims.width)).toBe(true)
          expect(Number.isInteger(dims.height)).toBe(true)
          expect(dims.width).toBeGreaterThanOrEqual(0)
          expect(dims.height).toBeGreaterThanOrEqual(0)
        }
        return
      }
      if (format === 'png') {
        const buf = Buffer.alloc(24)
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
        buf.write('IHDR', 12, 'ascii')
        buf.writeUInt32BE(width, 16)
        buf.writeUInt32BE(height, 20)
        expect(imageDimensions(buf)).toEqual({ width, height })
      } else if (format === 'vp8x') {
        const buf = Buffer.alloc(30)
        buf.write('RIFF', 0, 'ascii')
        buf.write('WEBP', 8, 'ascii')
        buf.write('VP8X', 12, 'ascii')
        buf.writeUIntLE(width, 24, 3)
        buf.writeUIntLE(height, 27, 3)
        expect(imageDimensions(buf)).toEqual({ width: width + 1, height: height + 1 })
      } else if (format === 'vp8l') {
        const buf = Buffer.alloc(25)
        buf.write('RIFF', 0, 'ascii')
        buf.write('WEBP', 8, 'ascii')
        buf.write('VP8L', 12, 'ascii')
        buf.writeUInt32LE((width & 0x3fff) | ((height & 0x3fff) << 14), 21)
        expect(imageDimensions(buf)).toEqual({ width: (width & 0x3fff) + 1, height: (height & 0x3fff) + 1 })
      } else {
        const buf = Buffer.alloc(30)
        buf.write('RIFF', 0, 'ascii')
        buf.write('WEBP', 8, 'ascii')
        buf.write('VP8 ', 12, 'ascii')
        buf.writeUInt16LE(width & 0x3fff, 26)
        buf.writeUInt16LE(height & 0x3fff, 28)
        expect(imageDimensions(buf)).toEqual({ width: width & 0x3fff, height: height & 0x3fff })
      }
    }, { seed: SEED_DIMENSIONS, runs: 200 })
  })
})

describe('voice-pack invariants', () => {
  it('author normalizing arbitrary voice packs gets only bounded and allow-listed content', () => {
    // Given voice pack trees with arbitrary pools, panels and rank ladders
    const poolRaw = arb.oneOf<unknown>(
      arb.string('abc 中文～{}', 0, 20),
      arb.array(arb.oneOf<unknown>(arb.string('abc 中文～{}', 0, 200), arb.constantFrom<unknown>(1, null)), 0, 70),
      arb.constantFrom<unknown>(7, null, undefined),
    )
    const input = arb.record({
      status: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 7, null), arb.record({ done: poolRaw, prepare: poolRaw, bogus: poolRaw })),
      tools: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 'x'), arb.record({ shell: poolRaw, read: poolRaw, bogus: poolRaw })),
      toolRemaining: poolRaw,
      whispers: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined, 7),
        arb.record({ categories: poolRaw, results: poolRaw, generic: poolRaw, bogus: poolRaw }),
      ),
      panel: arb.oneOf<unknown>(
        arb.constantFrom<unknown>(undefined, 7),
        arb.record({
          labels: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 7), arb.record({ feed: arb.string('ab{}～ ', 0, 60), bogus: arb.constantFrom('x') })),
          stats: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 7), arb.record({ rank: arb.string('ab{}～ ', 0, 120), treats: arb.constantFrom('x') })),
          actions: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 7), arb.array(arb.constantFrom<unknown>('feed', 'hide', 'rename', 'bogus', 3), 0, 6)),
          ranks: arb.oneOf<unknown>(
            arb.constantFrom<unknown>(undefined, 7),
            arb.array(arb.record({
              min: arb.constantFrom(0, 1, -1, 1.5),
              name: arb.string('abc ', 0, 30),
              nameEn: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined), arb.string('abc ', 0, 30)),
            }), 0, 3),
          ),
        }),
      ),
      remarks: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 7), arb.record({ pet: poolRaw, feed: poolRaw })),
      ranks: arb.oneOf<unknown>(arb.constantFrom<unknown>(undefined, 7), arb.record({ '0': arb.string('abc ', 0, 100), '25': arb.constantFrom<unknown>(3, '', 'x'.repeat(90)) })),
      version: arb.constantFrom(undefined, 1, 2),
    })
    // When the pack is normalized
    forAll(input, (raw) => {
      const pack = normalizeVoicePack(raw)
      if (pack === undefined) return
      // Then every retained pool, label, stat, action and ladder stays inside its contract
      for (const [key, pool] of Object.entries(pack.overrides.status ?? {})) {
        expect(STATUS_SCENES).toContain(key)
        expect(pool.length).toBeGreaterThanOrEqual(1)
        expect(pool.length).toBeLessThanOrEqual(64)
        for (const line of pool) {
          expect(line.length).toBeGreaterThanOrEqual(1)
          expect(line.length).toBeLessThanOrEqual(160)
        }
      }
      for (const [key, pool] of Object.entries(pack.overrides.tools ?? {})) {
        expect(TOOL_CATEGORIES).toContain(key)
        expect(pool.length).toBeGreaterThanOrEqual(1)
        expect(pool.length).toBeLessThanOrEqual(64)
        for (const line of pool) {
          expect(line.length).toBeGreaterThanOrEqual(1)
          expect(line.length).toBeLessThanOrEqual(160)
        }
      }
      if (pack.overrides.toolRemaining !== undefined) {
        expect(pack.overrides.toolRemaining.length).toBeGreaterThanOrEqual(1)
        expect(pack.overrides.toolRemaining.length).toBeLessThanOrEqual(64)
      }
      for (const [key, pool] of Object.entries(pack.overrides.whispers?.categories ?? {})) {
        expect(WHISPER_CATEGORIES).toContain(key)
        expect(pool.length).toBeLessThanOrEqual(64)
        for (const line of pool) expect(line.length).toBeLessThanOrEqual(160)
      }
      for (const [key, pool] of Object.entries(pack.overrides.whispers?.results ?? {})) {
        expect(WHISPER_RESULTS).toContain(key)
        expect(pool.length).toBeLessThanOrEqual(64)
        for (const line of pool) expect(line.length).toBeLessThanOrEqual(160)
      }
      for (const [key, line] of Object.entries(pack.panel?.labels ?? {})) {
        expect(PANEL_LABEL_KEYS).toContain(key)
        expect(line.length).toBeGreaterThanOrEqual(1)
        expect(line.length).toBeLessThanOrEqual(40)
      }
      for (const [key, line] of Object.entries(pack.panel?.stats ?? {})) {
        expect(PANEL_STAT_KEYS).toContain(key)
        expect(line.length).toBeGreaterThanOrEqual(1)
        expect(line.length).toBeLessThanOrEqual(80)
      }
      if (pack.panel?.actions !== undefined) {
        expect(new Set(pack.panel.actions).size).toBe(pack.panel.actions.length)
        for (const action of pack.panel.actions) expect(PANEL_ACTIONS).toContain(action)
        expect(pack.panel.actions).toEqual(PANEL_ACTIONS.filter((action) => pack.panel!.actions!.includes(action)))
      }
      if (pack.panel?.ranks !== undefined) {
        const ladder = pack.panel.ranks
        expect(ladder.length).toBeGreaterThanOrEqual(1)
        expect(ladder.length).toBeLessThanOrEqual(16)
        expect(ladder[0]!.min).toBe(0)
        for (let index = 0; index < ladder.length; index += 1) {
          const entry = ladder[index]!
          if (index > 0) expect(entry.min).toBeGreaterThan(ladder[index - 1]!.min)
          expect(entry.name.length).toBeGreaterThanOrEqual(1)
          expect(entry.name.length).toBeLessThanOrEqual(24)
          expect(entry.name).toBe(entry.name.trim())
        }
      }
      for (const [key, pool] of Object.entries(pack.remarks ?? {})) {
        expect(REMARK_KINDS).toContain(key)
        expect(pool.length).toBeGreaterThanOrEqual(1)
        expect(pool.length).toBeLessThanOrEqual(64)
        for (const line of pool) expect(line.length).toBeLessThanOrEqual(120)
      }
      for (const line of Object.values(pack.ranks ?? {})) {
        expect(line.length).toBeGreaterThanOrEqual(1)
        expect(line.length).toBeLessThanOrEqual(80)
      }
    }, { seed: SEED_VOICE, runs: 150 })
  })

  it('author merging voice pack layers follows per-key precedence except whole-replaced slots', () => {
    // Given two normalized layers built from random slot choices
    const layerSpec = arb.record({
      statusKey: arb.oneOf<string | undefined>(arb.constantFrom(undefined, 'done', 'thinking')),
      statusVal: arb.constantFrom('S1', 'S2'),
      toolsVal: arb.constantFrom('T1', 'T2'),
      toolRemaining: arb.oneOf<string | undefined>(arb.constantFrom(undefined, 'R1', 'R2')),
      labelKey: arb.constantFrom<'feed' | 'hide'>('feed', 'hide'),
      labelVal: arb.constantFrom('L1', 'L2'),
      statKey: arb.constantFrom<'rank' | 'treats'>('rank', 'treats'),
      statVal: arb.constantFrom('ST1', 'ST2'),
      actions: arb.constantFrom<undefined | string[]>(undefined, ['feed'], ['hide', 'feed'], []),
      ranks: arb.constantFrom<undefined | Array<{ min: number; name: string }>>(
        undefined,
        [{ min: 0, name: 'A' }],
        [{ min: 0, name: 'B' }, { min: 25, name: 'C' }],
      ),
      remarkVal: arb.constantFrom('M1', 'M2'),
      rankVal: arb.constantFrom('K1', 'K2'),
    })
    const input = arb.record({ first: layerSpec, second: layerSpec })
    // When the layers merge
    forAll(input, ({ first, second }) => {
      const make = (spec: typeof first) => {
        const raw: Record<string, unknown> = {
          tools: { shell: [spec.toolsVal] },
          panel: {
            labels: { [spec.labelKey]: spec.labelVal },
            stats: { [spec.statKey]: spec.statVal },
            ...(spec.actions === undefined ? {} : { actions: spec.actions }),
            ...(spec.ranks === undefined ? {} : { ranks: spec.ranks }),
          },
          remarks: { pet: [spec.remarkVal] },
          ranks: { '0': spec.rankVal },
        }
        if (spec.statusKey !== undefined) raw.status = { [spec.statusKey]: [spec.statusVal] }
        if (spec.toolRemaining !== undefined) raw.toolRemaining = [spec.toolRemaining]
        return normalizeVoicePack(raw)!
      }
      const a = make(first)
      const b = make(second)
      const merged = mergeVoicePacks(a, b)
      expect(merged).toBeDefined()
      if (merged === undefined) return
      // Then per-key slots layer while whole slots replace and undefined layers stay neutral
      const mergedStatus = a.overrides.status === undefined && b.overrides.status === undefined
        ? undefined
        : { ...a.overrides.status, ...b.overrides.status }
      expect(merged.overrides.status).toEqual(mergedStatus)
      expect(merged.overrides.tools).toEqual({ ...a.overrides.tools, ...b.overrides.tools })
      expect(merged.overrides.toolRemaining).toEqual(b.overrides.toolRemaining ?? a.overrides.toolRemaining)
      expect(merged.panel?.labels).toEqual({ ...a.panel?.labels, ...b.panel?.labels })
      expect(merged.panel?.stats).toEqual({ ...a.panel?.stats, ...b.panel?.stats })
      expect(merged.panel?.actions).toEqual(b.panel?.actions ?? a.panel?.actions)
      expect(merged.panel?.ranks).toEqual(b.panel?.ranks ?? a.panel?.ranks)
      expect(merged.remarks).toEqual({ ...a.remarks, ...b.remarks })
      expect(merged.ranks).toEqual({ ...a.ranks, ...b.ranks })
      const leftOnly = mergeVoicePacks(a, undefined)
      const rightOnly = mergeVoicePacks(undefined, b)
      expect(leftOnly?.overrides.status).toEqual(a.overrides.status)
      expect(rightOnly?.overrides.status).toEqual(b.overrides.status)
      expect(mergeVoicePacks(undefined, undefined)).toBeUndefined()
    }, { seed: SEED_MERGE, runs: 150 })
  })
})

describe('chatter invariants', () => {
  it('operator classifying arbitrary tool names gets a declared category and well-formed builtin pools', () => {
    // Given arbitrary tool names and every documented vocabulary table
    const names = arb.string('abcXYZ0123_-/ .mcp', 0, 30)
    // When names are classified case-insensitively
    forAll(names, (name) => {
      const category = toolCategory(name)
      expect(TOOL_CATEGORIES).toContain(category)
      expect(toolCategory(name.toUpperCase())).toBe(category)
      expect(WHISPER_CATEGORIES).toContain(whisperCategoryOf(category))
    }, { seed: SEED_TOOLNAME, runs: 200 })
    // Then every builtin pool is non-empty and uses only its allowed placeholders
    const placeholder = /\{[^{}]*\}/g
    for (const scene of STATUS_SCENES) {
      const pool = STATUS_POOLS[scene]
      expect(pool.length).toBeGreaterThan(0)
      for (const line of pool) expect(line.match(placeholder)).toBeNull()
    }
    for (const category of TOOL_CATEGORIES) {
      const pool = TOOL_POOLS[category]
      expect(pool.length).toBeGreaterThan(0)
      for (const line of pool) {
        for (const token of line.match(placeholder) ?? []) {
          expect(['{tool}', '{hint}']).toContain(token)
        }
      }
    }
    expect(TOOL_REMAINING_POOL.length).toBeGreaterThan(0)
    for (const line of TOOL_REMAINING_POOL) {
      for (const token of line.match(placeholder) ?? []) expect(token).toBe('{n}')
    }
    for (const category of WHISPER_CATEGORIES) expect(WHISPER_CATEGORY_POOLS[category].length).toBeGreaterThan(0)
    for (const result of WHISPER_RESULTS) expect(WHISPER_RESULT_POOLS[result].length).toBeGreaterThan(0)
    const expectedCategories: Record<ToolCategory, WhisperCategory> = {
      read: 'reading', write: 'editing', edit: 'editing', shell: 'running', grep: 'reading', find: 'reading',
      ls: 'reading', webSearch: 'searching', webFetch: 'searching', mcp: 'searching', memory: 'searching',
      subagent: 'delegating', todo: 'delegating', browser: 'browsing', git: 'git', ask: 'generic', generic: 'generic',
    }
    for (const category of TOOL_CATEGORIES) expect(whisperCategoryOf(category)).toBe(expectedCategories[category])
  })

  it('operator hinting arbitrary tool arguments gets undefined or a compact non-empty hint', () => {
    // Given tool names and arbitrary raw or JSON argument payloads
    const toolName = arb.constantFrom('bash', 'read', 'grep', 'web_search', 'ls', 'run_code', 'generic')
    const argsValue = arb.oneOf<unknown>(
      arb.constantFrom<unknown>(null, 1, 'x', []),
      arb.record({
        command: arb.oneOf<unknown>(arb.string('ab c/', 0, 60), arb.constantFrom(7)),
        file_path: arb.string('a/b/c.ts', 0, 40),
        pattern: arb.string('abc ', 0, 20),
      }),
      arb.record({ query: arb.string('hello 中文', 0, 40) }),
    )
    const rawArgs = arb.oneOf<string>(
      arb.string('not-json {}[]', 0, 20),
      arb.map(argsValue, (value) => JSON.stringify(value)),
    )
    const input = arb.record({ toolName, argsText: rawArgs })
    // When the hint is derived
    forAll(input, ({ toolName: name, argsText }) => {
      const hint = toolArgHint(name, argsText)
      // Then it is either absent or compact, trimmed and within the 28 character cap
      if (hint === undefined) return
      expect(typeof hint).toBe('string')
      expect(hint.length).toBeGreaterThanOrEqual(1)
      expect(hint.length).toBeLessThanOrEqual(28)
      expect(hint).toBe(hint.trim())
      expect(hint.includes('\n')).toBe(false)
      expect(hint.includes('  ')).toBe(false)
    }, { seed: SEED_HINT, runs: 200 })
  })

  it('operator sees whisper cooldown and rotation match a reference model', () => {
    // Given a provider with rotating, muted and two-line pools
    const provider = () => ({
      whispers: {
        categories: { thinking: ['t0', 't1', 't2'], writing: ['w0', 'w1'], running: [] },
        results: { pass: ['p0', 'p1'], fail: [], done: ['d0'] },
      },
    })
    const stepArb = arb.constantFrom(0, 1000, 2500, 4999, 5000, 5001, 8999, 9000, 9001, 20_000)
    interface WhisperOp { call: 'feed' | 'result'; key: string; step: number }
    const opArb = arb.array(arb.oneOf<WhisperOp>(
      arb.record({ call: arb.constantFrom<'feed'>('feed'), key: arb.constantFrom('thinking', 'writing', 'running'), step: stepArb }),
      arb.record({ call: arb.constantFrom<'result'>('result'), key: arb.constantFrom('pass', 'fail', 'done'), step: stepArb }),
    ), 1, 20)
    // When operations run against the engine and a reference model
    forAll(opArb, (ops) => {
      const engine = new WhisperEngine(provider)
      let now = 1000
      let lastSpokenAt = Number.NEGATIVE_INFINITY
      const categoryCursor = new Map<string, number>()
      const resultCursor = new Map<string, number>()
      const pools = provider().whispers
      for (const op of ops) {
        now += op.step
        const cooldown = op.call === 'feed' ? 9000 : 5000
        const pool = op.call === 'feed'
          ? (pools.categories as Record<string, readonly string[] | undefined>)[op.key] ?? []
          : (pools.results as Record<string, readonly string[] | undefined>)[op.key] ?? []
        let expected: string | undefined
        if (now - lastSpokenAt >= cooldown && pool.length > 0) {
          const cursor = op.call === 'feed' ? categoryCursor : resultCursor
          const index = (cursor.get(op.key) ?? 0) % pool.length
          cursor.set(op.key, index + 1)
          expected = pool[index]
          lastSpokenAt = now
        }
        const actual = op.call === 'feed'
          ? engine.feed(op.key as WhisperCategory, now)
          : engine.result(op.key as WhisperResult, now)
        expect(actual).toBe(expected)
      }
    }, { seed: SEED_WHISPER, runs: 150 })
  })
})
