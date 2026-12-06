
const SLOT = Symbol.for('dsh-pet.client-ui-teardown')

interface TeardownSlot {
  [SLOT]?: (() => void) | undefined
}

export function registerPetUiTeardown(teardown: () => void): () => void {
  const slot = globalThis as TeardownSlot
  slot[SLOT] = teardown
  return () => {
    if (slot[SLOT] === teardown) slot[SLOT] = undefined
  }
}

export function takeoverPetUiTeardown(): void {
  const slot = globalThis as TeardownSlot
  const teardown = slot[SLOT]
  slot[SLOT] = undefined
  teardown?.()
}
