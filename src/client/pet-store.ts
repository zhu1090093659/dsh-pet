
import { defineStore } from '@deepseek-ai/dsh-client-store'
import type { EngineStoreHandle, EngineStoreInstance } from '@deepseek-ai/dsh-client-store'
import type { PetGameplayStateView, PetStateView } from '../service.ts'
import type { PetInteraction } from '../affinity.ts'
import type { PetDefinition } from '../registry.ts'

export interface PetFeedback {
  text: string
  kind: PetInteraction | 'none'
  at: number
}

export interface PetUiState {
  snapshot: PetStateView | null
  pets: PetDefinition[]
  state: 'loading' | 'ready' | 'error'
  error: string | null
  feedback: PetFeedback | null
}

export type PetUiActions = {
  setSnapshot: (draft: PetUiState, snapshot: PetStateView) => void
  setPets: (draft: PetUiState, pets: PetDefinition[]) => void
  setState: (draft: PetUiState, state: PetUiState['state'], error: string | null) => void
  setFeedback: (draft: PetUiState, feedback: PetFeedback | null) => void
  setGameplayView: (draft: PetUiState, view: PetGameplayStateView) => void
}

export function createPetStore(): EngineStoreHandle<PetUiState, PetUiActions> {
  return defineStore({
    init: (): PetUiState => ({
      snapshot: null,
      pets: [],
      state: 'loading',
      error: null,
      feedback: null,
    }),
    actions: {
      setSnapshot: (draft, snapshot) => {
        if (draft.state === 'ready' && draft.error === null && sameSnapshot(draft.snapshot, snapshot)) return
        draft.snapshot = snapshot
        draft.state = 'ready'
        draft.error = null
      },
      setPets: (draft, pets) => {
        draft.pets = pets
      },
      setState: (draft, state, error) => {
        draft.state = state
        draft.error = error
      },
      setFeedback: (draft, feedback) => {
        draft.feedback = feedback
      },
      setGameplayView: (draft, view) => {
        if (draft.snapshot !== null) draft.snapshot = { ...draft.snapshot, gameplay: view }
      },
    },
  })
}

export type { PetInteraction }

function sameSnapshot(previous: PetStateView | null, next: PetStateView): boolean {
  return previous !== null && JSON.stringify(previous) === JSON.stringify(next)
}

export type PetStoreInstance = EngineStoreInstance<PetUiState, PetUiActions>

