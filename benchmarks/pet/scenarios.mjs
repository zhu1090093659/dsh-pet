// Pet plugin benchmark scenarios. Fixtures are synthetic or the repository's own
// built-in assets; no user home, credential, or network is touched.

import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { parsePetManifest } from '../../src/manifest-v2.ts'
import { loadPetRegistry, petEntryView, resolvePetManifest } from '../../src/registry.ts'
import { PetService } from '../../src/service.ts'
import { makePetRoutes } from '../../src/routes.ts'
import { emptyProjectionRuntime, projectOfficialEvent } from '../../src/event-projection.ts'
import { mergeVoicePacks, normalizeVoicePack } from '../../src/voice-pack.ts'
import { parseDecorationManifest } from '../../src/decoration.ts'
import { initialGameplayState, settleGameplay } from '../../src/gameplay.ts'
import { affinityViewOf, emptyAffinity, defaultAffinityConfig } from '../../src/affinity.ts'
import { createSequenceTimeline } from '../../src/client/sequences.ts'
import { emptyPersist, loadPetPersist, savePetPersist } from '../../src/persist.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const NOW = 1_800_000_000_000

const tmpRoots = []
function tempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tmpRoots.push(dir)
  return dir
}
export function cleanupBenchFixtures() {
  for (const dir of tmpRoots.splice(0)) rmSync(dir, { recursive: true, force: true })
}

const builtinRaws = readdirSync(join(ROOT, 'assets'))
  .filter(name => !name.startsWith('.'))
  .map(name => join(ROOT, 'assets', name, 'pet.json'))
  .filter(file => { try { readFileSync(file); return true } catch { return false } })
  .sort()
  .map(file => JSON.parse(readFileSync(file, 'utf8')))

const registry = loadPetRegistry({ packageRoot: ROOT, petsDir: '', dshPetsDir: '' })
const serviceDir = tempDir('dsh-pet-bench-service-')
const ctx = new Context()
const service = new PetService(ctx, { persistDir: serviceDir, registry })
const routes = makePetRoutes({ service, ctx, runtimeDir: tempDir('dsh-pet-bench-runtime-') })
const assetRoute = routes.find(route => route.path === '/pet')
const stateRoute = routes.find(route => route.path === '/api/pet/state')

function makeRes() {
  let resolveEnd
  const done = new Promise(resolve => { resolveEnd = resolve })
  const res = {
    status: 0,
    headers: {},
    body: undefined,
    writeHead(status, headers) { res.status = status; res.headers = headers ?? {} },
    end(body) { res.body = body; resolveEnd(res) },
  }
  return { res, done }
}

async function hit(route, url, headers = {}) {
  const { res, done } = makeRes()
  const req = {
    method: 'GET',
    url,
    headers: { host: '127.0.0.1:8099', ...headers },
    socket: { remoteAddress: '127.0.0.1' },
  }
  const ret = route.handler(req, res)
  if (ret !== undefined && typeof ret.then === 'function') await ret
  await done
  return res
}

const ATLAS_URL = '/pet/whale-girl-refined/spritesheet.webp'
const jyn = registry.byId('jyn')
const frameUrls = (jyn.frames2d?.tracks.idle?.frames ?? []).slice(0, 50)

const spriteManifests = Array.from({ length: 1000 }, (_, index) => ({
  id: 'bench-pet-' + index,
  displayName: 'Bench Pet ' + index,
  spritesheetPath: 'spritesheet.webp',
  columns: 8,
  frames: [6, 8, 8, 4, 5, 8, 6, 6, 6].map((value, row) => (value + index + row) % 8 + 1),
  tracks: { idle: { durations: [400, 500, 600, 400, 500, 600] } },
  sequences: { thinking: ['running', 'running-right', 'running', 'running-left', 'waiting'] },
  remarks: { pet: ['Line one', 'Line two'], feed: ['Snack'] },
}))

const benchSession = { id: 'bench-session', header: {} }
let callSeq = 0
let turnRewardSeq = 0

function toolCallEvent() {
  callSeq += 1
  const id = 'call-' + callSeq
  return {
    id,
    event: {
      type: 'tool/call',
      seq: callSeq,
      time: callSeq,
      data: { turn: 1, step: 1, callId: id, name: 'bash', arguments: JSON.stringify({ command: 'pnpm test -- src/client/PetSprite.test.tsx' }) },
    },
  }
}

