
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from './web-extension-contract.ts'
import { PetSettingsSection, type PetSettingsCardController } from './PetSettingsCard.tsx'
import { NS } from './locales.ts'
import { installWebExtensionPage } from './web-extension-page.ts'

export function installPetSettingsRegistration(
  ctx: ClientContext,
  controller: PetSettingsCardController,
): () => void {
  return installWebExtensionPage(ctx, {
    key: 'pet',
    order: 130,
    locale: NS,
    label: () => ctx.locale.bind(NS)('settings.title'),
    inject: () => controller.inject(),
    component: PetSettingsSection,
  })
}
