
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactElement, ReactNode, ReactPortal } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { bubbleScaleFor, type PetDisplayConfig } from '../persist.ts'
import type { PetStateView } from '../service.ts'
import { announcementFresh, type PetAnnouncement } from '../announce.ts'
import type { PetDefinition } from '../registry.ts'
import type { GameplayBus } from './gameplay-hud.ts'
import type { PetRoamDirection } from '../gameplay.ts'
import type { DecorationView } from '../contracts/status-decoration.ts'
import type { PetFeedback } from './pet-store.ts'
import { framePosition, rowOfTrack, scaledCellSize, trimTrack } from './spritesheet.ts'
import { createSequenceTimeline } from './sequences.ts'
import { animationForPhase, type ActivityPhase, type PetAnimation } from '../state.ts'
import { NS } from './locales.ts'
import styles from './pet.module.css'

export interface PetSpriteProps {
  snapshot: PetStateView | null
  definition: PetDefinition
  display: PetDisplayConfig
  feedback: PetFeedback | null
  onPet: () => void
  onFeed: () => void
  onHide: () => void
  onDragEnd: (right: number, bottom: number) => void
  onDraggingChange?: (dragging: boolean) => void
  onRename: (name: string) => void
  onPanelAction: (id: string) => void
  onOpenSession: (sessionId: string) => void
  onFeedbackDone: () => void
  visual?: ReactNode
  hud?: ReactNode
  onGameplayTap?: (fractionX: number, fractionY: number) => void
  onGameplayMenu?: () => void
  dragDisabled?: boolean
  bus?: GameplayBus
  portalTarget?: Element
  t: TranslateNS<typeof NS>
  lang?: string
}

function clampOffset(value: number, max: number): number {
  return Math.max(0, Math.min(max, value))
}

function StatusOrnament(props: { decoration: DecorationView; phase: ActivityPhase }): ReactElement | null {
  const { decoration, phase } = props
  const segment = decoration.phases[phase]
  const shown = segment !== undefined && segment !== 'hide'
  const segmentKey = segment !== undefined && segment !== 'hide' ? segment.from + ':' + segment.to : 'none'
  const spanRef = useRef<HTMLSpanElement | null>(null)
  const scale = 18 / decoration.cell.height
  const frameWidth = Math.round(decoration.cell.width * scale)
  const stripWidth = decoration.columns * frameWidth
  const durationsKey = decoration.durations.join(',')
  useEffect(() => {
    if (segment === undefined || segment === 'hide') return
    const el = spanRef.current
    if (el === null) return
    const position = (index: number): string => (-index * frameWidth) + 'px 0px'
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
    let lastPosition = position(segment.from)
    el.style.backgroundPosition = lastPosition
    if (reduceMotion || segment.from === segment.to) return
    let timer = 0
    let index = segment.from
    let elapsed = 0
    let last = performance.now()
    const safeDuration = (frameIndex: number): number => {
      const raw = decoration.durations[frameIndex]
      return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 ? raw : 120
    }
    let cycleDuration = 0
    for (let i = segment.from; i <= segment.to; i += 1) cycleDuration += safeDuration(i)
    const tick = (): void => {
      const now = performance.now()
      const delta = Math.max(0, now - last)
      last = now
      elapsed += delta
      if (decoration.loop && cycleDuration > 0 && elapsed >= cycleDuration) {
        elapsed %= cycleDuration
      }
      let duration = safeDuration(index)
      if (elapsed >= duration) {
        while (elapsed >= duration) {
          elapsed -= duration
          if (index < segment.to) index += 1
          else if (decoration.loop) index = segment.from
          else { elapsed = 0; break }
          duration = safeDuration(index)
        }
        const nextPosition = position(index)
        if (nextPosition !== lastPosition) {
          lastPosition = nextPosition
          el.style.backgroundPosition = nextPosition
        }
      }
      if (!decoration.loop && index === segment.to) return
      timer = window.setTimeout(tick, Math.max(1, duration - elapsed))
    }
    timer = window.setTimeout(tick, 0)
    return () => window.clearTimeout(timer)
  }, [shown, segmentKey, frameWidth, decoration.loop, durationsKey])
  if (!shown) return null
  return (
    <span
      ref={spanRef}
      aria-hidden="true"
      data-dsh-pet-decoration={decoration.id}
      style={{
        display: 'inline-block',
        width: frameWidth,
        height: 18,
        marginRight: 6,
        verticalAlign: 'middle',
        flexShrink: 0,
        backgroundImage: 'url(' + decoration.entryUrl + ')',
        backgroundSize: stripWidth + 'px 18px',
        backgroundRepeat: 'no-repeat',
        backgroundPosition: '0px 0px',
      }}
    />
  )
}

