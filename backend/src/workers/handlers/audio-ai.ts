// @reads-none reads only the audio it extracts into work dirs
import type { Job } from "bullmq"
import { dirname } from "node:path"
import { safeFetch } from "../../lib/safe-fetch.js"
import { config } from "../../lib/config.js"
import { transcribeLaneKey, transcribeTaskKind } from "../../lib/transcribe-lane-key.js"
import { packOfStep, sharedTranscript, transcriptShareKey } from "../../lib/pack-transcript-share.js"
import { settleNemotronTranscribe } from "../../lib/nemotron-transcribe-settle.js"
import { isNodaroConnected } from "../../lib/nodaro-connect.js"
import { requireProviderKey } from "../../providers/provider-keys.js"
import type { TextToSpeechOptions } from "../../providers/provider.interface.js"
import { promises as fs } from "node:fs"
import { uploadToR2, uploadBufferToR2, uploadFileToR2, mediaObjectKey } from "../../lib/storage.js"
import { runPostProcessing } from "../../lib/post-processing-error.js"
import { directElevenLabsTTS, directElevenLabsTTSWithTimestamps, stripAudioTags } from "../../providers/elevenlabs/direct-tts.js"
import { directElevenLabsDialogue } from "../../providers/elevenlabs/direct-dialogue.js"
import { generateSoundEffect } from "../../providers/elevenlabs/sound-effects.js"
import { canonicalTtsProvider, getTtsCapabilities, replicaOf, ttsDirectionFor, ttsNamedVoiceFor, ttsReplicaProblem, ttsSupportsTimestamps } from "@nodaro/shared/model-catalog"
import { sentSpeechText, toAngleTags } from "@nodaro/prompts/prompt-fields"
import { isGeminiTtsModel } from "../../providers/kie/gemini-tts-models.js"
import { geminiSpeechInput, runGeminiSpeech } from "../../providers/kie/gemini-tts.js"
import { deliverGeminiSpeech, geminiDialogueSentLines, geminiSpeechSentText } from "../../lib/gemini-speech.js"
import { replicaRefusalMessage, stageReplica } from "../../lib/voice-replica.js"
import { deniedCapabilityForUser } from "../../lib/availability-viewer.js"
import { KieError } from "../../providers/kie/client.js"
import {
  DEFAULT_TEXT_TO_AUDIO_PROVIDER, DEFAULT_TTS_OUTPUT_FORMAT, TTS_OUTPUT_FORMATS, TTS_OUTPUT_FORMAT_FILES, type TextToAudioProvider, type TtsOutputFormat,
  dialogueLineStyleFor, dialogueMaxSpeakers, dialogueOutputFormatFor, dialogueProviderOf, dialogueReplicaOf, dialogueSpeakerDirectionFor, dialogueVoicesForModel,
  type TtsReplica,
} from "@nodaro/shared/models"
import { normalizeTranscript, type Transcript } from "@nodaro/shared/edl"
import { defaultAllowedVoiceId, voiceLockActive } from "../../lib/voice-policy.js"
import { assertNamedVoiceModelAllowed, assertUnnamedVoicesAllowed, assertVoicesAllowed } from "../../lib/voice-lock.js"
import { resolveOmittedTtsProvider } from "../../lib/omitted-tts-provider.js"
import { elevenlabsSpeechCostUsd } from "../../lib/pricing/elevenlabs-speech-cost.js"
import { elevenlabsIsolationCostUsd } from "../../lib/pricing/elevenlabs-isolation-cost.js"
import { elevenlabsVoiceChangerCostUsd } from "../../lib/pricing/elevenlabs-voice-changer-cost.js"
import { runAudioIsolation } from "../../lib/audio-isolation-run.js"
import { FALLBACK_VOICES } from "../../lib/premade-voices.js"
import { generateMusic, type MusicProvider } from "../../providers/audio/generate-music.js"
import { textToAudio, type AudioProvider } from "../../providers/audio/text-to-audio.js"
import { KieAudioProvider } from "../../providers/kie/audio.js"
import { ReplicateAudioSeparationProvider } from "../../providers/replicate/audio-separation.js"
import { toSeparableAudio } from "../../providers/audio/separable-audio.js"
import { SEED_AUDIO_DIALOGUE_ID, SEED_AUDIO_DUBBING_ID, SEED_AUDIO_SEPARATION_ID, type SeedAudioOutputFormat } from "@nodaro/shared/models"
import { runSeedAudioDialogueJob, runSeedAudioDubbingJob, runSeedAudioSeparationJob } from "./seed-audio.js"
import { SEED_AUDIO_VOICE_LOCK_MESSAGE } from "../../lib/seed-audio-checks.js"
import { transcribe, type TranscribeProvider } from "../../providers/audio/transcribe.js"
import { buildTranscriptFromOutput } from "../../providers/audio/transcript-normalize.js"
import type { Caption } from "@remotion/captions"
import { extractYouTubeAudio, extractYouTubeAudioWithMeta } from "../../providers/audio/youtube-extractor.js"
import { directVoiceChanger } from "../../providers/elevenlabs/voice-changer.js"
import { checkExtractedVoiceChangerAudio, fetchVoiceChangerAudio } from "../../lib/voice-changer-run.js"
import { extractAudioTrack, NoAudioTrackError } from "../../providers/video/extract-audio-track.js"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { mergeVideoAudio } from "../../providers/video/merge-video-audio.js"
import { cleanupWorkDir } from "../../providers/video/ffmpeg-utils.js"
import { classifyMediaSource, isVideoMode } from "../../providers/video/media-source.js"
import { startDubbing, waitForDubbing, pollDubbingStatus, downloadDubbedMedia } from "../../providers/elevenlabs/dubbing.js"
import { deliverDubbedMedia } from "../../lib/dubbing-delivery.js"
import { startDubbingProjectLanguage } from "../../providers/elevenlabs/dubbing-project.js"
import { assertServiceSpanWithinHold, prepareDubbingUpload, type DubbingHeldSpan } from "../../lib/dubbing-source-bytes.js"
import { remixVoice } from "../../providers/elevenlabs/voice-remix.js"
import { designVoice } from "../../providers/elevenlabs/voice-design.js"
import { forcedAlignment, forcedAlignmentFromBuffer } from "../../providers/elevenlabs/forced-alignment.js"
import { getElevenLabsHeaders } from "../../providers/elevenlabs/client.js"
import {
  commitJobCredits,
  shouldSaveJobResult,
  markJobCompleted,
  buildProviderMeta,
  setJobProgress,
  withProgressRamp,
  generateAndUploadThumbnail,
  createAssetFromJob,
  importRightsOf,
  isSocialUrl,
  downloadAudioToR2,
  type HandlerFn,
  type JobContext,
} from "../shared.js"
import { YOUTUBE_HOSTS, isAllowedSocialVideoUrl } from "../../lib/url-validator.js"
import { requireImportAllowed, spendImportConfirmation } from "../../lib/import-gate.js"
import { assertLinkImportAllowed } from "../../lib/link-imports.js"
import { dubbingSourceIsImport } from "../../lib/dubbing-source.js"
import { DUBBING_VOICE_LOCK_MESSAGE, PROJECT_DUBBING_NEEDS_UPLOAD, dubsAsProject } from "../../lib/dubbing-model.js"
import { UNUSABLE_LINK_MESSAGE } from "../../lib/unusable-link.js"
import { hasUrlParserHazard } from "@nodaro/shared/video"
import { finalizeJobWithMedia } from "../../lib/job-finalize.js"
import { makeOnTaskCreated, markProviderCallStart } from "../../lib/reconcile/persistence.js"

// ALL ElevenLabs text-to-speech now routes through the direct ElevenLabs API
// (never KIE's TTS proxy) — standing repo rule "always ElevenLabs direct,
// never KIE's elevenlabs-* wrappers". The KIE proxy was the path responsible
// for garbled Hebrew output and a history of queue hangs; `directElevenLabsTTS`
// already maps every model (v3/turbo/multilingual) and resolves the 21
// premade voice names to UUIDs. Because the call is synchronous (no polling
// task), there is no `makeOnTaskCreated`/reconcile wiring for TTS jobs going
// forward — the row keeps the worker's pickup sentinel (`provider_kind =
// "pre-task"`, stamped on every row in `video-worker.ts` and kept fresh by the
// dispatch-site heartbeat while this handler runs, up to its cap), so the sweep
// that can touch it is the 30-minute pre-task backstop for a dead or hung
// worker.

/**
 * What a cloud audio helper hands back: the bytes, plus the relay provenance
 * of the job that produced them (spec §8.2 lane 1, migration 383).
 *
 * The bytes alone are not enough. Both helpers below run a job on ANOTHER
 * instance, and the pair identifying that job — its id and the credits it
 * reserved there — is what a self-host settles its users on and what the
 * delete paths read to know the object is not theirs to destroy. Returning a
 * bare Buffer threw both away inside the helper, so the finalize literal under
 * it could not have carried what it was never handed.
 */
interface CloudAudioResult {
  audio: Buffer
  /** The cloud's per-word timings, when its model returned them (dialogue relay only). */
  transcript?: Transcript
  relayJobId?: string
  relayCredits?: number | null
}

/**
 * Speech through the connected cloud, returned as bytes so the caller's
 * storage path is untouched.
 *
 * The cloud answers with a URL on ITS storage; downloading here means the
 * finished audio lives on this instance like any local result — same R2 key,
 * same gallery row, same cleanup — and nothing downstream learns where it was
 * generated.
 */
async function generateSpeechViaCloud(
  text: string,
  voice: string | undefined,
  provider: string,
  options: TextToSpeechOptions,
): Promise<CloudAudioResult> {
  const { NodaroCloudAudioProvider } = await import("../../providers/nodaro/audio.js")
  const result = await new NodaroCloudAudioProvider().textToSpeech(text, voice, provider, options)
  const res = await safeFetch(result.url)
  if (!res.ok) {
    throw new Error(`nodaro.ai: could not download the generated audio (${res.status})`)
  }
  return {
    audio: Buffer.from(await res.arrayBuffer()),
    relayJobId: result.relayJobId,
    relayCredits: result.relayCredits,
  }
}

/**
 * The output format a speech payload asked for, when it names one the platform offers;
 * `undefined` for an absent or unknown value, so a stale payload keeps the default path
 * (the plain MP3 request) and never throws after the vendor has delivered.
 */
function knownOutputFormat(value: unknown): TtsOutputFormat | undefined {
  return typeof value === "string" && (TTS_OUTPUT_FORMATS as readonly string[]).includes(value) ? (value as TtsOutputFormat) : undefined
}

