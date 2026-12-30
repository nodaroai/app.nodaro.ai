/**
 * The voiced-video add-on (Generate Video with a character voice on an
 * `audio_driven` model): ONE reading of which dialogue lines a run will voice
 * and on which model it voices them — for the generate-video route's
 * reservation and for the worker's synthesis (workers/handlers/video-ai.ts),
 * so the add-on is priced for exactly the text and the model that run.
 *
 * The amount follows the speech seams (lib/speech-credits.ts): by length on
 * the `:per-100-chars` row of the model actually synthesised while
 * SPEECH_LENGTH_PRICING_ENABLED is on (decided 2026-10-06, Q-VOICED), the
 * flat row of the dialogue model the cast renders on while it is off — the
 * flag-off path is today's, unchanged.
 *
 * A multi-speaker cast renders on the dialogue model `voicedDialogueProvider`
 * picks from its voices (v4 when every voice shares a v4 twin, else v3). The
 * route computes it once and forwards it to the worker (`dialogueProvider`), so
 * the worker passes it back in and the plan uses it as given — never re-derived.
 */
import {
  dialogueProviderOf,
  getDialogueCapabilities,
  getVideoAudioCapability,
  videoProviderFoldsLoneEndFrame,
  videoProviderTakesLoneEndFrame,
} from "@nodaro/shared/models"
import {
  parseAttributedDialogue,
  resolveDialogueVoices,
  type CharacterVoiceSpec,
  type DialogueLine,
  type ResolvedDialogueVoiceLine,
} from "@nodaro/shared/pipeline"
import {
  speechCreditsFor,
  speechUnitCreditId,
} from "@nodaro/shared/credits"
import {
  hasFeature,
  ttsSupportsAudioTags,
} from "@nodaro/shared/model-catalog"
import { stripAudioTags } from "../providers/elevenlabs/audio-tags.js"
import { speechLengthPricingEnabled } from "./config.js"
import { baseCreditCostFor } from "./credit-base-cost.js"
import { voicedDialogueProvider, voicedSpeechProvider } from "./voiced-dialogue-model.js"
import { billableDialogueChars, speechRunsAs } from "./speech-credits.js"

/** The voiced fields of a generate-video body, read before Zod (the guard sees the raw body). */
export interface VoicedDialogueInput {
  prompt?: unknown
  dialogue?: unknown
  characterVoices?: unknown
  /** The dialogue model the route chose for a multi-speaker track. Absent at the reservation (derived from the voices); the worker passes the forwarded value back. */
  dialogueProvider?: unknown
}

/** What else decides how a voiced run is sent: its frames, read before Zod like the rest. */
export interface VoicedRequestInput extends VoicedDialogueInput {
  imageUrl?: unknown
  endFrameUrl?: unknown
}

export interface VoicedDialoguePlan {
  lines: ResolvedDialogueVoiceLine[]
  /** Lines past the dialogue total cap, not voiced (the worker logs the count). */
  dropped: number
  /** The model the track is synthesised on: the cast's dialogue model for a multi-voice cast, else the sole voice's text-to-speech model. */
  synthModel: string
  multiSpeaker: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * The well-formed `{ speaker, line }` entries of a raw `dialogue` value. The
 * route's guard reads the body BEFORE Zod (and node data can be written
 * straight into workflow JSON), so an entry that is not an object, or whose
 * fields are not strings, is skipped rather than thrown on — Zod answers 400
 * afterwards and nothing is reserved.
 */
function dialogueLinesOf(value: unknown): DialogueLine[] {
  if (!Array.isArray(value)) return []
  const out: DialogueLine[] = []
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const { speaker, line } = entry
    if (typeof speaker === "string" && typeof line === "string") out.push({ speaker, line })
  }
  return out
}

/** The usable voice specs of a raw `characterVoices` value: a string `voiceId`, the optional fields only when they are strings. */
function voiceSpecsOf(value: unknown): CharacterVoiceSpec[] {
  if (!Array.isArray(value)) return []
  const out: CharacterVoiceSpec[] = []
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.voiceId !== "string" || !entry.voiceId) continue
    out.push({
      voiceId: entry.voiceId,
      ...(typeof entry.speaker === "string" ? { speaker: entry.speaker } : {}),
      ...(typeof entry.ttsProvider === "string" ? { ttsProvider: entry.ttsProvider as CharacterVoiceSpec["ttsProvider"] } : {}),
      ...(typeof entry.voiceType === "string" ? { voiceType: entry.voiceType as CharacterVoiceSpec["voiceType"] } : {}),
    })
  }
  return out
}

