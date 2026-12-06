
import type { SettingsSectionOwnerProps } from '@deepseek-ai/dsh-client-ui-settings/client'

export interface WebUiExtensionService {
  readonly sectionId: 'web-ui-plugins'
  label(): string
  open(id: string): boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    webUiExtensions?: WebUiExtensionService
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    'web-ui.extension': {
      kind: 'keyed'
      scope: 'root'
      owner: SettingsSectionOwnerProps
    }
  }
}
