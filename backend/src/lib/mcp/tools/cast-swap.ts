/**
 * MCP `video_remake` — the agent's face of Video Remake (routes `/v1/video-remake`):
 * replace the people, pets, products and/or the location in a short video
 * with the user's reference images, keeping its motion, framing, timing and
 * sound.
 *
 * Price confirmation follows `render_final` / `retry_app_run`: without
 * `confirm` the tool returns the quote (`POST /v1/video-remake/estimate` —
 * nothing is created or charged); `confirm: true`, only after the user
 * accepted it, runs (`POST /v1/video-remake` → 202 `{ jobId }`), and the job is
 * followed with `get_job` / `wait_for_job` like any other.
 *
 * Engines: the tool takes Video Remake's public ids (`"nodaro-prism"`,
 * `"nodaro-pulse"`) and, unlisted, the ids an older client may still send;
 * every form is mapped by `castSwapEngineFrom` before it is sent, and the
 * quote names the current public id.
 *
 * The tool lists no `face_masking` and no older length argument; its schema
 * is a loose object, so an older client's arguments still validate: the older
 * length argument is read as `motion_length`, and `face_masking` is accepted,
 * ignored and never sent.
 *
 * The route is the authority on every rule (role counts, the 30-image total,
 * draft only at 480p and only with `draft: true` (480p is plain by default),
 * each engine's resolutions and Nodaro Pulse's lack of a draft (and so
 * of Full Quality), the clip's length, the pre / post prompt's `{role:N}`
 * mentions, the preview-only role settings); this tool maps snake_case to
 * the route's body and leaves the rest to it. The user travels in
 * `mcpInject`'s header, never the body.
 *
 * Cloud-only: registered behind `hasCredits()` in server.ts — the routes are
 * part of Nodaro Cloud, and a cloud boot without them answers `not_available`.
 *
 * STANDING RULE: the body below is built field by field from the tool's own
 * arguments and never carries `trendRun`. Any internal relay of a
 * user-supplied body to `/v1/cast-swap` must never forward `trendRun` — only
 * the platform's trend routes compose a run that sets it.
 * `art_style` becomes `direction.style`, the only `direction` key it sends; a
 * `direction` argument of the caller's own is refused (`use_art_style`).
 *
 * A custom style (`custom_style`, `custom_style_image_url`) is the style in
 * the caller's own words, sent as `direction.customStyle` in place of
 * `direction.style` (never with `art_style`: `custom_style_with_art_style`).
 * With an image, the tool has the engine put the image's style into words
 * (`POST /v1/video-remake/describe-style`, with `custom_style` as its note)
 * and runs with that text — inside the one confirmed call, before anything is
 * held; a describe refusal is the tool's answer and nothing runs. The QUOTE
 * never reads the image: it is sent the caller's text, else a neutral
 * placeholder, since the price does not depend on the style's words. An
 * engine that does not declare custom styles is sent neither
 * (`custom_style_unavailable`). A confirmed run whose image was read says
 * the words it was read as (`custom_style_text`, for information only), as
 * the job recorded them. A note's limit is the engine's own (`noteMaxChars`
 * of its custom-style route), never a figure kept here.
 *
 * Roles planned from the prompt (`reference_image_urls`): the caller passes
 * loose reference images and may say in `post_prompt` who or what each
 * replaces. The prompt may say nothing of an image, or be left out: the engine
 * then places the image itself, and says so (`decisions`, where the engine
 * answers them: per planned role, whether it came from the request or was
 * inferred, and when it was a guess, what else it could have been). The quote's
 * text names every guessed role and its alternatives, so the user hears of a
 * guess before accepting.
 * The QUOTE (no `confirm`) has the engine plan the roles
 * (`POST /v1/video-remake/plan-roles`: free, no job), then quotes the run with
 * them, and answers the price with `planned` (the new roles and references,
 * what is left of the prompt, what was taken out of it) and `arguments`: the
 * exact call that runs it — the caller's own roles first, the planned ones
 * after (so a `{role:N}` of the caller's keeps its number), the planned
 * `post_prompt`, and no `reference_image_urls`. The run is that ordinary call
 * with `confirm: true`: the tool never plans and runs in one call
 * (`reference_image_urls` with `confirm: true` is refused, `quote_first`), so
 * what runs is always what the user was shown. An image the plan could not
 * place is never guessed: the answer is then `needs_clarification` (no price,
 * nothing started), for the agent to ask the user; with nothing planned at
 * all, `roles_not_planned`. An engine that does not declare role planning, or
 * a deployment that does not offer it, is never asked
 * (`plan_roles_unavailable`).
 *
 * A 3D previz clip (`clip_kind: "previz"`): the clip is rendered into the
 * run's look instead of edited. `clip_kind` is sent as `clipKind` only for
 * "previz" (an ordinary clip sends no key, the body of before),
 * `previz_lighting` and `previz_sound` as `previz: { lighting, sound }`, and a
 * role's `subject` as it is (its `name` is then the locator of its model in
 * the clip). An engine that does not declare the mode would drop the keys and
 * run an ordinary edit, so it is never sent any of them: a call that names one
 * answers `previz_unavailable` before anything is asked, and so does a
 * deployment that does not accept such a clip (the route's
 * `previz_not_available`). Every other rule of the mode is the route's.
 *
 * A 3D previz clip WITH loose reference images: the plan is told the clip is
 * one (`clipKind: "previz"` and the `previz` options, as the run takes them)
 * only where the engine plans such a clip's roles
 * (`castSwap.planRolesPreviz`). Each planned role then comes back as a previz
 * run's role, its `name` the locator of its model in the clip and its
 * `subject` what it becomes, and the quote's text says both. An engine that
 * does not declare it refuses the key on its plan route, so it is not sent:
 * the roles are planned as an ordinary clip's, as before it, and the run
 * still states the clip.
 *
 * `resolution` is the size the run DELIVERS (decided 2026-11-26): the sizes
 * this deployment's engine offers per engine choice, which the description
 * and the argument name from the same source `style-choice` answers
 * `resolutions` from (lib/mcp/video-remake-sizes.ts; decided 2026-11-27: the
 * engine's own sizes where it does not deliver resolutions, and no size where
 * the settings could not be read), the smallest the default (the route refuses any
 * other, 400 `resolution_not_offered` with the sizes offered, or 409
 * `resolution_unavailable` for one this request cannot have). How the engine
 * makes the size is its own, so the tool sends no `upscale` key, ever: an
 * older client's `upscale` argument passes the loose schema and is never
 * sent. The quote answers `resolution`, the size delivered, and its text
 * names it (lib/video-remake-delivered-resolution.ts). An engine that does not
 * deliver resolutions yet (`castSwap.deliveredResolution` absent) reads
 * `resolution` as its own size, and the quote's text names what it answers.
 *
 * `quality` says how that size is made (decided 2026-11-27,
 * lib/video-remake-quality.ts): "economy" (the default) or "full", sent as
 * given; an engine that does not take the choice is never sent it (the
 * routes' own hook, middleware/video-remake-quality.ts), so the tool needs
 * no check of its own. Only a quote whose request named it says how the size
 * is made (`quality`, `qualityOffered`, `engineResolution`, and a sentence);
 * every other quote is the one of before, with no word of it.
 *
 * A part of the clip (`portion_start`, `portion_sec`, in seconds, decided
 * 2026-11-25): an ordinary run of that length, priced by it, sent as
 * `portionStart` / `portionSec` to the run, the quote and the plan of the
 * roles. Only an engine that declares `castSwap.portion` takes them
 * (lib/video-remake-portion.ts): an engine without it would drop the fields
 * and quote and run (and charge for) the whole clip, so a call that names
 * either is answered `portion_unavailable` before anything is asked, as for a
 * 3D previz clip. Every other rule of a part (both fields together, not with
 * `preview`, inside the clip, a source of at most 10 minutes) is the route's.
 * The tool has no quote of its own beside `video_remake`: a call without
 * `confirm` is the estimate.
 *
 * A long clip (decided 2026-11-25 and 2026-11-27): where the engine declares
 * `castSwap.longClips`, a whole run on Nodaro Prism with the Precise style
 * takes a source over 30 s, up to its `maxSourceSec`, made in parts. It needs
 * no argument (the route decides it, and refuses `long_clip_too_long` past the
 * declared length), so the tool only says so. Such a job may complete with only
 * its first parts (`output_data.partial`): the started text then says what to
 * look for, and get_job / wait_for_job / get_asset say it in words
 * (`partialDeliveryGuidance`).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { DIRECTION_ID_MAX_CHARS } from "@nodaro/prompts/prompt-builder"
import {
  CAST_SWAP_ENGINE_WHEN_OMITTED,
  CAST_SWAP_STYLES,
  NODARO_MOTION_ENGINES,
  NODARO_MOTION_ENGINE_NAMES,
  VIDEO_REMAKE_CHOICE_IDS,
  castSwapEngineFrom,
  castSwapEngineOfRun,
  nodaroMotionEngineName,
  nodaroMotionEngineOf,
  videoRemakeChoiceFrom,
  videoRemakeChoiceOf,
  videoRemakeChoicesOf,
  videoRemakeFlashEngineFrom,
  VIDEO_REMAKE_FLASH_ENGINE_NAMES,
  type NodaroMotionEngine,
  type VideoRemakeChoice,
  type VideoRemakeChoiceId,
  type VideoRemakeChoiceKind,
  type VideoRemakeFlashEngine,
} from "@nodaro/shared/models"
import type { McpSession } from "../session.js"
import { mcpInject } from "../internal-request.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { refusalResult, resolveToolOffer } from "../tool-offer.js"
import { hasCredits } from "../../config.js"
import { RECAST_POINTER, recastOffered } from "./_video-lanes.js"
import { registerTask } from "../tasks.js"
import { isRouterNotFound } from "./_studio-helpers.js"
import {
  castSwapLengthKey,
  loadedEngineTakesArtStyle,
  offeredVideoRemakeChoices,
  offeredVideoRemakeEngines,
  loadedEngineTakesCustomStyle,
  loadedEngineTakesPlanRoles,
  loadedEngineTakesPlanRolesPreviz,
  loadedEngineTakesPreviz,
} from "../../cast-swap-engines.js"
import { motionRouteOf, motionRoutePeople, neutralBreakdown, privacyCreditsOf, withStepFolded } from "../../nodaro-motion-quote.js"
import { originalCdnImageUrls } from "../../cdn-original-url.js"
import { clientRequestIdSchema, errorResult, GET_JOB_POLL_HINT, idempotencyHeaders, parseJobId } from "./_verb-helpers.js"
import { amountsNote, amountWord, statedAmount, statedAmountRecord, unitFields } from "../amounts.js"
import { statedName } from "../deployment-name.js"
import { checkIntentArg, intentMismatchSentence, runIntentArg, videoRemakeIntentMismatch } from "./_video-remake-intent.js"
import { VIDEO_REMAKE_DELIVERED_SIZES, deliveredSizeLabel, deliveredSizeOfQuote, type VideoRemakeDeliveredSize } from "../../video-remake-delivered-resolution.js"
import { videoRemakeOfferedOf, videoRemakeResolutionArg, videoRemakeResolutionSentence, type VideoRemakeSizesHere } from "../video-remake-sizes.js"
import { loadedEngineLongClips, loadedEngineTakesPortion } from "../../video-remake-portion.js"
import { VIDEO_REMAKE_QUALITIES, qualityQuoteOf } from "../../video-remake-quality.js"

const executeGate: ToolGate = { required: ["workflows:execute"] }

/** Where a quote's text turns from the price to what to do next. */
const QUOTE_NEXT = "Present this to the user; "

