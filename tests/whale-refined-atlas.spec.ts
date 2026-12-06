
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { imageDimensions } from '../src/image-dimensions.ts'
import { DEFAULT_PET_CELL, PET_ROW_ORDER, loadPetRegistry, petPackageRoot } from '../src/registry.ts'

const PACKAGE_ROOT = petPackageRoot(import.meta.url)
const ASSET_DIR = join(PACKAGE_ROOT, 'assets', 'whale-refined')

function whaleRefined() {
  const registry = loadPetRegistry({ packageRoot: PACKAGE_ROOT, petsDir: '', dshPetsDir: '' })
  const entry = registry.byId('whale-girl-refined')
  expect(entry).toBeDefined()
  return entry!
}

const rowOf = (animation: (typeof PET_ROW_ORDER)[number]): number => PET_ROW_ORDER.indexOf(animation)

describe('whale-refined atlas geometry', () => {
  const entry = whaleRefined()

  it('keeps the canvas a whole 8 x 9 grid of default cells', () => {
    // Given the shipped atlas; when only its header is read; then it is the
    const dims = imageDimensions(readFileSync(join(ASSET_DIR, 'spritesheet.webp')))
    expect(dims).toEqual({ width: 1536, height: 1872 })
    expect(entry.cell).toEqual(DEFAULT_PET_CELL)
    expect(dims!.width % entry.cell.width).toBe(0)
    expect(dims!.height % entry.cell.height).toBe(0)
    expect(dims!.width / entry.cell.width).toBe(entry.columns)
    expect(dims!.height / entry.cell.height).toBe(entry.atlasRows)
    expect(entry.columns * entry.cell.width).toBe(dims!.width)
    expect(entry.atlasRows * entry.cell.height).toBe(dims!.height)
  })

  it('keeps the manifest on the default cell instead of rescaling the repaint', () => {
    const manifest = JSON.parse(readFileSync(join(ASSET_DIR, 'pet.json'), 'utf8'))
    expect(manifest.sprite2d.cell).toBeUndefined()
    expect(manifest.sprite2d.spritesheetPath).toBe('spritesheet.webp')
    expect(manifest.sprite2d.frames.length).toBe(entry.atlasRows)
  })

  it('ships one frame per column in both run rows so the mirror is frame for frame', () => {
    expect(entry.rows[rowOf('running-right')]).toBe(entry.columns)
    expect(entry.rows[rowOf('running-left')]).toBe(entry.columns)
    expect(entry.tracks['running-left'].durations)
      .toEqual(entry.tracks['running-right'].durations)
  })

  it('declares no track longer than the row it plays from', () => {
    for (const [index, animation] of PET_ROW_ORDER.entries()) {
      expect(entry.tracks[animation].durations.length).toBeLessThanOrEqual(entry.rows[index]!)
    }
    expect(entry.rows.length).toBe(entry.atlasRows)
    for (const count of entry.rows) {
      expect(count).toBeGreaterThanOrEqual(1)
      expect(count).toBeLessThanOrEqual(entry.columns)
    }
  })

  it('keeps the lossless container and its encoded alpha channel', () => {
    // Given the repainted atlas; when its RIFF and VP8L headers are read; then
    const buf = readFileSync(join(ASSET_DIR, 'spritesheet.webp'))
    expect(buf.toString('ascii', 0, 4)).toBe('RIFF')
    expect(buf.toString('ascii', 8, 12)).toBe('WEBP')
    expect(buf.toString('ascii', 12, 16)).toBe('VP8L')
    expect(buf[20]).toBe(0x2f)
    const header = buf.readUInt32LE(21)
    expect(1 + (header & 0x3fff)).toBe(1536)
    expect(1 + ((header >>> 14) & 0x3fff)).toBe(1872)
    expect((header >>> 28) & 1).toBe(1)
    expect((header >>> 29) & 7).toBe(0)
  })
})