/**
 * The file a speech job stores: decided by the BYTES, never by the request. A WAV is a RIFF/WAVE
 * container; anything else is an MP3 — both MP3 formats, and the vendor's default MP3 a relay that
 * predates `outputFormat` answers with. A mislabelled file would be worse than a default.
 */
export function speechFileFor(audio: Buffer): { readonly ext: "mp3" | "wav"; readonly mime: "audio/mpeg" | "audio/wav" } {
  const isWav = audio.length >= 12 && audio.toString("ascii", 0, 4) === "RIFF" && audio.toString("ascii", 8, 12) === "WAVE"
  return isWav ? TTS_OUTPUT_FORMAT_FILES.wav_24000 : TTS_OUTPUT_FORMAT_FILES[DEFAULT_TTS_OUTPUT_FORMAT]
}

const handleTextToSpeech: HandlerFn = async function handleTextToSpeech(job, ctx) {
  const { text, voice, provider: rawProvider, voiceType, stability, similarityBoost, style, speed, languageCode, previousText, nextText, allowDefaultVoiceFallback, withTimestamps, outputFormat, styleDirection, pace, accent, audioProfile, replica } = job.data as {
    jobId: string
    text: string
    voice?: string
    provider?: string
    /** Enqueued by routes/text-to-speech.ts (default "premade"); a library or custom voice never falls back. */
    voiceType?: "premade" | "custom" | "library"
    stability?: number
    similarityBoost?: number
    style?: number
    speed?: number
    languageCode?: string
    previousText?: string
    nextText?: string
    allowDefaultVoiceFallback?: boolean
    /** The request asked for per-word timings; honoured only when the model's sheet returns them. */
    withTimestamps?: boolean
    /** The file asked for (`TTS_OUTPUT_FORMATS`); absent ⇒ the MP3 every speech job delivered before the field existed. */
    outputFormat?: TtsOutputFormat
    /** Style direction (a model whose sheet takes it: Gemini); read through `ttsDirectionFor`, never sent to a model that does not take it. */
    styleDirection?: string
    pace?: string
    accent?: string
    audioProfile?: string
    /** A one-off clone (Gemini 3.8 Flash): the two recordings' https links, judged again here before anything is sent. */
    replica?: TtsReplica
  }
  // B4c: the voice lock's backstop, FIRST. Every enqueuer judges the voice
  // before the job exists (the route, the workflow engine, the film-studio
  // pipeline); this judges it again, as the job's user, so a lane that forgets
  // still fails closed. A refusal is final (the job is failed and refunded on
  // this attempt). No lock: nothing is read.
  await assertVoicesAllowed([voice], { userId: ctx.jobUserId })
  // Defensive default: every current enqueuer (routes/text-to-speech.ts,
  // payload-builder.ts's "text-to-speech" case, pipeline-generate-speech.ts,
  // pipeline-generate-narration.ts) already resolves a concrete provider
  // before enqueueing — this only guards a future caller that forgets to, and
  // resolves it through the same omitted-provider rule those enqueuers use (the
  // default speech model up to its own cap, turbo above it).
  const provider = rawProvider ?? resolveOmittedTtsProvider(text)
  // The lock's backstop for a model that speaks only its own named voices (Gemini): refused whole under any lock,
  // whatever voice the job names — none of them has a recorded gender (decided 2026-11-13). No lock: returns.
  assertNamedVoiceModelAllowed(canonicalTtsProvider(provider))
  // A one-off clone on a model that does not clone is refused, never dropped (someone else's voice would speak).
  const replicaProblem = ttsReplicaProblem(canonicalTtsProvider(provider), replica)
  if (replicaProblem) throw new DeterministicJobError(replicaProblem)
  // ...and where the deployment withholds voice cloning (the Voice Clone node), before any recording is read.
  await assertOneOffCloneAllowed("text-to-speech", { replica }, ctx.jobUserId)
  // The consent backstop: a clone runs only with the consent the request said (`consent: true`), as the route
  // and the workflow run require it; a job without it is refused before any recording is read.
  if (replica != null && (replica as { consent?: unknown }).consent !== true) throw new DeterministicJobError(ONE_OFF_CLONE_UNCONSENTED_MESSAGE)
  // Only a format the platform offers reaches the vendor; anything else keeps the plain MP3 request.
  const requestedFormat = knownOutputFormat(outputFormat)
  // A speech model of another provider (Gemini, on KIE) is decided here, BEFORE the ElevenLabs
  // key is looked at: with a KIE key it runs as a KIE task; without one, the connected cloud
  // (below) or the missing-KIE-key error — never an ElevenLabs model in its place.
  const gemini = isGeminiTtsModel(canonicalTtsProvider(provider))
  const direction = ttsDirectionFor(provider, { styleDirection, pace, accent, audioProfile })
  if (gemini && config.KIE_API_KEY) {
    await runGeminiTextToSpeech(job, ctx, { provider: canonicalTtsProvider(provider), text, voice, outputFormat: requestedFormat, direction, replica: replicaOf(replica) })
    return
  }
  console.log(`[worker] text-to-speech ${ctx.jobId} (provider: ${provider}, ${gemini ? "cloud relay" : "direct API"})`)

  // Tags as the model takes them (its sheet): kept, rewritten to its own tags, or stripped — v2
  // models speak them as literal text. The neighbour texts follow the same rule: they are context
  // the model reads, and a literal "[laughs]" in the run-in would be read aloud by a model that
  // does not perform tags.
  // (The rule of `speakableText`, @nodaro/prompts — what the credit counter counts.)
  const sheet = getTtsCapabilities(provider)
  const speakable = (value: unknown): string | undefined =>
    typeof value !== "string" ? undefined
      : !sheet.audioTags ? stripAudioTags(value)
      : sheet.tagSyntax === "angle" ? toAngleTags(value, sheet.tags ?? [])
      : value
  // A Gemini model reaches this path only through the cloud relay, which is forwarded the RAW text: the
  // cloud applies the one rule (`sentSpeechText`: its tags rewritten, then the cap, decided 2026-11-13)
  // once, as it would to its own request — a rewritten text rewritten again can change (`[[laughs]]`).
  // `processedText` is still that rule's text: what the cloud sends, and what this run is billed for.
  const processedText = gemini ? sentSpeechText(text, sheet) : (speakable(text) ?? text)
  const ttsOptions = {
    stability, similarityBoost, style, speed, languageCode,
    previousText: speakable(previousText),
    nextText: speakable(nextText),
    ...direction,
  }
  const hasOptions =
    stability != null || similarityBoost != null || style != null || speed != null || languageCode != null ||
    ttsOptions.previousText != null || ttsOptions.nextText != null || Object.keys(direction).length > 0

  // Three ways out, in this order — the order IS the contract:
  //   1. local key      -> direct ElevenLabs (keyed installs are byte-identical)
  //   2. no key, connected -> the cloud (TTS never reaches the capability
  //      router, so declaring the capability alone could not rescue it; the
  //      founder hit exactly this on 2026-08-14)
  //   3. no key, not connected -> the SHARED missing-key error
  //
  // Step 3 is not a formality. Without it the unconnected install falls into
  // the cloud path and surfaces `nodaro.ai is not connected` — which tells a
  // self-hoster to check a connection they never set up, instead of telling
  // them to add the key they actually meant to use. That is the exact bug
  // family this whole effort exists to remove, so the keyless-unconnected
  // install must reach `requireProviderKey` and no further.
  let audioBuffer: Buffer
  // Per-word timings, when asked for AND the model returns them (the sheet decides).
  let transcript: Transcript | undefined
  // Set only on the cloud branch — the relay provenance the finalize literal
  // below carries onto the row.
  let cloudAudio: CloudAudioResult | undefined
  if (!gemini && config.ELEVENLABS_API_KEY) {
    const ttsArgs = [processedText, voice ?? defaultAllowedVoiceId(FALLBACK_VOICES, "Rachel"), provider, {
      ...(hasOptions ? ttsOptions : {}),
      allowDefaultVoiceFallback: Boolean(allowDefaultVoiceFallback),
      ...(voiceType ? { voiceType } : {}),
      // Only an explicit, known choice reaches the vendor; absent, the request is the plain MP3 one.
      ...(requestedFormat ? { outputFormat: requestedFormat } : {}),
    }] as const
    if (withTimestamps && ttsSupportsTimestamps(provider)) {
      // The timed funnel: same request body; the response carries the alignment.
      const rendered = await directElevenLabsTTSWithTimestamps(...ttsArgs)
      audioBuffer = rendered.audio
      transcript = rendered.transcript
    } else {
      audioBuffer = await directElevenLabsTTS(...ttsArgs)
    }
  } else if (await isNodaroConnected().catch(() => false)) {
    // The cloud relay is not widened for timings: a keyless install's speech
    // carries no transcript (the director there falls back to forced alignment).
    // Under a voice lock an unnamed voice is sent as THIS deployment's default
    // (the cloud's own default knows nothing of the lock); with no lock the
    // relay picks its default, as before.
    cloudAudio = await generateSpeechViaCloud(
      gemini ? text : processedText,
      // A named-voice model's voice is its own (the cloud refuses another); an ElevenLabs model's
      // unnamed voice, under a voice lock, is this deployment's default.
      gemini ? ttsNamedVoiceFor(provider, voice) : voice || (voiceLockActive() ? defaultAllowedVoiceId(FALLBACK_VOICES, "Rachel") : voice),
      provider,
      {
        ...(hasOptions ? ttsOptions : {}),
        ...(requestedFormat ? { outputFormat: requestedFormat } : {}),
        // A one-off clone's links as given: the cloud judges the recordings itself.
        // The consent this job received (the caller's at the route, the runner's own on a workflow run, checked
        // by the backstop above), passed on as it came: the cloud judges it again.
        ...(gemini && replicaOf(replica) ? { replica: { ...replicaOf(replica)!, consent: (replica as { consent?: true }).consent } } : {}),
      },
    )
    audioBuffer = cloudAudio.audio
  } else {
    // Throws MissingProviderKeyError — the one phrasing every provider uses — naming the key THIS model needs.
    if (gemini) requireProviderKey(config.KIE_API_KEY, "KIE_API_KEY")
    else requireProviderKey(config.ELEVENLABS_API_KEY, "ELEVENLABS_API_KEY")
    throw new Error("unreachable: requireProviderKey throws on an empty key")
  }
  await setJobProgress(job, ctx.jobId, 50)

  // POST-PROVIDER: the provider already delivered the audio (we were billed) —
  // an R2 upload failure here is post-delivery, so skip the refund.
  // Stored and served as the file that came back: the bytes decide (a relay that predates the field answers in MP3).
  const file = speechFileFor(audioBuffer)
  const r2Url = await runPostProcessing(() => uploadBufferToR2(audioBuffer, mediaObjectKey(ctx.jobId, "audio", file.ext), file.mime, ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)

  // What this run cost the platform and the characters it sent (decided
  // 2026-10-06): recorded on every speech job so the length-pricing rows can be
  // checked against real spend. `cost` changes NO charge — the job is not
  // metered, so the commit stays the reserved tier. On the relay branch the
  // cloud paid the vendor; this install's cost is the relay credits.
  const billedCharacters = processedText.length
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "text-to-speech",
    result: {
      url: r2Url,
      cost: cloudAudio ? null : elevenlabsSpeechCostUsd(provider, billedCharacters),
      // A Gemini model reaches this tail only through the cloud relay (a keyed run is delivered above).
      providerUsed: gemini ? "nodaro-cloud" : "elevenlabs-direct",
      // Relay provenance (spec §8.2 lane 1, migration 383): this literal is
      // rebuilt from locals, so the pair only reaches finalize if carried by
      // hand. Absent on the local-key branch ⇒ no key, no column written.
      ...(cloudAudio?.relayJobId && { relayJobId: cloudAudio.relayJobId, relayCredits: cloudAudio.relayCredits ?? null }),
    },
    // Per-word timings (words only) — absent unless asked for on a model that
    // returns them; then no `transcript` key at all (billedCharacters stays).
    // `audioMimeType`: the file this job stored, so its library row records a WAV as one
    // (createAssetFromJob reads it; every other audio producer keeps its own type).
    extraOutputData: { billedCharacters, audioMimeType: file.mime, ...(transcript ? { transcript } : {}) },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: elevenlabs-direct)`)
}

/**
 * A Gemini speech run (KIE): its named voice (the one asked for when the model
 * speaks it, else the model's default — the route and the workflow engine have
 * already refused any other), its tags in the model's syntax, its direction
 * where the model takes it, one speaker and one turn. The KIE task is recorded
 * on the job, so a worker that dies leaves a task the reconcile delivers the
 * same way (`deliverGeminiSpeech`, lib/gemini-speech.ts).
 */
async function runGeminiTextToSpeech(
  job: Job,
  ctx: JobContext,
  req: {
    provider: string
    text: string
    voice: string | undefined
    outputFormat: TtsOutputFormat | undefined
    direction: ReturnType<typeof ttsDirectionFor>
    /** A one-off clone (3.8 Flash): its recordings are judged and staged in the job's scratch before the task. */
    replica?: TtsReplica
  },
): Promise<void> {
  console.log(`[worker] text-to-speech ${ctx.jobId} (provider: ${req.provider}, KIE${req.replica ? ", one-off clone" : ""})`)
  const sent = geminiSpeechSentText(req.provider, req.text)
  const voice = ttsNamedVoiceFor(req.provider, req.voice)!
  // The recordings KIE fetches are the job's own scratch copies of the bytes just judged.
  const staged = req.replica ? await stageReplica(req.replica) : undefined
  const input = geminiSpeechInput(
    req.provider,
    [{ voice, direction: req.direction, ...(staged ? { replica: staged } : {}) }],
    [{ speaker: 0, text: sent, ...(req.direction.styleDirection ? { style: req.direction.styleDirection } : {}) }],
  )
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, () =>
    runGeminiSpeech(req.provider, input, { onTaskCreated: makeOnTaskCreated(ctx.jobId, "kie-standard") }).catch((err: unknown) => {
      throw staged ? replicaFailure(err) : err
    }),
  )
  await setJobProgress(job, ctx.jobId, 50)
  const { ok, url } = await deliverGeminiSpeech({
    jobId: ctx.jobId,
    userId: ctx.jobUserId,
    provider: req.provider,
    wavUrl: result.url,
    outputFormat: req.outputFormat,
    billedCharacters: sent.length,
    ...(result.kieCredits !== undefined && { kieCredits: result.kieCredits }),
    ...(result.providerMs !== undefined && { providerMs: result.providerMs }),
  })
  await setJobProgress(job, ctx.jobId, 100)
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${url} (provider: kie)`)
}

