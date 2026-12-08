/**
 * The video a brand-new account meets first, outside the Generate Video node
 * (whose defaults are NODE_DEFINITIONS' own): each product's first video
 * setting. Every one must be affordable from the welcome grant
 * (`TIER_CREDITS.free`), at the price the account is charged —
 * `__tests__/new-account-video-defaults.test.ts` prices each through
 * `/v1/generate-video`'s own pricing and fails the build when one costs more.
 * A product that changes its first video setting changes its row here.
 */
export interface NewAccountVideoDefault {
  /** Where the account meets it. */
  readonly surface: string
  /** The video model, a `MODEL_CATALOG` id. */
  readonly model: string
  /** The length, in seconds. */
  readonly seconds: number
  /** The resolution, or `lowest`: the lowest the model renders (the free-credit video limits' own lowest). */
  readonly resolution: string
}

export const NEW_ACCOUNT_VIDEO_DEFAULTS: readonly NewAccountVideoDefault[] = [
  { surface: "Create Video", model: "seedance-2-fast", seconds: 4, resolution: "480p" },
  // Studio opens an account on free credits on the Flash version of its usual model, at the lowest resolution.
  { surface: "Studio shot", model: "seedance-2-5-flash", seconds: 4, resolution: "lowest" },
  // A character's emotion clip in Studio.
  { surface: "Studio emotion clip", model: "seedance-2-fast", seconds: 4, resolution: "lowest" },
]

/**
 * Video a new account can reach that is not held to the welcome grant here,
 * each with why. A node type named here must exist (the guard checks it).
 */
export const NEW_ACCOUNT_VIDEO_EXEMPT: ReadonlyArray<{ readonly id: string; readonly kind: "node" | "run"; readonly reason: string }> = [
  { id: "generate-video-pro", kind: "node", reason: "not a default a new account meets: a multi-segment film opened on purpose, priced per segment" },
  { id: "video-remake", kind: "run", reason: "its first run is covered by its own offer (First Remake on us, ee/lib/first-remake-offer.ts)" },
]
