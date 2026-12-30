
import { useEffect, type ReactNode } from 'react'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from './web-extension-contract.ts'
import { PluginSettingsCard, ValueField, BooleanField, ChoiceField, ToggleSwitch } from './PluginSettingsCard.tsx'
import { PetPreview, type PetPreviewDefinition } from './PetPreview.tsx'
import { CardForm, booleanField, choiceField, numberField, type CardActions, type CardShell, type FieldState as CardFieldState } from './settings-form.ts'
import sectionCss from './settings-section.module.css'

export interface PetSettings {
  enabled?: boolean
  visible?: boolean
  size?: number
  right?: number
  bottom?: number
  bubbleScale?: number
  petId?: string
  decorationEnabled?: boolean
  statusBubbles?: string
}

export interface PetSettingsCardState extends CardShell {
  petSelectionFallback: boolean
  enabled: CardFieldState
  visible: CardFieldState
  size: CardFieldState
  right: CardFieldState
  bottom: CardFieldState
  bubbleScale: CardFieldState
  petId: CardFieldState
  decorationEnabled: CardFieldState
  statusBubbles: CardFieldState
  petChoices: readonly { value: string; label: string }[]
  petPreviews: readonly PetPreviewDefinition[]
}

export interface PetSettingsCardFace extends CardActions {
  hooks: {
    petSettingsCard: SnapshotStore<PetSettingsCardState>
  }
  load(): void
  refreshPets(): void
}

const STATUS_BUBBLE_CHOICES = ['auto', 'off'] as const

export const SIZE_RANGE = { min: 32, max: 1024, step: 1 }
export const INSET_RANGE = { min: 0, max: 1000, step: 1 }
export const BUBBLE_SCALE_RANGE = { min: 0.5, max: 2, step: 0.05 }

type PetChoice = PetPreviewDefinition

class PetHttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function fetchPetChoices(): Promise<PetChoice[]> {
  const response = await fetch('/api/pet/pets', { cache: 'no-store' })
  if (!response.ok) throw new PetHttpError('pet pets failed: ' + response.status, response.status)
  return (await response.json()) as PetChoice[]
}

interface PetState {
  petId: string
  visible: boolean
}

async function fetchPetState(): Promise<PetState> {
  const response = await fetch('/api/pet/state')
  if (!response.ok) throw new Error('pet state failed: ' + response.status)
  const body = (await response.json()) as { pet?: { id?: unknown }; display?: { visible?: unknown } }
  if (typeof body.pet?.id !== 'string') throw new Error('pet state has no selected pet')
  return { petId: body.pet.id, visible: body.display?.visible !== false }
}

export class PetSettingsCardController {
  private readonly form: CardForm<PetSettings>
  private readonly store: SnapshotStore<PetSettingsCardState>
  private readonly petChoices: string[] = []
  private readonly petLabels = new Map<string, string>()
  private petPreviews: PetPreviewDefinition[] = []
  private selectedPetId: string | undefined
  private selectedVisible: boolean | undefined
  private stagedPetId: string | undefined
  private stagedVisible: boolean | undefined
  private savingPet = false
  private fallbackQueued = false
  private petSaveFailed = false
  private loaded = false
  private loading = false
  private attempts = 0
  private disposed = false
  private pendingTimer: number | undefined

  constructor(scope: ConfigForm<PetSettings>) {
    this.form = new CardForm(scope, [
      booleanField('enabled'),
      booleanField('decorationEnabled'),
      choiceField('statusBubbles', STATUS_BUBBLE_CHOICES),
      booleanField('visible'),
      numberField('size'),
      numberField('right'),
      numberField('bottom'),
      numberField('bubbleScale'),
      choiceField('petId', this.petChoices),
    ])
    this.store = this.form.bind(() => this.projection())
  }

  private async loadPets(): Promise<void> {
    if (this.loaded || this.disposed || this.loading) return
    this.loading = true
    try {
      const list = await fetchPetChoices()
      if (this.disposed) return
      this.petChoices.splice(0, this.petChoices.length, ...list.map(choice => choice.id))
      this.petPreviews = list
      for (const choice of list) this.petLabels.set(choice.id, choice.displayName)
      this.loaded = true
      this.store.set(this.projection())
    } catch (error) {
      if (this.disposed) return
      if (error instanceof PetHttpError && error.status === 404) return
      this.attempts += 1
      if (this.attempts < 3) {
        this.pendingTimer = window.setTimeout(() => {
          this.pendingTimer = undefined
          if (this.disposed) return
          void this.loadPets()
        }, 3000)
      }
    } finally {
      this.loading = false
    }
  }