const handleGenerateMusic: HandlerFn = async function handleGenerateMusic(job, ctx) {
  const { prompt, provider, duration, modelVersion, lyrics, referenceAudioUrl } = job.data as { jobId: string; prompt: string; provider?: MusicProvider; duration?: number; modelVersion?: string; lyrics?: string; referenceAudioUrl?: string }
  console.log(`[worker] generate-music ${ctx.jobId} (provider: ${provider ?? "musicgen"})`)
  const replicateUrl = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => generateMusic(prompt, provider, duration, modelVersion, lyrics, referenceAudioUrl),
  )
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: the music provider already delivered `replicateUrl` (we were
  // billed) — an R2 upload failure here is post-delivery, so skip the refund.
  const r2Url = await runPostProcessing(() => uploadToR2(replicateUrl, ctx.jobId, "audio", ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "generate-music",
    result: { url: r2Url, cost: null, providerUsed: provider ?? "musicgen" },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
}

const handleTextToAudio: HandlerFn = async function handleTextToAudio(job, ctx) {
  const { prompt, provider: rawProvider, duration, loop, promptInfluence } = job.data as {
    jobId: string; prompt: string; provider?: AudioProvider | TextToAudioProvider
    duration?: number; loop?: boolean; promptInfluence?: number
  }
  // The route always enqueues a resolved engine; this default only covers a
  // payload enqueued before it did (or a future caller that forgets).
  const provider = rawProvider ?? DEFAULT_TEXT_TO_AUDIO_PROVIDER
  console.log(`[worker] text-to-audio ${ctx.jobId} (provider: ${provider})`)

  // The legacy Replicate engine (disabled in TEXT_TO_AUDIO_PROVIDERS, so only a
  // stale orchestrator payload can still name it) returns a URL; it keeps its
  // own path.
  if (provider === "tangoflux") {
    // `replicate.run()` blocks until done; no early taskId is exposed, so no
    // onTaskCreated wiring is possible.
    const replicateUrl = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, () =>
      textToAudio(prompt, provider, duration),
    )
    await setJobProgress(job, ctx.jobId, 50)
    // POST-PROVIDER: the provider already delivered (we were billed) — an R2
    // upload failure here is post-delivery, so skip the refund.
    const r2Url = await runPostProcessing(() => uploadToR2(replicateUrl, ctx.jobId, "audio", ctx.jobUserId))
    await setJobProgress(job, ctx.jobId, 100)
    const { ok } = await finalizeJobWithMedia({
      jobId: ctx.jobId,
      jobType: "text-to-audio",
      result: { url: r2Url, cost: null, providerUsed: provider },
      mediaUrl: r2Url,
    })
    if (!ok) return
    console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
    return
  }

  // elevenlabs-sfx — straight to the ElevenLabs Sound Effects API (KIE's
  // wrapper of the same model failed every request from October 2026). The
  // call is synchronous and answers with the audio bytes, so there is no task
  // id to persist: the row keeps the worker's pre-task sentinel, as TTS does.
  //
  // The same three-way ladder as handleTextToSpeech / handleTranscribe, in
  // the same order — the order IS the contract:
  //   1. local key            -> direct ElevenLabs (keyed installs unchanged)
  //   2. no key, connected    -> replay the job on the connected cloud and
  //      take its audio back (the worker calls the vendor itself, so no
  //      capability declaration could rescue a keyless install otherwise)
  //   3. no key, not connected -> generateSoundEffect's own shared
  //      missing-key error (MissingProviderKeyError, thrown before any request)
  const { shouldRunOnCloud, runJobOnCloud } = await import("../../providers/nodaro/run-on-cloud.js")
  let audioBuffer: Buffer
  if (await shouldRunOnCloud(config.ELEVENLABS_API_KEY)) {
    const cloud = await runJobOnCloud(
      "text-to-audio",
      { ...(job.data as Record<string, unknown>), provider },
      async (p) => {
        await setJobProgress(job, ctx.jobId, Math.min(45, Math.max(5, Math.round(p))))
      },
    )
    // Validate rather than trust — a version-skewed cloud must fail loudly,
    // not complete with no audio.
    if (typeof cloud.audioUrl !== "string" || !cloud.audioUrl) {
      throw new Error("nodaro.ai returned no sound effect audio")
    }
    const res = await safeFetch(cloud.audioUrl)
    if (!res.ok) {
      throw new Error(`nodaro.ai: could not download the generated audio (${res.status})`)
    }
    audioBuffer = Buffer.from(await res.arrayBuffer())
  } else {
    audioBuffer = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, () =>
      generateSoundEffect(prompt, { duration, loop, promptInfluence }),
    )
  }

  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: the provider already delivered the audio (we were billed) —
  // an R2 upload failure here is post-delivery, so skip the refund.
  const r2Url = await runPostProcessing(() =>
    uploadBufferToR2(audioBuffer, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId),
  )
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "text-to-audio",
    result: { url: r2Url, cost: null, providerUsed: provider },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: ${provider})`)
}

/** One transcription's output and, when the provider was asked, what it billed. */
interface Transcribed {
  readonly outputData: Record<string, unknown>
  readonly actualCost?: number
  readonly billedDurationSec?: number
  readonly billedKieCredits?: number
}

const handleTranscribe: HandlerFn = async function handleTranscribe(job, ctx) {
  const { audioUrl: rawAudioUrl, provider, language, diarize, tagAudioEvents, wordTimestamps, targetLanguage, duration_seconds: durationSec, bucketKey } = job.data as { jobId: string; audioUrl: string; provider?: TranscribeProvider; language?: string; diarize?: boolean; tagAudioEvents?: boolean; wordTimestamps?: boolean; targetLanguage?: string; duration_seconds?: number; bucketKey?: string }
  console.log(`[worker] transcribe ${ctx.jobId} (provider: ${provider ?? "whisper"}, language: ${language ?? "auto"})`)

  // The deployment's switch for links to outside content, a post or a direct
  // file alike (lib/link-imports.ts): the route answers it, and this is the
  // backstop for a workflow run, which reaches the worker without the route.
  assertLinkImportAllowed(rawAudioUrl)

  // A link to a video's page on a social platform: extract its audio first
  // (an STT provider cannot read a page). The test is the platform hosts' own
  // (`isSocialUrl`), the one the route checks the import against and the editor
  // uses, so a host that merely contains a platform's name is a plain file.
  // The YouTube extractor keeps its own lane; every other platform's page goes
  // through the worker's audio download (the engine Suno's cover uses). Both
  // pass the import gate under the job's confirmation and way in. The
  // transcription itself (`produce`): that audio, then the provider.
  const produce = async (): Promise<Transcribed> => {
    let audioUrl = rawAudioUrl
    if (isSocialUrl(audioUrl)) {
      console.log(`[worker] transcribe ${ctx.jobId}: extracting audio from social video URL`)
      const rights = importRightsOf(job, ctx)
      audioUrl = isAllowedSocialVideoUrl(audioUrl, YOUTUBE_HOSTS)
        ? await extractYouTubeAudio(audioUrl, rights)
        : await downloadAudioToR2(audioUrl, rights, { scratchJobId: ctx.jobId })
      await setJobProgress(job, ctx.jobId, 20)
    }

    // The same three-way ladder as handleTextToSpeech, for the same reason:
    // transcription calls a vendor client straight from the worker and never
    // reaches the capability router, so a keyless-but-connected install could
    // not be rescued by any capability declaration (#761 — the sibling of the
    // 2026-08-14 TTS incident). Key resolution is per-PROVIDER: elevenlabs-stt
    // needs ELEVENLABS_API_KEY, Nemotron KIE_API_KEY, the two whisper lanes
    // REPLICATE_API_TOKEN.
    //   1. local key for the chosen provider -> local transcribe(), byte-identical
    //   2. no key, connected -> replay the payload on the cloud (which holds
    //      keys for BOTH lanes) and take its output verbatim — same code runs
    //      there, so the shape is the local shape
    //   3. no key, not connected -> the local path's own shared missing-key error
    const localKey = transcribeLaneKey(provider)
    const { shouldRunOnCloud, runJobOnCloud } = await import("../../providers/nodaro/run-on-cloud.js")
    let outputData: Record<string, unknown>
    let actualCost: number | undefined
    /** Nemotron: the audio's length KIE decoded and billed, and its billed credits — what the run is charged for. */
    let billedDurationSec: number | undefined
    let billedKieCredits: number | undefined
    if (await shouldRunOnCloud(localKey)) {
      const cloud = await runJobOnCloud("transcribe", { ...(job.data as Record<string, unknown>), audioUrl }, async (p) => {
        await setJobProgress(job, ctx.jobId, Math.min(90, Math.max(25, Math.round(p))))
      })
      // Validate rather than trust — an empty payload from a version-skewed
      // cloud must fail loudly, not complete with no text (suno-lyrics rule).
      if (typeof cloud.text !== "string") {
        throw new Error("nodaro.ai returned no transcription")
      }
      outputData = cloud
    } else {
      const result = await withProgressRamp(
        job,
        ctx.jobId,
        { start: 25, cap: 90 },
        () =>
          transcribe(audioUrl, provider, language, {
            diarize,
            tagAudioEvents,
            wordTimestamps,
            targetLanguage,
            durationSec,
            // Persist the provider's task id (the Replicate prediction on the
            // whisper paths, the KIE task on Nemotron) so a BullMQ stall-retry
            // recovers via that provider's reconcile handler instead of
            // re-billing the transcribe call.
            onTaskCreated: makeOnTaskCreated(ctx.jobId, transcribeTaskKind(provider)),
          }),
      )
      actualCost = result.cost
      billedDurationSec = result.billedDurationSec
      billedKieCredits = result.billedKieCredits
      outputData = { text: result.text, language: result.language, segments: result.segments }
      if (result.words) outputData.words = result.words
      if (result.json) outputData.json = result.json
      // Nemotron: KIE flags an output that hit its length limit for the audio
      // (it usually repeats itself). Kept on the result, never dropped silently.
      if (result.truncated) outputData.truncated = true
    }
    return { outputData, actualCost, billedDurationSec, billedKieCredits }
  }
  // A step of a podcast pack (lib/covered-step.ts): the pack's tools share one transcription
  // of the same audio and settings (lib/pack-transcript-share.ts); any other step transcribes itself.
  const packId = await packOfStep(ctx.usageLogId)
  let transcribed: Transcribed
  if (packId) {
    const key = transcriptShareKey(packId, { audioUrl: rawAudioUrl, provider, language, diarize, tagAudioEvents, wordTimestamps, targetLanguage })
    const shared = await sharedTranscript(key, produce, (t) => t.outputData)
    if (shared.reused) console.log(`[worker] transcribe ${ctx.jobId}: the pack's transcription, already made by another of its tools`)
    transcribed = shared.reused ? { outputData: shared.output } : shared.produced
  } else {
    transcribed = await produce()
  }
  const { outputData, actualCost, billedDurationSec, billedKieCredits } = transcribed
  // The `json` output handle is a `Transcript`. Both local paths set it; the
  // cloud relay returns whatever the connected install produced — defensively
  // rebuild it from the shared shape so a version-skewed cloud can't leave the
  // json handle empty on a keyless install.
  if (outputData.json === undefined) {
    outputData.json = buildTranscriptFromOutput({
      language: outputData.language as string | undefined,
      segments: outputData.segments as Array<{ start: number; end: number; text: string }> | undefined,
      words: outputData.words as Array<Caption & { speaker?: string }> | undefined,
    })
  }
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: outputData,
    // What the provider billed for the run, recorded only: on Nemotron KIE's
    // own `creditsConsumed` (else its rate × the length it decoded), the
    // charge being the settle below, on KIE's length; on the two Replicate
    // whisper engines the prediction's GPU seconds at the engine's rate, the
    // commit below committing the reservation (not metered). Scribe and a
    // cloud-relayed run report none, and write none.
    ...(actualCost !== undefined ? { provider_cost: actualCost } : {}),
  })
  if (!ok) return
  if (provider === "nemotron-3-5-transcribe") {
    // Held at the measured minutes, charged for the minutes KIE decoded — up
    // or down, in one commit (lib/nemotron-transcribe-settle.ts).
    await settleNemotronTranscribe({
      usageLogId: ctx.usageLogId,
      jobId: ctx.jobId,
      heldId: bucketKey,
      measuredSec: durationSec,
      kieSec: billedDurationSec,
      kieCredits: billedKieCredits,
    })
  } else {
    await commitJobCredits(ctx.usageLogId, ctx.jobId, actualCost)
  }
  console.log(`[worker] Job ${ctx.jobId} completed: transcribed ${(outputData.text as string).length} chars (language: ${String(outputData.language ?? "auto")})`)
}

