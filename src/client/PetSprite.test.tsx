// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PetSprite, type PetSpriteProps } from './PetSprite.tsx'
import { t } from './locales.ts'
import type { PetStateView } from '../service.ts'
import type { PetAnnouncement } from '../announce.ts'
import type { PetDefinition, PetTrackDef } from '../registry.ts'
import type { GameplayBus } from './gameplay-hud.ts'
import { rowOf, type PetAnimation } from '../state.ts'
import type { DecorationView } from '../contracts/status-decoration.ts'

function petDefinition(): PetDefinition {
  const track = (frames: number[], durations: number[], loop = true, fallback?: PetAnimation): PetTrackDef => ({
    frames,
    durations,
    loop,
    ...(fallback === undefined ? {} : { fallback }),
  })
  return {
    id: 'whale-girl',
    displayName: '鲸鱼娘',
    description: '测试用鲸鱼娘',
    renderer: 'sprite2d',
    cell: { width: 192, height: 208 },
    columns: 8,
    rows: [6, 8, 8, 4, 5, 8, 6, 6, 6],
    atlasRows: 9,
    tracks: {
      idle: track([0, 1, 2, 3, 4, 5], [400, 400, 400, 400, 400, 400]),
      'running-right': track([0, 1, 2, 3, 4, 5, 6, 7], [225, 225, 225, 225, 225, 225, 225, 225]),
      'running-left': track([0, 1, 2, 3, 4, 5, 6, 7], [225, 225, 225, 225, 225, 225, 225, 225]),
      waving: track([0, 1, 2, 3], [350, 350, 350, 350]),
      jumping: track([0, 1, 2, 3, 4], [300, 300, 300, 300, 300], false, 'idle'),
      failed: track([0, 1, 2, 3, 4, 5, 6, 7], [450, 450, 450, 450, 450, 450, 450, 450], false, 'idle'),
      waiting: track([0, 1, 2, 3, 4, 5], [450, 450, 450, 450, 450, 450]),
      running: track([0, 1, 2, 3, 4, 5], [250, 250, 250, 250, 250, 250]),
      review: track([0, 1, 2, 3, 4, 5], [550, 550, 550, 550, 550, 550]),
    },
    atlasUrl: '/pet/whale-girl/spritesheet.webp',
    manifestUrl: '/pet/whale-girl/pet.json',
  }
}

const snapshot: PetStateView = {
  animation: 'idle',
  phase: 'idle',
  sessionActive: true,
  affinity: {
    points: 0,
    rank: '幼鲸',
    rankEmoji: '*',
    pets: 0,
    feeds: 0,
    turns: 0,
    petCooldown: false,
    feedCooldown: false,
  },
  display: { visible: true, size: 160, right: 24, bottom: 20, bubbleScale: 1 },
  pet: { id: 'whale-girl', displayName: '鲸鱼娘', description: '测试用鲸鱼娘' },
  name: '泡泡',
  treats: { stocked: 3, max: 5 },
}

beforeAll(() => {
  document.documentElement.lang = 'zh'
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function petProps(overrides: Partial<PetSpriteProps> = {}): PetSpriteProps {
  return {
    snapshot,
    definition: petDefinition(),
    display: snapshot.display,
    feedback: null,
    onPet: vi.fn(),
    onFeed: vi.fn(),
    onHide: vi.fn(),
    onDragEnd: vi.fn(),
    onRename: vi.fn(),
    onPanelAction: vi.fn(),
    onOpenSession: vi.fn(),
    onFeedbackDone: vi.fn(),
    t,
    ...overrides,
  }
}

function renderPet(overrides: Partial<PetSpriteProps> = {}): {
  onRename: ReturnType<typeof vi.fn>
  onOpenSession: ReturnType<typeof vi.fn>
  result: ReturnType<typeof render>
} {
  const onRename = vi.fn()
  const onOpenSession = vi.fn()
  const result = render(<PetSprite {...petProps({ onRename, onOpenSession, ...overrides })} />)
  return { onRename, onOpenSession, result }
}

function openRename(): HTMLInputElement {
  fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
  fireEvent.click(screen.getByText('改名'))
  return screen.getByPlaceholderText('输入新名字') as HTMLInputElement
}

function fireComposingKeydown(target: Element, key: string): void {
  fireEvent.compositionStart(target)
  const native = new window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    isComposing: true,
  })
  Object.defineProperty(native, 'isComposing', { value: true })
  fireEvent(target, native)
  fireEvent.compositionEnd(target)
}

describe('PetSprite custom visual (pet-center M3)', () => {
  it('renders the visual inside the sprite box and skips the atlas background', () => {
    renderPet({ visual: <canvas data-testid="custom-visual" /> })
    const spriteEl = screen.getByRole('button', { name: '鲸鱼娘' })
    expect(spriteEl.querySelector('[data-testid="custom-visual"]')).toBeTruthy()
    expect(spriteEl.style.backgroundImage).toBe('')
  })
})

describe('PetSprite hide control (#1126)', () => {
  it('does not render an intrusive corner close button and allows hiding via hover panel', () => {
    const onHide = vi.fn()
    const onPet = vi.fn()
    renderPet({ onHide, onPet })

    expect(screen.queryByTestId('pet-close')).toBeNull()

    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    const hideBtn = screen.getByText('隐藏')
    fireEvent.click(hideBtn)

    expect(onHide).toHaveBeenCalledTimes(1)
    expect(onPet).not.toHaveBeenCalled()
  })
})