const NOT_AVAILABLE = "Video Remake is a Nodaro Cloud feature and is not served on this deployment."

export interface RegisterCastSwapToolsOpts {
  server: Pick<McpServer, "registerTool">
  session: McpSession
  fastify: FastifyInstance
  /** Set by `videoRemakeQuote` only: the quote is asked for through another tool. */
  quoteFor?: VideoRemakeQuoteFor
  /**
   * The sizes this deployment offers (`resolveMcpSession`), which the description and the `resolution` argument
   * name; absent (a stand-in registration), no size is named.
   */
  videoRemakeSizes?: VideoRemakeSizesHere
}

/**
 * A quote asked for through another tool (`modify_video`, for a call that names one of the
 * engines): how its last sentence says to run it.
 */
export interface VideoRemakeQuoteFor {
  next: string
}

/** The arguments of the `video_remake` call another tool quotes: a clip and an instruction, no role. */
export interface VideoRemakeInstructionRun {
  video_url: string
  roles: []
  post_prompt: string
  engine: NodaroMotionEngine
  style?: "motion" | "precise"
  resolution?: VideoRemakeDeliveredSize
  draft?: boolean
  /** Added by `videoRemakeQuote` to the arguments it answers, when the quote is a motion change's. */
  motion_route_token?: string
}

/**
 * The refusal of a call that asks for a Video Remake engine through another tool where
 * `video_remake` is not offered, judged when the call is made (as a call to the tool itself is):
 * `not_available` off Nodaro Cloud, else the offer's own refusal. Undefined where it is offered.
 */
export async function videoRemakeRefusal(session: McpSession) {
  if (!hasCredits()) return errorResult(404, JSON.stringify({ error: { code: "not_available", message: NOT_AVAILABLE } }))
  const withheld = (await resolveToolOffer(session.userId))?.refusalOf("video_remake")
  return withheld ? refusalResult(withheld) : undefined
}

/**
 * The quote `video_remake` gives for `run`, asked for through another tool. It IS a `video_remake`
 * call: the tool's own handler, registered for this session on a stand-in that only keeps it, is
 * called with `run` and no `confirm`, so the refusals, the estimate and every figure are the tool's.
 * Nothing is started: only a `video_remake` call with `confirm: true` runs.
 *
 * The answer's structured content is ONE key, `videoRemake`: `quote`, the tool's quote as it gives
 * it, `arguments`, the `video_remake` call that runs it, and `summary`, the quote's price sentence
 * (what the asking tool's card shows). One key, since the asking tool's output schema is closed
 * and lists it.
 *
 * The handler is reached through a stand-in registration so that this file keeps its layout while
 * other changes to it are in flight; a plain exported function that the tool and this both call is
 * the cleaner form once those have landed.
 */
export async function videoRemakeQuote(opts: Pick<RegisterCastSwapToolsOpts, "session" | "fastify">, run: VideoRemakeInstructionRun, quoteFor: VideoRemakeQuoteFor) {
  type Answer = { content: { type: "text"; text: string }[]; isError?: true; structuredContent?: Record<string, unknown> }
  let handler: ((args: VideoRemakeInstructionRun) => Promise<Answer>) | undefined
  const server = {
    registerTool: (name: string, _config: unknown, cb: unknown) => {
      if (name === "video_remake") handler = cb as typeof handler
    },
  } as unknown as Pick<McpServer, "registerTool">
  registerCastSwapTools({ ...opts, server, quoteFor })
  // Not registered: the session may not run it (the tool's own scope gate).
  if (!handler) return errorResult(403, JSON.stringify({ error: { code: "forbidden", message: "This session may not run Video Remake." } }))
  const answer = await handler(run)
  if (answer.isError || !answer.structuredContent) return answer
  // The price sentence: the quote's text up to where it says what to do next.
  const summary = (answer.content[0]?.text ?? "").split(QUOTE_NEXT)[0]!.trim()
  // A quote made the motion-change way: the arguments that run it carry its decision.
  const token = (answer.structuredContent.motionRoute as { token?: unknown } | undefined)?.token
  const args = typeof token === "string" ? { ...run, motion_route_token: token } : run
  return { ...answer, structuredContent: { videoRemake: { quote: answer.structuredContent, arguments: args, summary } } }
}

/** The engine's quote as it arrives (old or new key names, `nodaro-motion-quote.ts`). */
interface CastSwapQuote {
  /** Held when the run starts. */
  totalCredits: number
  /** The charge the run is expected to come to; on Nodaro Pulse the hold itself; absent from an older engine. */
  expectedCredits?: number
  breakdown?: unknown
  /** The engine, in any vocabulary (absent from an older engine = Nodaro Prism); answered as the current public id. */
  engine?: string
  settlesLower: boolean
}

/** Every id `engine` takes: each engine's public id and each choice's, whatever this deployment offers (the call refuses one it does not). */
const ENGINE_ARG_IDS = [...NODARO_MOTION_ENGINES, ...VIDEO_REMAKE_CHOICE_IDS] as [NodaroMotionEngine | VideoRemakeChoiceId, ...(NodaroMotionEngine | VideoRemakeChoiceId)[]]

/**
 * The engines and choices the `engine` argument names here: each engine offered, and its choices (a Flash choice
 * wherever its engine is offered, its own offer being the route's, refused flash_not_offered; every other choice
 * only where it is offered here). What its description words and what its enum lists.
 */
function engineArgOffered(here: VideoRemakeSizesHere | undefined): { engines: readonly NodaroMotionEngine[]; choices: readonly VideoRemakeChoice[] } {
  const offered = videoRemakeOfferedOf(here)
  const choices = offered.engines
    .flatMap((engine) => videoRemakeChoicesOf(engine))
    .filter((choice) => choice.kind === "flash" || offered.choices.includes(choice.id))
  return { engines: offered.engines, choices }
}

/**
 * `engine` as the tool takes it: a public id, or (still accepted from an older
 * client, never listed) an earlier public id or an internal one, read as the
 * public id it names. A choice (`VIDEO_REMAKE_CHOICES`) as it is.
 *
 * It LISTS only the ids named here (`engineArgOffered`, in `ENGINE_ARG_IDS`' order), so a deployment that does not
 * offer an engine lists what it listed before it; the generated docs, built without an engine package, list the ids
 * offered wherever their package declares them. It TAKES every id, so a call naming one not offered here reaches the
 * tool and gets this deployment's refusal (503 engine_unavailable, naming it by its public name), never a schema error.
 */
