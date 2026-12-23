/**
 * How long the client waits for a route that may take longer than a minute
 * to answer: the single list every request is looked up in.
 *
 * A request is cut {@link DEFAULT_TIMEOUT_MS} after it starts, unless its
 * route is listed here: then it waits {@link SLOW_ROUTE_TIMEOUT_MS}. A listed
 * route does its work inside the request before it answers (a model writing,
 * a media file being measured, a page being read), and that work can run past
 * a minute.
 *
 * Keyed by the server's route, `"METHOD /v1/path/:param"`, so every call that
 * reaches the route gets it: the resource method, `nodes.run(type)` (whose
 * route comes from the node type), and a raw `client.request`.
 *
 * Precedence: a `timeoutMs` passed to the call, then a `timeoutMs` given to
 * the client, then this list, then the client's 60 s default. A request that
 * carries a file keeps its upload timing (`uploadStallTimeoutMs`,
 * `uploadAnswerTimeoutMs`) whatever this list says.
 *
 * The platform holds this list to its routes: a route the server marks as
 * slow and missing here, or an entry here the server does not mark, fails its
 * build.
 */

/** The limit of a request whose route is not listed, in ms. */
export const DEFAULT_TIMEOUT_MS = 60_000

/**
 * The limit of a request to a listed slow route, in ms. A proxy in front of a
 * server commonly answers with an error when the server has sent nothing for
 * about 100 seconds; the client gives its own clear timeout just before that.
 * A deployment with no such proxy can wait longer with the client's
 * `timeoutMs` option.
 */
export const SLOW_ROUTE_TIMEOUT_MS = 95_000

/** The routes the platform itself serves that may take longer than a minute. */
export const SLOW_ROUTES: readonly string[] = Object.freeze([
  "POST /v1/3d-scene/edit",
  "POST /v1/3d-scene/generate",
  "POST /v1/3d-title/generate",
  "POST /v1/add-captions",
  "POST /v1/after-effects/generate",
  "POST /v1/ai-avatar",
  "POST /v1/ai-writer/generate",
  "POST /v1/app/:slug/run",
  "POST /v1/app/:slug/runs/:runId/resume",
  "POST /v1/audio-isolation",
  "POST /v1/audio-separation",
  "POST /v1/characters/:id/approve-portrait",
  "POST /v1/characters/:id/llm-caption",
  "POST /v1/clip-pack",
  "POST /v1/clip-pack/estimate",
  "POST /v1/combine-videos",
  "POST /v1/creatures/:id/approve-main-image",
  "POST /v1/creatures/:id/llm-caption",
  "POST /v1/credits/seedance-hd-estimate",
  "POST /v1/credits/seedance-ref-estimate",
  "POST /v1/describe-to-picker",
  "POST /v1/dubbing",
  "POST /v1/dubbing/:jobId/languages",
  "POST /v1/edit-3d-scene",
  "POST /v1/edit-image",
  "POST /v1/episode-chapters",
  "POST /v1/episode-chapters/estimate",
  "POST /v1/episode-trailer",
  "POST /v1/episode-trailer/estimate",
  "POST /v1/extend-video",
  "POST /v1/face-swap",
  "POST /v1/generate-3d-scene",
  "POST /v1/generate-character",
  "POST /v1/generate-character-asset",
  "POST /v1/generate-character-motion",
  "POST /v1/generate-creature-asset",
  "POST /v1/generate-image",
  "POST /v1/generate-object-asset",
  "POST /v1/generate-video",
  "POST /v1/image-critic",
  "POST /v1/image-overlay/suggest-placement",
  "POST /v1/image-to-image",
  "POST /v1/image-to-text/describe",
  "POST /v1/lip-sync",
  "POST /v1/llm-chat/generate",
  "POST /v1/llm-suggest-description",
  "POST /v1/llm/structured",
  "POST /v1/locations/:id/approve-main-image",
  "POST /v1/locations/:id/llm-caption",
  "POST /v1/loop-video",
  "POST /v1/lottie-overlay/generate",
  "POST /v1/mask-composite",
  "POST /v1/media/process",
  "POST /v1/meta-ads-scrape",
  "POST /v1/meta-ads-scrape/advertisers",
  "POST /v1/motion-graphics/generate",
  "POST /v1/motion-transfer",
  "POST /v1/objects/:id/approve-main-image",
  "POST /v1/objects/:id/llm-caption",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/add_broll",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/anchor_scene_style",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/audit_images",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/audit_prompt",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/bridge_to_next_scene",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/fix_continuity",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/generate_motion",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/improve_prompt",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/optimize_for_model",
  "POST /v1/pipelines/:id/entities/:sceneId/helpers/validate_match_cut",
  "POST /v1/pipelines/:id/stages/:stage_name/chat",
  "POST /v1/pitch-tempo",
  "POST /v1/podcast-pack",
  "POST /v1/podcast-pack/:id/start",
  "POST /v1/podcast-pack/estimate",
  "POST /v1/prompt-helper/wizard",
  "POST /v1/qa-check",
  "POST /v1/quote",
  "POST /v1/reduce",
  "POST /v1/save-to-storage",
  "POST /v1/scene-graph/generate",
  "POST /v1/social/publish",
  "POST /v1/speaker-layout",
  "POST /v1/speaker-layout/estimate",
  "POST /v1/split-image",
  "POST /v1/still-to-video",
  "POST /v1/suno/style-boost",
  "POST /v1/suno/voice/generate",
  "POST /v1/suno/voice/validate",
  "POST /v1/switchx",
  "POST /v1/telegram-channel/fetch",
  "POST /v1/text-to-dialogue",
  "POST /v1/text-to-picker",
  "POST /v1/text-to-video",
  "POST /v1/tighten-episode",
  "POST /v1/tighten-episode/estimate",
  "POST /v1/transcribe",
  "POST /v1/trends/:slug/estimate",
  "POST /v1/trends/:slug/runs",
  "POST /v1/trim-video",
  "POST /v1/video-depth",
  "POST /v1/video-mask",
  "POST /v1/video-overlay",
  "POST /v1/video-sfx",
  "POST /v1/video-to-video",
  "POST /v1/video-upscale",
  "POST /v1/voice-changer",
  "POST /v1/voice-clones/from-design",
  "POST /v1/web-scrape",
  "POST /v1/workflows/import",
  "POST /v1/youtube-audio",
])