describe('PetSprite affinity rank localization (#1226)', () => {
  it('localizes the rank name in the hover panel when document language is en', () => {
    document.documentElement.lang = 'en'
    try {
      renderPet({
        snapshot: {
          ...snapshot,
          affinity: { ...snapshot.affinity, rank: '幼鲸' },
        },
      })
      fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
      expect(screen.getByText('Affinity Baby Whale')).toBeTruthy()
    } finally {
      document.documentElement.lang = 'zh'
    }
  })

  it('uses a pet-declared English rank name when the UI locale is en', () => {
    document.documentElement.lang = 'en'
    try {
      renderPet({
        lang: 'en',
        snapshot: {
          ...snapshot,
          affinity: { ...snapshot.affinity, rank: '小煤球', rankEn: 'Little Coal Ball' },
        },
      })
      fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
      expect(screen.getByText('Affinity Little Coal Ball')).toBeTruthy()
    } finally {
      document.documentElement.lang = 'zh'
    }
  })

  it('uses the default declared rank name outside English', () => {
    renderPet({
      lang: 'zh',
      snapshot: {
        ...snapshot,
        affinity: { ...snapshot.affinity, rank: '小煤球', rankEn: 'Little Coal Ball' },
      },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('亲密度 小煤球')).toBeTruthy()
  })

  it('feeds the effective rank name into a custom panel stat format', () => {
    renderPet({
      lang: 'en',
      definition: { ...petDefinition(), panel: { stats: { rank: 'Bond: {rank}' } } },
      snapshot: {
        ...snapshot,
        affinity: { ...snapshot.affinity, rank: '小煤球', rankEn: 'Little Coal Ball' },
      },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('Bond: Little Coal Ball')).toBeTruthy()
  })
})

describe('PetSprite rename input', () => {
  it('submits the draft on Enter outside composition', () => {
    const { onRename } = renderPet()
    const input = openRename()
    fireEvent.change(input, { target: { value: ' 小鲸 ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledTimes(1)
    expect(onRename).toHaveBeenCalledWith('小鲸')
    expect(screen.queryByPlaceholderText('输入新名字')).toBeNull()
  })

  it('ignores Enter while an IME composition is active', () => {
    const { onRename } = renderPet()
    const input = openRename()
    fireEvent.change(input, { target: { value: '泡泡酱' } })
    fireComposingKeydown(input, 'Enter')
    expect(onRename).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('输入新名字')).toBe(input)
    expect(input.value).toBe('泡泡酱')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledWith('泡泡酱')
    expect(screen.queryByPlaceholderText('输入新名字')).toBeNull()
  })

  it('ignores Escape while an IME composition is active', () => {
    const { onRename } = renderPet()
    const input = openRename()
    fireEvent.change(input, { target: { value: 'abc' } })
    fireComposingKeydown(input, 'Escape')
    expect(screen.getByPlaceholderText('输入新名字')).toBe(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onRename).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText('输入新名字')).toBeNull()
  })

  it('ignores Enter between compositionStart and compositionEnd even when isComposing is false (#303)', () => {
    const { onRename } = renderPet()
    const input = openRename()
    fireEvent.change(input, { target: { value: '泡泡酱' } })
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('输入新名字')).toBe(input)
    fireEvent.compositionEnd(input)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledWith('泡泡酱')
  })

  it("ignores 'Process' keydowns emitted by IMEs mid-composition (#303)", () => {
    const { onRename } = renderPet()
    const input = openRename()
    fireEvent.change(input, { target: { value: '泡泡酱' } })
    fireEvent.keyDown(input, { key: 'Process' })
    expect(onRename).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('输入新名字')).toBe(input)
  })

  it('keeps the rename panel open when the pointer leaves mid-rename (#303)', () => {
    vi.useFakeTimers()
    try {
      renderPet()
      const input = openRename()
      const float = input.parentElement?.parentElement?.parentElement
      expect(float).not.toBeNull()
      fireEvent.pointerOut(float!, { relatedTarget: null })
      act(() => { vi.advanceTimersByTime(1000) })
      expect(screen.getByPlaceholderText('输入新名字')).toBe(input)
      fireEvent.keyDown(input, { key: 'Escape' })
      fireEvent.pointerOut(float!, { relatedTarget: null })
      act(() => { vi.advanceTimersByTime(1000) })
      expect(screen.queryByText('改名')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('PetSprite hover panel placement', () => {
  it('places the panel above when an old saved position leaves no room below', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.style.bottom !== '') {
        return { top: 720, right: 1256, bottom: 880, left: 1108, width: 148, height: 160, x: 1108, y: 720, toJSON: () => ({}) }
      }
      return { top: 888, right: 1259, bottom: 974, left: 1105, width: 154, height: 86, x: 1105, y: 888, toJSON: () => ({}) }
    })

    renderPet({ display: { ...snapshot.display, bottom: 20 } })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))

    const panel = screen.getByText('改名').closest('[data-placement]') as HTMLElement
    expect(panel.getAttribute('data-placement')).toBe('above')
    expect(panel.style.marginBottom).toBe('')
  })

  it('lifts the above-panel clear of the status bubble instead of overlapping it', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.className.includes('bubbleStack')) {
        return { top: 650, right: 1200, bottom: 690, left: 1120, width: 80, height: 40, x: 1120, y: 650, toJSON: () => ({}) }
      }
      return { top: 888, right: 1259, bottom: 974, left: 1105, width: 154, height: 86, x: 1105, y: 888, toJSON: () => ({}) }
    })

    renderPet({
      snapshot: { ...snapshot, bubble: '正在思考' },
      display: { ...snapshot.display, bottom: 20 },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))

    const panel = screen.getByText('改名').closest('[data-placement]') as HTMLElement
    expect(panel.getAttribute('data-placement')).toBe('above')
    expect(panel.style.marginBottom).toBe('54px')
    expect(screen.queryByText('正在思考')).not.toBeNull()
  })

  it('lifts the above-panel clear of the session bubble stack', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.className.includes('bubbleStack')) {
        return { top: 600, right: 1200, bottom: 688, left: 1100, width: 100, height: 88, x: 1100, y: 600, toJSON: () => ({}) }
      }
      return { top: 888, right: 1259, bottom: 974, left: 1105, width: 154, height: 86, x: 1105, y: 888, toJSON: () => ({}) }
    })

    renderPet({
      snapshot: {
        ...snapshot,
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
      display: { ...snapshot.display, bottom: 20 },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))

    const panel = screen.getByText('改名').closest('[data-placement]') as HTMLElement
    expect(panel.getAttribute('data-placement')).toBe('above')
    expect(panel.style.marginBottom).toBe('102px')
  })
})