const handleExtractYoutubeAudio: HandlerFn = async function handleExtractYoutubeAudio(job, ctx) {
  const { youtubeUrl } = job.data as { jobId: string; youtubeUrl: string }
  console.log(`[worker] extract-youtube-audio ${ctx.jobId}`)
  const { url: audioUrl, durationSeconds } = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 80 },
    // The job's result: stored at its own slot (`audios/<jobId>.mp3`), the person's like any generation's.
    () => extractYouTubeAudioWithMeta(youtubeUrl, importRightsOf(job, ctx), { deliverFor: { jobId: ctx.jobId, userId: ctx.jobUserId } }),
  )
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  // `durationSeconds` rides beside the url so the caller can record the length
  // ON the node that holds this audio — bound to its media by construction.
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: durationSeconds !== undefined ? { audioUrl, durationSeconds } : { audioUrl },
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: ${audioUrl}`)
}

const handleAudioIsolation: HandlerFn = async function handleAudioIsolation(job, ctx) {
  const { audioUrl, audioIsolationUnits } = job.data as { jobId: string; audioUrl: string; audioIsolationUnits?: number }
  console.log(`[worker] audio-isolation ${ctx.jobId}`)
  // ElevenLabs' own API (decided 2026-11-18): download, read the length again,
  // send the audio only (a video's sound taken out first), store what comes back.
  const { isolated, sentSec } = await runAudioIsolation({
    audioUrl,
    ...(typeof audioIsolationUnits === "number" ? { heldUnits: audioIsolationUnits } : {}),
    withProgress: (call) => withProgressRamp(job, ctx.jobId, { start: 10, cap: 85 }, call),
  })
  await setJobProgress(job, ctx.jobId, 90)
  // POST-PROVIDER: ElevenLabs already delivered the isolated audio (we were
  // billed) — an R2 upload failure here is post-delivery, so skip the refund.
  const r2Url = await runPostProcessing(() => uploadBufferToR2(isolated.buffer, mediaObjectKey(ctx.jobId, "audio", isolated.extension), isolated.contentType, ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "audio-isolation",
    // ElevenLabs reports no bill: the cost recorded is the length sent at its list rate.
    // Not metered: the commit is the hold.
    result: { url: r2Url, cost: elevenlabsIsolationCostUsd(sentSec), providerUsed: "elevenlabs-direct" },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
}

/**
 * Dialogue through the connected cloud, returned as bytes so the caller's
 * storage path is untouched (same contract as `generateSpeechViaCloud`, which
 * is TTS-shaped — single text — and so not reusable for a script of lines).
 * The old cloud route strips `seed`/`applyTextNormalization` until the new
 * route deploys there — harmless degradation, the dialogue still renders.
 */
async function generateDialogueViaCloud(body: Record<string, unknown>): Promise<CloudAudioResult> {
  const { createCloudJob, waitForCloudJob, NodaroCloudError } = await import("../../providers/nodaro/client.js")
  const { relayResultFields } = await import("../../providers/nodaro/relay-cost.js")
  const jobId = await createCloudJob("/v1/text-to-dialogue", body)
  const cloudJob = await waitForCloudJob(jobId, undefined, { queueAware: true })
  const output = (cloudJob.output_data ?? {}) as { audioUrl?: unknown; transcript?: unknown }
  const url = typeof output.audioUrl === "string" ? output.audioUrl : undefined
  if (!url) {
    throw new NodaroCloudError(`nodaro.ai: dialogue job ${jobId} completed but returned no audioUrl`)
  }
  const res = await safeFetch(url)
  if (!res.ok) {
    throw new Error(`nodaro.ai: could not download the generated audio (${res.status})`)
  }
  // The cloud's timings ride along when it sent them (a cloud older than this
  // code sends none — "no timings", never an error).
  const relayed = output.transcript && typeof output.transcript === "object" ? normalizeTranscript(output.transcript) : undefined
  // A wordless transcript is no timings (a caption node would reject it instead of transcribing).
  const transcript = relayed?.words.length ? relayed : undefined
  return {
    audio: Buffer.from(await res.arrayBuffer()),
    ...(transcript ? { transcript } : {}),
    ...relayResultFields(cloudJob),
  }
}

/** A dialogue line as the route and the workflow engine enqueue it. */
interface DialogueJobLine {
  text: string
  voice: string
  /** Gemini 3.8: this line's free-text style (`dialogueLineStyleFor`); never sent to a model that does not take it. */
  styleDirection?: string
}

/** A speaker's direction as enqueued (Gemini 3.1 / 2.5), keyed by the voice its lines name. */
interface DialogueJobSpeaker {
  voice: string
  /** A one-off clone of this speaker (3.8 Flash): the two recordings' https links. */
  replica?: TtsReplica
  styleDirection?: string
  pace?: string
  accent?: string
  audioProfile?: string
}

const handleTextToDialogue: HandlerFn = async function handleTextToDialogue(job, ctx) {
  // Seed Audio 1.5: one prompt for the whole scene, not a script (workers/handlers/seed-audio.ts).
  const seedJob = job.data as { provider?: string; prompt?: string; referenceAudioUrls?: string[]; referenceImageUrl?: string; outputFormat?: SeedAudioOutputFormat; bucketKey?: string }
  if (seedJob.provider === SEED_AUDIO_DIALOGUE_ID) {
    assertUnnamedVoicesAllowed(SEED_AUDIO_VOICE_LOCK_MESSAGE)
    if (!seedJob.prompt) throw new Error("Seed Audio 1.5 needs a prompt.")
    return runSeedAudioDialogueJob(job, ctx, {
      prompt: seedJob.prompt,
      ...(seedJob.referenceAudioUrls?.length ? { referenceAudioUrls: seedJob.referenceAudioUrls } : {}),
      ...(seedJob.referenceImageUrl ? { referenceImageUrl: seedJob.referenceImageUrl } : {}),
      ...(seedJob.outputFormat ? { outputFormat: seedJob.outputFormat } : {}),
      ...(seedJob.bucketKey ? { bucketKey: seedJob.bucketKey } : {}),
    })
  }
  const { dialogue, provider, stability, similarityBoost, languageCode, seed, applyTextNormalization, speakers, fillerWords, outputFormat } = job.data as {
    jobId: string
    dialogue: DialogueJobLine[]
    /** The file asked for, on a model that delivers it (`dialogueOutputFormatFor`); absent ⇒ the default MP3. */
    outputFormat?: TtsOutputFormat
    /** Our dialogue model id; the funnel runs an unknown or missing one as v3 dialogue. */
    provider?: string
    /** Gemini 3.1 / 2.5: each speaker's style, pace, accent and audio profile. */
    speakers?: DialogueJobSpeaker[]
    /** Gemini 3.8, two speakers: filler words between them. */
    fillerWords?: boolean
    stability?: number
    similarityBoost?: number
    languageCode?: string
    seed?: number
    applyTextNormalization?: "auto" | "on" | "off"
  }
  // B4c: the voice lock's backstop, FIRST — every line's voice, as the job's
  // user (see text-to-speech above). No lock: nothing is read.
  // The lock's backstop for a model that speaks only its own named voices (Gemini): refused whole under any
  // lock, as one speaker is (decided 2026-11-13) — first, so no voice of its is looked up. No lock: returns.
  const model = dialogueProviderOf(provider)
  assertNamedVoiceModelAllowed(model)
  // A one-off clone on a speaker a line uses, on a model that does not clone, is refused, never dropped; a
  // speaker no line uses is not sent, so it is not judged (as the workflow run judges it).
  const spokenVoices = new Set(dialogue.map((l) => l.voice))
  const spokenClones = (speakers ?? []).filter((sp) => sp?.replica != null && spokenVoices.has(sp.voice))
  for (const sp of spokenClones) {
    const problem = ttsReplicaProblem(model, sp.replica)
    if (problem) throw new DeterministicJobError(problem)
  }
  await assertOneOffCloneAllowed("text-to-dialogue", { dialogue, speakers }, ctx.jobUserId)
  // The consent backstop for each of them (as the route and the workflow run require it).
  if (spokenClones.some((sp) => (sp.replica as { consent?: unknown }).consent !== true)) throw new DeterministicJobError(ONE_OFF_CLONE_UNCONSENTED_MESSAGE)
  await assertVoicesAllowed(dialogue.map((line) => line.voice), { userId: ctx.jobUserId })
  // A Gemini model (on KIE) is decided here, BEFORE the ElevenLabs key is looked at: with a KIE key it runs
  // as a KIE task; without one, the connected cloud (below) or the missing-KIE-key error — never an
  // ElevenLabs dialogue in its place.
  const gemini = isGeminiTtsModel(model)
  if (gemini && config.KIE_API_KEY) {
    await runGeminiDialogue(job, ctx, { provider: model, dialogue, speakers, fillerWords, outputFormat: dialogueOutputFormatFor(model, outputFormat) })
    return
  }
  console.log(`[worker] text-to-dialogue ${ctx.jobId} (${dialogue.length} lines, ${gemini ? "cloud relay" : "direct API"})`)

  // Same three ways out as handleTextToSpeech, same order, same reasons —
  // the order IS the contract (see the TTS ladder comment above):
  //   1. local key -> direct ElevenLabs; 2. no key + connected -> the cloud;
  //   3. neither -> the SHARED missing-key error, and no further.
  // Synchronous call → no onTaskCreated lane, no reconcile kind stamped:
  // the worker pre-task sentinel / 30-min sweep is the crash backstop,
  // byte-identical to text-to-speech. Deliberately NOT `elevenlabs-sync` —
  // its 5-minute stale threshold would race a legitimate near-300s dialogue
  // + R2 upload into a false fail+refund.
  let audioBuffer: Buffer
  // The model's per-line timings (the node's `json` handle); absent on a model
  // whose sheet has none, or when the vendor's alignment was unreadable.
  let transcript: Transcript | undefined
  // Set only on the cloud branch — the relay provenance the finalize literal
  // below carries onto the row.
  let cloudAudio: CloudAudioResult | undefined
  // The cloud relay spreads these into its body too, so the model reaches a
  // cloud that knows it; an older cloud strips the key and renders v3 dialogue.
  // A Gemini model's own fields ride the relay too (the cloud validates and sends them as this install would).
  const dialogueOptions = {
    provider, stability, similarityBoost, languageCode, seed, applyTextNormalization,
    ...(gemini
      ? {
          ...(speakers ? { speakers } : {}),
          ...(fillerWords !== undefined ? { fillerWords } : {}),
          ...(dialogueOutputFormatFor(model, outputFormat) ? { outputFormat: dialogueOutputFormatFor(model, outputFormat) } : {}),
        }
      : {}),
  }
  if (!gemini && config.ELEVENLABS_API_KEY) {
    const rendered = await withProgressRamp(
      job,
      ctx.jobId,
      { start: 5, cap: 45 },
      () => directElevenLabsDialogue(dialogue, dialogueOptions),
    )
    audioBuffer = rendered.audio
    transcript = rendered.transcript
  } else if (await isNodaroConnected().catch(() => false)) {
    cloudAudio = await withProgressRamp(
      job,
      ctx.jobId,
      { start: 5, cap: 45 },
      () => generateDialogueViaCloud({ dialogue, ...dialogueOptions }),
    )
    audioBuffer = cloudAudio.audio
    transcript = cloudAudio.transcript
  } else {
    // Throws MissingProviderKeyError — the one phrasing every provider uses — naming the key THIS model needs.
    if (gemini) requireProviderKey(config.KIE_API_KEY, "KIE_API_KEY")
    else requireProviderKey(config.ELEVENLABS_API_KEY, "ELEVENLABS_API_KEY")
    throw new Error("unreachable: requireProviderKey throws on an empty key")
  }
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: the provider already delivered the audio (we were billed) —
  // an R2 upload failure here is post-delivery, so skip the refund.
  // Stored and served as the file that came back: the bytes decide (a Gemini dialogue relayed for its WAV is a
  // WAV; an ElevenLabs dialogue, and a relay that predates the field, an MP3).
  const file = speechFileFor(audioBuffer)
  const r2Url = await runPostProcessing(() => uploadBufferToR2(audioBuffer, mediaObjectKey(ctx.jobId, "audio", file.ext), file.mime, ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  // The characters across the lines and what they cost the platform (same rule
  // and same charge-neutrality as text-to-speech above).
  // A Gemini model reaches this tail only through the cloud relay: billed for its lines as sent (the one rule).
  const billedCharacters = gemini
    ? geminiDialogueSentLines(model, dialogue).reduce((sum, t) => sum + t.length, 0)
    : dialogue.reduce((sum, l) => sum + l.text.length, 0)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "generate-dialogue",
    result: {
      url: r2Url,
      cost: cloudAudio ? null : elevenlabsSpeechCostUsd("elevenlabs-dialogue", billedCharacters),
      providerUsed: gemini ? "nodaro-cloud" : "elevenlabs-direct",
      // Same rebuilt-literal carry as text-to-speech above, same reason.
      ...(cloudAudio?.relayJobId && { relayJobId: cloudAudio.relayJobId, relayCredits: cloudAudio.relayCredits ?? null }),
    },
    // Per-line timings (the node's `json` handle, captions without a paid
    // transcription). Absent on a model without timings — then no `transcript`
    // key at all (billedCharacters stays).
    // `audioMimeType` on a Gemini dialogue (the relay's): the file this job stored, as one speaker's records it.
    extraOutputData: { billedCharacters, ...(gemini ? { audioMimeType: file.mime } : {}), ...(transcript ? { transcript } : {}) },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (provider: elevenlabs-direct)`)
}