  readonly load = (): void => {
    if (this.disposed) return
    void this.loadPetState()
    void this.loadPets()
  }

  readonly refreshPets = (): void => {
    if (this.disposed || this.loading) return
    this.loaded = false
    this.attempts = 0
    void this.loadPets()
  }

  private async loadPetState(): Promise<void> {
    try {
      const state = await fetchPetState()
      if (this.disposed) return
      this.selectedPetId = state.petId
      this.selectedVisible = state.visible
      this.store.set(this.projection())
    } catch {
    }
  }

  private fallback(): boolean {
    const shell = this.form.shell()
    return shell.available && !shell.exposed && this.selectedPetId !== undefined
  }

  private fallbackVisible(): CardFieldState {
    const value = this.stagedVisible ?? this.selectedVisible
    return { text: value === undefined ? '' : String(value), overridden: false, invalid: false }
  }

  private async saveFallback(): Promise<void> {
    const petId = this.stagedPetId
    const visible = this.stagedVisible
    if (this.savingPet) {
      this.fallbackQueued = true
      return
    }
    if (petId === undefined && visible === undefined) return
    if (petId !== undefined && !this.petChoices.includes(petId)) return
    this.savingPet = true
    this.petSaveFailed = false
    this.store.set(this.projection())
    try {
      if (petId !== undefined) {
        const response = await fetch('/api/pet/set-pet', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ petId }),
        })
        const result = (await response.json()) as { ok?: boolean; petId?: string }
        if (!response.ok || result.ok !== true || result.petId !== petId) {
          throw new Error('pet selection was not persisted')
        }
      }
      if (visible !== undefined) {
        const response = await fetch('/api/pet/set-visible', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ visible }),
        })
        if (!response.ok) throw new Error('pet visibility was not persisted')
      }
      const persisted = await fetchPetState()
      if (petId !== undefined && persisted.petId !== petId) throw new Error('pet selection was not persisted')
      if (visible !== undefined && persisted.visible !== visible) throw new Error('pet visibility was not persisted')
      this.selectedPetId = persisted.petId
      this.selectedVisible = persisted.visible
      if (this.stagedPetId === petId) this.stagedPetId = undefined
      if (this.stagedVisible === visible) this.stagedVisible = undefined
    } catch {
      this.petSaveFailed = true
      if (this.stagedPetId === petId) this.stagedPetId = undefined
      if (this.stagedVisible === visible) this.stagedVisible = undefined
    } finally {
      this.savingPet = false
      if (!this.disposed) this.store.set(this.projection())
    }
    if (this.fallbackQueued && !this.disposed) {
      this.fallbackQueued = false
      await this.saveFallback()
    }
  }

  private projection(): PetSettingsCardState {
    const fallback = this.fallback()
    const shell = this.form.shell()
    const configuredPet = this.form.field('petId')
    return {
      ...shell,
      ...(fallback ? {
        exposed: true,
        writable: true,
        dirty: this.stagedPetId !== undefined && this.stagedPetId !== this.selectedPetId
          || this.stagedVisible !== undefined && this.stagedVisible !== this.selectedVisible,
        invalid: this.stagedPetId !== undefined && !this.petChoices.includes(this.stagedPetId),
        saving: this.savingPet,
        failed: this.petSaveFailed,
        failedReason: undefined,
      } : {}),
      petSelectionFallback: fallback,
      enabled: this.form.field('enabled'),
      decorationEnabled: this.form.field('decorationEnabled'),
      statusBubbles: this.form.field('statusBubbles'),
      visible: fallback ? this.fallbackVisible() : this.form.field('visible'),
      size: this.form.field('size'),
      right: this.form.field('right'),
      bottom: this.form.field('bottom'),
      bubbleScale: this.form.field('bubbleScale'),
      petId: fallback
        ? { text: this.stagedPetId ?? this.selectedPetId ?? '', overridden: false, invalid: this.stagedPetId !== undefined && !this.petChoices.includes(this.stagedPetId) }
        : configuredPet.text === '' && this.selectedPetId !== undefined
          ? { ...configuredPet, text: this.selectedPetId }
          : configuredPet,
      petChoices: this.petChoices.map(id => ({ value: id, label: this.petLabels.get(id) ?? id })),
      petPreviews: this.petPreviews,
    }
  }

  inject(): PetSettingsCardFace {
    const actions = this.form.actions()
    return {
      hooks: { petSettingsCard: this.store },
      edit: (field, value) => {
        if (!this.fallback()) return actions.edit(field, value)
        if (field === 'petId') this.stagedPetId = value === '' ? undefined : value
        else if (field === 'visible') this.stagedVisible = value === '' ? undefined : value === 'true'
        else return
        this.petSaveFailed = false
        this.store.set(this.projection())
        void this.saveFallback()
      },
      resetField: (field) => {
        if (!this.fallback()) return actions.resetField(field)
        if (field === 'petId') this.stagedPetId = undefined
        else if (field === 'visible') this.stagedVisible = undefined
        else return
        this.petSaveFailed = false
        this.store.set(this.projection())
      },
      save: () => { if (this.fallback()) void this.saveFallback(); else actions.save() },
      discard: () => {
        if (!this.fallback()) return actions.discard()
        this.stagedPetId = undefined
        this.stagedVisible = undefined
        this.petSaveFailed = false
        this.store.set(this.projection())
      },
      load: this.load,
      refreshPets: this.refreshPets,
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.pendingTimer !== undefined) {
      window.clearTimeout(this.pendingTimer)
      this.pendingTimer = undefined
    }
    this.form.dispose()
  }
}