describe('PetSprite status bubble', () => {
  const workingSnapshot: PetStateView = {
    ...snapshot,
    animation: 'running',
    phase: 'thinking',
    bubble: '正在思考',
  }

  it('renders host activity when no interaction feedback is active', () => {
    renderPet({ snapshot: workingSnapshot })
    expect(screen.queryByText('正在思考')).not.toBeNull()
  })

  it('lets transient interaction feedback replace host activity', () => {
    renderPet({
      snapshot: workingSnapshot,
      feedback: { text: '摸摸成功', kind: 'pet', at: 1 },
    })
    expect(screen.queryByText('摸摸成功')).not.toBeNull()
    expect(screen.queryByText('正在思考')).toBeNull()
  })

  function expandStack(): void {
    const stack = screen.getByText('正在思考').closest('div')
    expect(stack).not.toBeNull()
    fireEvent.pointerOver(stack!)
  }

  it('collapses concurrent sessions behind the display session bubble', () => {
    renderPet({
      snapshot: {
        ...workingSnapshot,
        bubble: '正在思考',
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
    })
    expect(screen.getAllByText('正在思考')).toHaveLength(1)
    expect(screen.queryByText('正在使用 grep')).toBeNull()
    expect(screen.queryByRole('button', { name: '展开其余 1 个会话的气泡' })).not.toBeNull()
  })

  it('expands the collapsed stack on hover and on badge tap', () => {
    renderPet({
      snapshot: {
        ...workingSnapshot,
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
    })
    expandStack()
    expect(screen.queryByText('正在使用 grep')).not.toBeNull()
    fireEvent.pointerOut(screen.getByText('正在思考').closest('div')!)
    expect(screen.queryByText('正在使用 grep')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '展开其余 1 个会话的气泡' }))
    expect(screen.queryByText('正在使用 grep')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '收起会话气泡' }))
    expect(screen.queryByText('正在使用 grep')).toBeNull()
  })

  it('renders one bubble per concurrent session in the expanded stack', () => {
    renderPet({
      snapshot: {
        ...workingSnapshot,
        bubble: '正在思考',
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
    })
    expandStack()
    expect(screen.getAllByText('正在思考')).toHaveLength(1)
    expect(screen.queryByText('正在使用 grep')).not.toBeNull()
  })

  it('lets a session whisper take over its own bubble while others stay collapsed', () => {
    const { onOpenSession } = renderPet({
      snapshot: {
        ...workingSnapshot,
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考', whisper: '我在这儿陪着你呢，别急别急' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
    })
    expect(screen.queryByText('我在这儿陪着你呢，别急别急')).not.toBeNull()
    expect(screen.queryByText('正在思考')).toBeNull()
    expect(screen.queryByText('正在使用 grep')).toBeNull()
    fireEvent.pointerOver(screen.getByText('我在这儿陪着你呢，别急别急').closest('div')!)
    expect(screen.queryByText('正在使用 grep')).not.toBeNull()
    fireEvent.click(screen.getByText('我在这儿陪着你呢，别急别急'))
    expect(onOpenSession).toHaveBeenCalledWith('s-a')
  })

  it('renders each session whisper on its own expanded bubble', () => {
    renderPet({
      snapshot: {
        ...workingSnapshot,
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考', whisper: 'A 的碎碎念' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep', whisper: 'B 的碎碎念' },
        ],
      },
    })
    fireEvent.pointerOver(screen.getByText('A 的碎碎念').closest('div')!)
    expect(screen.queryByText('A 的碎碎念')).not.toBeNull()
    expect(screen.queryByText('B 的碎碎念')).not.toBeNull()
    expect(screen.queryByText('正在思考')).toBeNull()
  })

  it('lets transient interaction feedback take over the whisper too', () => {
    renderPet({
      snapshot: {
        ...workingSnapshot,
        sessions: [{ sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考', whisper: '哼哧哼哧，大脑转得飞快～' }],
      },
      feedback: { text: '摸摸成功', kind: 'pet', at: 1 },
    })
    expect(screen.queryByText('摸摸成功')).not.toBeNull()
    expect(screen.queryByText('哼哧哼哧，大脑转得飞快～')).toBeNull()
  })

  it('lets feedback replace the whole session bubble stack', () => {
    renderPet({
      snapshot: {
        ...workingSnapshot,
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
      feedback: { text: '摸摸成功', kind: 'pet', at: 1 },
    })
    expect(screen.queryByText('摸摸成功')).not.toBeNull()
    expect(screen.queryByText('正在思考')).toBeNull()
    expect(screen.queryByText('正在使用 grep')).toBeNull()
  })

  it('clicking a session bubble navigates to that session', () => {
    const { onOpenSession } = renderPet({
      snapshot: {
        ...workingSnapshot,
        bubble: '正在思考',
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
    })
    fireEvent.pointerOver(screen.getByText('正在思考').closest('div')!)
    fireEvent.click(screen.getByText('正在使用 grep'))
    expect(onOpenSession).toHaveBeenCalledTimes(1)
    expect(onOpenSession).toHaveBeenCalledWith('s-b')
    fireEvent.click(screen.getByText('正在思考'))
    expect(onOpenSession).toHaveBeenCalledTimes(2)
    expect(onOpenSession).toHaveBeenCalledWith('s-a')
  })

  it('clicking the legacy single bubble does not navigate (no session identity)', () => {
    const { onOpenSession } = renderPet({ snapshot: workingSnapshot })
    fireEvent.click(screen.getByText('正在思考'))
    expect(onOpenSession).not.toHaveBeenCalled()
  })

  it('keeps session bubbles visible and clickable while the hover panel is open', () => {
    const { onOpenSession } = renderPet({
      snapshot: {
        ...workingSnapshot,
        sessions: [
          { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
          { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
        ],
      },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.queryByText('改名')).not.toBeNull()
    fireEvent.pointerOver(screen.getByText('正在思考').closest('div')!)
    expect(screen.getByText('正在使用 grep')).not.toBeNull()
    fireEvent.click(screen.getByText('正在使用 grep'))
    expect(onOpenSession).toHaveBeenCalledWith('s-b')
  })
})

describe('PetSprite definition-driven render', () => {
  it('labels the sprite with the pet display name', () => {
    renderPet()
    expect(screen.queryByRole('button', { name: '鲸鱼娘' })).not.toBeNull()
  })

  it('shows the renamed snapshot name in the hover panel', () => {
    renderPet()
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.queryByText('泡泡')).not.toBeNull()
  })

  it('advances a configured scene sequence after the current track duration', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const definition = petDefinition()
    definition.sequences = {
      thinking: ['running', 'waiting', 'running', 'waiting', 'running'],
    }
    renderPet({
      definition,
      snapshot: { ...snapshot, animation: 'running', phase: 'thinking' },
    })
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    expect(sprite.style.backgroundPosition).toBe('0px -1120px')
    now = 1_500
    act(() => { for (const timer of timers.splice(0)) timer.callback() })
    expect(sprite.style.backgroundPosition).toBe('0px -960px')
  })

  it('skips redundant backgroundPosition style assignments when frame coordinates do not change (issue #1013)', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    // This aspect ratio rounds the ornament frame width to zero, so advancing frames keeps the same coordinates.
    renderPet({
      snapshot: { ...snapshot, animation: 'idle', phase: 'idle' },
    })
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    const styleSetterSpy = vi.spyOn(sprite.style, 'backgroundPosition', 'set')
    now = 16
    act(() => { for (const timer of timers.splice(0)) timer.callback() })
    expect(styleSetterSpy).not.toHaveBeenCalled()
    expect(timers[0]?.at).toBe(400)
    now = 410
    act(() => { for (const timer of timers.splice(0)) timer.callback() })
    expect(styleSetterSpy).toHaveBeenCalledTimes(1)
  })
})

describe('PetSprite panel chrome from the voice pack (pet-center M4)', () => {
  const voicedDefinition = (): PetDefinition => ({
    ...petDefinition(),
    panel: {
      labels: { feed: '投喂', rename: '起名字', hide: '藏起来', confirm: '好的' },
      stats: { rank: '好感 {rank}', treats: '鱼干 {n}', points: '{points} 分' },
    },
  })

  it('renders pack labels and stat formats, falling back per slot', () => {
    renderPet({ definition: voicedDefinition() })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('投喂')).toBeDefined()
    expect(screen.getByText('起名字')).toBeDefined()
    expect(screen.getByText('藏起来')).toBeDefined()
    expect(screen.getByText('好感 幼鲸')).toBeDefined()
    expect(screen.getByText('鱼干 3')).toBeDefined()
    expect(screen.getByText('0 分')).toBeDefined()
  })

  it('uses the pack confirm label inside the rename row', () => {
    renderPet({ definition: voicedDefinition() })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    fireEvent.click(screen.getByText('起名字'))
    expect(screen.getByText('好的')).toBeDefined()
  })

  it('hides actions the pack omits', () => {
    renderPet({
      definition: {
        ...petDefinition(),
        panel: { labels: { feed: '投喂' }, actions: ['feed'] },
      },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('投喂')).toBeDefined()
    expect(screen.queryByText('改名')).toBeNull()
    expect(screen.queryByText('隐藏')).toBeNull()
  })

  it('renders no action buttons when the pack hides them all', () => {
    renderPet({ definition: { ...petDefinition(), panel: { actions: [] } } })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.queryByText('喂食')).toBeNull()
    expect(screen.queryByText('改名')).toBeNull()
    expect(screen.queryByText('隐藏')).toBeNull()
    expect(screen.getByText('亲密度 幼鲸')).toBeDefined()
    expect(screen.getByText('小鱼干 ×3')).toBeDefined()
  })

  it('keeps the i18n copy when the pet carries no panel', () => {
    renderPet()
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('喂食')).toBeDefined()
    expect(screen.getByText('改名')).toBeDefined()
    expect(screen.getByText('隐藏')).toBeDefined()
    expect(screen.getByText('亲密度 幼鲸')).toBeDefined()
  })

  it('substitutes cross-slot placeholders in pack stat formats', () => {
    renderPet({ definition: { ...petDefinition(), panel: { stats: { treats: '鱼干 {n}（{points} 分，{rank}）' } } } })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('鱼干 3（0 分，幼鲸）')).toBeDefined()
  })
})
describe('PetSprite gameplay entry in the hover panel (miku generalization)', () => {
  it('renders a 玩法 action and routes clicks to the HUD channel', () => {
    const onGameplayMenu = vi.fn()
    renderPet({ onGameplayMenu })
    expect(screen.queryByText('玩法')).toBeNull()
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('玩法')).toBeDefined()
    fireEvent.click(screen.getByText('玩法'))
    expect(onGameplayMenu).toHaveBeenCalledTimes(1)
  })

  it('omits the 玩法 action when the pet carries no gameplay HUD', () => {
    renderPet()
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.queryByText('玩法')).toBeNull()
  })

  it('keeps the 玩法 entry when a voice pack hides every panel action', () => {
    renderPet({
      definition: { ...petDefinition(), panel: { actions: [] } },
      onGameplayMenu: vi.fn(),
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('玩法')).toBeDefined()
    expect(screen.queryByText('喂食')).toBeNull()
  })
})

