/**
 * The closed lists of the visitor-step counter (POST /v1/site/step): which
 * services and which "asked to sign in" reasons are counted under their own
 * name. Decided on the server, so a sender (or anybody posting by hand) cannot
 * add rows to the counts table at will. A value that is not listed is counted
 * as `other`, never refused: a sender that ships a new id before this list
 * does loses nothing, and the rows stay bounded.
 *
 * The only list the admin funnel also reads is JOB_ORIGINS: a service that is
 * not one has no runs of its own to count.
 */

/** What an unlisted service or reason is counted as. */
export const OTHER = "other"

/**
 * The origins Tools sends with a run (kept on the job as
 * `jobs.input_data ->> 'origin'`, which funnel_service_runs() groups by): one
 * per Tools world whose runs say where they came from.
 */
export const JOB_ORIGINS = ["create-image", "create-video", "create-music", "create-speech", "video-remake", "video-dub", "trends"] as const

/**
 * The Tools registry ids its pages send as `service` where a page has no job
 * origin of its own (a world that only browses, or one whose runs are counted
 * under another), from the Tools app registry.
 */
export const TOOLS_REGISTRY_IDS = [
  "explore",
  "image",
  "video",
  "music",
  "speech",
  "speech-studio",
  "speech-dialogue",
  "ads",
  "trends",
  "apps",
  "share",
  "account",
] as const

/** Every service counted under its own name: the job origins and the Tools registry ids. */
export const SITE_STEP_SERVICES: ReadonlySet<string> = new Set<string>([...JOB_ORIGINS, ...TOOLS_REGISTRY_IDS])

/**
 * Why a run was stopped to ask for a sign-in (`generate_blocked`): the gated
 * actions Tools names in its `reason`, and `unknown` where it cannot tell.
 */
export const GENERATE_BLOCKED_REASONS: ReadonlySet<string> = new Set(["generate", "keep", "keeper", "cast-swap", "sign-in", "unknown"])

/** Why a sign-in was offered: the only reasons a `signin_shown` may carry, and the ones a `signin_closed` is counted under. */
export const SIGNIN_REASONS = ["gift", "login-button", "signup-button", "product-action", "header", "app-login-page"] as const

/** The way a visitor tried to sign in (`signin_tried`). */
export const SIGNIN_TRIED_REASONS: ReadonlySet<string> = new Set(["google", "password", "sso"])

/**
 * The kind of error a try came back with (`signin_error`): the password or
 * address was refused, the sign-in provider refused or did not complete, the
 * request never arrived, the account or address is blocked, or the browser is
 * one the provider will not sign in (an app's own browser).
 */
export const SIGNIN_ERROR_REASONS: ReadonlySet<string> = new Set(["wrong-password", "provider-refused", "network", "blocked", "in-app-browser"])

const SIGNIN_REASON_SET: ReadonlySet<string> = new Set(SIGNIN_REASONS)

/** The closed list of each mark whose unlisted reasons are counted as `other`. */
const REASONS_OF: Readonly<Record<string, ReadonlySet<string>>> = {
  generate_blocked: GENERATE_BLOCKED_REASONS,
  signin_tried: SIGNIN_TRIED_REASONS,
  signin_error: SIGNIN_ERROR_REASONS,
  signin_closed: SIGNIN_REASON_SET,
}

const JOB_ORIGIN_SET: ReadonlySet<string> = new Set(JOB_ORIGINS)

/** True for a service whose runs carry it as their origin. */
export const isJobOrigin = (service: string): boolean => JOB_ORIGIN_SET.has(service)

/** The service a step is counted under: itself when listed, `other` when not, none when none was sent. */
export function countedService(service: string): string {
  if (service === "") return ""
  return SITE_STEP_SERVICES.has(service) ? service : OTHER
}

/**
 * The reason a step is counted under. A `signin_shown` reason is already one of
 * its list (the route refuses any other). A `generate_blocked` reason, and the
 * reason of a sign-in outcome (`signin_tried`, `signin_error`, `signin_closed`),
 * outside its list is `other`. Every other mark carries none, so whatever a
 * page sends there is dropped: no mark keeps a word nobody chose from a list.
 */
export function countedReason(mark: string, reason: string): string {
  if (reason === "") return ""
  if (mark === "signin_shown") return reason
  const listed = REASONS_OF[mark]
  if (!listed) return ""
  return listed.has(reason) ? reason : OTHER
}