export function castSwapEngineArg(here: VideoRemakeSizesHere | undefined) {
  const named = engineArgOffered(here)
  const listed = ENGINE_ARG_IDS.filter((id) => (named.engines as readonly string[]).includes(id) || named.choices.some((choice) => choice.id === id))
  return z.preprocess(
    (v) => {
      // A choice as it is (never read as its engine); every other id as the public id it names.
      if (videoRemakeChoiceFrom(v)) return v
      const engine = castSwapEngineFrom(v)
      return engine ? nodaroMotionEngineOf(engine) : v
    },
    // The listed ids replace the enum in the tool's JSON Schema (zod metadata); the parse still takes every id.
    z.enum(ENGINE_ARG_IDS).meta({ enum: listed }),
  )
}

/** What each engine is beside the others, as `video_remake`'s description names it. Typed over every engine. */
const WAVE_MODES = "2–45 s in one take (whole or part), Precise or Flex, preset or custom art style including style alone, no draft. 480p Full only, 720p and 1080p Economy or Full, 4K Economy where offered"
const ENGINE_WORDS: { readonly [engine in NodaroMotionEngine]: string } = {
  "nodaro-prism": "drafts and 3D previs",
  "nodaro-pulse": "no draft",
  "nodaro-wave": "no draft, no art style",
}

/** The same words where Nodaro Wave takes a 3D previz clip: which engine one goes to (`withPrevizDefaultEngine`). */
const ENGINE_PREVIZ_WORDS: { readonly [engine in NodaroMotionEngine]?: (words: string) => string } = {
  "nodaro-prism": () => "drafts, and 3D previs with pictures",
  "nodaro-wave": (words) => `3D previs without pictures; ${words}`,
}

/** What each engine other than the default lacks, as the `engine` argument names it. Typed over every engine. */
const ENGINE_ARG_WORDS: { readonly [engine in NodaroMotionEngine]: string } = {
  "nodaro-prism": "",
  "nodaro-pulse": "no draft, no Full Quality",
  "nodaro-wave": "no draft, no Full Quality, no art style or Flex",
}

/** "a", "a and b", "a, b and c". */
const andList = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`)
/** "a", "a or b", "a, b or c". */
const orList = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`)

/** A choice's own limits, from its row ("at most 10 images"). */
const choiceLimits = (choice: VideoRemakeChoice): string =>
  "maxImages" in choice ? `at most ${choice.maxImages} images` : "maxSec" in choice ? `at most ${choice.maxSec} s` : ""

/**
 * How the `engine` argument words the choices of each kind: what a kind IS beside its engine (`flash`: faster, at a
 * lower price; `prime`: faster, at its own price), never more than that. Typed over every kind.
 */
const CHOICE_KIND_WORDS: { readonly [kind in VideoRemakeChoiceKind]: (choices: readonly VideoRemakeChoice[]) => string } = {
  flash: (choices) => {
    const named = choices.map((choice) => `"${choice.id}"${choiceLimits(choice) ? ` (${choiceLimits(choice)})` : ""}`)
    return ` Where offered, at a lower price (else flash_not_offered): ${andList(named)}; ${choices.length > 1 ? "neither has a" : "it has no"} draft or Full Quality.`
  },
  prime: (choices) => {
    const named = choices.map((choice) => `"${choice.id}" (${choice.name}${choiceLimits(choice) ? `; ${choiceLimits(choice)}` : ""}): ${orList(choice.resolutions)}`)
    return ` Faster, at ${choices.length > 1 ? "their" : "its"} own price: ${andList(named)}; no draft or Full Quality.`
  },
}

/** The description's sentence on `engine`: the engines offered here, each by its name. */
function engineSentence(here: VideoRemakeSizesHere | undefined): string {
  const engines = videoRemakeOfferedOf(here).engines
  const selected = here?.start?.engine ?? "nodaro-prism"
  return "engine picks the engine: " + orList(engines.map((engine) => {
    const words = engine === "nodaro-wave" && here?.waveModes ? WAVE_MODES : ENGINE_WORDS[engine]
    const detail = here?.wavePreviz && Object.hasOwn(ENGINE_PREVIZ_WORDS, engine) ? ENGINE_PREVIZ_WORDS[engine]!(words) : words
    const name = NODARO_MOTION_ENGINE_NAMES[engine] + (selected === engine ? ", the default" : "")
    return `"${engine}" (${name}${engine === "nodaro-prism" && selected === engine ? "" : "; " + detail})`
  }))
}

/** The `engine` argument's description: the engines offered here, then their choices offered here, by kind. */
function engineArgDescription(here: VideoRemakeSizesHere | undefined): string {
  const { engines: offered, choices } = engineArgOffered(here)
  const selected = here?.start
  const heading = selected
    ? `Default "${selected.engine}" (${NODARO_MOTION_ENGINE_NAMES[selected.engine]}) in ${selected.style === "motion" ? "Flex" : "Precise"}. ${here?.wavePreviz ? 'Drafts, and 3D previs with pictures, default to "nodaro-prism"; 3D previs without pictures to "nodaro-wave".' : 'Drafts and 3D previs default to "nodaro-prism".'}`
    : 'Uses the configured MCP default where offered, otherwise "nodaro-prism" (Nodaro Prism).'
  const engines = offered.filter((engine) => engine !== "nodaro-prism")
  const others = engines.map((engine) => ` "${engine}" (${NODARO_MOTION_ENGINE_NAMES[engine]}): ${engine === "nodaro-wave" && here?.waveModes ? WAVE_MODES : ENGINE_ARG_WORDS[engine]}${engine === "nodaro-wave" && here?.wavePreviz ? "; takes 3D previs" : ""}.`).join("")
  const kinds = [...new Set(choices.map((choice) => choice.kind))]
  const byKind = kinds.map((kind) => kind === "prime" && here?.waveModes
    ? ` "nodaro-wave-prime" (${videoRemakeChoiceOf("nodaro-wave-prime").name}) also supports native 4K Full where offered. Check the quote.`
    : CHOICE_KIND_WORDS[kind](choices.filter((choice) => choice.kind === kind))).join("")
  const flash = choices.filter((choice) => choice.kind === "flash").length
  return `${heading}${others}${byKind}${flash === 0 ? "" : flash > 1 ? " Their sizes: see resolution." : " Its sizes: see resolution."}`
}

/** The longest custom style a run takes, in characters (the engine's own limit; the route refuses past it). */
export const CUSTOM_STYLE_MAX_CHARS = 600

/**
 * The longest note the describe step takes with an image when the engine does
 * not say (a custom style's own limit). The engine's own figure is read from
 * it ({@link customStyleNoteMaxChars}); this is never a limit kept here.
 */
export const CUSTOM_STYLE_NOTE_MAX_CHARS_FALLBACK = CUSTOM_STYLE_MAX_CHARS

/** The loaded engine's note limit, once it answered one: a fact of the engine this process loaded. */
let engineNoteMaxChars: number | undefined

/** Test hook: forget the engine's note limit. */
export function _resetCustomStyleNoteLimitForTests(): void {
  engineNoteMaxChars = undefined
}

/**
 * The longest note the loaded engine's describe step takes: its own answer
 * (`noteMaxChars` of its custom-style route, the platform's own read), kept
 * for the process once read; {@link CUSTOM_STYLE_NOTE_MAX_CHARS_FALLBACK}
 * whenever it cannot be read (asked again next time).
 */
async function customStyleNoteMaxChars(fastify: FastifyInstance, session: McpSession): Promise<number> {
  if (engineNoteMaxChars !== undefined) return engineNoteMaxChars
  try {
    const res = await mcpInject(fastify, session, { method: "POST", url: "/v1/video-remake/custom-style", payload: {} })
    if (res.statusCode >= 200 && res.statusCode < 300) {
      const parsed = JSON.parse(res.body) as { data?: { noteMaxChars?: unknown }; noteMaxChars?: unknown }
      const max = parsed.data?.noteMaxChars ?? parsed.noteMaxChars
      if (typeof max === "number" && Number.isInteger(max) && max > 0) {
        engineNoteMaxChars = max
        return max
      }
    }
  } catch {
    // The fallback below.
  }
  return CUSTOM_STYLE_NOTE_MAX_CHARS_FALLBACK
}

/** The custom style a job recorded (`input_data.direction.customStyle`), read as its owner; undefined when it cannot be read. */
async function recordedCustomStyle(fastify: FastifyInstance, session: McpSession, jobId: string): Promise<string | undefined> {
  try {
    const res = await mcpInject(fastify, session, { method: "GET", url: `/v1/jobs/${encodeURIComponent(jobId)}` })
    if (res.statusCode >= 400) return undefined
    const parsed = JSON.parse(res.body) as { data?: { input_data?: { direction?: { customStyle?: unknown } } } }
    const text = parsed.data?.input_data?.direction?.customStyle
    return typeof text === "string" && text.trim() !== "" ? text : undefined
  } catch {
    return undefined
  }
}

/**
 * What a QUOTE is sent as the custom style when the caller gave an image and
 * no text: the image is read only once the run is confirmed, and the price
 * does not depend on the style's words. Plain words, no curly braces.
 */