/**
 * A Gemini dialogue run (KIE): one or two named voices (each the one asked for
 * when the model speaks it — the route and the workflow engine have already
 * refused any other; `dialogueVoicesForModel` is the backstop), each line's
 * text by the one rule (`geminiDialogueSentLines`: tags in the model's syntax,
 * the script cut once at the total cap), the direction where the model takes
 * it (a style per line on 3.8, a speaker's style, pace, accent and profile on
 * 3.1 / 2.5), filler words on request where taken. A line left with nothing
 * to say is not sent. Delivered as a dialogue in the file asked for (the WAV
 * as rendered, or MP3 encoded from it; the default MP3), the task
 * recorded on the job so the reconcile can deliver it the same way.
 */
async function runGeminiDialogue(
  job: Job,
  ctx: JobContext,
  req: {
    provider: string
    dialogue: readonly DialogueJobLine[]
    speakers: readonly DialogueJobSpeaker[] | undefined
    fillerWords: boolean | undefined
    /** A format the model delivers, or undefined (the default MP3). */
    outputFormat: TtsOutputFormat | undefined
  },
): Promise<void> {
  console.log(`[worker] text-to-dialogue ${ctx.jobId} (${req.dialogue.length} lines, provider: ${req.provider}, KIE)`)
  const sent = geminiDialogueSentLines(req.provider, req.dialogue)
  const voices = dialogueVoicesForModel(req.provider, req.dialogue.map((l) => l.voice), req.speakers)
  const spoken = req.dialogue.flatMap((line, i) => (sent[i]!.trim() ? [{ line, voice: voices[i]!, text: sent[i]! }] : []))
  if (spoken.length === 0) throw new DeterministicJobError("Text to Dialogue has nothing left to say once its tags are taken out — add some words to a line")
  // The speakers, in the order they first speak; each one's direction is read under the voice its lines named.
  const cast: Array<{ voice: string; named: string }> = []
  for (const s of spoken) if (!cast.some((c) => c.voice === s.voice)) cast.push({ voice: s.voice, named: s.line.voice })
  const max = dialogueMaxSpeakers(req.provider)
  if (cast.length > max) throw new DeterministicJobError(`A dialogue on ${req.provider} can use at most ${max} voices; this one uses ${cast.length}`)
  // A cloned speaker's recordings, judged and staged in the job's scratch: KIE fetches those copies.
  const staged = new Map<string, { sourceAudioUrl: string; consentAudioUrl: string }>()
  for (const c of cast) {
    const replica = dialogueReplicaOf(req.provider, req.speakers, c.voice)
    if (replica) staged.set(c.voice, await stageReplica(replica))
  }
  const input = geminiSpeechInput(
    req.provider,
    cast.map((c) => ({
      voice: c.voice,
      direction: dialogueSpeakerDirectionFor(req.provider, { ...req.speakers?.find((sp) => sp?.voice === c.named) }),
      ...(staged.has(c.voice) ? { replica: staged.get(c.voice)! } : {}),
    })),
    spoken.map((s) => {
      const style = dialogueLineStyleFor(req.provider, s.line.styleDirection)
      return { speaker: cast.findIndex((c) => c.voice === s.voice), text: s.text, ...(style ? { style } : {}) }
    }),
    { fillerWords: req.fillerWords === true },
  )
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, () =>
    runGeminiSpeech(req.provider, input, { onTaskCreated: makeOnTaskCreated(ctx.jobId, "kie-standard") }).catch((err: unknown) => {
      throw staged.size > 0 ? replicaFailure(err) : err
    }),
  )
  await setJobProgress(job, ctx.jobId, 50)
  const { ok, url } = await deliverGeminiSpeech({
    jobId: ctx.jobId,
    jobType: "generate-dialogue",
    userId: ctx.jobUserId,
    provider: req.provider,
    wavUrl: result.url,
    outputFormat: req.outputFormat,
    billedCharacters: sent.reduce((n, t) => n + t.length, 0),
    ...(result.kieCredits !== undefined && { kieCredits: result.kieCredits }),
    ...(result.providerMs !== undefined && { providerMs: result.providerMs }),
  })
  await setJobProgress(job, ctx.jobId, 100)
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${url} (provider: kie)`)
}

/**
 * The worker's backstop for a deployment that withholds voice cloning (decided 2026-11-13): a one-off clone
 * follows the Voice Clone node's availability, as the route's guard and the workflow run ask it. Asked as the
 * job's user; inert when no clone is asked or the node is offered.
 */
async function assertOneOffCloneAllowed(hostType: "text-to-speech" | "text-to-dialogue", data: Record<string, unknown>, userId: string | undefined): Promise<void> {
  const denied = await deniedCapabilityForUser(hostType, data, userId)
  if (denied && denied !== hostType) throw new DeterministicJobError(ONE_OFF_CLONE_UNAVAILABLE_MESSAGE)
}

/** What a run asking a one-off clone is told where the deployment withholds voice cloning. */
const ONE_OFF_CLONE_UNAVAILABLE_MESSAGE = "Voice cloning is not available on this deployment, so this run can't use a cloned voice. Choose one of the model's voices instead."

/**
 * A one-off clone KIE refused (recordings it did not hear as one voice, a consent recording it did not accept,
 * AI-made audio), worded by the platform from its failure text with the reason named (`replicaRefusalMessage`)
 * and never retried (the same recordings fail again); any other error as it is.
 */
function replicaFailure(err: unknown): unknown {
  // Only a failure about the recordings is theirs; a transient provider failure (busy, timed out, an internal
  // error) is left as it came, retried and refunded as any other.
  return err instanceof KieError && err.isUpstreamFailure && REPLICA_REFUSAL.test(err.internalDetails)
    ? new DeterministicJobError(replicaRefusalMessage(err.internalDetails))
    : err
}

/** A provider failure that is about a clone's recordings: the consent or reference audio, the sample, AI-made audio. */
const REPLICA_REFUSAL = /consent|replica|replication|voice sample|source audio|reference audio|recording|ai[- ]generated|synthetic/i

/** What a job asking a clone without its consent is told (the backstop: the route and the workflow run refuse first). */
const ONE_OFF_CLONE_UNCONSENTED_MESSAGE = "A cloned voice runs only with the consent of the person running it; this run did not carry it."

const handleVoiceChanger: HandlerFn = async function handleVoiceChanger(job, ctx) {
  const { audioUrl, videoUrl, voiceId, model, stability, similarityBoost, style, removeBackgroundNoise, useSpeakerBoost, seed, voiceChangerUnits } = job.data as {
    jobId: string; audioUrl?: string; videoUrl?: string; voiceId: string; model?: string
    stability?: number; similarityBoost?: number; style?: number; removeBackgroundNoise?: boolean
    useSpeakerBoost?: boolean; seed?: number; voiceChangerUnits?: unknown
  }
  // The units of the per-10-second row the run holds (the route's or the
  // workflow run's reading of the audio, decided 2026-11-22). A job queued
  // before the price followed the length, or the film pipeline's revoice,
  // holds none: its audio is held to the 5-minute cap alone.
  const heldUnits = typeof voiceChangerUnits === "number" ? voiceChangerUnits : undefined
  // B4c: the voice lock's backstop, FIRST — the voice the clip is converted
  // INTO, as the job's user, before the media is probed or downloaded (see
  // text-to-speech above). No lock: nothing is read.
  await assertVoicesAllowed([voiceId], { userId: ctx.jobUserId })
  // modelId omitted → provider falls back to eleven_multilingual_sts_v2
  // (ElevenLabs-recommended default, also required for non-English audio).
  const opts = { modelId: model, stability, similarityBoost, style, removeBackgroundNoise, useSpeakerBoost, seed }

  // THE MEDIA DECIDES THE MODE, NEVER THE INPUT SLOT (incident 2026-08-30: an
  // audio-only M4A uploaded as .mp4 sat in the video slot, ran the paid pass,
  // then died at the remux). Video takes precedence when both inputs are wired
  // (matches the route + frontend) — the video-slot media stays the source even
  // when it turns out to be audio-only; it is then DEMOTED to audio mode. A
  // video file in the AUDIO slot takes the demux path too (the speech-to-speech
  // provider must never see a video container) and delivers audio, as asked.
  // The probe fails OPEN (slot's word) — see providers/video/media-source.ts.
  const sourceUrl = videoUrl || audioUrl
  if (!sourceUrl) throw new Error("voice-changer requires audioUrl or videoUrl")
  const source = await classifyMediaSource(sourceUrl, videoUrl ? "video" : "audio")
  const videoMode = isVideoMode(source)

  // --- Demux path: extract audio → speech-to-speech → (video mode) remux onto
  // the original video. Output exposes BOTH a video and the revoiced audio
  // track in video mode; the revoiced audio alone when demoted. ---
  if (source.slot === "video" || source.hasVideo) {
    console.log(
      `[worker] voice-changer ${ctx.jobId} (${videoMode ? "video" : "audio"} mode` +
      `${source.slot === "video" && !videoMode ? " — the video input carries no video stream, delivering audio" : ""})`,
    )

    // 1. Download once + extract audio (throws NoAudioTrackError → friendly
    //    failure when the source clip is silent).
    const { audioPath, workDir } = await extractAudioTrack(sourceUrl)
    let newAudioR2Url: string
    // The length of the sound sent, which the run's provider cost is recorded from.
    let sentSec = 0
    try {
      // Never send audio the price did not see: the extracted track's length,
      // by the reader that priced the run, within the units it holds and the
      // 5-minute cap — else the job fails here and its hold is refunded.
      sentSec = await checkExtractedVoiceChangerAudio(audioPath, heldUnits)
      const sourceAudio = await fs.readFile(audioPath)
      await setJobProgress(job, ctx.jobId, 20)
      const revoiced = await withProgressRamp(
        job,
        ctx.jobId,
        { start: 20, cap: 60 },
        () => directVoiceChanger(sourceAudio, voiceId, opts),
      )
      // Upload the revoiced audio — needed as a URL for the remux step AND
      // surfaced on the node's audio output handle.
      // POST-PROVIDER: `revoiced` is the speech-to-speech provider's delivered
      // output (we were billed) — an R2 upload failure is post-delivery, skip refund.
      newAudioR2Url = await runPostProcessing(() => uploadBufferToR2(revoiced, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId))
    } finally {
      await cleanupWorkDir(workDir)
    }
    await setJobProgress(job, ctx.jobId, 70)

    if (!videoMode) {
      // DEMOTED: nothing to remux onto. Deliver the revoiced audio exactly the
      // way audio mode does; `sourceHasVideo` keeps the decision legible.
      await setJobProgress(job, ctx.jobId, 100)
      const { ok } = await finalizeJobWithMedia({
        jobId: ctx.jobId,
        jobType: "voice-clone",
        // What the run cost is recorded (not metered: the commit is the hold).
        result: { url: newAudioR2Url, cost: voiceChangerRunCost(sentSec, heldUnits), providerUsed: "elevenlabs-direct" },
        mediaUrl: newAudioR2Url,
        extraOutputData: { sourceHasVideo: source.hasVideo },
      })
      if (!ok) return
      console.log(`[worker] Job ${ctx.jobId} completed (audio): ${newAudioR2Url}`)
      return
    }

    // 2. Remux the new audio onto the original video. Reuses merge-video-audio
    //    (VP8/VP9 re-encode + length handling). keepOriginalAudio:false replaces
    //    the source dialogue entirely.
    const mergedPath = await mergeVideoAudio({
      videoUrl: sourceUrl,
      audioTracks: [{ url: newAudioR2Url, startTime: 0, volume: 100, sourceType: "audio" }],
      keepOriginalAudio: false,
    })
    // POST-PROVIDER: `mergedPath` is the revoiced (provider) audio remuxed onto
    // the video — an R2 upload failure is post-delivery, so skip the refund.
    const videoR2Url = await runPostProcessing(() => uploadFileToR2(mergedPath, ctx.jobId, "video", ctx.jobUserId))
    await cleanupWorkDir(dirname(mergedPath))
    const thumbUrl = await generateAndUploadThumbnail(videoR2Url, ctx.jobId, ctx.jobUserId)
    await setJobProgress(job, ctx.jobId, 100)

    if (!await shouldSaveJobResult(ctx.jobId)) return
    const providerCost = voiceChangerRunCost(sentSec, heldUnits)
    const ok = await markJobCompleted(ctx.jobId, {
      output_data: { videoUrl: videoR2Url, audioUrl: newAudioR2Url, thumbnailUrl: thumbUrl },
      // What the run cost, recorded beside its charge (the commit is the hold).
      ...(providerCost !== null ? { provider_cost: providerCost } : {}),
    })
    if (!ok) return
    await commitJobCredits(ctx.usageLogId, ctx.jobId)
    await createAssetFromJob(ctx.jobId, ctx.jobUserId)
    console.log(`[worker] Job ${ctx.jobId} completed (video): ${videoR2Url}`)
    return
  }

  // --- Audio mode: speech-to-speech → audio. ---
  if (!audioUrl) throw new Error("voice-changer requires audioUrl or videoUrl")
  console.log(`[worker] voice-changer ${ctx.jobId}`)
  // The audio is fetched ONCE (SSRF-safe), its length read from that copy and
  // held to the units the run holds and the 5-minute cap, and those exact bytes
  // are sent — the link is never fetched again.
  const { bytes: sourceAudio, sentSec } = await fetchVoiceChangerAudio(audioUrl, heldUnits)
  const audioBuffer = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => directVoiceChanger(sourceAudio, voiceId, opts),
  )
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: the speech-to-speech provider already delivered `audioBuffer`
  // (we were billed) — an R2 upload failure is post-delivery, so skip the refund.
  const r2Url = await runPostProcessing(() => uploadBufferToR2(audioBuffer, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "voice-clone",
    // What the run cost is recorded (not metered: the commit is the hold).
    result: { url: r2Url, cost: voiceChangerRunCost(sentSec, heldUnits), providerUsed: "elevenlabs-direct" },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
}

/**
 * What a Voice Changer run cost the platform (`jobs.provider_cost`): the length
 * sent at the vendor's rate, recorded only for a run priced by its audio's
 * length (one that holds units). A run charged the flat row (the film
 * pipeline's revoice, a job queued before the price followed the length)
 * records none: its charge does not follow the length, and the cost check
 * would read every long one as a loss.
 */
function voiceChangerRunCost(sentSec: number, heldUnits: number | undefined): number | null {
  return heldUnits !== undefined && sentSec > 0 ? elevenlabsVoiceChangerCostUsd(sentSec) : null
}

// Poll budget the dubbing worker will spend inline before PARKING the job for
// the reconcile lane (elevenlabs-async, 15-min stale threshold) to deliver.
// Parking is a NORMAL handoff for long sources, never a failure: the BullMQ
// job completes without finalize, provider_call_started_at is already
// stamped, and the cron (or a stall-retry inline reconcile) finishes the
// download + delivery. Never fail+refund a dub ElevenLabs is still rendering
// and will still bill.
const DUBBING_WORKER_POLL_BUDGET_MS = 20 * 60 * 1000


const handleDubbing: HandlerFn = async function handleDubbing(job, ctx) {
  const d = job.data as {
    jobId: string
    audioUrl?: string
    videoUrl?: string
    sourceUrl?: string
    targetLanguage: string
    sourceLanguage?: string
    numSpeakers?: number
    disableVoiceCloning?: boolean
    dropBackgroundAudio?: boolean
    startTime?: number
    endTime?: number
    highestResolution?: boolean
    useProfanityFilter?: boolean
    targetAccent?: string
    watermark?: boolean
    probedDurationSec?: number
    /** Held at the 30-minute ceiling (length unknown before start) — settled at delivery. */
    reservedCeiling?: boolean
    /** A language added to a project dub: the project's stored id (server-set, from the route). */
    projectTaskId?: string
    /** A language that project holds and no job delivers: delivered instead of a new one. */
    adoptLanguageId?: string
    /** `seed-audio-1-5-dubbing`: Seed Audio 1.5 (workers/handlers/seed-audio.ts); omitted: ElevenLabs. */
    provider?: string
    outputFormat?: SeedAudioOutputFormat
  }
  // B4c: the voice lock's backstop, FIRST. A dub names no voice the platform
  // could judge (it speaks in clones of the source's speakers, or in voices the
  // service picks), so under a lock it is refused here, before the media is
  // probed, an import confirmation is spent or the service is asked (the route
  // and the workflow engine refuse it before the job exists). No lock: a pass.
  assertUnnamedVoicesAllowed(DUBBING_VOICE_LOCK_MESSAGE)
  // Seed Audio 1.5: the dubbed speech laid over the video, charged at the measured video's row.
  if (d.provider === SEED_AUDIO_DUBBING_ID) {
    if (!d.videoUrl) throw new Error("Seed Audio 1.5 dubbing needs a video.")
    return runSeedAudioDubbingJob(job, ctx, {
      videoUrl: d.videoUrl,
      targetLanguage: d.targetLanguage,
      ...(d.outputFormat ? { outputFormat: d.outputFormat } : {}),
    })
  }
  // THE MEDIA DECIDES THE MODE, NEVER THE INPUT SLOT (#1069 rule, mirrors
  // voice-changer): a video wired into the video slot dubs as VIDEO; an
  // audio-only file in the video slot is demoted to audio; a video file in
  // the AUDIO slot is a request for audio. sourceUrl mode is decided by
  // ElevenLabs' own probe (media_metadata) after start — we never fetch it.
  const uploadedUrl = d.videoUrl || d.audioUrl
  const slot = d.videoUrl ? "video" : "audio"
  // What the run was held for: the span measured before the hold, or the 30-minute ceiling.
  const held: DubbingHeldSpan = { probedDurationSec: d.probedDurationSec, startTime: d.startTime, endTime: d.endTime }
  let videoMode = false
  let sourceMime: string | undefined
  let sourceExt: string | undefined
  let sourceBytes: Buffer | undefined
  if (uploadedUrl && !d.projectTaskId) {
    // A new dub's file is fetched ONCE, its sound held to the minutes the run
    // was paid for, and uploaded as those exact bytes (lib/dubbing-source-bytes.ts):
    // a file that plays past the hold is refused here, before the service is asked.
    const prepared = await prepareDubbingUpload(uploadedUrl, slot, held)
    videoMode = prepared.videoMode
    sourceMime = prepared.mime
    sourceExt = prepared.ext
    sourceBytes = prepared.bytes
  } else if (uploadedUrl) {
    // A language added to a project dub uploads nothing: the mode is read for delivery only.
    const source = await classifyMediaSource(uploadedUrl, slot)
    videoMode = isVideoMode(source)
    // Real mime/extension for the upload — the old audio.mp3-for-everything
    // upload is why video-in used to yield audio-out.
    sourceMime = source.hasVideo ? "video/mp4" : "audio/mpeg"
    sourceExt = source.hasVideo ? "mp4" : "mp3"
  }
  console.log(`[worker] dubbing ${ctx.jobId} (target: ${d.targetLanguage}, mode: ${uploadedUrl ? (videoMode ? "video" : "audio") : "source-url"})`)

  // A link handed to the dubbing service is fetched by the service. A link two
  // URL parsers would read differently is never handed on (the same answer on
  // every attempt). Any other link but a file of ours is an import of that
  // link (lib/dubbing-source.ts): it passes the gate here, read again and its
  // confirmation spent right before the service is asked (the route, or the
  // run, read it before the job). A dub into Hebrew takes an uploaded file only
  // (startDubbing refuses a link): refused first, so no confirmation is spent
  // on a dub that cannot start.
  if (!uploadedUrl && d.sourceUrl) {
    if (hasUrlParserHazard(d.sourceUrl)) throw new DeterministicJobError(UNUSABLE_LINK_MESSAGE)
    if (dubsAsProject(d.targetLanguage)) throw new DeterministicJobError(PROJECT_DUBBING_NEEDS_UPLOAD)
    if (dubbingSourceIsImport(d.sourceUrl)) {
      const rights = importRightsOf(job, ctx)
      await requireImportAllowed(d.sourceUrl, rights)
      await spendImportConfirmation(d.sourceUrl, rights)
    }
  }

  const dubbingOnTaskCreated = makeOnTaskCreated(ctx.jobId, "elevenlabs-async")
  const startNewDub = () => startDubbing(
    sourceBytes ? { bytes: sourceBytes, mime: sourceMime, ext: sourceExt } : { sourceUrl: d.sourceUrl },
    d.targetLanguage,
    {
      sourceLang: d.sourceLanguage,
      numSpeakers: d.numSpeakers,
      disableVoiceCloning: d.disableVoiceCloning,
      dropBackgroundAudio: d.dropBackgroundAudio,
      startTime: d.startTime,
      endTime: d.endTime,
      highestResolution: d.highestResolution,
      useProfanityFilter: d.useProfanityFilter,
      targetAccent: d.targetAccent,
      watermark: d.watermark,
    },
    { onTaskCreated: dubbingOnTaskCreated },
  )
  // A language added to a project dub joins that project: nothing is uploaded again.
  const { dubbingId, expectedDurationSec } = d.projectTaskId
    ? await startDubbingProjectLanguage(d.projectTaskId, d.targetLanguage, d.adoptLanguageId, { onTaskCreated: dubbingOnTaskCreated })
    : await startNewDub()
  await setJobProgress(job, ctx.jobId, 20)

  // Post-hoc duration + mode check for spans the worker did not measure itself
  // (sourceUrl, probe failures): ElevenLabs probed the media — fail fast BEFORE
  // polling long, not after. Their metadata also settles the mode for
  // sourceUrl dubs.
  if (!d.probedDurationSec || !uploadedUrl) {
    const status = await pollDubbingStatus(dubbingId)
    const meta = status.media_metadata
    if (!uploadedUrl && meta?.content_type) {
      videoMode = meta.content_type.startsWith("video/")
    }
    if (typeof meta?.duration === "number" && meta.duration > 0) assertServiceSpanWithinHold(meta.duration, held)
  }

  // Inline poll budget: expected render time x3 (floor 10 min), capped by the
  // worker budget — a projected wait past the budget parks immediately.
  const pollCapMs = Math.max(600_000, (expectedDurationSec || 0) * 3 * 1000)
  if (pollCapMs > DUBBING_WORKER_POLL_BUDGET_MS) {
    console.log(`[worker] dubbing ${ctx.jobId}: expected ~${expectedDurationSec}s render — parking for the reconcile lane`)
    return
  }
  const finalStatus = await waitForDubbing(
    dubbingId,
    (status) => {
      if (status === "dubbing") void setJobProgress(job, ctx.jobId, 50)
    },
    pollCapMs,
    10_000,
    { throwOnTimeout: false },
  )
  if (finalStatus.status !== "dubbed") {
    // Still rendering at budget's end — park; reconcile delivers (or refunds a
    // genuine upstream failure). Never a fail+refund while ElevenLabs bills.
    console.log(`[worker] dubbing ${ctx.jobId}: still "${finalStatus.status}" after the inline budget — parking for the reconcile lane`)
    return
  }
  // sourceUrl dubs: RE-derive the mode from the FINAL status — the early
  // post-start poll can race ElevenLabs' own fetch of the link (media_metadata
  // not yet populated), and a stale audio-mode there would deliver a dubbed
  // VIDEO as a mis-typed .mp3 — the exact wart this upgrade removes. The
  // reconcile lane already re-derives at delivery time; the worker must too.
  if (!uploadedUrl && finalStatus.media_metadata?.content_type) {
    videoMode = finalStatus.media_metadata.content_type.startsWith("video/")
  }
  // A measured link the service read longer than its hold is never delivered
  // (the early poll can race the service's own fetch of the link).
  const finalSourceSec = finalStatus.media_metadata?.duration
  if (!uploadedUrl && typeof d.probedDurationSec === "number" && typeof finalSourceSec === "number" && finalSourceSec > 0) {
    assertServiceSpanWithinHold(finalSourceSec, held)
  }
  await setJobProgress(job, ctx.jobId, 70)

  const mediaBuffer = await downloadDubbedMedia(dubbingId, d.targetLanguage, videoMode, uploadedUrl)
  await setJobProgress(job, ctx.jobId, 85)
  const { ok, url } = await deliverDubbedMedia({
    jobId: ctx.jobId,
    userId: ctx.jobUserId,
    buffer: mediaBuffer,
    videoMode,
    shouldWatermark: videoMode ? ctx.shouldWatermark : false,
    usageLogId: ctx.usageLogId,
    // Settles a run held at the 30-minute ceiling to the span dubbed.
    mediaDurationSec: finalStatus.media_metadata?.duration,
    request: d,
  })
  if (!ok) return
  await setJobProgress(job, ctx.jobId, 100)
  console.log(`[worker] Job ${ctx.jobId} completed (${videoMode ? "video" : "audio"}): ${url}`)
}

const handleVoiceRemix: HandlerFn = async function handleVoiceRemix(job, ctx) {
  const { text, voiceDescription } = job.data as { jobId: string; text: string; voiceDescription: string }
  console.log(`[worker] voice-remix ${ctx.jobId}`)
  const audioBuffer = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => remixVoice(text, voiceDescription),
  )
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: ElevenLabs already delivered the remixed audio (we were
  // billed) — an R2 upload failure here is post-delivery, so skip the refund.
  const r2Url = await runPostProcessing(() => uploadBufferToR2(audioBuffer, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "voice-clone",
    result: { url: r2Url, cost: null, providerUsed: "elevenlabs-direct" },
    mediaUrl: r2Url,
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url}`)
}