describe('PetSprite status decoration (pet-center M5, #567)', () => {
  const decoration: DecorationView = {
    apiVersion: 'x-org.linxin666.pet-center/status-decoration-v1',
    id: 'whale',
    assetBase: '/api/pet/decoration/whale',
    entryUrl: '/api/pet/decoration/whale/whale-frames.png',
    cell: { width: 64, height: 48 },
    columns: 4,
    durations: [160, 160, 160, 160],
    loop: true,
    phases: {
      idle: 'hide',
      waiting: { from: 0, to: 1 },
      thinking: { from: 0, to: 3 },
      done: { from: 2, to: 3 },
    },
  }

  const ornament = (): HTMLElement | null => document.body.querySelector('[data-dsh-pet-decoration="whale"]')

  it('renders an aria-hidden ornament inside the status bubble for a bound phase', () => {
    renderPet({ snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration } })
    const el = ornament()
    expect(el).not.toBeNull()
    expect(el!.getAttribute('aria-hidden')).toBe('true')
    expect(el!.style.backgroundImage).toContain('whale-frames.png')
    const bubble = document.body.querySelector('[role="status"][aria-live="polite"]')
    expect(bubble).not.toBeNull()
    expect(bubble!.textContent).toContain('正在思考')
  })

  it('hides the ornament for phases bound to hide and for the idle default', () => {
    renderPet({ snapshot: { ...snapshot, bubble: '等待', phase: 'idle', decoration } })
    expect(ornament()).toBeNull()
  })

  it('holds the segment first frame under prefers-reduced-motion', () => {
    renderPet({ snapshot: { ...snapshot, bubble: '完成', phase: 'done', decoration } })
    const el = ornament()
    expect(el).not.toBeNull()
    expect(el!.style.backgroundPosition).toBe('-48px 0px')
  })

  it('yields the bubble to the whisper (voice moment hides the ornament)', () => {
    renderPet({
      snapshot: {
        ...snapshot,
        phase: 'thinking',
        decoration,
        sessions: [{ sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考', whisper: '冲了冲了' }],
      },
    })
    expect(ornament()).toBeNull()
    expect(document.body.textContent).toContain('冲了冲了')
  })

  it('renders no ornament when the host serves no decoration', () => {
    renderPet({ snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking' } })
    expect(ornament()).toBeNull()
  })

  it('advances the ornament frames on the duration timer and wraps when looping', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    renderPet({ snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration } })
    const el = ornament()!
    const step = (ms: number): void => {
      for (const callback of frames.splice(0)) callback(now)
      now += ms
      for (;;) {
        const due = timers.filter(t => t.at <= now)
        if (due.length === 0) break
        for (const t of due) {
          const idx = timers.indexOf(t)
          if (idx >= 0) timers.splice(idx, 1)
          t.callback()
        }
      }
    }
    expect(el.style.backgroundPosition).toBe('0px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('-24px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('-48px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('-72px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('0px 0px')
  })

  it('advances uneven per-frame durations on each frame own clock', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const uneven: DecorationView = { ...decoration, durations: [100, 300, 50, 50] }
    renderPet({ snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration: uneven } })
    const el = ornament()!
    const step = (ms: number): void => {
      for (const callback of frames.splice(0)) callback(now)
      now += ms
      for (;;) {
        const due = timers.filter(t => t.at <= now)
        if (due.length === 0) break
        for (const t of due) {
          const idx = timers.indexOf(t)
          if (idx >= 0) timers.splice(idx, 1)
          t.callback()
        }
      }
    }
    expect(el.style.backgroundPosition).toBe('0px 0px')
    act(() => { step(501) })
    expect(el.style.backgroundPosition).toBe('0px 0px')
    act(() => { step(99) })
    expect(el.style.backgroundPosition).toBe('-24px 0px')
    act(() => { step(299) })
    expect(el.style.backgroundPosition).toBe('-24px 0px')
    act(() => { step(1) })
    expect(el.style.backgroundPosition).toBe('-48px 0px')
    act(() => { step(50) })
    expect(el.style.backgroundPosition).toBe('-72px 0px')
    act(() => { step(50) })
    expect(el.style.backgroundPosition).toBe('0px 0px')
  })

  it('holds the segment last frame when the loop is off and stops scheduling', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    renderPet({
      visual: <span data-testid="custom-visual" />,
      snapshot: { ...snapshot, bubble: '完成', phase: 'done', decoration: { ...decoration, loop: false } },
    })
    const el = ornament()!
    const step = (ms: number): void => {
      for (const callback of frames.splice(0)) callback(now)
      now += ms
      for (;;) {
        const due = timers.filter(t => t.at <= now)
        if (due.length === 0) break
        for (const t of due) {
          const idx = timers.indexOf(t)
          if (idx >= 0) timers.splice(idx, 1)
          t.callback()
        }
      }
    }
    expect(el.style.backgroundPosition).toBe('-48px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('-72px 0px')
    expect(timers).toHaveLength(0)
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('-72px 0px')
  })

  it('does not schedule a frame loop for a single-frame segment even when looping', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    vi.spyOn(performance, 'now').mockReturnValue(0)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    renderPet({
      visual: <span data-testid="custom-visual" />,
      snapshot: {
        ...snapshot,
        bubble: '失败',
        phase: 'failed',
        decoration: { ...decoration, phases: { ...decoration.phases, failed: { from: 3, to: 3 } } },
      },
    })
    const el = ornament()!
    expect(el.style.backgroundPosition).toBe('-72px 0px')
    expect(timers).toHaveLength(0)
    const step = (ts: number): void => { for (const callback of frames.splice(0)) callback(ts) }
    act(() => { step(161) })
    act(() => { step(322) })
    expect(el.style.backgroundPosition).toBe('-72px 0px')
    expect(timers).toHaveLength(0)
  })

  it('does not advance the background while a frame is still in play', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    renderPet({ snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration } })
    const el = ornament()!
    const step = (ms: number): void => {
      for (const callback of frames.splice(0)) callback(now)
      now += ms
      for (;;) {
        const due = timers.filter(t => t.at <= now)
        if (due.length === 0) break
        for (const t of due) {
          const idx = timers.indexOf(t)
          if (idx >= 0) timers.splice(idx, 1)
          t.callback()
        }
      }
    }
    expect(el.style.backgroundPosition).toBe('0px 0px')
    act(() => { step(80) })
    expect(el.style.backgroundPosition).toBe('0px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('-24px 0px')
  })

  it('catches up every due frame after a long idle gap', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    renderPet({ snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration } })
    const el = ornament()!
    const step = (ms: number): void => {
      for (const callback of frames.splice(0)) callback(now)
      now += ms
      for (;;) {
        const due = timers.filter(t => t.at <= now)
        if (due.length === 0) break
        for (const t of due) {
          const idx = timers.indexOf(t)
          if (idx >= 0) timers.splice(idx, 1)
          t.callback()
        }
      }
    }
    expect(el.style.backgroundPosition).toBe('0px 0px')
    act(() => { step(500) })
    expect(el.style.backgroundPosition).toBe('-72px 0px')
    act(() => { step(161) })
    expect(el.style.backgroundPosition).toBe('0px 0px')
  })

  it('skips redundant backgroundPosition style assignments when frame coordinates do not change (issue #28)', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    renderPet({
      snapshot: {
        ...snapshot,
        bubble: '正在思考',
        phase: 'thinking',
        decoration: { ...decoration, cell: { width: 1, height: 37 } },
      },
    })
    const el = ornament()!
    const styleSetterSpy = vi.spyOn(el.style, 'backgroundPosition', 'set')
    now = 161
    act(() => { for (const timer of timers.splice(0)) timer.callback() })
    expect(el.style.backgroundPosition).toBe('0px 0px')
    expect(styleSetterSpy).not.toHaveBeenCalled()
  })

  it('does not restart the frame loop when an equal-content decoration re-renders', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers: { at: number; callback: () => void }[] = []
    let timerId = 0
    const timerSpy = vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
      timers.push({ at: now + delay, callback })
      return ++timerId
    }) as typeof window.setTimeout)
    const clearSpy = vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    const definition = petDefinition()
    const { result } = renderPet({ definition, snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration } })
    const step = (ms: number): void => {
      for (const callback of frames.splice(0)) callback(now)
      now += ms
      for (;;) {
        const due = timers.filter(t => t.at <= now)
        if (due.length === 0) break
        for (const t of due) {
          const idx = timers.indexOf(t)
          if (idx >= 0) timers.splice(idx, 1)
          t.callback()
        }
      }
    }
    act(() => { step(161) })
    expect(ornament()!.style.backgroundPosition).toBe('-24px 0px')
    const schedulesBefore = timerSpy.mock.calls.length
    const repolled: DecorationView = {
      ...decoration,
      cell: { ...decoration.cell },
      durations: [...decoration.durations],
      phases: { ...decoration.phases },
    }
    result.rerender(<PetSprite {...petProps({ definition, snapshot: { ...snapshot, bubble: '正在思考', phase: 'thinking', decoration: repolled } })} />)
    act(() => { step(161) })
    expect(ornament()!.style.backgroundPosition).toBe('-48px 0px')
    expect(clearSpy).not.toHaveBeenCalled()
    expect(timerSpy.mock.calls.length).toBe(schedulesBefore + 1)
  })
})