const largePersist = emptyPersist()
for (let i = 0; i < 300; i += 1) {
  const petId = 'pet-' + i
  largePersist.names[petId] = 'Companion ' + i
  largePersist.skins[petId] = 'skin-' + (i % 3)
  largePersist.gameplay[petId] = {
    stats: { mood: 80 - (i % 40), energy: 90 - (i % 30), hunger: 40 + (i % 50), focus: 70, joy: 60, trust: 55, vigor: 50, calm: 65 },
    currencies: { coins: i * 17, gems: i, fish: i * 3, shells: i * 5 },
    mode: i % 2 === 0 ? null : 'work',
    settledAt: NOW - i * 1000,
  }
}
const largeLoadDir = tempDir('dsh-pet-bench-load-')
savePetPersist(largePersist, largeLoadDir)
const largeSaveDir = tempDir('dsh-pet-bench-save-')

const voiceGlobal = normalizeVoicePack({
  status: { done: ['Global done', 'Global finished'] },
  whispers: { categories: { thinking: ['Global thinking'] }, results: { pass: ['Global green'] } },
  panel: { labels: { feed: 'Feed' }, stats: { points: '{points} pts' } },
})
const voicePetEntry = registry.byId('blue-throated-bee-eater')

const decorationRaw = JSON.parse(readFileSync(join(ROOT, 'assets/decorations/whale/decoration.json'), 'utf8'))

const gameplayManifest = {
  stats: {
    mood: { max: 100, initial: 80, decayPerMinute: 2, idleDecayPerMinute: 1 },
    energy: { max: 100, initial: 90, decayPerMinute: 1.5, workingDecayPerMinute: 3 },
  },
  passiveIncome: { currency: 'coins', amount: 5, intervalMs: 12_000 },
  modes: { rest: { state: 'rest', restore: { stat: 'energy', amount: 4, intervalMs: 15_000 } } },
}
const gameplayState = initialGameplayState(gameplayManifest, NOW)
let gameplayNow = NOW + 250

const affinityState = emptyAffinity()
const spriteEntry = registry.byId('whale-girl-refined')
const sequence = ['running', 'running-right', 'running', 'running-left', 'waiting']
const timeline = createSequenceTimeline(sequence, spriteEntry.tracks)

const toolRuntime = emptyProjectionRuntime()
let toolNow = NOW
let atlasEtag = ''