function UsageAnnouncementBubble(props: { announcement: PetAnnouncement }): ReactNode {
  const { announcement } = props
  const tone = announcement.tone === 'low'
    ? styles.bubbleUsageLow
    : announcement.tone === 'warn'
      ? styles.bubbleUsageWarn
      : styles.bubbleUsageOk
  return (
    <div
      className={clsx(styles.bubble, styles.bubbleUsage, tone)}
      role="status"
      aria-live="polite"
      data-dsh-pet-announcement={announcement.source}
    >
      <span className={styles.bubbleUsageHead}>
        <span className={styles.bubbleUsageTitle}>{announcement.title}</span>
        {(announcement.kind === 'balance' || announcement.kind === 'cost') && announcement.amount !== undefined && (
          <span className={styles.bubbleUsageValue}>{announcement.amount}</span>
        )}
        {announcement.kind === 'plan' && announcement.percent !== undefined && (
          <span className={styles.bubbleUsageValue}>{Math.round(announcement.percent) + '%'}</span>
        )}
      </span>
      {announcement.kind === 'plan' && announcement.percent !== undefined && (
        <span className={styles.bubbleUsageMeter}>
          <span
            className={styles.bubbleUsageMeterFill}
            style={{ width: Math.min(100, Math.max(0, announcement.percent)) + '%' }}
          />
        </span>
      )}
      {announcement.note !== undefined && (
        <span className={styles.bubbleUsageNote}>{announcement.note}</span>
      )}
    </div>
  )
}

