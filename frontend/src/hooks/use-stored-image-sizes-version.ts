/**
 * Re-renders its caller whenever a stored picture's size becomes known
 * (`lib/stored-image-sizes.ts`), so a price read from those sizes is read
 * again. Returns the registry's change count, for a dependency list.
 */
import { useSyncExternalStore } from "react"
import { onStoredImageSizes, storedImageSizesVersion } from "@/lib/stored-image-sizes"

export function useStoredImageSizesVersion(): number {
  return useSyncExternalStore(onStoredImageSizes, storedImageSizesVersion, storedImageSizesVersion)
}
