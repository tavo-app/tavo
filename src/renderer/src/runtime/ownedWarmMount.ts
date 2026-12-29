// Private admission handshake for the dev-owned lifecycle fault fixture only.
// No checkpoint, store mutation, draft copy, persistence or public setter.
let coldHydrated = false
export const ownedWarmMountReady = (): boolean => coldHydrated
export const markOwnedColdHydrated = (): void => { coldHydrated = true }
