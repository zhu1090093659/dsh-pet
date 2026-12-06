
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'

export type FieldWrite =
  | { kind: 'set'; value: unknown }
  | { kind: 'clear' }

export interface FieldSpec {
  field: string
  entry: 'pick' | 'type'
  secret?: boolean
  format: (value: unknown) => string
  parse: (text: string) => FieldWrite | undefined
}

export interface FieldState {
  text: string
  overridden: boolean
  invalid: boolean
}

export interface CardShell {
  available: boolean
  exposed: boolean
  writable: boolean
  dirty: boolean
  invalid: boolean
  saving: boolean
  failed: boolean
  failedReason?: string
}

export interface CardActions {
  edit: (field: string, text: string) => void
  resetField: (field: string) => void
  save: () => void
  discard: () => void
}

export const TYPE_PAUSE_MS = 600

interface StagedEdit {
  text: string
  clear: boolean
}

interface PlannedWrite {
  field: string
  op: BatchedWrite
  judge: (() => boolean) | undefined
}

export interface BatchedWrite {
  field: string
  op: 'set' | 'unset'
  value?: unknown
}

export interface NumberConstraints {
  integer?: boolean
  min?: number
}

export function numberField(field: string, constraints: NumberConstraints = {}): FieldSpec {
  const { integer = false, min } = constraints
  return {
    field,
    entry: 'type',
    format: value => typeof value === 'number' ? String(value) : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed)) return undefined
      if (integer && !Number.isInteger(parsed)) return undefined
      if (min !== undefined && parsed < min) return undefined
      return { kind: 'set', value: parsed }
    },
  }
}

export function textField(field: string, entry: FieldSpec['entry'] = 'type'): FieldSpec {
  return {
    field,
    entry,
    format: value => typeof value === 'string' ? value : '',
    parse: (text) => {
      const trimmed = text.trim()
      return trimmed === '' ? { kind: 'clear' } : { kind: 'set', value: trimmed }
    },
  }
}

export function secretField(field: string): FieldSpec {
  return { ...textField(field), secret: true }
}

export function booleanField(field: string): FieldSpec {
  return {
    field,
    entry: 'pick',
    format: value => typeof value === 'boolean' ? String(value) : '',
    parse: (text) => {
      const trimmed = text.trim()
      if (trimmed === '') return { kind: 'clear' }
      if (trimmed === 'true') return { kind: 'set', value: true }
      if (trimmed === 'false') return { kind: 'set', value: false }
      return undefined
    },
  }
}

export function choiceField(field: string, choices: readonly string[]): FieldSpec {
  return {
    field,
    entry: 'pick',
    format: value => typeof value === 'string' && choices.includes(value) ? value : '',
    parse: (text) => {
      if (text === '') return { kind: 'clear' }
      return choices.includes(text) ? { kind: 'set', value: text } : undefined
    },
  }
}

export class CardForm<T> {
  private readonly specs: Map<string, FieldSpec>
  private readonly staged = new Map<string, StagedEdit>()
  private readonly listeners = new Set<() => void>()
  private readonly disposeForm: () => void
  private disposed = false
  private typePause: ReturnType<typeof setTimeout> | undefined
  private saving = false
  private saveQueued = false
  private failed = false
  private failedReason: string | undefined

  constructor(
    private readonly scope: ConfigForm<T>,
    specs: FieldSpec[],
  ) {
    this.specs = new Map(specs.map(spec => [spec.field, spec]))
    this.disposeForm = scope.subscribe(() => { this.publish() })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    clearTimeout(this.typePause)
    this.disposeForm()
    this.listeners.clear()
  }

  bind<S>(project: () => S): SnapshotStore<S> {
    const store = createSnapshotStore(project())
    this.listeners.add(() => { store.set(project()) })
    return store
  }

  shell(): CardShell {
    const snapshot = this.scope.getSnapshot()
    const plan = this.plan()
    return {
      available: snapshot.status !== 'loading',
      exposed: snapshot.status === 'ready',
      writable: snapshot.writable,
      dirty: plan.length > 0,
      invalid: plan.some(item => item.judge === undefined),
      saving: this.saving,
      failed: this.failed,
      ...this.failedReason === undefined ? {} : { failedReason: this.failedReason },
    }
  }

  field(field: string): FieldState {
    const spec = this.specOf(field)
    const staged = this.staged.get(field)
    if (staged === undefined) {
      return { text: spec.format(this.sectionValue(field)), overridden: this.stored(field), invalid: false }
    }
    const write = staged.clear ? { kind: 'clear' as const } : spec.parse(staged.text)
    return {
      text: staged.text,
      overridden: write?.kind === 'set',
      invalid: write === undefined,
    }
  }

