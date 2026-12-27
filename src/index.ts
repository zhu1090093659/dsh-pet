
import { Context, type Volatile } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_STATUS_BUBBLE_MODE, PET_SETTINGS_NAMESPACE, PetService, STATUS_BUBBLE_MODES, statusBubbleMode, type PetConfig, type PetSettingsSection, type PetStatusBubbleMode } from './service.ts'
import { makePetRoutes } from './routes.ts'
import { loadPetRegistry, petPackageRoot } from './registry.ts'
import { BUBBLE_SCALE_MAX, BUBBLE_SCALE_MIN, DEFAULT_PET_ID, DISPLAY_INSET_MAX, DISPLAY_SIZE_MAX, DISPLAY_SIZE_MIN, type PetDisplayConfig } from './persist.ts'
import { mountOnce } from './mount-once.ts'

export { PetService, MAX_SESSION_BUBBLES, DEFAULT_STATUS_BUBBLE_MODE, STATUS_BUBBLE_MODES, statusBubbleMode } from './service.ts'
export type {
  PetConfig,
  PetInteractResult,
  PetSettingsSection,
  PetSessionView,
  PetStateView,
  PetStatusBubbleMode,
} from './service.ts'
export { MAX_PANEL_ACTIONS, PanelActionRegistry, normalizePanelAction } from './panel-actions.ts'
export type {
  PetPanelActionContext,
  PetPanelActionHandler,
  PetPanelActionRegistration,
  PetPanelActionView,
} from './panel-actions.ts'
export {
  AFFINITY_MAX,
  AFFINITY_RANKS,
  applyInteraction,
  applyTurnReward,
  emptyAffinity,
  rankOf,
} from './affinity.ts'
export type {
  AffinityConfig,
  AffinityRank,
  AffinityRankName,
  AffinityState,
  InteractionOutcome,
  PetInteraction,
} from './affinity.ts'
export {
  animationForPhase,
  PetStateMachine,
  rowOf,
} from './state.ts'
export type {
  ActivityPhase,
  PetAnimation,
  PetStateConfig,
  PetStateInput,
  PetStateSnapshot,
} from './state.ts'
export {
  consumeTreat,
  defaultTreatConfig,
  emptyTreatLedger,
  settleTreatGrants,
} from './treats.ts'
export type { TreatConfig, TreatLedger, TreatSettlement } from './treats.ts'
export {
  BUILTIN_REMARKS,
  REMARK_KINDS,
  REMARK_LINE_MAX,
  REMARK_LINES_MAX,
  RemarkPicker,
  builtinRemark,
  normalizePetRemarks,
} from './remarks.ts'
export type { PetRemarks, PetRemarksManifest, RemarkKind } from './remarks.ts'
export {
  DEFAULT_PET_ID,
  DEFAULT_PET_NAME,
  PET_NAME_MAX_LENGTH,
  defaultDisplayConfig,
  emptyPersist,
  loadPetPersist,
  petHomeDir,
  savePetPersist,
} from './persist.ts'
export type { PetDisplayConfig, PetPersist } from './persist.ts'
export {
  DEFAULT_FRAME_COUNTS,
  DEFAULT_PET_CELL,
  DEFAULT_PET_COLUMNS,
  DEFAULT_PET_ROW_COUNT,
  DEFAULT_TRACK_PATTERNS,
  PET_ROW_ORDER,
  codexPetsDir,
  loadPetRegistry,
  petEntryView,
  petPackageRoot,
  resolvePetManifest,
} from './registry.ts'
export type {
  PetDefinition,
  PetEntry,
  PetManifest,
  PetRegistry,
  PetRegistryOptions,
  PetTrackDef,
  PetTrackOverride,
} from './registry.ts'

export {
  makePetRoutes,
  PET_API_PREFIX,
  PET_ASSET_PREFIX,
} from './routes.ts'

export const name = 'pet'

export const inject = ['webServer']

export const PET_FORM_DEFAULTS = {
  visible: true,
  size: 160,
  right: 24,
  bottom: 20,
  bubbleScale: 1,
  petId: DEFAULT_PET_ID,
  enabled: true,
  decorationEnabled: true,
  statusBubbles: DEFAULT_STATUS_BUBBLE_MODE,
} as const

export type LiveField<T> = Volatile<T> | T

export interface PetFormConfig {
  enabled?: LiveField<boolean>
  decorationEnabled?: LiveField<boolean>
  statusBubbles?: LiveField<PetStatusBubbleMode | undefined>
  visible?: LiveField<boolean>
  size?: LiveField<number>
  right?: LiveField<number>
  bottom?: LiveField<number>
  bubbleScale?: LiveField<number>
  petId?: LiveField<string | undefined>
}

export interface PetFormInput {
  visible?: boolean
  size?: number
  right?: number
  bottom?: number
  bubbleScale?: number
  petId?: string
  enabled?: boolean
  decorationEnabled?: boolean
  statusBubbles?: PetStatusBubbleMode
}

interface PetFormOutput {
  visible: Volatile<boolean>
  size: Volatile<number>
  right: Volatile<number>
  bottom: Volatile<number>
  bubbleScale: Volatile<number>
  petId: Volatile<string | undefined>
  enabled: Volatile<boolean>
  decorationEnabled: Volatile<boolean>
  statusBubbles: Volatile<PetStatusBubbleMode | undefined>
}