const handleVoiceDesign: HandlerFn = async function handleVoiceDesign(job, ctx) {
  const { text, voiceDescription, model, loudness, guidanceScale, seed, quality, shouldEnhance } = job.data as {
    jobId: string; text: string; voiceDescription: string
    model?: string; loudness?: number; guidanceScale?: number
    seed?: number; quality?: number; shouldEnhance?: boolean
  }
  console.log(`[worker] voice-design ${ctx.jobId}`)
  await markProviderCallStart(ctx.jobId, "elevenlabs-sync")
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => designVoice(text, voiceDescription, { model, loudness, guidanceScale, seed, quality, shouldEnhance }),
  )
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: ElevenLabs already delivered the designed voice audio (we
  // were billed) — an R2 upload failure here is post-delivery, so skip the refund.
  const r2Url = await runPostProcessing(() => uploadBufferToR2(result.audioBuffer, mediaObjectKey(ctx.jobId, "audio", "mp3"), "audio/mpeg", ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  const { ok } = await finalizeJobWithMedia({
    jobId: ctx.jobId,
    jobType: "voice-clone",
    result: { url: r2Url, cost: null, providerUsed: "elevenlabs-direct" },
    mediaUrl: r2Url,
    extraOutputData: { generatedVoiceId: result.generatedVoiceId },
  })
  if (!ok) return
  console.log(`[worker] Job ${ctx.jobId} completed: ${r2Url} (voiceId: ${result.generatedVoiceId})`)
}

const handleForcedAlignment: HandlerFn = async function handleForcedAlignment(job, ctx) {
  const { audioUrl, transcript } = job.data as { jobId: string; audioUrl: string; transcript: string }
  console.log(`[worker] forced-alignment ${ctx.jobId}`)
  // Key first: a keyless install must fail on the missing key BEFORE the probe,
  // the download and (for a video) the demux — the provider would refuse the
  // same way afterwards, after all that work. Same accessor the provider uses.
  getElevenLabsHeaders()
  // A video in the audio slot (a combined talking-head clip) is a request for
  // its speech: demux first. The media decides, never the slot (media-source.ts).
  const source = await classifyMediaSource(audioUrl, "audio")
  let result: Awaited<ReturnType<typeof forcedAlignment>>
  if (source.hasVideo) {
    // A silent clip fails the same way on every attempt: an alignment-worded
    // DeterministicJobError (failed + refunded now, no BullMQ retries) — the
    // extractor's own NoAudioTrackError message speaks of revoicing.
    let extracted: Awaited<ReturnType<typeof extractAudioTrack>>
    try {
      extracted = await extractAudioTrack(audioUrl)
    } catch (err) {
      if (err instanceof NoAudioTrackError) {
        throw new DeterministicJobError(
          "This video has no audio track to align. Use a clip with speech, or pass the audio directly.",
          { cause: err },
        )
      }
      throw err
    }
    const { audioPath, workDir } = extracted
    try {
      const audio = await fs.readFile(audioPath)
      // Stamped only once the download + demux are done: the stamp moves the
      // row off the heartbeat-refreshed pre-task sentinel onto the sync kind's
      // short stale threshold, which must time the provider call alone.
      await markProviderCallStart(ctx.jobId, "elevenlabs-sync")
      result = await forcedAlignmentFromBuffer(audio, transcript)
    } finally {
      await cleanupWorkDir(workDir)
    }
  } else {
    await markProviderCallStart(ctx.jobId, "elevenlabs-sync")
    result = await forcedAlignment(audioUrl, transcript)
  }
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { alignment: result.alignment, text: transcript },
    provider: "elevenlabs-direct",
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: aligned ${result.alignment.length} words`)
}

const handleAudioSeparation: HandlerFn = async function handleAudioSeparation(job, ctx) {
  const { audioUrl, mode, quality, provider, prompt, outputFormat, bucketKey, durationSec } = job.data as {
    jobId: string
    audioUrl: string
    mode?: "vocal_instrumental" | "stems"
    quality?: "auto" | "fast" | "best"
    provider?: string
    prompt?: string
    outputFormat?: SeedAudioOutputFormat
    bucketKey?: string
    durationSec?: number
  }
  if (provider === SEED_AUDIO_SEPARATION_ID) {
    await runSeedAudioSeparationJob(job, ctx, { audioUrl, prompt, outputFormat, bucketKey, durationSec })
    return
  }
  const sepMode = mode ?? "vocal_instrumental"
  const sepQuality = quality ?? "auto"
  console.log(`[worker] audio-separation ${ctx.jobId} (mode: ${sepMode}, quality: ${sepQuality})`)
  // A video link splits its sound: taken out here, before the split, at no
  // extra charge. An audio link is sent exactly as it came.
  const sourceUrl = await toSeparableAudio(audioUrl, ctx.jobId)
  const demucs = new ReplicateAudioSeparationProvider()
  // No onTaskCreated: a crash fails+refunds rather than being single-URL
  // reconcile-recovered (which would flatten the stems). See design §C(c).
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 80 },
    () => demucs.separateAudio(sourceUrl, { mode: sepMode, quality: sepQuality }),
  )

  // Upload each returned stem to R2. POST-PROVIDER: Demucs already delivered
  // the separation (billed) — an R2 upload failure here skips the refund.
  const stemFields = [
    ["vocals", "vocalUrl"],
    ["instrumental", "instrumentalUrl"],
    ["drums", "drumsUrl"],
    ["bass", "bassUrl"],
    ["other", "otherUrl"],
    ["guitar", "guitarUrl"],
    ["piano", "pianoUrl"],
  ] as const
  const present = stemFields.filter(([stem]) => result[stem])
  const uploaded = await runPostProcessing(() =>
    Promise.all(
      present.map(async ([stem, field]) => {
        const r2Url = await uploadToR2(result[stem] as string, `${ctx.jobId}-${stem}`, "audio", ctx.jobUserId)
        return { field, r2Url }
      }),
    ),
  )

  const outputData: Record<string, unknown> = {}
  for (const { field, r2Url } of uploaded) {
    outputData[field] = r2Url
  }
  // Primary audioUrl for single-handle downstream routing + gallery.
  outputData.audioUrl = outputData.vocalUrl ?? outputData.instrumentalUrl

  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: outputData,
    // What Replicate billed for the run, recorded only: the separation is
    // fixed-priced, so the commit below takes the reserved tier whatever it is.
    ...(result.cost != null ? { provider_cost: result.cost } : {}),
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: ${uploaded.length} stem(s) uploaded`)
}

export const audioAIHandlers: Record<string, HandlerFn> = {
  "text-to-speech": handleTextToSpeech,
  "generate-music": handleGenerateMusic,
  "text-to-audio": handleTextToAudio,
  "transcribe": handleTranscribe,
  "extract-youtube-audio": handleExtractYoutubeAudio,
  "audio-isolation": handleAudioIsolation,
  "audio-separation": handleAudioSeparation,
  "text-to-dialogue": handleTextToDialogue,
  "voice-changer": handleVoiceChanger,
  "dubbing": handleDubbing,
  "voice-remix": handleVoiceRemix,
  "voice-design": handleVoiceDesign,
  "forced-alignment": handleForcedAlignment,
}
