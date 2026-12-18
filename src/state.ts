
export type ActivityPhase = 'idle' | 'waiting' | 'thinking' | 'tool' | 'review' | 'done' | 'failed'

export type PetAnimation =
  | 'idle'
  | 'running-right'
  | 'running-left'
  | 'waving'
  | 'jumping'
  | 'failed'
  | 'waiting'
  | 'running'
  | 'review'

export interface PetStateInput {
  phase: ActivityPhase
  line?: string
  phrase?: string
}

export interface PetStateSnapshot {
  animation: PetAnimation
  bubble?: string
  animationStartedAt: number
  phase: ActivityPhase
  sessionActive: boolean
}

export interface PetStateConfig {
  celebrateMs: number
  failureMs: number
}

export const defaultPetStateConfig: PetStateConfig = { celebrateMs: 2400, failureMs: 2400 }

export function animationForPhase(phase: ActivityPhase): PetAnimation {
  switch (phase) {
    case 'thinking': return 'running'
    case 'tool': return 'running-right'
    case 'review': return 'review'
    case 'waiting': return 'waiting'
    case 'done': return 'jumping'
    case 'failed': return 'failed'
    case 'idle': return 'idle'
  }
}

const ANIMATION_ROWS: Readonly<Record<PetAnimation, number>> = {
  'idle': 0,
  'running-right': 1,
  'running-left': 2,
  'waving': 3,
  'jumping': 4,
  'failed': 5,
  'waiting': 6,
  'running': 7,
  'review': 8,
}

export function rowOf(animation: PetAnimation): number {
  return ANIMATION_ROWS[animation]
}

export class PetStateMachine {
  private phase: ActivityPhase = 'idle'
  private line: string | undefined
  private phrase: string | undefined
  private sessionActive = false
  private doneAt: number | undefined
  private failedAt: number | undefined
  private readonly config: PetStateConfig

  constructor(
    config: Partial<PetStateConfig> = defaultPetStateConfig,
    private readonly now: () => number = Date.now,
  ) {
    this.config = { ...defaultPetStateConfig, ...config }
  }

  onActivityStatus(input: PetStateInput): void {
    this.phase = input.phase
    this.line = input.line
    this.phrase = input.phrase
    this.doneAt = input.phase === 'done' ? this.now() : undefined
    this.failedAt = input.phase === 'failed' ? this.now() : undefined
  }

  onSessionActive(): void {
    this.sessionActive = true
  }

  onSessionDisposed(): void {
    this.sessionActive = false
    this.phase = 'idle'
    this.line = undefined
    this.phrase = undefined
    this.doneAt = undefined
    this.failedAt = undefined
  }

  render(): PetStateSnapshot {
    const nowMs = this.now()
    let animation = animationForPhase(this.phase)
    const doneSettled = this.phase === 'done'
      && this.doneAt !== undefined
      && nowMs - this.doneAt >= this.config.celebrateMs
    const failedSettled = this.phase === 'failed'
      && this.failedAt !== undefined
      && nowMs - this.failedAt >= this.config.failureMs
    if (doneSettled || failedSettled) animation = 'idle'
    const settled = this.phase === 'idle' || doneSettled || failedSettled
    const bubble = settled ? undefined : this.phrase ?? this.line
    return {
      animation,
      ...(bubble === undefined ? {} : { bubble }),
      animationStartedAt: nowMs,
      phase: this.phase,
      sessionActive: this.sessionActive,
    }
  }
}