describe('PetSprite portal target', () => {
  it('portals the float into the provided target instead of document.body', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    renderPet({ portalTarget: host })
    expect(host.querySelector('[role="button"]')).not.toBeNull()
  })

  it('portals the float into document.body when no target is given', () => {
    renderPet()
    expect(document.body.querySelector('[role="button"]')).not.toBeNull()
  })
})

describe('PetSprite plugin panel actions (issue #6)', () => {
  const withActions = (...ids: string[]): PetStateView => ({
    ...snapshot,
    panelActions: ids.map(id => ({ id, label: id === 'pet-quota-swap' ? '换装' : id, order: 0 })),
  })

  it('renders no plugin action while nothing is registered', () => {
    renderPet()
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('喂食')).toBeDefined()
    expect(document.querySelectorAll('[data-dsh-pet-panel-action]')).toHaveLength(0)
  })

  it('renders a registered action after the built-in row and reports its id on click', () => {
    const onPanelAction = vi.fn()
    renderPet({ snapshot: withActions('pet-quota-swap'), onPanelAction })

    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    const action = screen.getByText('换装')
    const row = action.closest('[class*="actions"]')!
    expect(Array.from(row.children).map(child => child.textContent))
      .toEqual(['喂食', '改名', '隐藏', '换装'])
    expect(action.closest('button')?.getAttribute('data-dsh-pet-panel-action')).toBe('pet-quota-swap')

    fireEvent.click(action)
    expect(onPanelAction).toHaveBeenCalledWith('pet-quota-swap')
  })

  it('renders the plugin tooltip the registration declared', () => {
    renderPet({
      snapshot: {
        ...snapshot,
        panelActions: [{ id: 'pet-quota-swap', label: '换装', title: '切换到下一只宠物', order: 0 }],
      },
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.getByText('换装').closest('button')?.getAttribute('title')).toBe('切换到下一只宠物')
  })

  it('shows a plugin action even when a voice pack hides every built-in action', () => {
    renderPet({
      definition: { ...petDefinition(), panel: { actions: [] } },
      snapshot: withActions('pet-quota-swap'),
    })
    fireEvent.pointerOver(screen.getByRole('button', { name: '鲸鱼娘' }))
    expect(screen.queryByText('喂食')).toBeNull()
    expect(screen.getByText('换装')).toBeDefined()
  })
})