/**
 * The dialogue model a cast renders on: the one the route forwarded when there
 * is one, else the one its voices pick (the route's own function, read on the
 * raw voices array so a hostile entry is "a voice with no model", never a throw).
 */
function castDialogueModel(input: VoicedDialogueInput): ReturnType<typeof dialogueProviderOf> {
  if (input.dialogueProvider !== undefined) return dialogueProviderOf(input.dialogueProvider)
  return voicedDialogueProvider(Array.isArray(input.characterVoices) ? input.characterVoices : undefined)
}

/**
 * The lines a voiced-video run will voice and the model it voices them on.
 * Lines are kept in order up to the dialogue total cap of the cast's dialogue
 * model (its capability sheet); the first line that
 * would cross it, and everything after, is dropped. More than one distinct
 * voice among the kept lines synthesises on that dialogue model in one call;
 * a single voice runs on its own text-to-speech model — the model it RUNS
 * as, so a voice that names none prices as the fallback model it is sent to.
 * Never throws for a shape: malformed entries are skipped (see above).
 */
export function planVoicedDialogue(input: VoicedDialogueInput): VoicedDialoguePlan {
  const voices = voiceSpecsOf(input.characterVoices)
  const given = dialogueLinesOf(input.dialogue)
  const lines = given.length > 0 ? given : parseAttributedDialogue(typeof input.prompt === "string" ? input.prompt : "")
  const resolved = resolveDialogueVoices(lines, voices, voices[0]?.voiceId)
  const dialogueModel = castDialogueModel(input)
  const cap = getDialogueCapabilities(dialogueModel).maxChars
  const kept: ResolvedDialogueVoiceLine[] = []
  let total = 0
  for (const l of resolved) {
    if (total + l.text.length > cap) break
    total += l.text.length
    kept.push(l)
  }
  const multiSpeaker = new Set(kept.map((l) => l.voice)).size > 1
  return {
    lines: kept,
    dropped: resolved.length - kept.length,
    synthModel: multiSpeaker ? dialogueModel : speechRunsAs(voicedSpeechProvider(voices[0]?.ttsProvider)),
    multiSpeaker,
  }
}

/**
 * The voices a voiced-video run sends to a speech provider, read off the job the
 * way the worker reads it (`handleVoicedVideo`, workers/handlers/video-ai.ts):
 * on an `audio_driven` model, the distinct voices of the lines it voices (the
 * plan above); on a `native_speech` model, the cast's first voice, which the
 * spoken clip is revoiced to; on any other model, none. `provider` is the model
 * the job runs on. What the voice lock judges at the route, before the job
 * exists, and again in the worker, before anything is sent. Never throws for a
 * shape.
 */
export function voicesTheVoicedVideoSends(input: VoicedDialogueInput, provider: string): string[] {
  const mode = getVideoAudioCapability(provider).mode
  if (mode === "audio_driven") return [...new Set(planVoicedDialogue(input).lines.map((l) => l.voice))]
  if (mode !== "native_speech") return []
  const first = Array.isArray(input.characterVoices) ? (input.characterVoices[0] as unknown) : undefined
  const voiceId = isRecord(first) ? first.voiceId : undefined
  return typeof voiceId === "string" && voiceId.length > 0 ? [voiceId] : []
}

const isFrame = (url: unknown): boolean => typeof url === "string" && url.trim().length > 0

/** Why a voiced run leaves out the end frame of its request (`voicedEndFrameLeftOut`). */
export type VoicedEndFrameLeftOut = "no-end-frame" | "needs-start-frame"

/**
 * Why a voiced run on `provider` leaves out the end frame its request carries,
 * or undefined when the run sends it, or there is none.
 *
 * The run sends the end frame as an unvoiced one does: a model that lip-syncs
 * to the voice track (Seedance 2 family, MiniMax Hailuo 3) seats the frames
 * after the caller's own reference images, an end frame alone included; a model
 * that speaks the line itself takes it beside a start frame. It stays out, and
 * the caller is told, on a model with no end frame (the catalog's `end-frame`:
 * Kling 2.6), and with no start frame on a model that takes an end frame only
 * beside one (VEO, Kling 3 Omni).
 */
