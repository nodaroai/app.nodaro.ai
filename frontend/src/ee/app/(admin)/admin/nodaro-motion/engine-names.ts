import type { AdminTrendEngine } from "@/lib/api"

/**
 * Each engine's internal name, shown to admins beside its public name (the engine blocks, the engine prompt). Typed
 * over the internal engine list, so a new engine does not compile until it has one. Nodaro Wave's is its id.
 */
export const INTERNAL_ENGINE_NAMES: Readonly<Record<AdminTrendEngine, string>> = {
  "seedance-2-5": "Seedance 2.5",
  "kling-4": "Kling 4",
  happywan: "happywan",
}
