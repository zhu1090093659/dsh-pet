import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context, type Volatile } from '@deepseek-ai/cordis'
import { PetService } from '../src/service.ts'
import { petSettingsSection, type PetFormConfig } from '../src/index.ts'
import { resolvePetManifest, type PetRegistry } from '../src/registry.ts'

function fixtureRegistry(): PetRegistry {
  const warnings: string[] = []
  const whale = resolvePetManifest({
    id: 'whale-girl',
    displayName: '鲸鱼娘',
    spritesheetPath: 'spritesheet.webp',
  }, join(tmpdir(), 'whale'), { warnings })
  const entries = [whale!]
  return {
    entries,
    warnings,
    diagnostics: [],
    byId: id => entries.find(entry => entry.id === id),
    defaultEntry: () => entries[0]!,
  }
}

function liveRef<T extends boolean>(initial: T): Volatile<T> & { set(value: T): void } {
  let value = initial
  return { get: () => value as never, set: (next: T) => { value = next } }
}

let home: string
let service: PetService
const enabled = liveRef<boolean>(true)

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'dsh-pet-visibility-'))
  enabled.set(true)
  service = new PetService(new Context(), { persistDir: home, registry: fixtureRegistry() })
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

function rearm(master: boolean): void {
  enabled.set(master)
  const config = { visible: liveRef<boolean>(true), enabled } as unknown as PetFormConfig
  const section = petSettingsSection(config, service.selectedPetId(), service.display())
  service.applySettingsSection(section)
  service.setEnabled(section.enabled ?? true)
}

describe('pet master switch vs. the pet own hide/show intent (issue #1762)', () => {
  it('operator turning the plugin off hides the pet without rewriting its own intent', () => {
    // Given a pet the user is showing
    expect(service.display().visible).toBe(true)

    // When the operator switches the plugin off in the settings page
    rearm(false)

    // Then the pet is off screen
    expect(service.isEnabled()).toBe(false)
    expect(service.display().visible).toBe(true)
  })

  it('operator turns the plugin back on and the pet returns without a second step', async () => {
    // Given the plugin was switched off
    rearm(false)
    expect(service.isEnabled()).toBe(false)

    // When the operator switches it back on
    rearm(true)

    // Then the pet shows again, because its own intent was never overwritten
    expect(service.isEnabled()).toBe(true)
    expect(service.display().visible).toBe(true)
  })

  it('operator hiding from the sprite keeps the pet hidden while the plugin stays on', () => {
    // Given the sprite's own hide
    return service.setVisible(false).then(() => {
      // When the row re-applies its config with the master switch on
      rearm(true)
      // Then the deliberate hide stands: convergence must not resurrect a pet
      expect(service.display().visible).toBe(false)
    })
  })

  it('operator summoning the pet back after switching the plugin off and on shows it', async () => {
    // Given a user who hid the pet from the sprite
    await service.setVisible(false)
    rearm(false)
    rearm(true)
    // When they summon it from the sprite input row
    await service.setVisible(true)
    // Then the pet is visible again
    expect(service.display().visible).toBe(true)
  })
})