export const scenarios = [
  {
    id: 'manifest.parse.120',
    description: 'parsePetManifest over the 12 built-in pet manifests (10 rounds)',
    units: 120,
    run() {
      for (let round = 0; round < 10; round += 1) {
        for (const raw of builtinRaws) parsePetManifest(raw, 'bench')
      }
    },
  },
  {
    id: 'registry.load.builtin',
    description: 'loadPetRegistry scanning the 12 built-in pet directories (3,471 frames)',
    units: 1,
    run() {
      return loadPetRegistry({ packageRoot: ROOT, petsDir: '', dshPetsDir: '' }).entries.length
    },
  },
  {
    id: 'registry.resolve.sprite2d.1000',
    description: 'resolvePetManifest over 1,000 synthetic sprite2d manifests',
    units: 1000,
    run() {
      for (const raw of spriteManifests) resolvePetManifest(raw, '/tmp/bench')
    },
  },
  {
    id: 'registry.entryView.12000',
    description: 'petEntryView across the 12 built-in entries (1,000 rounds)',
    units: 12000,
    run() {
      for (let round = 0; round < 1000; round += 1) {
        for (const entry of registry.entries) petEntryView(entry, registry.globalVoice)
      }
    },
  },
  {
    id: 'service.state.5000',
    description: 'PetService.state() client poll path (5,000 calls)',
    units: 5000,
    async run() {
      for (let i = 0; i < 5000; i += 1) await service.state()
    },
  },
  {
    id: 'service.pets.2000',
    description: 'PetService.pets() registry view mapping (2,000 calls)',
    units: 2000,
    async run() {
      for (let i = 0; i < 2000; i += 1) await service.pets()
    },
  },
  {
    id: 'service.events.stream.20000',
    description: 'assistant-stream text-delta projection through the service (20,000 chunks)',
    units: 20000,
    run() {
      for (let i = 0; i < 20000; i += 1) {
        ctx.emit('agent/assistant-stream', {
          agent: { session: benchSession },
          frame: { type: 'chunk', chunk: { type: 'text-delta', text: 'delta' } },
        })
      }
    },
  },
  {
    id: 'service.events.tools.10000',
    description: 'tool/call and tool/result projection through the service (5,000 pairs)',
    units: 10000,
    run() {
      for (let i = 0; i < 5000; i += 1) {
        const { id, event } = toolCallEvent()
        ctx.emit('session/event', benchSession, event)
        ctx.emit('session/event', benchSession, {
          type: 'tool/result',
          data: { message: { toolCallId: id, isError: false }, error: undefined },
        })
      }
    },
  },
  {
    id: 'service.events.turns.1000',
    description: 'turn/end completed reward plus ledger flush through the service (1,000 turns)',
    units: 1000,
    run() {
      for (let i = 0; i < 1000; i += 1) {
        turnRewardSeq += 1
        ctx.emit('session/event', benchSession, {
          type: 'turn/end',
          data: { turn: turnRewardSeq, reason: { kind: 'completed' } },
        })
      }
    },
  },
  {
    id: 'service.interact.1000',
    description: 'PetService.interact(pet) ledger update and flush (1,000 calls)',
    units: 1000,
    async run() {
      for (let i = 0; i < 1000; i += 1) await service.interact('pet')
    },
  },
  {
    id: 'persist.load.large.50',
    description: 'loadPetPersist over a 300-pet gameplay ledger (50 loads)',
    units: 50,
    run() {
      for (let i = 0; i < 50; i += 1) loadPetPersist(largeLoadDir)
    },
  },
  {
    id: 'persist.save.large.50',
    description: 'savePetPersist over a 300-pet gameplay ledger (50 atomic writes)',
    units: 50,
    run() {
      for (let i = 0; i < 50; i += 1) savePetPersist(largePersist, largeSaveDir)
    },
  },
  {
    id: 'route.asset.atlas.50',
    description: 'GET /pet/whale-girl-refined/spritesheet.webp (2.18 MB) handler (50 requests)',
    units: 50,
    async run() {
      for (let i = 0; i < 50; i += 1) await hit(assetRoute, ATLAS_URL)
    },
  },
  {
    id: 'route.asset.frame.500',
    description: 'GET frames2d frame handler cycling 50 jyn idle frames (500 requests)',
    units: 500,
    async run() {
      for (let i = 0; i < 500; i += 1) await hit(assetRoute, frameUrls[i % frameUrls.length])
    },
  },
  {
    id: 'route.asset.revalidate.2000',
    description: 'conditional GET If-None-Match on the atlas handler (2,000 requests)',
    units: 2000,
    setup: async () => {
      const first = await hit(assetRoute, ATLAS_URL)
      atlasEtag = first.headers.etag
    },
    async run() {
      for (let i = 0; i < 2000; i += 1) await hit(assetRoute, ATLAS_URL, { 'if-none-match': atlasEtag })
    },
  },
  {
    id: 'route.state.get.2000',
    description: 'GET /api/pet/state route handler including guard and JSON response (2,000 requests)',
    units: 2000,
    async run() {
      for (let i = 0; i < 2000; i += 1) await hit(stateRoute, '/api/pet/state')
    },
  },
  {
    id: 'chatter.project.tool.10000',
    description: 'projectOfficialEvent tool/call and tool/result with JSON arguments (5,000 pairs)',
    units: 10000,
    run() {
      for (let i = 0; i < 5000; i += 1) {
        toolNow += 1000
        const { id, event } = toolCallEvent()
        projectOfficialEvent(event, toolRuntime, toolNow)
        projectOfficialEvent({
          type: 'tool/result',
          data: { message: { toolCallId: id, isError: false }, error: undefined },
        }, toolRuntime, toolNow + 10)
      }
    },
  },
  {
    id: 'voice.merge.50000',
    description: 'mergeVoicePacks of a global voice pack with a pet voice pack (50,000 merges)',
    units: 50000,
    run() {
      for (let i = 0; i < 50000; i += 1) mergeVoicePacks(voiceGlobal, voicePetEntry.voice)
    },
  },
  {
    id: 'client.sequence.timeline.20000',
    description: 'frameAt and remainingAt on a five-track sequence timeline (20,000 ticks)',
    units: 20000,
    run() {
      let elapsed = 0
      for (let i = 0; i < 20000; i += 1) {
        elapsed += 37
        timeline.frameAt(elapsed)
        timeline.remainingAt(elapsed)
      }
    },
  },
  {
    id: 'gameplay.settle.20000',
    description: 'settleGameplay stats decay and passive income settlement (20,000 ticks)',
    units: 20000,
    run() {
      for (let i = 0; i < 20000; i += 1) {
        gameplayNow += 250
        settleGameplay(gameplayState, gameplayManifest, gameplayNow, { sessionActive: i % 2 === 0 })
      }
    },
  },
  {
    id: 'affinity.view.50000',
    description: 'affinityViewOf rank ladder and cooldown projection (50,000 calls)',
    units: 50000,
    run() {
      for (let i = 0; i < 50000; i += 1) affinityViewOf(affinityState, NOW + i, defaultAffinityConfig)
    },
  },
  {
    id: 'decoration.parse.5000',
    description: 'parseDecorationManifest over the built-in whale decoration (5,000 parses)',
    units: 5000,
    run() {
      for (let i = 0; i < 5000; i += 1) parseDecorationManifest(decorationRaw, 'decoration.json')
    },
  },
]