/**
 * Slow routes served by the hosted platform's own extensions, not by the
 * open-source server: their list is kept by hand, from what those routes do
 * before they answer (a clip measured, a model asked, a job waited for).
 */
export const HOSTED_SLOW_ROUTES: readonly string[] = Object.freeze([
  "POST /v1/video-remake",
  "POST /v1/video-remake/estimate",
  "POST /v1/video-remake/describe-style",
  "POST /v1/video-remake/:jobId/full-quality",
  "POST /v1/video-remake/:jobId/full-quality/estimate",
  "POST /v1/competitor-discover",
  "GET /v1/studio/productions/:id/export-plan",
  "POST /v1/studio/productions/:id/frame",
  "POST /v1/studio/productions/:id/voice",
  "POST /v1/recast",
  "GET /v1/recast/:id",
  "POST /v1/replace-audio",
  "POST /v1/ugc/cards",
  "POST /v1/edit-video-pro",
  "POST /v1/video-analysis",
  "POST /v1/video-audit",
  "POST /v1/edit-plan",
  "POST /v1/speaker-frames",
])

interface CompiledRoute {
  readonly method: string
  readonly segments: readonly string[]
}

const compiled: readonly CompiledRoute[] = [...SLOW_ROUTES, ...HOSTED_SLOW_ROUTES].map((key) => {
  const [method, pattern] = key.split(" ") as [string, string]
  return { method, segments: pattern.split("/") }
})

/**
 * Whether a request goes to a listed slow route. `path` is the request path as
 * the resources build it (ids encoded, an optional query string ignored); a
 * base URL's own path prefix is not part of it. A literal segment matches only
 * itself and a `:param` segment any non-empty one, so `/v1/trends/runs` is not
 * `/v1/trends/:slug`.
 */
export function isSlowRoute(method: string, path: string): boolean {
  const q = path.search(/[?#]/)
  const segments = (q === -1 ? path : path.slice(0, q)).split("/")
  const m = method.toUpperCase()
  return compiled.some((route) =>
    route.method === m
    && route.segments.length === segments.length
    && route.segments.every((s, i) => (s.startsWith(":") ? segments[i] !== "" : s === segments[i])),
  )
}

/** The list's limit for a request, or `undefined` when its route is not listed. */
export function routeTimeLimitMs(method: string, path: string): number | undefined {
  return isSlowRoute(method, path) ? SLOW_ROUTE_TIMEOUT_MS : undefined
}
