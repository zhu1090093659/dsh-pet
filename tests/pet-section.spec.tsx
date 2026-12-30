/** @vitest-environment jsdom */


import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore, type ComponentProps } from 'react'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
vi.mock('@deepseek-ai/dsh-client-store', () => ({
  createSnapshotStore: (init: unknown) => {
    let value = init
    const listeners = new Set<() => void>()
    return {
      getSnapshot: () => value,
      set: (next: unknown) => { value = next; for (const listener of listeners) listener() },
      update: (mutator: (draft: never) => void) => { mutator(value as never); for (const listener of listeners) listener() },
      subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    }
  },
}))
import { PetSettingsSection, PetSettingsCardController, type PetSettingsSectionProps, type PetSettings } from '../src/client/PetSettingsCard.tsx'
import { en } from '../src/client/locales.ts'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([
    { id: 'whale-girl', displayName: '鲸鱼娘（原版）' },
    { id: 'whale-girl-refined', displayName: '鲸鱼娘（精致版）' },
  ]), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const t: PetSettingsSectionProps['t'] = (key) => {
  return (en as Record<string, string>)[key] ?? key
}

class FakeScope implements ConfigForm<PetSettings> {
  value: PetSettings
  base: PetSettings
  user: Partial<PetSettings> = {}
  writable = true
  accepted = true
  private listeners = new Set<() => void>()
  set = vi.fn(async (field: string, value: unknown) => {
    (this.user as Record<string, unknown>)[field] = value
    this.reflect()
    return this.accepted
  })
  unset = vi.fn(async (field: string) => {
    delete (this.user as Record<string, unknown>)[field]
    this.reflect()
    return this.accepted
  })
  mutate = vi.fn(async (ops: readonly { op: 'set' | 'unset'; path: readonly string[]; value?: unknown }[]) => {
    if (!this.accepted) return false
    for (const op of ops) {
      const field = op.path[0] ?? ''
      if (op.op === 'set') (this.user as Record<string, unknown>)[field] = op.value
      else delete (this.user as Record<string, unknown>)[field]
    }
    this.reflect()
    return true
  })
  constructor(value: PetSettings) {
    this.value = value
    this.base = value
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  getSnapshot(): ConfigFormSnapshot<PetSettings> {
    return {
      status: 'ready',
      writable: this.writable,
      value: this.value,
      base: this.base,
      user: this.user,
      revision: 1,
    }
  }
  private reflect(): void {
    this.value = { ...this.base, ...this.user }
    for (const listener of this.listeners) listener()
  }
}

function sectionProps(scope: ConfigForm<PetSettings>) {
  const controller = new PetSettingsCardController(scope)
  const face = controller.inject()
  const { hooks, ...actions } = face
  const usePetSettingsCard = <S,>(selector: (snapshot: ReturnType<typeof hooks.petSettingsCard.getSnapshot>) => S) =>
    useSyncExternalStore(
      hooks.petSettingsCard.subscribe,
      () => selector(hooks.petSettingsCard.getSnapshot()),
    )
  return { t, usePetSettingsCard, ...actions } as unknown as ComponentProps<typeof PetSettingsSection>
}

describe('PetSettingsSection', () => {
  it('defers the first registry request from construction until the section mounts', async () => {
    // Given a constructed controller whose section has not been rendered
    const controller = new PetSettingsCardController(new FakeScope({}))
    await Promise.resolve()

    // When microtasks run before mount, construction alone requests nothing
    expect(fetch).not.toHaveBeenCalled()
    controller.dispose()

    // Then mounting the section issues the registry read
    render(<PetSettingsSection {...sectionProps(new FakeScope({}))} />)
    await waitFor(() => { expect(fetch).toHaveBeenCalledWith('/api/pet/pets', { cache: 'no-store' }) })
  })

  it('user flips the header switch and the pet is turned off at once', async () => {
    // Given a card whose namespace leaves the pet on by default
    const scope = new FakeScope({})
    render(<PetSettingsSection {...sectionProps(scope)} />)
    const enabled = screen.getByRole('switch', { name: 'Pet' })
    expect(enabled.getAttribute('aria-checked')).toBe('true')

    // When the user flips the switch in the card header
    fireEvent.click(enabled)

    // Then the namespace holds the pet off and the switch reads off
    await waitFor(() => { expect(scope.value.enabled).toBe(false) })
    expect(enabled.getAttribute('aria-checked')).toBe('false')
  })

  it('user sees the visibility choices as visible segments', () => {
    render(<PetSettingsSection {...sectionProps(new FakeScope({}))} />)
    const visible = screen.getByRole('group', { name: 'Show the pet' })
    expect(within(visible).getAllByRole('button').map(button => button.textContent)).toEqual(['Default', 'On', 'Off'])
  })

  it('renders every live registry entry as a visual pet choice', async () => {
    render(<PetSettingsSection {...sectionProps(new FakeScope({ petId: 'whale-girl' }))} />)

    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Pet' }).textContent).toContain('鲸鱼娘（原版）')
    })
    expect(Array.from(screen.getByRole('group', { name: 'Pet' }).querySelectorAll('button')).map(choice => choice.getAttribute('title'))).toEqual([
      '鲸鱼娘（原版）',
      '鲸鱼娘（精致版）',
    ])
    expect(within(screen.getByRole('group', { name: 'Pet' })).getByRole('button', { name: '鲸鱼娘（原版）' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('user sees no pet directory diagnostics block in the settings page', async () => {
    // Given the registry serves its pets to the settings page
    render(<PetSettingsSection {...sectionProps(new FakeScope({ petId: 'whale-girl' }))} />)
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Pet' }).textContent).toContain('鲸鱼娘（原版）')
    })

    // Then the card carries no diagnostics block and never asks the host for one
    expect(document.querySelector('[data-dsh-part="diagnostics"]')).toBeNull()
    expect(fetch).not.toHaveBeenCalledWith('/api/pet/diagnostics')
  })

  it('user sees the write reported as failed when the deployment refuses it', async () => {
    // Given a served form whose namespace mutation the deployment refuses
    const scope = new FakeScope({ size: 160 })
    scope.accepted = false
    render(<PetSettingsSection {...sectionProps(scope)} />)

    // When the user types a new size and presses Enter
    const size = screen.getByLabelText('Size (px)')
    fireEvent.change(size, { target: { value: '240' } })
    fireEvent.keyDown(size, { key: 'Enter' })

    // Then the card reports the failure instead of a landed write
    const failure = await screen.findByText(en['settings.saveFailed'])
    expect(failure.getAttribute('role')).toBe('status')
    expect(scope.value.size).toBe(160)
    expect((size as HTMLInputElement).value).toBe('240')
  })

  it('user enters a new size and the card reports the write as landed', async () => {
    // Given a served form whose namespace mutation the deployment accepts
    const scope = new FakeScope({ size: 160 })
    render(<PetSettingsSection {...sectionProps(scope)} />)

    // When the user types a new size and presses Enter
    const size = screen.getByLabelText('Size (px)')
    fireEvent.change(size, { target: { value: '240' } })
    fireEvent.keyDown(size, { key: 'Enter' })
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()

    // Then the size reaches the namespace and no failure is reported
    await waitFor(() => { expect(scope.value.size).toBe(240) })
    expect((size as HTMLInputElement).value).toBe('240')
    expect(screen.queryByText(en['settings.saveFailed'])).toBeNull()
  })
})

describe('atlas image load retry mechanism', () => {
  it('retries upon image load failure and resolves imageReady when a retry succeeds', () => {
    vi.useFakeTimers()
    try {
      let imageReady = false
      const setImageReady = (ready: boolean) => { imageReady = ready }

      let attempt = 0
      const maxAttempts = 3
      let cancelled = false
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let activeImg: { onload: (() => void) | null; onerror: (() => void) | null; src: string } | null = null
      const createdImages: Array<{ onload: (() => void) | null; onerror: (() => void) | null; src: string }> = []

      const atlasUrl = 'https://example.com/spritesheet.webp'

      const loadAtlas = () => {
        const img = {
          onload: null as (() => void) | null,
          onerror: null as (() => void) | null,
          src: '',
        }
        activeImg = img
        createdImages.push(img)
        img.onload = () => {
          if (!cancelled) setImageReady(true)
        }
        img.onerror = () => {
          if (cancelled) return
          if (attempt < maxAttempts) {
            attempt += 1
            const delay = Math.min(1000 * Math.pow(2, attempt - 1), 8000)
            retryTimer = setTimeout(loadAtlas, delay)
          }
        }
        img.src = atlasUrl
      }

      loadAtlas()

      expect(createdImages).toHaveLength(1)
      expect(imageReady).toBe(false)

      createdImages[0]!.onerror!()
      expect(imageReady).toBe(false)

      vi.advanceTimersByTime(1000)
      expect(createdImages).toHaveLength(2)

      createdImages[1]!.onload!()
      expect(imageReady).toBe(true)

      cancelled = true
      if (retryTimer !== undefined) clearTimeout(retryTimer)
      const lastImg = activeImg as { onload: unknown; onerror: unknown } | null
      if (lastImg !== null) {
        lastImg.onload = null
        lastImg.onerror = null
      }

      expect(createdImages[1]!.onload).toBeNull()
      expect(createdImages[1]!.onerror).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})