export type PetSettingsCardProps =
  PropsLocale<'pet'>
  & InjectFace<PetSettingsCardFace>

export function PetSettingsCard(props: PetSettingsCardProps) {
  const { t } = props
  const state = props.usePetSettingsCard(snapshot => snapshot)
  const disabled = !state.writable
  const enabled = state.enabled.text !== 'false'
  const hasChoices = state.petPreviews.length > 0
  const { load, refreshPets } = props
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => {
    if (enabled && !hasChoices) refreshPets()
  }, [enabled, hasChoices, refreshPets])
  const fieldProps = {
    overriddenLabel: t('settings.overridden'),
    resetLabel: t('settings.reset'),
    invalidLabel: t('settings.invalidNumber'),
    disabled,
    presentation: 'segment' as const,
  }
  const enabledSwitch = state.petSelectionFallback
    ? undefined
    : (
      <ToggleSwitch
        labelledBy="settings-pet-title"
        checked={state.enabled.text !== 'false'}
        disabled={disabled}
        onChange={(next) => { props.edit('enabled', String(next)) }}
      />
    )
  return (
    <PluginSettingsCard
      t={t}
      titleKey="settings.title"
      titleId="settings-pet-title"
      descriptionKey="settings.description"
      descriptionNode={state.petSelectionFallback ? t('settings.petHint') : undefined}
      headerAction={enabledSwitch}
      state={state}
      onSave={props.save}
      onDiscard={props.discard}
      alwaysOpen
    >
      <div className={sectionCss.settingsLayout}>
        <section className={sectionCss.selectionGroup}>
          <div className={sectionCss.groupHeader}>
            <h3 className={sectionCss.groupTitle} id="settings-pet-selection-title">{t('settings.pet')}</h3>
            {state.petId.overridden
              ? (
                <button
                  type="button"
                  className={sectionCss.textAction}
                  disabled={disabled}
                  onClick={() => { props.resetField('petId') }}
                >
                  {t('settings.reset')}
                </button>
              )
              : null}
          </div>
          <div
            id="settings-pet-pet"
            className={sectionCss.petGrid}
            role="group"
            aria-labelledby="settings-pet-selection-title"
          >
            {state.petPreviews.map(pet => {
              const selected = state.petId.text === pet.id
              return (
                <button
                  key={pet.id}
                  type="button"
                  className={selected ? `${sectionCss.petChoice} ${sectionCss.petChoiceSelected}` : sectionCss.petChoice}
                  aria-pressed={selected}
                  title={pet.displayName}
                  disabled={disabled}
                  onClick={() => { props.edit('petId', pet.id) }}
                >
                  <PetPreview pet={pet} />
                  <span className={sectionCss.petChoiceLabel}>{pet.displayName}</span>
                </button>
              )
            })}
          </div>
          <p className={state.petId.invalid ? sectionCss.invalid : sectionCss.groupHint}>
            {state.petId.invalid ? t('settings.invalidNumber') : t('settings.petHint')}
          </p>
        </section>

        <div className={sectionCss.settingsColumn}>
          <section className={sectionCss.settingsGroup}>
            <div className={sectionCss.groupHeader}>
              <h3 className={sectionCss.groupTitle} id="settings-pet-display-title">{t('settings.displayGroup')}</h3>
            </div>
            <div className={sectionCss.fields}>
              <BooleanField
                id="settings-pet-visible"
                label={t('settings.visible')}
                hint={t('settings.visibleHint')}
                inheritLabel={t('settings.inherit')}
                onLabel={t('settings.on')}
                offLabel={t('settings.off')}
                {...fieldProps}
                {...state.visible}
                onEdit={(text) => { props.edit('visible', text) }}
                onReset={() => { props.resetField('visible') }}
              />
              {state.petSelectionFallback ? null : <ValueField
                id="settings-pet-size"
                label={t('settings.size')}
                hint={t('settings.sizeHint')}
                numeric
                range={SIZE_RANGE}
                {...fieldProps}
                {...state.size}
                onEdit={(text) => { props.edit('size', text) }}
                onReset={() => { props.resetField('size') }}
              />}
              {state.petSelectionFallback ? null : <ValueField
                id="settings-pet-right"
                label={t('settings.right')}
                hint={t('settings.rightHint')}
                numeric
                range={INSET_RANGE}
                {...fieldProps}
                {...state.right}
                onEdit={(text) => { props.edit('right', text) }}
                onReset={() => { props.resetField('right') }}
              />}
              {state.petSelectionFallback ? null : <ValueField
                id="settings-pet-bottom"
                label={t('settings.bottom')}
                hint={t('settings.bottomHint')}
                numeric
                range={INSET_RANGE}
                {...fieldProps}
                {...state.bottom}
                onEdit={(text) => { props.edit('bottom', text) }}
                onReset={() => { props.resetField('bottom') }}
              />}
            </div>
          </section>

          {state.petSelectionFallback ? null : (
            <section className={sectionCss.settingsGroup}>
              <div className={sectionCss.groupHeader}>
                <h3 className={sectionCss.groupTitle} id="settings-pet-behavior-title">{t('settings.bubbleGroup')}</h3>
              </div>
              <div className={sectionCss.fields}>
                <BooleanField
                  id="settings-pet-decoration"
                  label={t('settings.decoration')}
                  hint={t('settings.decorationHint')}
                  inheritLabel={t('settings.inherit')}
                  onLabel={t('settings.on')}
                  offLabel={t('settings.off')}
                  {...fieldProps}
                  {...state.decorationEnabled}
                  onEdit={(text) => { props.edit('decorationEnabled', text) }}
                  onReset={() => { props.resetField('decorationEnabled') }}
                />
                <ChoiceField
                  id="settings-pet-status-bubbles"
                  label={t('settings.statusBubbles')}
                  hint={t('settings.statusBubblesHint')}
                  inheritLabel={t('settings.inherit')}
                  {...fieldProps}
                  {...state.statusBubbles}
                  choices={[
                    { value: STATUS_BUBBLE_CHOICES[0], label: t('settings.on') },
                    { value: STATUS_BUBBLE_CHOICES[1], label: t('settings.off') },
                  ]}
                  onEdit={(text) => { props.edit('statusBubbles', text) }}
                  onReset={() => { props.resetField('statusBubbles') }}
                />
                <ValueField
                  id="settings-pet-bubble-scale"
                  label={t('settings.bubbleScale')}
                  hint={t('settings.bubbleScaleHint')}
                  numeric
                  range={BUBBLE_SCALE_RANGE}
                  {...fieldProps}
                  {...state.bubbleScale}
                  onEdit={(text) => { props.edit('bubbleScale', text) }}
                  onReset={() => { props.resetField('bubbleScale') }}
                />
              </div>
            </section>
          )}
        </div>
      </div>
    </PluginSettingsCard>
  )
}

export type PetSettingsSectionProps =
  (PropsRuntime<'settings.section'> | PropsRuntime<'web-ui.extension'>)
  & PropsLocale<'pet'>
  & InjectFace<PetSettingsCardFace>

export function PetSettingsSection(props: PetSettingsSectionProps): ReactNode {
  const { t, usePetSettingsCard, save, discard, edit, resetField, load, refreshPets } = props
  return (
    <ul className={sectionCss.sectionList} data-dsh-plugin="pet" data-dsh-part="panel">
      <PetSettingsCard
        t={t}
        usePetSettingsCard={usePetSettingsCard}
        save={save}
        discard={discard}
        edit={edit}
        resetField={resetField}
        load={load}
        refreshPets={refreshPets}
      />
    </ul>
  )
}
