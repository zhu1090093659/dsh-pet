import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { loadPetRegistry, petPackageRoot } from './registry.ts'
import { PetService, type PetSettingsSection } from './service.ts'

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-pet-service-'))
}

function fakeRootContext(): Context {
  return {
    reflect: { provide: () => {} },
    on: () => () => {},
    get: () => undefined,
  } as unknown as Context
}

function serviceWithVoicePack(remarks: Record<string, string[]>): PetService {
  const petsDir = tempDir()
  writeFileSync(join(petsDir, '.voice.json'), JSON.stringify({ voicePackVersion: 1, remarks }))
  const registry = loadPetRegistry({
    packageRoot: petPackageRoot(import.meta.url),
    petsDir: '',
    dshPetsDir: petsDir,
  })
  return new PetService(fakeRootContext(), { registry, persistDir: tempDir() })
}

function serviceWithPetVoicePack(id: string, remarks: Record<string, string[]>): PetService {
  const petsDir = tempDir()
  const petDir = join(petsDir, id)
  mkdirSync(petDir, { recursive: true })
  writeFileSync(join(petDir, 'pet.json'), JSON.stringify({
    petManifestVersion: 2,
    id,
    displayName: 'Mumbler',
    license: 'CC0-1.0',
    renderer: 'sprite2d',
    sprite2d: { spritesheetPath: 'spritesheet.webp' },
  }), 'utf8')
  writeFileSync(join(petDir, 'spritesheet.webp'), 'webp', 'utf8')
  writeFileSync(join(petDir, 'voice.json'), JSON.stringify({ voicePackVersion: 1, remarks }), 'utf8')
  const registry = loadPetRegistry({
    packageRoot: petPackageRoot(import.meta.url),
    petsDir: '',
    dshPetsDir: petsDir,
  })
  return new PetService(fakeRootContext(), { registry, persistDir: tempDir() })
}

function serviceWithRankLadders(): PetService {
  const petsDir = tempDir()
  writeFileSync(join(petsDir, '.voice.json'), JSON.stringify({
    voicePackVersion: 1,
    panel: { ranks: [{ min: 0, name: '通用小鲸' }, { min: 25, name: '通用伙伴' }] },
  }), 'utf8')
  const petDir = join(petsDir, 'coalball')
  mkdirSync(petDir, { recursive: true })
  writeFileSync(join(petDir, 'pet.json'), JSON.stringify({
    petManifestVersion: 2,
    id: 'coalball',
    displayName: '黑煤球',
    license: 'CC0-1.0',
    renderer: 'sprite2d',
    sprite2d: { spritesheetPath: 'spritesheet.webp' },
  }), 'utf8')
  writeFileSync(join(petDir, 'spritesheet.webp'), 'webp', 'utf8')
  writeFileSync(join(petDir, 'voice.json'), JSON.stringify({
    voicePackVersion: 1,
    panel: { ranks: [{ min: 0, name: '小煤球', nameEn: 'Little Coal Ball' }] },
  }), 'utf8')
  const registry = loadPetRegistry({
    packageRoot: petPackageRoot(import.meta.url),
    petsDir: '',
    dshPetsDir: petsDir,
  })
  return new PetService(fakeRootContext(), { registry, persistDir: tempDir() })
}

function section(petId: string): PetSettingsSection {
  return { petId, visible: true, size: 160, right: 24, bottom: 20 }
}

describe('PetService remark layers', () => {
  it('user keeps the voice-pack remarks after the settings surface applies a section', async () => {
    const voice = { pet: ['Голос: погладили'], noTreats: ['Голос: нет угощений'] }
    const service = serviceWithVoicePack(voice)

    expect((await service.interact('pet')).reaction).toBe(voice.pet[0])

    service.applySettingsSection(section(service.selectedPetId()))
    expect((await service.interact('feed')).reaction).toBe(voice.noTreats[0])
  })

  it('user keeps the voice-pack remarks after switching pets through the RPC', async () => {
    const voice = { pet: ['Голос: погладили'], noTreats: ['Голос: нет угощений'] }
    const service = serviceWithVoicePack(voice)
    const other = service
      .registrySnapshot()
      .entries
      .find(entry => entry.id !== service.selectedPetId() && entry.remarks === undefined)

    expect(other).toBeDefined()
    expect(await service.setPetId(other!.id)).toEqual({ ok: true, petId: other!.id })
    expect((await service.interact('feed')).reaction).toBe(voice.noTreats[0])
  })

  it('uses the declared rank ladder and keeps it across switches and settings applies', async () => {
    const service = serviceWithRankLadders()
    const whale = service.selectedPetId()
    expect(whale).not.toBe('coalball')

    const whaleView = await service.state()
    expect(whaleView.affinity.rank).toBe('通用小鲸')
    expect(whaleView.affinity.rankEn).toBeUndefined()

    expect(await service.setPetId('coalball')).toEqual({ ok: true, petId: 'coalball' })
    const petView = await service.state()
    expect(petView.affinity.rank).toBe('小煤球')
    expect(petView.affinity.rankEn).toBe('Little Coal Ball')

    service.applySettingsSection(section('coalball'))
    const applied = await service.state()
    expect(applied.affinity.rank).toBe('小煤球')
    expect(applied.affinity.rankEn).toBe('Little Coal Ball')

    await service.setPetId(whale)
    expect((await service.state()).affinity.rank).toBe('通用小鲸')
  })

  it('user keeps a pet-directory voice pack remarks after the settings surface applies a section', async () => {
    const voice = { pet: ['呼……好多了'], noTreats: ['现在不困啦～'] }
    const service = serviceWithPetVoicePack('mumbler', voice)

    service.applySettingsSection(section('mumbler'))
    expect(service.selectedPetId()).toBe('mumbler')
    expect((await service.interact('pet')).reaction).toBe(voice.pet[0])
    expect((await service.interact('feed')).reaction).toBe(voice.noTreats[0])
  })
})
