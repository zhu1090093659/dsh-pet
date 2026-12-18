import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadPetRegistry } from '../src/registry.ts'
import { arb, forAll } from './support/pbt.ts'

const SEED = 0x5eed0e05
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz'

function writePet(petsDir: string, name: string, manifest: Record<string, unknown>): void {
  mkdirSync(join(petsDir, name), { recursive: true })
  writeFileSync(join(petsDir, name, 'pet.json'), JSON.stringify(manifest), 'utf8')
}

const FINISHED = { id: 'jyn-loli', displayName: 'Jyn Loli', spritesheetPath: 'spritesheet.webp' }

describe('install staging leftover bug-fix properties (issue #1952)', () => {
  it('operator keeps the finished pet when an arbitrary staging suffix carries its id', () => {
    // Given arbitrary base36 staging segments of the producer range, visible or dot-prefixed.
    const input = arb.record({
      ms: arb.string(BASE36, 1, 11),
      suffix: arb.string(BASE36, 1, 11),
      hidden: arb.boolean(),
    })
    // When the registry scans a pets directory holding the finished pet and the leftover.
    forAll(input, ({ ms, suffix, hidden }) => {
      const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-staging-'))
      try {
        const petsDir = join(root, 'pets')
        writePet(petsDir, 'jyn-loli', FINISHED)
        const leftoverName = (hidden ? '.' : '') + 'jyn-loli.install-' + ms + '-' + suffix
        writePet(petsDir, leftoverName, { id: 'jyn-loli', displayName: 'half installed', spritesheetPath: 'spritesheet.webp' })
        const registry = loadPetRegistry({ packageRoot: root, petsDir, dshPetsDir: '' })
        // Then the finished pet wins, the leftover stays on disk, and only a visible leftover is reported.
        expect(registry.entries.map(entry => entry.id)).toEqual(['jyn-loli'])
        expect(registry.byId('jyn-loli')!.displayName).toBe('Jyn Loli')
        expect(registry.byId('jyn-loli')!.dir).toBe(join(petsDir, 'jyn-loli'))
        expect(existsSync(join(petsDir, leftoverName))).toBe(true)
        if (hidden) {
          expect(registry.diagnostics.some(diagnostic => diagnostic.source.includes(leftoverName))).toBe(false)
          expect(registry.warnings.some(warning => warning.includes(leftoverName))).toBe(false)
        } else {
          const reports = registry.diagnostics.filter(diagnostic => diagnostic.source === join(petsDir, leftoverName))
          expect(reports).toHaveLength(1)
          expect(reports[0]!.level).toBe('warning')
          expect(reports[0]!.message).toContain(leftoverName)
          expect(registry.warnings.some(warning => warning.includes(leftoverName))).toBe(true)
        }
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }, { seed: SEED, runs: 40 })
  })

  it('operator sees names outside the staging shape scanned as ordinary pets', () => {
    // Given arbitrary names that mention .install- but miss the exact two-segment base36 shape.
    const input = arb.record({
      kind: arb.constantFrom('one-segment', 'too-long-ms', 'too-long-suffix', 'uppercase', 'trailing-dash', 'extra-suffix'),
      tail: arb.string(BASE36, 1, 11),
    })
    // When the registry scans a directory carrying that name.
    forAll(input, ({ kind, tail }) => {
      const root = mkdtempSync(join(tmpdir(), 'dsh-pet-pbt-staging-shape-'))
      try {
        const petsDir = join(root, 'pets')
        writePet(petsDir, 'jyn-loli', FINISHED)
        const name = kind === 'one-segment' ? 'jyn-loli.install-' + tail
          : kind === 'too-long-ms' ? 'jyn-loli.install-' + tail + 'z'.repeat(12) + '-abc123'
          : kind === 'too-long-suffix' ? 'jyn-loli.install-' + tail + '-' + 'z'.repeat(12)
          : kind === 'uppercase' ? 'jyn-loli.install-' + tail.toUpperCase() + '-ABC123'
          : kind === 'trailing-dash' ? 'jyn-loli.install-' + tail + '-'
          : 'jyn-loli.install-' + tail + '-abc123-extra'
        writePet(petsDir, name, { id: 'jyn-loli-guide', displayName: 'guide', spritesheetPath: 'spritesheet.webp' })
        const registry = loadPetRegistry({ packageRoot: root, petsDir, dshPetsDir: '' })
        // Then the directory is scanned as an ordinary pet and never reported as a staging leftover.
        expect(registry.entries.map(entry => entry.id).sort()).toEqual(['jyn-loli', 'jyn-loli-guide'])
        expect(registry.byId('jyn-loli-guide')!.displayName).toBe('guide')
        expect(registry.warnings.some(warning => warning.includes('install staging leftover'))).toBe(false)
        expect(registry.diagnostics.some(diagnostic => diagnostic.message.includes('install staging leftover'))).toBe(false)
        expect(existsSync(join(petsDir, name))).toBe(true)
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    }, { seed: SEED + 1, runs: 40 })
  })
})