describe('PetSprite status bubble switch (issue #6)', () => {
  const busy = (mode?: 'auto' | 'off'): PetStateView => ({
    ...snapshot,
    animation: 'running',
    phase: 'thinking',
    bubble: '正在思考',
    sessions: [
      { sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' },
      { sessionId: 's-b', animation: 'running-right', phase: 'tool', bubble: '正在使用 grep' },
    ],
    ...(mode === undefined ? {} : { statusBubbles: mode }),
  })

  it('keeps the shipped bubbles for a host that serves no mode', () => {
    renderPet({ snapshot: busy() })
    expect(screen.queryAllByText('正在思考').length).toBeGreaterThan(0)
  })

  it('hides the built-in session and status bubbles when they are switched off', () => {
    renderPet({ snapshot: busy('off') })
    expect(screen.queryAllByText('正在思考')).toHaveLength(0)
    expect(screen.queryByText('正在使用 grep')).toBeNull()
  })

  it('keeps a sibling plugin announcement bubble while the built-in ones are off', () => {
    renderPet({
      snapshot: {
        ...busy('off'),
        announcement: {
          source: 'dsh-pet-quota',
          kind: 'cost',
          title: 'DeepSeek',
          amount: '今日 1.2M tokens',
          tone: 'ok',
          ttlMs: 60_000,
          at: Date.now(),
        },
      },
    })
    expect(screen.queryAllByText('正在思考')).toHaveLength(0)
    expect(screen.queryByText('今日 1.2M tokens')).not.toBeNull()
  })

  it('keeps the interaction feedback bubble while the built-in ones are off', () => {
    renderPet({ snapshot: busy('off'), feedback: { text: '摸摸成功', kind: 'pet', at: 1 } })
    expect(screen.queryByText('摸摸成功')).not.toBeNull()
  })
})

describe('PetSprite announcement bubbles from several publishers (issue #1812)', () => {
  const from = (source: string, amount: string, ageMs = 0): PetAnnouncement => ({
    source,
    kind: 'cost',
    title: 'DeepSeek',
    amount,
    tone: 'ok',
    ttlMs: 60_000,
    at: Date.now() - ageMs,
  })

  it('renders one bubble per publishing plugin', () => {
    renderPet({
      snapshot: {
        ...snapshot,
        announcements: [
          from('dsh-pet-quota', '今日 1.2M tokens'),
          from('dsh-pet-notices', '余额 ¥110.00'),
        ],
      },
    })

    expect(screen.queryByText('今日 1.2M tokens')).not.toBeNull()
    expect(screen.queryByText('余额 ¥110.00')).not.toBeNull()
  })

  it('stacks the publishers above the session bubbles in the served order', () => {
    renderPet({
      snapshot: {
        ...snapshot,
        bubble: '正在思考',
        sessions: [{ sessionId: 's-a', animation: 'running', phase: 'thinking', bubble: '正在思考' }],
        announcements: [
          from('dsh-pet-quota', '今日 1.2M tokens'),
          from('dsh-pet-notices', '余额 ¥110.00'),
        ],
      },
    })

    const stack = screen.getByText('正在思考').closest('div')!
    const tags = Array.from(stack.querySelectorAll('[data-dsh-pet-announcement]'))
      .map(node => node.getAttribute('data-dsh-pet-announcement'))
    expect(tags).toEqual(['dsh-pet-quota', 'dsh-pet-notices'])
  })

  it('renders the singular field alone for a host predating the per-source array', () => {
    renderPet({ snapshot: { ...snapshot, announcement: from('dsh-pet-quota', '今日 1.2M tokens') } })

    expect(screen.queryByText('今日 1.2M tokens')).not.toBeNull()
  })

  it('drops a publisher whose ttl lapsed between polls', () => {
    renderPet({
      snapshot: {
        ...snapshot,
        announcements: [
          from('dsh-pet-quota', '今日 1.2M tokens', 61_000),
          from('dsh-pet-notices', '余额 ¥110.00'),
        ],
      },
    })

    expect(screen.queryByText('今日 1.2M tokens')).toBeNull()
    expect(screen.queryByText('余额 ¥110.00')).not.toBeNull()
  })

  it('yields the whole stack to interaction feedback', () => {
    renderPet({
      snapshot: {
        ...snapshot,
        announcements: [
          from('dsh-pet-quota', '今日 1.2M tokens'),
          from('dsh-pet-notices', '余额 ¥110.00'),
        ],
      },
      feedback: { text: '摸摸成功', kind: 'pet', at: 3 },
    })

    expect(screen.queryByText('摸摸成功')).not.toBeNull()
    expect(screen.queryByText('今日 1.2M tokens')).toBeNull()
    expect(screen.queryByText('余额 ¥110.00')).toBeNull()
  })
})

function captureTimers(clock: () => number): { at: number; callback: () => void }[] {
  const timers: { at: number; callback: () => void }[] = []
  let timerId = 0
  vi.spyOn(window, 'setTimeout').mockImplementation(((callback: () => void, delay = 0) => {
    timers.push({ at: clock() + delay, callback })
    return ++timerId
  }) as typeof window.setTimeout)
  vi.spyOn(window, 'clearTimeout').mockImplementation(() => {})
  return timers
}

function fireDue(timers: { at: number; callback: () => void }[]): void {
  for (const timer of timers.splice(0)) timer.callback()
}

describe('PetSprite render cost (issue #17)', () => {
  it('snaps the atlas grid and the sprite box to whole pixels', () => {
    renderPet()
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    expect(sprite.style.width).toBe('148px')
    expect(sprite.style.height).toBe('160px')
    expect(sprite.style.backgroundSize).toBe('1184px 1440px')
  })

  it('advances frames on a duration timer instead of the screen refresh', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers = captureTimers(() => now)
    const raf = vi.spyOn(window, 'requestAnimationFrame')
    renderPet()
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    expect(raf).not.toHaveBeenCalled()
    expect(timers).toHaveLength(1)
    act(() => { fireDue(timers) })
    expect(timers[0]?.at).toBe(400)
    now = 410
    act(() => { fireDue(timers) })
    expect(sprite.style.backgroundPosition).toBe('-148px 0px')
    expect(timers[0]?.at).toBe(800)
  })

  it('stops waking once a non-looping track holds its final frame', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers = captureTimers(() => now)
    renderPet({ snapshot: { ...snapshot, animation: 'failed', phase: 'failed' } })
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    now = 8 * 450
    act(() => { fireDue(timers) })
    expect(sprite.style.backgroundPosition).toBe('-' + (7 * 148) + 'px -' + (rowOf('failed') * 160) + 'px')
    expect(timers).toHaveLength(0)
    const styleSetterSpy = vi.spyOn(sprite.style, 'backgroundPosition', 'set')
    now = 60_000
    act(() => { fireDue(timers) })
    expect(styleSetterSpy).not.toHaveBeenCalled()
    expect(timers).toHaveLength(0)
  })

  it('repaints a settled frame when the sprite scale changes', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: false,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const timers = captureTimers(() => now)
    const definition = petDefinition()
    const display = snapshot.display
    const failed = { ...snapshot, animation: 'failed' as const, phase: 'failed' as const }
    const first = render(<PetSprite {...petProps({ definition, display, snapshot: failed })} />)
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    now = 8 * 450
    act(() => { fireDue(timers) })
    first.rerender(<PetSprite {...petProps({ definition, display: { ...display, size: 120 }, snapshot: failed })} />)
    expect(sprite.style.width).toBe('111px')
    expect(sprite.style.height).toBe('120px')
    expect(sprite.style.backgroundPosition).toBe('-' + (7 * 111) + 'px -' + (rowOf('failed') * 120) + 'px')
  })
})