export function PetSprite(props: PetSpriteProps): ReactPortal {
  const { snapshot, definition, display, feedback } = props
  const spriteRef = useRef<HTMLDivElement | null>(null)
  const floatRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const bubbleRef = useRef<HTMLDivElement | null>(null)
  const [imageReady, setImageReady] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [stackPeek, setStackPeek] = useState(false)
  const [stackPinned, setStackPinned] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [panelAbove, setPanelAbove] = useState(false)
  const [panelLift, setPanelLift] = useState(0)
  const [nameDraft, setNameDraft] = useState('')
  const composingRef = useRef(false)
  const [dragPos, setDragPos] = useState<{ right: number; bottom: number } | null>(null)
  const dragRef = useRef<{ startX: number; startY: number; right: number; bottom: number } | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const frameRef = useRef<{ track: PetAnimation | null; index: number; elapsed: number }>({
    track: null,
    index: 0,
    elapsed: 0,
  })

  const cell = definition.cell
  const columns = definition.columns
  const rows = definition.rows
  const tracks = definition.tracks
  const sequences = definition.sequences
  const panel = definition.panel
  const panelLabel = (slot: 'feed' | 'rename' | 'hide' | 'confirm', i18n: string): string =>
    panel?.labels?.[slot] ?? i18n
  const englishUi = (props.lang ?? (typeof document === 'undefined' ? 'zh' : document.documentElement.lang))
    .toLowerCase()
    .startsWith('en')
  const rankNameOf = (): string => {
    const rawRank = snapshot?.affinity.rank ?? '?'
    const rankEn = snapshot?.affinity.rankEn
    if (englishUi && rankEn !== undefined) return rankEn
    const rankKey = `pet.rank.name.${rawRank}`
    const localized = props.t(rankKey as never)
    return localized !== rankKey ? localized : rawRank
  }
  const panelStat = (
    slot: 'rank' | 'treats' | 'points',
    i18nKey: 'pet.rank' | 'pet.treats' | 'pet.points',
    values: Record<string, string | number>,
  ): string => {
    const format = panel?.stats?.[slot] ?? props.t(i18nKey, values)
    if (panel?.stats?.[slot] === undefined) return format
    const all: Record<string, string | number> = {
      rank: values.rank !== undefined ? values.rank : rankNameOf(),
      n: snapshot?.treats.stocked ?? 0,
      points: snapshot?.affinity.points ?? 0,
    }
    let text = format
    for (const [name, value] of Object.entries(all)) text = text.replaceAll('{' + name + '}', String(value))
    return text
  }
  const panelShows = (action: 'feed' | 'rename' | 'hide'): boolean =>
    panel?.actions === undefined || panel.actions.includes(action)

  useEffect(() => {
    if (props.visual !== undefined) return
    setImageReady(false)
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    const maxAttempts = 3
    let activeImg: HTMLImageElement | null = null

    const loadAtlas = () => {
      const img = new Image()
      activeImg = img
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
      img.src = definition.atlasUrl
    }

    loadAtlas()

    return () => {
      cancelled = true
      if (retryTimer !== undefined) clearTimeout(retryTimer)
      if (activeImg !== null) {
        activeImg.onload = null
        activeImg.onerror = null
      }
    }
  }, [definition.atlasUrl, props.visual])

  const spriteScale = display.size / cell.height
  const phase = snapshot?.phase ?? 'idle'
  const animation = snapshot?.animation ?? 'idle'
  const scaleRef = useRef(spriteScale)
  scaleRef.current = spriteScale
  const paintedRef = useRef<{ row: number; col: number } | null>(null)
  useEffect(() => {
    if (props.visual !== undefined) return
    const reduceMotion = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
    const sequence = animation === animationForPhase(phase) ? sequences?.[phase] : undefined
    const timeline = sequence === undefined ? undefined : createSequenceTimeline(sequence, tracks)
    const sequenceItems = sequence === undefined ? undefined : new Map(
      sequence.map(itemAnimation => {
        const itemRow = rowOfTrack(itemAnimation)
        return [itemAnimation, {
          row: itemRow,
          track: trimTrack(tracks[itemAnimation], rows[itemRow] ?? tracks[itemAnimation].frames.length),
        }]
      }),
    )
    const leadAnimation = sequence?.[0] ?? animation
    const row = rowOfTrack(leadAnimation)
    const track = trimTrack(tracks[leadAnimation], rows[row] ?? tracks[leadAnimation].frames.length)
    let lastPosStr = ''
    const paint = (frameRow: number, col: number): void => {
      paintedRef.current = { row: frameRow, col }
      const pos = framePosition(cell, frameRow, col, scaleRef.current)
      const posStr = pos.x + 'px ' + pos.y + 'px'
      if (posStr === lastPosStr) return
      lastPosStr = posStr
      if (spriteRef.current !== null) {
        spriteRef.current.style.backgroundPosition = posStr
      }
    }
    paint(row, track.frames[0]!)
    if (reduceMotion) return
    let timer = 0
    let last = performance.now()
    let sequenceElapsed = 0
    const schedule = (delay: number): void => {
      timer = window.setTimeout(tick, Math.max(1, delay))
    }
    const tick = (): void => {
      timer = 0
      const now = performance.now()
      const delta = now - last
      last = now
      if (timeline !== undefined && sequenceItems !== undefined) {
        sequenceElapsed += delta
        const current = timeline.frameAt(sequenceElapsed)
        const item = sequenceItems.get(current.animation)!
        paint(item.row, item.track.frames[current.frameIndex]!)
        schedule(timeline.remainingAt(sequenceElapsed))
        return
      }
      const st = frameRef.current
      if (st.track !== animation) {
        st.track = animation
        st.index = 0
        st.elapsed = 0
      }
      st.elapsed += delta
      const maxIndex = track.frames.length - 1
      while (st.elapsed >= (track.durations[st.index] ?? 0) && st.index < maxIndex) {
        st.elapsed -= track.durations[st.index] ?? 0
        st.index += 1
      }
      if (st.elapsed >= (track.durations[st.index] ?? 0)) {
        if (!track.loop) {
          st.index = maxIndex
          paint(row, track.frames[st.index]!)
          return
        }
        st.elapsed = 0
        st.index = 0
      }
      paint(row, track.frames[st.index]!)
      schedule((track.durations[st.index] ?? 0) - st.elapsed)
    }
    schedule(0)
    return () => window.clearTimeout(timer)
  }, [animation, phase, cell, columns, rows, tracks, sequences, props.visual])

  useLayoutEffect(() => {
    const painted = paintedRef.current
    if (props.visual !== undefined || painted === null || spriteRef.current === null) return
    const pos = framePosition(cell, painted.row, painted.col, spriteScale)
    spriteRef.current.style.backgroundPosition = pos.x + 'px ' + pos.y + 'px'
  }, [spriteScale, cell, props.visual])

  const feedbackDoneRef = useRef(props.onFeedbackDone)
  feedbackDoneRef.current = props.onFeedbackDone
  useEffect(() => {
    if (feedback === null) return
    const timer = window.setTimeout(() => feedbackDoneRef.current(), 2600)
    return () => window.clearTimeout(timer)
  }, [feedback])

  const draggedRef = useRef(false)
  const clearHideTimer = (): void => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }

  useEffect(() => () => clearHideTimer(), [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (props.dragDisabled === true) return
    const current = walkTargetRef.current ?? dragPosRef.current ?? { right: display.right, bottom: display.bottom }
    endWalk(false)
    e.preventDefault()
    ;(e.target as HTMLElement).setPointerCapture?.(e.pointerId)
    dragRef.current = { startX: e.clientX, startY: e.clientY, ...current }
    draggedRef.current = false
    setHovered(false)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (drag === null) return
    const dx = e.clientX - drag.startX
    const dy = e.clientY - drag.startY
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      if (!draggedRef.current) props.onDraggingChange?.(true)
      draggedRef.current = true
    }
    const right = clampOffset(drag.right - dx, window.innerWidth - 40)
    const bottom = clampOffset(drag.bottom - dy, window.innerHeight - 40)
    setDragPos({ right, bottom })
  }
  const onPointerUp = (): void => {
    if (dragRef.current === null) return
    dragRef.current = null
    if (draggedRef.current) props.onDraggingChange?.(false)
    if (dragPos !== null) props.onDragEnd(dragPos.right, dragPos.bottom)
  }

  const [facingRight, setFacingRight] = useState(false)
  const walkRafRef = useRef(0)
  const walkTargetRef = useRef<{ right: number; bottom: number } | null>(null)
  const dragPosRef = useRef(dragPos)
  dragPosRef.current = dragPos

  const pos = walkTargetRef.current ?? dragPos ?? { right: display.right, bottom: display.bottom }
  const scaled = scaledCellSize(cell, spriteScale)
  const spriteWidth = scaled.width
  const spriteHeight = scaled.height

  const endWalk = (persist: boolean): void => {
    if (walkRafRef.current === 0) return
    window.cancelAnimationFrame(walkRafRef.current)
    walkRafRef.current = 0
    setFacingRight(false)
    const settled = walkTargetRef.current
    walkTargetRef.current = null
    if (settled === null) return
    setDragPos(settled)
    if (persist) props.onDragEnd(settled.right, settled.bottom)
  }

  useEffect(() => {
    const bus = props.bus
    if (bus === undefined) return undefined
    bus.walk = (direction: PetRoamDirection, distance: number, speed: number): number => {
      if (dragRef.current !== null || walkRafRef.current !== 0) return 0
      const current = dragPosRef.current ?? { right: display.right, bottom: display.bottom }
      const margin = 8
      const maxRight = Math.max(margin, window.innerWidth - spriteWidth - margin)
      const maxBottom = Math.max(margin, window.innerHeight - spriteHeight - margin)
      const wanted = { ...current }
      if (direction === 'left') wanted.right = current.right + distance
      else if (direction === 'right') wanted.right = current.right - distance
      else if (direction === 'up') wanted.bottom = current.bottom + distance
      else wanted.bottom = current.bottom - distance
      const target = {
        right: Math.max(margin, clampOffset(wanted.right, maxRight)),
        bottom: Math.max(margin, clampOffset(wanted.bottom, maxBottom)),
      }
      const travelled = direction === 'left' ? target.right - current.right
        : direction === 'right' ? current.right - target.right
          : direction === 'up' ? target.bottom - current.bottom
            : current.bottom - target.bottom
      if (travelled < 1) return 0
      const duration = Math.max(150, (travelled / Math.max(1, speed)) * 1000)
      const startedAt = performance.now()
      setFacingRight(direction === 'right')
      walkTargetRef.current = current
      const step = (now: number): void => {
        const t = Math.min(1, Math.max(0, (now - startedAt) / duration))
        const next = {
          right: current.right + (target.right - current.right) * t,
          bottom: current.bottom + (target.bottom - current.bottom) * t,
        }
        walkTargetRef.current = next
        const el = floatRef.current
        if (el !== null) {
          el.style.right = next.right + 'px'
          el.style.bottom = next.bottom + 'px'
        }
        if (t < 1) {
          walkRafRef.current = window.requestAnimationFrame(step)
          return
        }
        walkRafRef.current = 0
        walkTargetRef.current = null
        setFacingRight(false)
        setDragPos(next)
        props.onDragEnd(next.right, next.bottom)
      }
      walkRafRef.current = window.requestAnimationFrame(step)
      return travelled
    }
    return () => {
      bus.walk = undefined
      if (walkRafRef.current !== 0) {
        window.cancelAnimationFrame(walkRafRef.current)
        walkRafRef.current = 0
      }
      setFacingRight(false)
      walkTargetRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one registration per sprite
  }, [props.bus, definition.id, display.right, display.bottom, spriteWidth])
  const bubbleScale = bubbleScaleFor(display)

  const statusBubblesOn = (snapshot?.statusBubbles ?? 'auto') !== 'off'
  const sessionBubbles = statusBubblesOn ? (snapshot?.sessions ?? []) : []
  const stackOpen = stackPeek || stackPinned
  const collapsed = !stackOpen && sessionBubbles.length > 1
  const visibleSessions = collapsed ? sessionBubbles.slice(0, 1) : sessionBubbles
  const statusBubble = statusBubblesOn && feedback === null && sessionBubbles.length === 0
    ? snapshot?.bubble
    : undefined
  const announced = snapshot?.announcements ?? (snapshot?.announcement !== undefined ? [snapshot.announcement] : [])
  const now = Date.now()
  const usageAnnouncements = feedback === null ? announced.filter(entry => announcementFresh(entry, now)) : []
  const bubblePresent = feedback !== null || sessionBubbles.length > 0 || statusBubble !== undefined || usageAnnouncements.length > 0
  const displayName = snapshot?.name ?? definition.displayName
  const decoration = snapshot?.decoration

  useEffect(() => {
    if (sessionBubbles.length <= 1) setStackPinned(false)
  }, [sessionBubbles.length])

  useLayoutEffect(() => {
    if (!hovered) {
      setPanelAbove(false)
      setPanelLift(0)
      return
    }
    const updatePanelPlacement = (): void => {
      const sprite = spriteRef.current
      const panel = panelRef.current
      if (sprite === null || panel === null) return
      const availableBelow = window.innerHeight - sprite.getBoundingClientRect().bottom
      const above = availableBelow < panel.getBoundingClientRect().height + 8
      setPanelAbove(above)
      const bubbleHeight = above ? bubbleRef.current?.getBoundingClientRect().height ?? 0 : 0
      setPanelLift(bubbleHeight > 0 ? Math.ceil(bubbleHeight) + 14 : 0)
    }
    updatePanelPlacement()
    window.addEventListener('resize', updatePanelPlacement)
    return () => window.removeEventListener('resize', updatePanelPlacement)
  }, [hovered, renaming, pos.right, pos.bottom, display.size, bubblePresent, sessionBubbles.length, stackOpen, feedback])

  const float = (
    <div
      ref={floatRef}
      className={styles.float}
      style={{
        right: pos.right,
        bottom: pos.bottom,
        zIndex: 2147483000,
        ...({ '--pet-bubble-scale': String(bubbleScale) } as CSSProperties),
      }}
      onPointerEnter={() => {
        clearHideTimer()
        setHovered(true)
      }}
      onPointerLeave={(e) => {
        const next = e.relatedTarget
        if (next instanceof Node && floatRef.current?.contains(next)) return
        if (renaming) return
        clearHideTimer()
        hideTimerRef.current = window.setTimeout(() => setHovered(false), 300)
      }}
    >
      <div
        className={styles.spriteWrap}
        style={{ width: spriteWidth, height: spriteHeight }}
      >
        <div
          ref={spriteRef}
          className={styles.sprite}
          style={{
            width: spriteWidth,
            height: spriteHeight,
            ...(props.visual === undefined
              ? {
                  backgroundImage: imageReady ? 'url(' + definition.atlasUrl + ')' : undefined,
                  backgroundSize: (scaled.width * columns) + 'px ' + (scaled.height * (definition.atlasRows ?? rows.length)) + 'px',
                  backgroundRepeat: 'no-repeat',
                  backgroundPosition: '0 0',
                }
              : {}),
            cursor: dragRef.current === null ? 'grab' : 'grabbing',
            ...(facingRight ? { transform: 'scaleX(-1)' } : {}),
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onClick={(e) => {
            if (draggedRef.current) return
            if (props.onGameplayTap !== undefined && spriteRef.current !== null) {
              const rect = spriteRef.current.getBoundingClientRect()
              if (rect.width > 0 && rect.height > 0) {
                props.onGameplayTap((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
              }
            }
            props.onPet()
          }}
          role="button"
          aria-label={definition.displayName}
        >
          {props.visual}
        </div>
      </div>
      {props.hud}
      {feedback !== null && (
        <div key={feedback.at} ref={bubbleRef} className={clsx(styles.bubble, feedback.kind === 'feed' ? styles.bubbleFeed : styles.bubblePet)}>
          {feedback.text}
        </div>
      )}
      {feedback === null && (sessionBubbles.length > 0 || statusBubble !== undefined || usageAnnouncements.length > 0) && (
        <div
          ref={bubbleRef}
          className={styles.bubbleStack}
          onPointerEnter={() => setStackPeek(true)}
          onPointerLeave={() => setStackPeek(false)}
        >
          {visibleSessions.map((session, index) => {
            const speaksWhisper = session.whisper !== undefined
            const bubble = (
              <button
                key={speaksWhisper ? 'whisper:' + session.whisper : session.sessionId}
                type="button"
                className={clsx(
                  styles.bubble,
                  styles.bubbleStatus,
                  styles.bubbleClickable,
                  speaksWhisper && styles.bubbleWhisper,
                )}
                title={props.t('pet.openSessionHint')}
                onClick={() => { props.onOpenSession(session.sessionId) }}
              >
                {index === 0 && !speaksWhisper && decoration !== undefined && (
                  <StatusOrnament decoration={decoration} phase={phase} />
                )}
                {session.whisper ?? session.bubble}
              </button>
            )
            if (index !== 0 || sessionBubbles.length <= 1) return bubble
            return (
              <span key="primary" className={styles.bubbleAnchor}>
                {bubble}
                <button
                  type="button"
                  className={styles.bubbleMore}
                  title={stackOpen
                    ? props.t('pet.collapseSessions')
                    : props.t('pet.moreSessions', { n: sessionBubbles.length - 1 })}
                  aria-label={stackOpen
                    ? props.t('pet.collapseSessions')
                    : props.t('pet.moreSessions', { n: sessionBubbles.length - 1 })}
                  aria-expanded={stackOpen}
                  onClick={(e) => {
                    e.stopPropagation()
                    setStackPinned(open => !open)
                  }}
                >
                  {stackOpen ? '×' : '+' + String(sessionBubbles.length - 1)}
                </button>
              </span>
            )
          })}
          {sessionBubbles.length === 0 && statusBubble !== undefined && (
            <div
              key="status"
              className={clsx(styles.bubble, styles.bubbleStatus)}
              role="status"
              aria-live="polite"
            >
              {decoration !== undefined && (
                <StatusOrnament decoration={decoration} phase={phase} />
              )}
              {statusBubble}
            </div>
          )}
          {}
          {usageAnnouncements.map(entry => (
            <UsageAnnouncementBubble key={entry.source} announcement={entry} />
          ))}
        </div>
      )}
      {hovered && dragRef.current === null && (
        <div
          ref={panelRef}
          className={clsx(styles.panel, panelAbove && styles.panelAbove)}
          data-placement={panelAbove ? 'above' : 'below'}
          style={panelAbove && panelLift > 0
            ? ({ marginBottom: panelLift } as CSSProperties)
            : undefined}
          onPointerEnter={() => {
            clearHideTimer()
          }}
        >
          {renaming ? (
            <div className={styles.renameRow}>
              <input
                className={styles.nameInput}
                value={nameDraft}
                maxLength={20}
                placeholder={props.t('pet.namePlaceholder')}
                autoFocus
                onChange={(e) => setNameDraft(e.target.value)}
                onCompositionStart={() => { composingRef.current = true }}
                onCompositionEnd={() => { composingRef.current = false }}
                onKeyDown={(e) => {
                  if (composingRef.current || e.nativeEvent.isComposing || e.key === 'Process') return
                  if (e.key === 'Enter') {
                    const trimmed = nameDraft.trim()
                    if (trimmed !== '') {
                      props.onRename(trimmed)
                      setRenaming(false)
                    }
                  } else if (e.key === 'Escape') {
                    setRenaming(false)
                  }
                }}
              />
              <button
                type="button"
                className={styles.action}
                onClick={() => {
                  const trimmed = nameDraft.trim()
                  if (trimmed !== '') {
                    props.onRename(trimmed)
                    setRenaming(false)
                  }
                }}
              >
                {panelLabel('confirm', props.t('pet.confirm'))}
              </button>
            </div>
          ) : (
            <>
              <div className={styles.rankRow}>
                <span className={styles.nameCell}>{displayName}</span>
                <span className={styles.statRank}>
                  {panelStat('rank', 'pet.rank', { rank: rankNameOf() })}
                </span>
              </div>
              <div className={styles.rankRow}>
                <span className={styles.statTreats}>{panelStat('treats', 'pet.treats', { n: snapshot?.treats.stocked ?? 0 })}</span>
                <span className={styles.statPoints}>{panelStat('points', 'pet.points', { points: snapshot?.affinity.points ?? 0 })}</span>
              </div>
              <div className={styles.actions}>
                {panelShows('feed') && (
                  <button type="button" className={styles.action} onClick={props.onFeed}>
                    {panelLabel('feed', props.t('pet.feed'))}
                  </button>
                )}
                {panelShows('rename') && (
                  <button
                    type="button"
                    className={styles.action}
                    onClick={() => {
                      clearHideTimer()
                      setNameDraft(displayName)
                      setRenaming(true)
                    }}
                  >
                    {panelLabel('rename', props.t('pet.rename'))}
                  </button>
                )}
                {panelShows('hide') && (
                  <button type="button" className={styles.action} onClick={props.onHide}>
                    {panelLabel('hide', props.t('pet.hide'))}
                  </button>
                )}
                {props.onGameplayMenu !== undefined && (
                  <button type="button" className={styles.action} onClick={props.onGameplayMenu}>
                    {props.t('pet.gameplay.menu')}
                  </button>
                )}
                {}
                {(snapshot?.panelActions ?? []).map(action => (
                  <button
                    key={action.id}
                    type="button"
                    className={styles.action}
                    data-dsh-pet-panel-action={action.id}
                    {...(action.title === undefined ? {} : { title: action.title })}
                    onClick={() => { props.onPanelAction(action.id) }}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )

  return createPortal(float, props.portalTarget ?? document.body)
}
