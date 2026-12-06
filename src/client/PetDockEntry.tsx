
import { useEffect, useRef, useSyncExternalStore, type ReactElement } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PetDisplayConfig } from '../persist.ts'
import type { PetStoreInstance } from './pet-store.ts'
import { PetSprite } from './PetSprite.tsx'
import { PetRendererSwitch } from './renderers/PetRendererSwitch.tsx'
import { createDragStream, type DragStream } from './drag-stream.ts'
import { GameplayHud, type GameplayApi, type GameplayBus } from './gameplay-hud.tsx'
import { NS } from './locales.ts'
import styles from './pet.module.css'

export interface PetInjected {
  store: PetStoreInstance
  ensure: () => void
  pet: () => void
  feed: () => void
  hide: () => void
  summon: () => void
  dragEnd: (right: number, bottom: number) => void
  rename: (name: string) => void
  panelAction: (id: string) => void
  openSession: (sessionId: string) => void
  feedbackDone: () => void
  gameplay: GameplayApi
}

export type PetDockEntryProps =
  PetInjected
  & PropsLocale<typeof NS>
  & {
    portalTarget?: Element
    lang?: string
  }

const DEFAULT_DISPLAY: PetDisplayConfig = { visible: true, size: 160, right: 24, bottom: 20, bubbleScale: 1 }

export function PetDockEntry(props: PetDockEntryProps): ReactElement {
  const { store, ensure } = props
  const ui = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const snapshot = ui.snapshot
  const feedback = ui.feedback
  const definition = ui.pets.find(entry => entry.id === snapshot?.pet.id) ?? null
  const visible = snapshot?.display.visible ?? true

  useEffect(() => {
    ensure()
  }, [ensure])

  const auxRef = useRef<{ id: string; bus: GameplayBus; drag: DragStream } | null>(null)
  if (definition !== null && (auxRef.current === null || auxRef.current.id !== definition.id)) {
    auxRef.current = { id: definition.id, bus: {}, drag: createDragStream() }
  }
  const aux = auxRef.current
  const gameplay = definition?.gameplay

  if (visible) {
    return (
      <span data-pet-dock data-testid="pet-dock">
        {snapshot === null || definition === null
          ? null
          : (
            <PetRendererSwitch
              definition={definition}
              phase={snapshot?.phase ?? 'idle'}
              onPet={props.pet}
              {...(aux === null ? {} : { drag: aux.drag, bus: aux.bus })}
              t={props.t}
            >
              <PetSprite
                snapshot={snapshot}
                definition={definition}
                display={snapshot.display}
                feedback={feedback}
                onPet={props.pet}
                onFeed={props.feed}
                onHide={props.hide}
                onDragEnd={props.dragEnd}
                onRename={props.rename}
                onPanelAction={props.panelAction}
                onOpenSession={props.openSession}
                onFeedbackDone={props.feedbackDone}
                portalTarget={props.portalTarget}
                dragDisabled={snapshot.gameplay?.mode === 'work'}
                {...(aux === null ? {} : { bus: aux.bus })}
                lang={props.lang}
                {...(gameplay === undefined || aux === null
                  ? {}
                  : {
                      onGameplayTap: (fx: number, fy: number) => aux.bus.tap?.(fx, fy),
                      onGameplayMenu: () => aux.bus.openCard?.(),
                      hud: (
                        <GameplayHud
                          definition={definition}
                          store={store}
                          api={props.gameplay}
                          bus={aux.bus}
                          drag={aux.drag}
                          t={props.t}
                        />
                      ),
                    })}
                t={props.t}
              />
            </PetRendererSwitch>
          )}
      </span>
    )
  }
  const display = snapshot?.display ?? DEFAULT_DISPLAY
  return (
    <button
      type="button"
      className={styles.summon}
      style={{
        position: 'fixed',
        right: display.right,
        bottom: display.bottom,
        zIndex: 2147483000,
      }}
      onClick={props.summon}
      data-testid="pet-summon"
      data-dsh-part="summon-button"
    >
      {props.t('pet.summon', { name: snapshot?.name ?? '' })}
    </button>
  )
}
