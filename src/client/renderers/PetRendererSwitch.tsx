
import { cloneElement, isValidElement, useRef, type ReactElement, type ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PetDefinition } from '../../registry.ts'
import type { ActivityPhase } from '../../state.ts'
import type { PetSpriteProps } from '../PetSprite.tsx'
import { createDragStream, type DragStream } from '../drag-stream.ts'
import type { GameplayBus } from '../gameplay-hud.tsx'
import { defaultPetRendererRegistry } from './registry.ts'
import { Live2dVisualMount } from './live2d/Live2dVisualMount.tsx'
import { Frames2dVisualMount } from './Frames2dVisualMount.tsx'
import type { NS } from '../locales.ts'

export function PetRendererSwitch(props: {
  definition: PetDefinition
  phase: ActivityPhase
  onPet: () => void
  drag?: DragStream
  bus?: GameplayBus
  t: PropsLocale<typeof NS>['t']
  children?: ReactNode
}): ReactElement {
  const renderer = props.definition.renderer ?? 'sprite2d'
  const dragRef = useRef<{ id: string; stream: ReturnType<typeof createDragStream> } | null>(null)
  if (dragRef.current === null || dragRef.current.id !== props.definition.id) {
    dragRef.current = { id: props.definition.id, stream: createDragStream() }
  }
  const drag = props.drag ?? dragRef.current.stream
  if (renderer === 'sprite2d') return <>{props.children}</>
  if (renderer === 'frames2d' && defaultPetRendererRegistry.has('frames2d') && isValidElement<PetSpriteProps>(props.children)) {
    const visual = (
      <Frames2dVisualMount
        definition={props.definition}
        phase={props.phase}
        onPet={props.onPet}
        drag={drag}
        {...(props.bus === undefined ? {} : { bus: props.bus })}
        t={props.t}
      />
    )
    return cloneElement(props.children, { visual, onDraggingChange: (dragging: boolean) => drag.push(dragging) })
  }
  if (renderer === 'live2d' && defaultPetRendererRegistry.has('live2d') && isValidElement<PetSpriteProps>(props.children)) {
    const visual = (
      <Live2dVisualMount
        definition={props.definition}
        phase={props.phase}
        onPet={props.onPet}
        t={props.t}
      />
    )
    return cloneElement(props.children, { visual })
  }
  return (
    <span data-dsh-pet-renderer-fallback={renderer}>
      {props.t('pet.renderer.unavailable', { renderer })}
    </span>
  )
}