export const Config: z<PetFormInput, PetFormOutput> = z.object({
  visible: z.boolean().default(PET_FORM_DEFAULTS.visible).volatile(),
  size: z.number().step(1).min(DISPLAY_SIZE_MIN).max(DISPLAY_SIZE_MAX).default(PET_FORM_DEFAULTS.size).volatile(),
  right: z.number().step(1).min(0).max(DISPLAY_INSET_MAX).default(PET_FORM_DEFAULTS.right).volatile(),
  bottom: z.number().step(1).min(0).max(DISPLAY_INSET_MAX).default(PET_FORM_DEFAULTS.bottom).volatile(),
  bubbleScale: z.number().step(0.05).min(BUBBLE_SCALE_MIN).max(BUBBLE_SCALE_MAX).default(PET_FORM_DEFAULTS.bubbleScale).volatile(),
  petId: z.string().volatile(),
  enabled: z.boolean().default(PET_FORM_DEFAULTS.enabled).volatile(),
  decorationEnabled: z.boolean().default(PET_FORM_DEFAULTS.decorationEnabled).volatile(),
  statusBubbles: z.union([...STATUS_BUBBLE_MODES]).default(PET_FORM_DEFAULTS.statusBubbles).volatile(),
})

function readLive<T>(field: LiveField<T> | undefined, fallback: T): T {
  if (field === undefined) return fallback
  const ref = field as { get?: () => T | undefined }
  return typeof ref.get === 'function' ? ref.get() ?? fallback : field as T
}

function displayField<K extends keyof PetDisplayConfig>(
  key: K,
  live: LiveField<PetDisplayConfig[K]> | undefined,
  persisted: Partial<PetDisplayConfig>,
  committed: Partial<PetDisplayConfig>,
): PetDisplayConfig[K] {
  const explicit = committed[key]
  if (explicit !== undefined) return explicit
  const value = readLive<PetDisplayConfig[K]>(live, PET_FORM_DEFAULTS[key])
  if (value !== PET_FORM_DEFAULTS[key]) return value
  const kept = persisted[key]
  return kept === undefined ? value : kept
}

export function petSettingsSection(
  config: PetFormConfig,
  fallbackPetId: string,
  persisted: Partial<PetDisplayConfig> = {},
  committed: Partial<PetDisplayConfig> = {},
): PetSettingsSection {
  const enabled = readLive(config.enabled, PET_FORM_DEFAULTS.enabled)
  return {
    visible: displayField('visible', config.visible, persisted, committed),
    size: displayField('size', config.size, persisted, committed),
    right: displayField('right', config.right, persisted, committed),
    bottom: displayField('bottom', config.bottom, persisted, committed),
    bubbleScale: displayField('bubbleScale', config.bubbleScale, persisted, committed),
    petId: readLive(config.petId, fallbackPetId),
    enabled,
    decorationEnabled: readLive(config.decorationEnabled, PET_FORM_DEFAULTS.decorationEnabled),
    statusBubbles: statusBubbleMode(readLive<PetStatusBubbleMode | undefined>(config.statusBubbles, undefined)),
  }
}

const PET_SETTINGS_ROW_IDS: readonly string[] = ['web-ui-pet', 'ui-pet', PET_SETTINGS_NAMESPACE]

interface ServedSettingsRow {
  ns: string
  user?: Partial<PetDisplayConfig>
}

function servedRow(ctx: Context): ServedSettingsRow | undefined {
  try {
    const settings = ctx.get('settings', false) as { describe(): readonly ServedSettingsRow[] } | undefined
    if (settings === undefined) return undefined
    const rows = settings.describe()
    for (const id of PET_SETTINGS_ROW_IDS) {
      const row = rows.find(candidate => candidate.ns === id)
      if (row !== undefined) return row
    }
    return undefined
  } catch {
    return undefined
  }
}

export const apply = mountOnce('@linxin666/dsh-pet', applyImpl)

export type PetPluginConfig = Omit<PetConfig, 'enabled' | 'decorationEnabled'> & PetFormConfig

function applyImpl(ctx: Context, config: PetPluginConfig = {}): void {
  const registry = config.registry
    ?? loadPetRegistry({
      packageRoot: petPackageRoot(import.meta.url),
      ...(config.pets === undefined ? {} : { extra: config.pets }),
    })
  const service = new PetService(ctx, {
    ...config,
    enabled: readLive(config.enabled, PET_FORM_DEFAULTS.enabled),
    decorationEnabled: readLive(config.decorationEnabled, PET_FORM_DEFAULTS.decorationEnabled),
    statusBubbles: statusBubbleMode(readLive<PetStatusBubbleMode | undefined>(config.statusBubbles, undefined)),
    registry,
  })
  service.settingsNamespaceProvider = () => servedRow(ctx)?.ns

  const current = (): PetSettingsSection =>
    petSettingsSection(config, service.selectedPetId(), service.display(), servedRow(ctx)?.user)
  const routes = makePetRoutes({ service, ctx })
  let disposeRoutes: (() => void) | undefined
  const syncRoutes = (): void => {
    const enabled = current().enabled ?? true
    if (disposeRoutes === undefined && enabled) {
      disposeRoutes = ctx.effect(
        () => {
          const disposers = routes.map((route) => ctx.webServer.register(route))
          return () => { for (const dispose of disposers) dispose() }
        },
        'pet: routes',
      )
    } else if (disposeRoutes !== undefined && !enabled) {
      disposeRoutes()
      disposeRoutes = undefined
    }
  }
  const syncSettings = (): void => {
    const section = current()
    service.applySettingsSection(section)
    service.setEnabled(section.enabled ?? true)
    syncRoutes()
  }
  ctx.on('loader/volatile-update', () => { syncSettings() })
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(() => {
      try {
        return settingsCtx.settings.configure({ auto: false }, ctx.fiber)
      } catch {
        return () => {}
      }
    }, 'pet: settings page policy')
  })
  syncSettings()
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    'loader/volatile-update'(paths: readonly (readonly string[])[]): void
  }
}