export function voicedEndFrameLeftOut(request: VoicedRequestInput, provider: string): VoicedEndFrameLeftOut | undefined {
  if (!isFrame(request.endFrameUrl)) return undefined
  if (!hasFeature(provider, "end-frame")) return "no-end-frame"
  if (isFrame(request.imageUrl) || videoProviderFoldsLoneEndFrame(provider) || videoProviderTakesLoneEndFrame(provider)) return undefined
  return "needs-start-frame"
}

/**
 * A voiced request as its run renders it. The generate-video route settles the
 * request with this before anything reads it (the price, the job row, the
 * queue), and the worker sends what it answers, so a voiced run is priced and
 * recorded as it renders:
 *   - its sound: a `native_speech` model speaks the line in the clip itself,
 *     which is then revoiced to the cast's first voice, so that run always
 *     renders with its sound on, whatever the request's own sound setting says.
 *     The request's own setting stands for a cast with no voice to speak in
 *     (the worker renders the plain clip), and on any other model (an
 *     `audio_driven` one lip-syncs to the dialogue track and prices no sound);
 *   - its end frame: left out where the run cannot send it (`voicedEndFrameLeftOut`).
 *
 * The same object when neither changes the request.
 */
export function voicedRequestAsRun<T extends VoicedRequestInput>(request: T, provider: string): T {
  const speaks = getVideoAudioCapability(provider).mode === "native_speech" && voicesTheVoicedVideoSends(request, provider).length > 0
  const leavesEndFrame = voicedEndFrameLeftOut(request, provider) !== undefined
  if (!speaks && !leavesEndFrame) return request
  const run = { ...request, ...(speaks && { sound: true, generateAudio: true }) }
  if (leavesEndFrame) delete run.endFrameUrl
  return run
}

/**
 * What a voiced run on a model that speaks the line itself adds after its
 * prompt, "" where it adds nothing (no voice, no line, or a model that lip-syncs
 * to a track). The worker sends it; the route leaves room for it.
 */
export function spokenLineDirective(request: VoicedDialogueInput, provider: string): string {
  if (getVideoAudioCapability(provider).mode !== "native_speech" || voicesTheVoicedVideoSends(request, provider).length === 0) return ""
  const spoken = planVoicedDialogue(request).lines.map((l) => l.text).join(" ").trim()
  return spoken ? `Spoken dialogue: "${spoken}"` : ""
}

/** The price row the voiced add-on reserves on: the model actually synthesised (decided 2026-10-06, Q-VOICED). */
export function voicedAddonCreditId(body: VoicedDialogueInput): string {
  return planVoicedDialogue(body).synthModel
}

/**
 * The characters the planned track sends — the one count every speech seam
 * uses: a multi-voice cast is a dialogue script (the sum of its lines); a
 * single voice is the lines joined by a space and stripped of [audio tags]
 * when that model does not perform them, exactly as the worker's single-voice
 * path sends it. The join is NOT clamped to the model's cap: the worker sends
 * it whole (the plan already bounds the line sum by the dialogue cap, so the
 * join adds at most one space per line), and the add-on is priced for what is
 * sent — clamping here would bill up to a unit less than the text goes out as.
 */
function plannedSpeechChars(plan: VoicedDialoguePlan): number {
  if (plan.multiSpeaker) return billableDialogueChars(plan.lines.map((l) => ({ text: l.text, voice: l.voice })), plan.synthModel)
  const joined = plan.lines.map((l) => l.text).join(" ")
  return (ttsSupportsAudioTags(plan.synthModel) ? joined : stripAudioTags(joined)).length
}

/** BASE (pre-markup) credits of the voiced add-on: by length on the synth model's unit row while the flag is on; today's flat row of the cast's dialogue model while it is off. */
export async function voicedAddonBaseCredits(body: VoicedDialogueInput): Promise<number> {
  if (!speechLengthPricingEnabled()) return baseCreditCostFor(castDialogueModel(body))
  const plan = planVoicedDialogue(body)
  return speechCreditsFor(plan.synthModel, plannedSpeechChars(plan), await baseCreditCostFor(speechUnitCreditId(plan.synthModel)))
}