export const CUSTOM_STYLE_QUOTE_PLACEHOLDER = "A custom visual style taken from a reference image."

/** The most loose reference images one call takes (a run's own total). */
export const REFERENCE_IMAGES_MAX = 30

/** A role as the plan-roles route answers it: a run's own role (the route's key names). */
type PlannedRole = { kind?: unknown; name?: unknown; images?: unknown; previewName?: unknown; inPreview?: unknown } & Record<string, unknown>

/** The plan-roles route's answer, read field by field. */
interface PlannedRoles {
  roles: PlannedRole[]
  /** How each role was decided, indexed like `roles`; absent from an engine that does not say. */
  decisions?: PlannedDecision[]
  references: Array<{ images: string[]; line: string }>
  postPrompt: string
  removed: string[]
  unresolved: Array<{ images: string[]; reason: string; candidates?: string[] }>
}

/** How one planned role was decided, read field by field (an unknown value is dropped, never passed on). */
interface PlannedDecision {
  /** The role's position in the planned roles, from 0. */
  role: number
  basis?: "request" | "inferred"
  /** The request's own words that asked for the role. */
  evidence?: string
  confidence?: "clear" | "guess"
  alternatives?: string[]
}

function plannedDecisionOf(raw: unknown, role: number): PlannedDecision {
  if (typeof raw !== "object" || raw === null) return { role }
  const d = raw as { basis?: unknown; evidence?: unknown; confidence?: unknown; alternatives?: unknown }
  const alternatives = strings(d.alternatives)
  return {
    role,
    ...(d.basis === "request" || d.basis === "inferred" ? { basis: d.basis } : {}),
    ...(typeof d.evidence === "string" && d.evidence !== "" ? { evidence: d.evidence } : {}),
    ...(d.confidence === "clear" || d.confidence === "guess" ? { confidence: d.confidence } : {}),
    ...(alternatives.length > 0 ? { alternatives } : {}),
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [])

/** The route's answer (bare or under `data`), or undefined when it is no plan. */
function plannedRolesOf(body: string): PlannedRoles | undefined {
  let raw: unknown
  try {
    const parsed = JSON.parse(body) as { data?: unknown }
    raw = parsed?.data ?? parsed
  } catch {
    return undefined
  }
  if (typeof raw !== "object" || raw === null) return undefined
  const plan = raw as Record<string, unknown>
  if (!Array.isArray(plan.roles) || !Array.isArray(plan.references) || !Array.isArray(plan.unresolved)) return undefined
  // Kept only when it lines up with `roles` one for one: `decisions[i]` is `roles[i]`'s (its `role` is that index).
  const decisions = Array.isArray(plan.decisions) && plan.decisions.length === plan.roles.length && plan.roles.every((r) => typeof r === "object" && r !== null) ? plan.decisions.map((d, i) => plannedDecisionOf(d, i)) : undefined
  return {
    ...(decisions ? { decisions } : {}),
    roles: plan.roles.filter((r): r is PlannedRole => typeof r === "object" && r !== null),
    references: plan.references.flatMap((r) => {
      const ref = r as { images?: unknown; line?: unknown } | null
      return ref && typeof ref.line === "string" ? [{ images: strings(ref.images), line: ref.line }] : []
    }),
    postPrompt: typeof plan.postPrompt === "string" ? plan.postPrompt : "",
    removed: strings(plan.removed),
    unresolved: plan.unresolved.flatMap((u) => {
      const item = u as { images?: unknown; reason?: unknown; candidates?: unknown } | null
      if (!item || typeof item.reason !== "string") return []
      const candidates = strings(item.candidates)
      return [{ images: strings(item.images), reason: item.reason, ...(candidates.length > 0 ? { candidates } : {}) }]
    }),
  }
}

/** A planned role as this tool's own `roles` argument takes it (snake_case preview keys; the rest as the route names it). */
function plannedRoleArg({ previewName, inPreview, ...role }: PlannedRole): Record<string, unknown> {
  return {
    ...role,
    ...(previewName !== undefined ? { preview_name: previewName } : {}),
    ...(inPreview !== undefined ? { in_preview: inPreview } : {}),
  }
}

/**
 * "image 1 replaces the woman on the left (person)": which image each planned role and reference takes, by its number
 * among the images sent. A 3D previz clip's role says what its model becomes too, where the plan answers it (`subject`):
 * "image 1 replaces the tall model on the left (person), which becomes the pilot".
 */
function plannedSentence(plan: PlannedRoles, sent: readonly string[]): string {
  const numbers = (images: unknown): string => {
    const ns = strings(images).map((url) => sent.indexOf(url) + 1).filter((n) => n > 0)
    return `image${ns.length > 1 ? "s" : ""} ${ns.join(", ")}`
  }
  const subject = (r: PlannedRole): string => (typeof r.name === "string" && r.name.trim() !== "" ? r.name : `the ${String(r.kind)}`)
  const parts = [
    ...plan.roles.map((r) => `${numbers(r.images)} replaces ${subject(r)} (${String(r.kind)})${typeof r.subject === "string" && r.subject.trim() !== "" ? `, which becomes ${r.subject.trim()}` : ""}`),
    ...plan.references.map((r) => `${numbers(r.images)} is brought in as ${r.line}`),
  ]
  // Every role the engine marked a guess, with what else it could have been: said before the user accepts.
  const guesses = plan.roles.flatMap((r, i) => {
    const decision = plan.decisions?.[i]
    if (decision?.confidence !== "guess") return []
    const others = decision.alternatives?.length ? ` (it could also be: ${decision.alternatives.join("; ")})` : ""
    return [`${numbers(r.images)} for ${subject(r)}${others}`]
  })
  const guessed = guesses.length > 0 ? ` GUESSED, not said in the prompt: ${guesses.join("; ")}. Tell the user and let them correct it before confirming.` : ""
  // Every role the prompt asked for whose words the engine could not find in it (no `evidence`): they were not taken
  // out. A role marked a guess is said as a guess only.
  const unmatched = plan.roles.flatMap((r, i) => {
    const decision = plan.decisions?.[i]
    return decision?.basis === "request" && decision.evidence === undefined && decision.confidence !== "guess" ? [`${numbers(r.images)} for ${subject(r)}`] : []
  })
  // With no planned post_prompt there is nothing for the words to stay in.
  const stay = plan.postPrompt.trim() !== "" ? ", so they stay in post_prompt" : ""
  const kept = unmatched.length > 0 ? ` ASKED FOR in the prompt, but its words could not be matched there${stay}: ${unmatched.join("; ")}. Tell the user.` : ""
  return `Planned from the prompt: ${parts.join("; ")}.${guessed}${kept}`
}

const PLAN_ROLES_UNAVAILABLE = {
  content: [{ type: "text" as const, text: "Nodaro: roles cannot be planned from reference images on this deployment. Set the roles yourself (roles), each with its images. [plan_roles_unavailable]" }],
  isError: true as const,
}

const PREVIZ_UNAVAILABLE = {
  content: [{ type: "text" as const, text: "Nodaro: a 3D previz clip is not available on this deployment. Send an ordinary clip instead, with no clip_kind, previz_lighting, previz_sound or role subject. [previz_unavailable]" }],
  isError: true as const,
}

const PORTION_UNAVAILABLE = {
  content: [{ type: "text" as const, text: "Running a part of the clip is not available on this deployment. Send the whole clip (4–30 s) with no portion_start or portion_sec, or a 4 s preview. [portion_unavailable]" }],
  isError: true as const,
}

/** Whether a refusal is the route's own "a 3D previz clip is not accepted here". */
const previzNotAvailable = (statusCode: number, body: string): boolean => statusCode === 403 && /"previz_not_available"/.test(body)

/** What a run's clip is. */
const CLIP_KINDS = ["footage", "previz"] as const

/** A Nodaro Pulse run's length fits. */
const LENGTHS = ["cut-end", "cut-start"] as const

const trait = z.enum(["new", "original"]).optional()
const images = z.array(z.string().url()).max(3).nullable().optional()
/** A fixed reference exactly as the route parses it: http(s) images of at most 4096 characters, a trimmed non-empty line. */
const reference = z.object({
  images: z.array(z.url({ protocol: /^https?$/ }).max(4096)).min(1).max(3),
  line: z.string().trim().min(1).max(500),
})
/** Preview-only settings, on every role kind; a full run ignores them. Exported for the schema walk. */
export const castSwapRolePreviewArgs = {
  preview_name: z.string().trim().min(1).max(200).optional().describe("Name used instead of name in a preview."),
  in_preview: z.boolean().optional().describe("false = left out of a preview (not prepared or charged). Default true."),
}

/**
 * A previz run's own role setting, on every role kind; any other run ignores it. Said in full on a person role and
 * pointed at from the others (each kind's copy is in the tool list). Exported for the schema walk.
 */
const roleSubject = (description: string) => ({ subject: z.string().max(200).optional().describe(description) })
export const castSwapRolePrevizArgs = roleSubject('previz only: what its model becomes in the finished video, not the previz model; no model colour the real thing lacks ("a jockey on a racehorse", not "the red car\'s driver").')
export const castSwapRolePrevizArgsBrief = roleSubject("As a person's subject.")

function refusal(statusCode: number, body: string) {
  if (isRouterNotFound(statusCode, body)) {
    return errorResult(404, JSON.stringify({ error: { code: "not_available", message: NOT_AVAILABLE } }))
  }
  return errorResult(statusCode, body)
}

export function registerCastSwapTools({ server, session, fastify, quoteFor, videoRemakeSizes }: RegisterCastSwapToolsOpts): void {
  if (!passesGate(session, executeGate)) return
  // What the deployment offers decides whether its tools are listed (lib/mcp/tool-needs.ts).

  const wave = videoRemakeSizes?.waveModes === true
  const prime = wave && videoRemakeSizes.offered?.choices.includes("nodaro-wave-prime")
  const waveNames = prime ? "Wave and Prime" : "Wave"
  const styleEngines = wave ? (prime ? "Prism, Wave or Wave Prime" : "Prism or Wave") : "Nodaro Prism"
  server.registerTool(
    "video_remake",
    {
      title: "Video Remake",
      description:
        "Video Remake: the way to edit, modify, restyle or remake a video " + (wave ? "(normally 4–30 s, " + waveNames + " 2–45 s). " : "(a 4–30 s clip). ") +
        "Keep motion, camera, timing and sound while changing cast, props, locations or art style. " +
        "A prompt alone is enough (`post_prompt` with `roles: []`). For motion transfer / motion control, supply your own cast. " +
        "Each person, pet, product or location role takes 0–3 images of one subject or place. No images keeps the original. " +
        "Or pass `reference_image_urls` with `roles: []`. Describe replacements in `post_prompt`. Review the inferred roles with the quote. " +
        "Preparing person, pet and product references costs extra credits and about a minute. Skip with prepare_references: false. " +
        "Without `confirm` it returns the PRICE QUOTE only (nothing is charged): show the credits to the user, and call again with `confirm: true` only once they accept. " +
        "That returns a job id: poll it with wait_for_job. `preview: true` renders 4 s first, a cheaper check of the look. " +
        "Where offered, portion_start + portion_sec run a part of the clip (a source up to 10 min), priced by its length. " +
        "Where offered, a whole clip over 30 s (nodaro-prism, precise) runs in parts and may complete with only the first ones (outputData.partial: say so). " +
        `${engineSentence(videoRemakeSizes)}; ${videoRemakeResolutionSentence(videoRemakeSizes)}. ` +
        "Image and video URLs must be http(s): upload local files with the upload tools first." +
        (recastOffered(session) ? ` ${RECAST_POINTER}` : "") +
        amountsNote(),
      // A LOOSE object: an argument the tool no longer lists still reaches the handler, which
      // takes an older client's `kling_length` as `motion_length` and ignores `face_masking`
      // (the payload is built field by field). Only the listed keys are in the tool list.
      inputSchema: z.looseObject({
        video_url: z.string().url().describe(wave ? waveNames + (prime ? " take" : " takes") + " 2–45 s in one take. Other engines normally take 4–30 s. For a selected part, the source can be up to 10 minutes." : "The source clip, 4–30 s (where offered: 2–30 s, longer whole, or up to 10 min with a part)."),
        roles: z
          .array(
            z.discriminatedUnion("kind", [
              z.object({
                kind: z.literal("person"),
                name: z.string().max(200).optional().describe('Who in the video, e.g. "the woman that attacks". Unset: named by its first image (needs one).'),
                images,
                body: trait.describe('"new" (default) from the images, or "original" from the video.'),
                outfit: trait.describe("As body."),
                hair: trait.describe("Hairstyle and haircut; as body."),
                face: trait.describe('As body; "original" keeps their own face (to change only clothes, hair or build).'),
                ...castSwapRolePreviewArgs,
                ...castSwapRolePrevizArgs,
              }),
              z.object({
                kind: z.literal("pet"),
                name: z.string().max(200).optional().describe('Which animal, e.g. "the dog". Unset: named by its first image (needs one).'),
                images,
                body: trait.describe("As a person's body."),
                coat: trait.describe("Fur, colors and markings; as body."),
                ...castSwapRolePreviewArgs,
                ...castSwapRolePrevizArgsBrief,
              }),
              z.object({
                kind: z.literal("product"),
                name: z.string().max(200).optional().describe('Which object, e.g. "the can". Unset: named by its first image (needs one).'),
                images,
                shape: trait.describe("Shape and proportions; as a person's body."),
                finish: trait.describe("Colors, materials and markings; as shape."),
                ...castSwapRolePreviewArgs,
                ...castSwapRolePrevizArgsBrief,
              }),
              z.object({
                kind: z.literal("location"),
                name: z.string().max(200).optional().describe('Default "the setting".'),
                images,
                ...castSwapRolePreviewArgs,
                ...castSwapRolePrevizArgsBrief,
              }),
            ]),
          )
          .describe("At most 15 roles, any kinds (name each place if several); 30 images sent. At least one role with images, a reference, a pre_prompt or post_prompt — or, on a nodaro-prism Flex run where the engine takes style-only runs, an art_style alone (restyles the whole clip)."),
        references: z
          .array(reference)
          .max(5)
          .optional()
          .describe('Fixed references no role replaces: 1–3 images of ONE thing each, and the line naming it, e.g. "the glass she drinks from" ({image} = its first image). Their images count toward the 30.'),
        reference_image_urls: z
          .array(z.url({ protocol: /^https$/ }).max(4096))
          .min(1)
          .max(REFERENCE_IMAGES_MAX)
          .optional()
          .describe("Loose reference images (public https) for Nodaro to turn into roles. post_prompt may say who or what in the video each replaces; an image it does not mention is placed by best fit and marked a guess. Quote only (never with confirm: true): the quote returns the planned roles and the arguments to confirm with. Roles you give are kept; the planned ones are added after them."),
        pre_prompt: z
          .string()
          .max(4000)
          .optional()
          .describe("Your own instructions for the run, read before the rest. Mention roles as in post_prompt."),
        post_prompt: z
          .string()
          .max(4000)
          .optional()
          .describe("Extra instructions. Mention a role as {role:N}, N 1-based over roles (empty roles count)."),
        preview: z.boolean().optional().describe("true = render 4 s from preview_start."),
        preview_start: z.number().min(0).optional().describe("Seconds, default 0; preview_start + 4 must fit the clip."),
        portion_start: z
          .number()
          .min(0)
          .optional()
          .describe("Seconds: run only the part starting here; with portion_sec, not preview. Where offered (else portion_unavailable)."),
        portion_sec: z
          .number()
          .positive()
          .optional()
          .describe("The part's length in seconds; priced by it."),
        engine: castSwapEngineArg(videoRemakeSizes)
          .optional()
          .describe(engineArgDescription(videoRemakeSizes)),
        style: z
          .enum(CAST_SWAP_STYLES)
          .optional()
          .describe('"precise" follows the clip; "motion" (Flex) follows its movement more freely. Omit for the deployment default. An admin may force Flex.'),
        art_style: z
          .string()
          .min(1)
          .max(DIRECTION_ID_MAX_CHARS)
          .optional()
          .describe(`An art style on ${styleEngines} (Flex, or Precise where the engine takes one): a "style" picker catalog id (get_picker_catalog "style"), e.g. "pop-art". With no role images and no references it restyles the whole clip, where the engine takes style-only runs. Pulse takes none.`),
        custom_style: z
          .string()
          .max(CUSTOM_STYLE_MAX_CHARS)
          .optional()
          .describe("The style in your own words, instead of art_style (never both). Write it yourself: describe the visual style only — the medium (drawn, 3D-rendered or filmed), line, colour, lighting and texture — never who or what is in the video, and no names of people. At most 600 characters. " + (wave ? styleEngines + " where enabled." : "Nodaro Prism only.")),
        custom_style_image_url: z
          .url({ protocol: /^https$/ })
          .max(4096)
          .optional()
          .describe("A public https image whose visual style the video should take. Nodaro reads the image's style (never its content) and restyles the clip in it. With custom_style too, your text is a note on the image's style (for example 'like this, but darker'). Not with art_style."),
        clip_kind: z
          .enum(CLIP_KINDS)
          .optional()
          .describe('"previz": a 3D previz / clay-model clip is rendered into your look, not edited; name each role by its model\'s colour or position, its subject by what it becomes; with no art_style or custom_style the result is real-world, live-action footage. Default "footage".'),
        previz_lighting: z.boolean().optional().describe("previz only: also take the clip's lighting direction and changes."),
        previz_sound: z.enum(["clip", "generated"]).optional().describe("previz only: keep the clip's sound, or have it generated."),
        motion_length: z
          .enum(LENGTHS)
          .optional()
          .describe('nodaro-pulse only: cut the clip to whole seconds at its end (default) or start.'),
        resolution: z
          .enum(VIDEO_REMAKE_DELIVERED_SIZES)
          .optional()
          // The sizes this deployment's engine offers (video-remake-sizes.ts); the enum stays every size, so a size
          // not offered is the route's refusal, which names the sizes offered.
          .describe(videoRemakeResolutionArg(videoRemakeSizes)),
        draft: z.boolean().optional().describe("true = a 480p draft (nodaro-prism only) that full_quality can finish at 1080p. Default false: plain."),
        prepare_references: z.boolean().optional().describe("Default true: prepare the reference pictures first."),
        quality: z
          .enum([...VIDEO_REMAKE_QUALITIES, "draft"])
          .optional()
          .describe('"economy" renders a size below and enlarges it; "full" renders at size and costs more. If omitted, the deployment default applies where offered. "draft" (deprecated): 480p.'),
        session_id: z.string().min(1).optional().describe("A generation session to file the result in."),
        confirm: z.boolean().optional().describe("true ONLY after the user accepted the quoted credits in this conversation."),
        // Bounded by the engine (it opens nothing longer than its own limit); unlisted bounds keep the tool's size.
        motion_route_token: z.string().optional().describe("Quote's motionRoute.token"),
        check_intent: checkIntentArg,
        intent: runIntentArg,
        client_request_id: clientRequestIdSchema.optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    async (input) => {
      // Pin the selection before planning, quoting or confirming. A different engine keeps its own defaults.
      const draft = input.draft === true || input.quality === "draft"
      const start = input.clip_kind === "previz" || draft ? undefined : videoRemakeSizes?.start
      const useStart = start && (input.engine === undefined || input.engine === start.engine)
      const args = useStart ? { ...input, engine: start.engine, style: input.style ?? start.style } : input
      // A choice: sent as it is (a Flash choice the route admits only where offered: flash_not_offered otherwise);
      // every rule here reads its engine.
      const choice = videoRemakeChoiceFrom(args.engine)
      // The internal id: what every Cast Swap engine takes on the wire (an older one knows no other).
      const engine = choice !== undefined ? castSwapEngineOfRun(choice) : args.engine !== undefined ? castSwapEngineFrom(args.engine) : undefined
      // Only what this deployment offers (an engine that predates the choice drops an `engine` it does not know and
      // runs Prism): never send a body that names another engine or choice (quote or run).
      const unavailable = (name: string) =>
        errorResult(503, JSON.stringify({ error: { code: "engine_unavailable", message: `${name} is not available on this deployment yet.` } }))
      if (engine !== undefined && !(await offeredVideoRemakeEngines()).includes(nodaroMotionEngineOf(engine))) {
        return unavailable(nodaroMotionEngineName(engine))
      }
      // A choice other than Flash (which keeps its own refusal at the route): refused here where it is not offered.
      if (choice !== undefined && videoRemakeChoiceOf(choice).kind !== "flash" && !(await offeredVideoRemakeChoices()).includes(choice)) {
        return unavailable(videoRemakeChoiceOf(choice).name)
      }
      // `direction` is the REST field, not this tool's: the loose schema lets it through, and dropping it
      // would charge for a run without the style asked for. Refused, pointing at `art_style`.
      if ((args as Record<string, unknown>).direction !== undefined) {
        return errorResult(
          400,
          JSON.stringify({
            error: {
              code: "use_art_style",
              message: 'video_remake takes no direction. Give an art style as art_style instead, a "style" picker catalog id (get_picker_catalog "style").',
            },
          }),
        )
      }
      // An engine that does not declare art styles strips a `direction` it does not know and runs without
      // the style: never send it a body that names one (quote or run). Said directly, since `errorResult`
      // words every 503 as a model outage.
      if (args.art_style !== undefined && !loadedEngineTakesArtStyle()) {
        return {
          content: [{ type: "text" as const, text: "Nodaro: art styles are not available on this deployment yet. [art_style_unavailable]" }],
          isError: true as const,
        }
      }
      // A custom style: the caller's own words, an image whose style the engine puts into words, or both
      // (the words then a note on the image's style). One style a run: never beside a catalog art style.
      const customText = args.custom_style
      const customImage = args.custom_style_image_url
      const customStyleAsked = customText !== undefined || customImage !== undefined
      if (customStyleAsked && args.art_style !== undefined) {
        return errorResult(
          400,
          JSON.stringify({
            error: {
              code: "custom_style_with_art_style",
              message: "Give an art style (art_style) or a custom style (custom_style, custom_style_image_url), not both.",
            },
          }),
        )
      }
      // An engine that does not declare custom styles refuses a `direction.customStyle` it does not know and
      // has no route that reads an image: never send it either (quote or run). Said directly, as for art_style.
      if (customStyleAsked && !loadedEngineTakesCustomStyle()) {
        return {
          content: [{ type: "text" as const, text: "Nodaro: custom styles are not available on this deployment yet. [custom_style_unavailable]" }],
          isError: true as const,
        }
      }
      // With an image the text is a note for the step that reads it, whose limit is the engine's own: one past it
      // is refused on the quote already, so it never first shows once the run is confirmed.
      const customNote = customImage !== undefined && customText !== undefined && customText.trim() !== "" ? customText : undefined
      const noteMaxChars = customNote !== undefined ? await customStyleNoteMaxChars(fastify, session) : undefined
      if (customNote !== undefined && noteMaxChars !== undefined && customNote.length > noteMaxChars) {
        return errorResult(
          400,
          JSON.stringify({
            error: {
              code: "custom_style_note_too_long",
              message: `With custom_style_image_url, custom_style is a note on the image's style of at most ${noteMaxChars} characters.`,
            },
          }),
        )
      }
      // A 3D previz clip, by any of its arguments. An engine that does not declare the mode drops the keys and would
      // run (and charge for) an ordinary edit: never sent any of them (quote or run). Said directly, as for art_style.
      const previzNamed =
        args.clip_kind === "previz" ||
        args.previz_lighting !== undefined ||
        args.previz_sound !== undefined ||
        args.roles.some((role) => (role as { subject?: unknown }).subject !== undefined)
      if (previzNamed && !loadedEngineTakesPreviz()) return PREVIZ_UNAVAILABLE
      // A part of the clip: an engine that does not declare it drops the fields and would quote and run (and charge
      // for) the whole clip, so it is never sent them (quote, plan or run). Every other rule of a part is the route's.
      const portionNamed = args.portion_start !== undefined || args.portion_sec !== undefined
      if (portionNamed && !loadedEngineTakesPortion()) return PORTION_UNAVAILABLE
      // Loose reference images: roles are planned from the prompt, on the quote only.
      const looseImages = args.reference_image_urls
      if (looseImages !== undefined) {
        // An engine that plans no roles has no such route: never asked (said directly, as for art_style).
        if (!loadedEngineTakesPlanRoles()) return PLAN_ROLES_UNAVAILABLE
        // Never plan and run blind: what runs is what the user was shown with the price.
        if (args.confirm === true) {
          return errorResult(
            400,
            JSON.stringify({
              error: {
                code: "quote_first",
                message:
                  "reference_image_urls cannot be sent with confirm: true. Call without confirm first: the quote returns the planned roles and the arguments to confirm with (they carry the roles and no reference_image_urls).",
              },
            }),
          )
        }
      }
      // An older client's `kling_length` (not listed; checked as `motion_length` is).
      const legacyLength = (args as Record<string, unknown>).kling_length
      if (args.motion_length === undefined && legacyLength !== undefined && !LENGTHS.includes(legacyLength as never)) {
        return errorResult(400, JSON.stringify({ error: { code: "validation_error", message: 'motion_length must be "cut-end" or "cut-start".' } }))
      }
      const length = args.motion_length ?? (legacyLength as (typeof LENGTHS)[number] | undefined)
      const body = {
        videoUrl: args.video_url,
        roles: args.roles.map(({ preview_name, in_preview, ...role }) => ({
          // A location left blank takes its default name ("the setting"); an unnamed person, pet or product is
          // sent as it is (the engine names it by its first image).
          ...(role.kind === "location" && typeof role.name === "string" && role.name.trim() === "" ? (({ name: _blank, ...rest }) => rest)(role) : role),
          // The original files, never a CDN display rendition (lib/cdn-original-url.ts).
          images: role.images ? originalCdnImageUrls(role.images) : null,
          ...(preview_name !== undefined ? { previewName: preview_name } : {}),
          ...(in_preview !== undefined ? { inPreview: in_preview } : {}),
        })),
        ...(args.references !== undefined
          ? { references: args.references.map((r) => ({ ...r, images: originalCdnImageUrls(r.images) })) }
          : {}),
        ...(args.pre_prompt !== undefined ? { prePrompt: args.pre_prompt } : {}),
        ...(args.post_prompt !== undefined ? { postPrompt: args.post_prompt } : {}),
        ...(args.preview !== undefined ? { preview: args.preview } : {}),
        ...(args.preview_start !== undefined ? { previewStart: args.preview_start } : {}),
        // Sent as given (both or one: the route refuses an incomplete part, `portion_incomplete`).
        ...(args.portion_start !== undefined ? { portionStart: args.portion_start } : {}),
        ...(args.portion_sec !== undefined ? { portionSec: args.portion_sec } : {}),
        ...(choice !== undefined ? { engine: choice } : engine !== undefined ? { engine } : {}),
        ...(args.style !== undefined ? { style: args.style } : {}),
        // The art style's id alone, never another `direction` key; when one applies is the route's to say.
        ...(args.art_style !== undefined ? { direction: { style: args.art_style } } : {}),
        // The caller's own words, as written (the route says what they may be). With an image, the quote's
        // text and the run's are set below.
        ...(customImage === undefined && customText !== undefined ? { direction: { customStyle: customText } } : {}),
        // A 3D previz clip alone is named: an ordinary clip sends no key, the body of before.
        ...(args.clip_kind === "previz" ? { clipKind: "previz" as const } : {}),
        ...(args.previz_lighting !== undefined || args.previz_sound !== undefined
          ? {
              previz: {
                ...(args.previz_lighting !== undefined ? { lighting: args.previz_lighting } : {}),
                ...(args.previz_sound !== undefined ? { sound: args.previz_sound } : {}),
              },
            }
          : {}),
        // Under the key this environment's engine takes (`motionLength`, else the old `klingLength`).
        ...(length !== undefined ? { [castSwapLengthKey()]: length } : {}),
        ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
        ...(args.draft !== undefined ? { draft: args.draft } : {}),
        // Never an `upscale` key: `resolution` is the size delivered, however the engine makes it.
        ...(args.prepare_references !== undefined ? { prepareReferences: args.prepare_references } : {}),
        ...(args.quality !== undefined ? { quality: args.quality } : {}),
        ...(args.session_id !== undefined ? { sessionId: args.session_id } : {}),
      }

      if (args.confirm !== true) {
        // Loose reference images: the roles are planned first (free, no job), and the quote is the planned run's.
        let quoted: Record<string, unknown> = body
        let plannedAnswer: { sentence: string; planned: Record<string, unknown>; arguments: Record<string, unknown> } | undefined
        if (looseImages !== undefined) {
          // The original files, never a CDN display rendition; the planned roles carry these very addresses.
          const sent = originalCdnImageUrls(looseImages)
          const planRes = await mcpInject(fastify, session, {
            method: "POST",
            url: "/v1/video-remake/plan-roles",
            payload: {
              videoUrl: body.videoUrl,
              // May be left out: the images alone are enough (the engine then places each by what it shows).
              ...(args.post_prompt !== undefined ? { prompt: args.post_prompt } : {}),
              images: sent,
              ...(engine !== undefined ? { engine } : draft ? { engine: CAST_SWAP_ENGINE_WHEN_OMITTED } : {}),
              ...(body.roles.length > 0 ? { roles: body.roles } : {}),
              ...(body.references !== undefined ? { references: body.references } : {}),
              ...(args.preview !== undefined ? { preview: args.preview } : {}),
              ...(args.preview_start !== undefined ? { previewStart: args.preview_start } : {}),
              // A part of the clip: planned from that part, as the run will be made of it.
              ...(body.portionStart !== undefined ? { portionStart: body.portionStart } : {}),
              ...(body.portionSec !== undefined ? { portionSec: body.portionSec } : {}),
              // A 3D previz clip is stated to the plan only where the engine plans one's roles (any other refuses the
              // key): the run's own statement and options. Elsewhere the plan is an ordinary clip's, as before.
              ...(body.clipKind !== undefined && loadedEngineTakesPlanRolesPreviz() ? { clipKind: body.clipKind, ...(body.previz !== undefined ? { previz: body.previz } : {}) } : {}),
            },
          })
          // A deployment that does not accept a 3D previz clip answers as an engine without the mode does.
          if (previzNotAvailable(planRes.statusCode, planRes.body)) return PREVIZ_UNAVAILABLE
          if (planRes.statusCode >= 400) {
            // Not offered on this deployment, or (despite the engine's word) no such route.
            if (isRouterNotFound(planRes.statusCode, planRes.body) || /"plan_roles_not_available"/.test(planRes.body)) return PLAN_ROLES_UNAVAILABLE
            return refusal(planRes.statusCode, planRes.body)
          }
          const plan = plannedRolesOf(planRes.body)
          if (!plan) return { content: [{ type: "text" as const, text: "The planned roles could not be read. Nothing was started or charged." }], isError: true as const }
          const plannedRoles = plan.roles.map(plannedRoleArg)
          const planned = {
            roles: plannedRoles,
            // How each planned role was decided, indexed like `roles`, where the engine says.
            ...(plan.decisions ? { decisions: plan.decisions } : {}),
            references: plan.references,
            post_prompt: plan.postPrompt,
            removed: plan.removed,
          }
          const needsClarification = plan.unresolved.map((u) => ({ image_urls: u.images, reason: u.reason, candidates: u.candidates ?? [] }))
          const nothingPlanned = plan.roles.length + plan.references.length === 0
          // An image that could not be placed is never guessed and never dropped: no price, nothing started.
          if (nothingPlanned || needsClarification.length > 0) {
            return {
              content: [
                {
                  type: "text" as const,
                  text: nothingPlanned
                    ? "No role could be planned from the prompt and the reference images, so there is no quote and nothing was started. Ask the user who or what in the video each image replaces, then call again with a clearer post_prompt, or with explicit roles. [roles_not_planned]"
                    : `${plannedSentence(plan, sent)} ${needsClarification.length} image entr${needsClarification.length === 1 ? "y" : "ies"} could not be placed, so there is no quote and nothing was started. Ask the user about each (needs_clarification: its image_urls, the reason, and the candidates it could be), then call again with explicit roles for those images (planned.roles are ready to reuse) or a clearer post_prompt. [needs_clarification]`,
                },
              ],
              structuredContent: {
                code: nothingPlanned ? "roles_not_planned" : "needs_clarification",
                needs_clarification: needsClarification,
                ...(nothingPlanned ? {} : { planned }),
                confirmed: false,
              },
            }
          }
          const references = [...(body.references ?? []), ...plan.references]
          quoted = {
            ...body,
            roles: [...body.roles, ...plan.roles],
            ...(references.length > 0 ? { references } : {}),
            postPrompt: plan.postPrompt,
          }
          if (plan.postPrompt.trim() === "") delete quoted.postPrompt
          // The call that runs it: the caller's own arguments, its roles first and the planned ones after, the
          // planned post_prompt, no loose images.
          const { reference_image_urls: _loose, confirm: _confirm, post_prompt: _request, ...own } = args as Record<string, unknown>
          const argReferences = [...(args.references ?? []), ...plan.references]
          plannedAnswer = {
            sentence: plannedSentence(plan, sent),
            planned,
            arguments: {
              ...own,
              roles: [...args.roles, ...plannedRoles],
              ...(argReferences.length > 0 ? { references: argReferences } : {}),
              ...(plan.postPrompt.trim() !== "" ? { post_prompt: plan.postPrompt } : {}),
              confirm: true,
            },
          }
        }
        // A quote never reads the image: it is sent the caller's note, else a neutral placeholder. Sound,
        // because the price does not depend on the style's words; the image is read once the run is confirmed.
        const payload = customImage !== undefined ? { ...quoted, direction: { customStyle: customNote ?? CUSTOM_STYLE_QUOTE_PLACEHOLDER } } : quoted
        // The intent check beside the quote, when asked: free, and no answer of its own can fail the quote. It reads
        // the caller's own words only, never the quote's placeholder style.
        const intentPayload = customImage !== undefined && customNote === undefined ? quoted : payload
        const [est, intentMismatch] = await Promise.all([
          mcpInject(fastify, session, { method: "POST", url: "/v1/video-remake/estimate", payload }),
          args.check_intent === true ? videoRemakeIntentMismatch(fastify, session, intentPayload) : Promise.resolve(undefined),
        ])
        // A deployment that does not accept a 3D previz clip answers as an engine without the mode does.
        if (previzNotAvailable(est.statusCode, est.body)) return PREVIZ_UNAVAILABLE
        if (est.statusCode >= 400) return refusal(est.statusCode, est.body)
        let quote: CastSwapQuote
        try {
          const parsed = JSON.parse(est.body) as { data?: CastSwapQuote } & CastSwapQuote
          quote = parsed.data ?? parsed
        } catch {
          return { content: [{ type: "text" as const, text: "The Video Remake quote could not be read." }], isError: true as const }
        }
        // The current key names only (an older server also, or only, sends earlier ones); an engine that still
        // prices the step on a line of its own has it in the engine's line, never named.
        const breakdown = withStepFolded(neutralBreakdown(quote.breakdown))
        const privacyCredits = privacyCreditsOf(quote)
        const references = breakdown.references
          ? ` That includes ${statedAmount(breakdown.references)} ${amountWord()} to prepare the reference pictures first (prepare_references: false skips it).`
          : ""
        // `privacyCredits` is quoted apart (in neither total); a part in every run is in the
        // totals already, so there is nothing more to say.
        const retry =
          privacyCredits !== undefined && privacyCredits > 0
            ? ` If the run needs a second attempt, that costs ${statedAmount(privacyCredits)} more ${amountWord()}, charged only then.`
            : ""
        // The quote's engine: absent from an older engine, which runs Nodaro Prism; a Flash choice as it is.
        const quotedFlash = videoRemakeFlashEngineFrom(quote.engine)
        const quotedEngine = castSwapEngineFrom(quote.engine) ?? CAST_SWAP_ENGINE_WHEN_OMITTED
        const publicEngine: NodaroMotionEngine | VideoRemakeFlashEngine = quotedFlash ?? nodaroMotionEngineOf(quotedEngine)
        // The engine's name, the same on every deployment (deployment-name.ts keeps it).
        const engineName = statedName(quotedFlash ? VIDEO_REMAKE_FLASH_ENGINE_NAMES[quotedFlash] : nodaroMotionEngineName(quotedEngine))
        // The expected charge first, with the hold beside it (as estimate_trend words it);
        // an older engine answers only the hold, which settles lower.
        const expected = typeof quote.expectedCredits === "number" ? quote.expectedCredits : null
        const held = expected !== null && expected !== quote.totalCredits ? ` (up to ${statedAmount(quote.totalCredits)} held while it runs)` : ""
        const lower =
          expected === null && quote.settlesLower
            ? " The final charge is expected to come out lower than this quote."
            : ""
        // The size the run delivers, where the engine answers it (an engine that answers the earlier fields names
        // it `outputResolution`; an older one, nothing).
        const delivered = deliveredSizeOfQuote(quote)
        const sizeSentence = delivered !== undefined ? ` It is delivered at ${deliveredSizeLabel(delivered)}.` : ""
        // How the size is made: answered only to a request that named `quality` (an engine without the choice, or a
        // request that named none, answers nothing, and nothing is said).
        const made = qualityQuoteOf(quote)
        // Why the price is higher, where the engine says the run was routed (each person kept by their own face).
        const motionRoute = motionRouteOf(quote)
        const routeSentence = motionRoute ? ` It costs more because ${motionRoutePeople(motionRoute)} is kept by their own face.` : ""
        // The decision the run must carry to be made this way (an engine from before it answers none).
        const routeRun = motionRoute?.token
          ? ` When running it, also pass motion_route_token: ${JSON.stringify(motionRoute.token)} (this quote's motionRoute.token); without it the run is made the plain way, without the motion change, at a lower price.`
          : ""
        const qualitySentence =
          made.quality === "economy"
            ? // A "full" asked for where only Economy can be had (4K on an engine choice that does not render 4K itself): said, never passed off as Full.
              `${args.quality === "full" ? " Full is not available at this size for this engine choice." : ""} Economy: rendered at ${made.engineResolution ?? "a smaller size"}, then upscaled; faces and motion can look processed.${made.qualityOffered === true ? ' quality: "full" renders at the size itself (quote it for its price).' : ""}`
            : made.quality === "full"
              ? ` Full: rendered at the size itself, no upscaling.${made.qualityOffered === true ? ' quality: "economy" costs less (quote it for its price).' : ""}`
              : // Asked for, and the quote says nothing of it (an engine without the choice, or a request it is not
                // read on): never let a "full" pass for one silently.
                args.quality === "full"
                ? ' quality: "full" is not available for this call: this quote is the default way of making the size.'
                : ""
        const pinned = useStart && !plannedAnswer && !quoteFor && (input.engine === undefined || input.style === undefined)
          ? { ...args, confirm: true, ...(motionRoute?.token ? { motion_route_token: motionRoute.token } : {}) }
          : undefined
        const imageStyle = customImage !== undefined ? " The image's style is read when the run is confirmed; the price does not depend on it." : ""
        return {
          content: [
            {
              type: "text" as const,
              text:
                `This ${engineName} ${args.preview ? "preview " : "run "}costs about ${statedAmount(expected ?? quote.totalCredits)} ${amountWord()}${held}.${routeSentence}${sizeSentence}${qualitySentence}${references}${retry}${lower}${imageStyle}${intentMismatch ? intentMismatchSentence(intentMismatch) : ""} ` +
                (plannedAnswer ? `${plannedAnswer.sentence} ` : "") +
                `${QUOTE_NEXT}${
                  quoteFor?.next ??
                  (plannedAnswer
                    ? "show them which image replaces whom, and once they accept call video_remake again with the returned `arguments` (the planned roles and post_prompt, no reference_image_urls, confirm: true)."
                    : pinned
                      ? "once they accept, call video_remake with the returned arguments to keep the quoted engine and style."
                      : "call video_remake again with the same arguments and confirm: true once they accept.")
                }${routeRun}`,
            },
          ],
          // Built field by field: the engine's old key names never reach the agent.
          structuredContent: {
            engine: publicEngine,
            engineName,
            // Every figure in the deployment's unit when it has one (lib/mcp/amounts.ts).
            totalCredits: statedAmount(quote.totalCredits),
            ...(expected !== null ? { expectedCredits: statedAmount(expected) } : {}),
            breakdown: statedAmountRecord(breakdown),
            ...(privacyCredits !== undefined ? { privacyCredits: statedAmount(privacyCredits) } : {}),
            settlesLower: quote.settlesLower === true,
            // The size delivered, where the engine answers it.
            ...(delivered !== undefined ? { resolution: delivered } : {}),
            // How the size is made, to a request that named `quality`.
            ...made,
            // The dearer way, as the engine answers it: only where it routed the run.
            ...(motionRoute !== undefined ? { motionRoute } : {}),
            confirmed: false,
            ...(plannedAnswer ? { planned: plannedAnswer.planned, arguments: plannedAnswer.arguments } : {}),
            ...(pinned ? { arguments: pinned } : {}),
            ...(intentMismatch ? { intent: { code: intentMismatch.code, meaning: intentMismatch.meaning } } : {}),
            ...unitFields(),
          },
        }
      }

      // The confirmed run with an image: its style is put into words first (no job, no charge), and a refusal
      // there is the tool's answer — nothing is held or started.
      // What the user did about a check_intent mismatch: on the run alone (the quote never sends it).
      // The quote's motion-route decision, sent back as the estimate answered it: a run is made the motion-change way
      // only when it carries the decision of its own quote (the engine checks it is this request's).
      let payload: typeof body & {
        direction?: { style: string } | { customStyle: string }
        intent?: NonNullable<typeof args.intent>
        motionRoute?: { token: string }
      } = {
        ...body,
        ...(args.intent !== undefined ? { intent: args.intent } : {}),
        ...(args.motion_route_token ? { motionRoute: { token: args.motion_route_token } } : {}),
      }
      let describedText: string | undefined
      if (customImage !== undefined) {
        const described = await mcpInject(fastify, session, {
          method: "POST",
          url: "/v1/video-remake/describe-style",
          payload: { imageUrl: customImage, ...(customNote !== undefined ? { note: customNote } : {}) },
        })
        if (described.statusCode >= 400) return refusal(described.statusCode, described.body)
        let text: unknown
        try {
          const parsed = JSON.parse(described.body) as { data?: { text?: unknown }; text?: unknown }
          text = parsed.data?.text ?? parsed.text
        } catch {
          text = undefined
        }
        if (typeof text !== "string" || text.trim() === "") {
          return { content: [{ type: "text" as const, text: "The image's style could not be read. Nothing was started or charged." }], isError: true as const }
        }
        describedText = text
        payload = { ...payload, direction: { customStyle: text } }
      }

      const res = await mcpInject(fastify, session, {
        method: "POST",
        url: "/v1/video-remake",
        payload,
        headers: idempotencyHeaders(args.client_request_id),
        // The session reaches the job through the server-side scope (the
        // route ignores a relayed body's `sessionId`).
        ...(args.session_id !== undefined ? { sessionId: args.session_id } : {}),
      })
      if (previzNotAvailable(res.statusCode, res.body)) return PREVIZ_UNAVAILABLE
      if (res.statusCode >= 400) return refusal(res.statusCode, res.body)
      const jobId = parseJobId(res.body)
      if (!jobId) {
        return { content: [{ type: "text" as const, text: "Video Remake was submitted, but its job id could not be read." }], isError: true as const }
      }
      registerTask({ taskId: jobId, userId: session.userId, kind: "video" })
      // A style image was read: the words it was read as, for information only (nothing waits on them). Read
      // from the job itself, so a repeat of a call that answers an earlier job names that job's style, not the
      // words this call just read; where the job cannot be read, the words this call read.
      const styleText = describedText !== undefined ? ((await recordedCustomStyle(fastify, session, jobId)) ?? describedText) : undefined
      const styleSentence = styleText !== undefined ? ` The image's style was read as: "${styleText}"` : ""
      // Where a clip over 30 s is made in parts, its result may cover only the clip's start: what to look for.
      const longSentence = engine !== "happywan" && loadedEngineLongClips() ? " A clip over 30 s is made in parts: if the result's outputData has partial, it covers only the clip's start, and the user must be told." : ""
      return {
        content: [{ type: "text" as const, text: statedName(`Video Remake started (job ${jobId}). To follow it, ${GET_JOB_POLL_HINT}.`) + longSentence + styleSentence }],
        structuredContent: { jobId, confirmed: true, ...(styleText !== undefined ? { custom_style_text: styleText } : {}) },
      }
    },
  )
}