  actions(): CardActions {
    return {
      edit: (field, text) => { this.stage(field, { text, clear: false }) },
      resetField: (field) => {
        this.stage(field, { text: this.specOf(field).format(this.baseValue(field)), clear: true })
      },
      save: () => { this.applyNow() },
      discard: () => {
        clearTimeout(this.typePause)
        if (this.staged.size === 0 && !this.failed) return
        this.staged.clear()
        this.failed = false
        this.failedReason = undefined
        this.publish()
      },
    }
  }

  async requestSave(): Promise<void> {
    if (this.saving) {
      this.saveQueued = true
      return
    }
    await this.save()
    if (!this.saveQueued) return
    this.saveQueued = false
    await this.requestSave()
  }

  async save(): Promise<void> {
    const plan = this.plan()
    const valid = plan.filter((item): item is PlannedWrite & { judge: () => boolean } => item.judge !== undefined)
    if (valid.length === 0 || this.saving) return
    const pending = new Map<string, StagedEdit | undefined>()
    for (const item of valid) pending.set(item.field, this.staged.get(item.field))
    this.saving = true
    this.failed = false
    this.failedReason = undefined
    this.publish()
    const ops: Array<{ op: 'set'; path: string[]; value: string | number | boolean } | { op: 'unset'; path: string[] }> = valid.map(item => item.op.op === 'set'
      ? { op: 'set', path: [item.field], value: (item.op as { value: string | number | boolean }).value }
      : { op: 'unset', path: [item.field] })
    let failedReason: string | undefined
    let accepted = false
    try {
      accepted = await this.scope.mutate(ops)
    } catch (error) {
      failedReason = error instanceof Error ? error.message : String(error)
    }
    const landed = accepted && failedReason === undefined && valid.every(item => item.judge())
    for (const [field, before] of pending) {
      if (this.staged.get(field) !== before) continue
      if (landed || before === undefined || before.clear || this.specOf(field).entry === 'pick') this.staged.delete(field)
    }
    this.saving = false
    this.failed = !landed
    this.failedReason = failedReason
    this.publish()
  }

  private plan(): PlannedWrite[] {
    const plan: PlannedWrite[] = []
    for (const [field, staged] of this.staged) {
      const spec = this.specOf(field)
      if (staged.clear) {
        if (this.stored(field)) plan.push({ field, op: { field, op: 'unset' }, judge: () => this.landedUnset(field) })
        continue
      }
      if (staged.text === spec.format(this.sectionValue(field))) continue
      const write = spec.parse(staged.text)
      if (write === undefined) plan.push({ field, op: { field, op: 'unset' }, judge: undefined })
      else if (write.kind === 'clear') plan.push({ field, op: { field, op: 'unset' }, judge: () => this.landedUnset(field) })
      else plan.push({ field, op: { field, op: 'set', value: write.value }, judge: () => this.landedSet(field, write.value) })
    }
    return plan
  }

  private landedSet(field: string, value: unknown): boolean {
    if (this.specOf(field).secret) return true
    return this.userLayer()?.[field] === value
  }

  private landedUnset(field: string): boolean {
    return !this.stored(field)
  }

  private stage(field: string, edit: StagedEdit): void {
    this.staged.set(field, edit)
    this.failed = false
    this.failedReason = undefined
    this.publish()
    if (edit.clear || this.specOf(field).entry === 'pick') {
      this.applyNow()
      return
    }
    clearTimeout(this.typePause)
    this.typePause = setTimeout(() => { this.applyNow() }, TYPE_PAUSE_MS)
  }

  private applyNow(): void {
    clearTimeout(this.typePause)
    this.typePause = undefined
    if (this.disposed) return
    void this.requestSave()
  }

  private specOf(field: string): FieldSpec {
    const spec = this.specs.get(field)
    if (spec === undefined) throw new Error(`settings card has no field ${field}`)
    return spec
  }

  private snapshotOf(): ConfigFormSnapshot<T> {
    return this.scope.getSnapshot()
  }

  private sectionValue(field: string): unknown {
    return (this.snapshotOf().value as Record<string, unknown> | undefined)?.[field]
  }

  private baseValue(field: string): unknown {
    return (this.snapshotOf().base as Record<string, unknown> | undefined)?.[field]
  }

  private userLayer(): Record<string, unknown> | undefined {
    return this.snapshotOf().user as Record<string, unknown> | undefined
  }

  private stored(field: string): boolean {
    const user = this.userLayer()
    return user !== undefined && Object.hasOwn(user, field)
  }

  private publish(): void {
    for (const listener of this.listeners) listener()
  }
}