describe('PetSprite roaming (issue #17)', () => {
  function captureFrame(clock: () => number): { fire: () => void } {
    let pending: FrameRequestCallback | undefined
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
      pending = callback
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
    return {
      fire: () => {
        const callback = pending
        pending = undefined
        callback?.(clock())
      },
    }
  }

  it('writes the walk position to the element and renders only on landing', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const frame = captureFrame(() => now)
    const onDragEnd = vi.fn()
    const tSpy = vi.fn(t)
    const bus: GameplayBus = {}
    renderPet({ onDragEnd, t: tSpy, bus })
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    const float = sprite.parentElement!.parentElement as HTMLDivElement
    fireEvent.pointerOver(sprite)
    const renders = tSpy.mock.calls.length
    expect(bus.walk?.('left', 120, 60)).toBe(120)
    now = 1_000
    act(() => { frame.fire() })
    expect(float.style.right).toBe('84px')
    expect(float.style.bottom).toBe('20px')
    expect(tSpy.mock.calls.length).toBe(renders)
    now = 2_000
    act(() => { frame.fire() })
    expect(float.style.right).toBe('144px')
    expect(onDragEnd).toHaveBeenCalledTimes(1)
    expect(onDragEnd).toHaveBeenCalledWith(144, 20)
    expect(tSpy.mock.calls.length).toBeGreaterThan(renders)
    expect(float.style.right).toBe('144px')
  })

  it('keeps the walked position when a render lands mid-walk', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const frame = captureFrame(() => now)
    const definition = petDefinition()
    const display = snapshot.display
    const bus: GameplayBus = {}
    const first = render(<PetSprite {...petProps({ definition, display, bus })} />)
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    const float = sprite.parentElement!.parentElement as HTMLDivElement
    bus.walk?.('left', 120, 60)
    now = 1_000
    act(() => { frame.fire() })
    expect(float.style.right).toBe('84px')
    first.rerender(<PetSprite {...petProps({ definition, display, bus })} />)
    expect(float.style.right).toBe('84px')
  })

  it('starts a drag from the position the pet reached mid-walk', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const frame = captureFrame(() => now)
    const onDragEnd = vi.fn()
    const bus: GameplayBus = {}
    renderPet({ onDragEnd, bus })
    const sprite = screen.getByRole('button', { name: '鲸鱼娘' })
    bus.walk?.('left', 120, 60)
    now = 1_000
    act(() => { frame.fire() })
    fireEvent.pointerDown(sprite, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(sprite)
    expect(onDragEnd).toHaveBeenCalledWith(84, 20)
  })
})

