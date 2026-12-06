import { clientBundle } from './shared/tsdown.client.ts'
import { live2dVendorBundle } from './tsdown.live2d-vendor.ts'

export default clientBundle('@linxin666/dsh-pet', [
  'src/index.ts',
], {
  libExternal: ['@deepseek-ai/dsh-settings'],
  companions: [live2dVendorBundle()],
})
