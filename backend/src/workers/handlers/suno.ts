import { DEFAULT_SUNO_MODEL, SUNO_MASHUP_LYRICS_MAX, SUNO_TITLE_MAX } from "@nodaro/shared/models"
import { storedVideoFields, storeVideoResult } from "../../lib/video-result-store.js"
import { variantJobId } from "@nodaro/shared/workflow"
import { midiVocalRefusal } from "../../lib/suno-midi.js"
import { sunoMaxCostUsd, sunoRequestCostUsd } from "../../providers/kie/suno-max.js"
import { sunoMashupCreditId, sunoMaxCreditId } from "@nodaro/shared/credits"
import type { Job } from "bullmq"
import { uploadToR2 } from "../../lib/storage.js"
import { runPostProcessing } from "../../lib/post-processing-error.js"
import {
  sunoGenerate, sunoCover, sunoExtend, sunoLyrics, sunoMusicVideo,
  sunoReplaceSection, sunoConvertWav, sunoUploadExtend,
  sunoCreditType, storedSunoTrack,
  type SunoModel, type SunoAddTrackModel, type SunoTaskResult,
  type SunoLyricsResult, type SunoMusicVideoResult, type SunoConvertWavResult,
} from "../../providers/kie/suno-client.js"
import {
  commitJobCredits,
  shouldSaveJobResult,
  markJobCompleted,
  generateAndUploadThumbnail,
  isSocialUrl,
  downloadAudioToR2,
  importRightsOf,
  setJobProgress,
  withProgressRamp,
  type HandlerFn,
  type JobContext,
} from "../shared.js"
import { applyPromptPolicies } from "../../lib/prompt-policy.js"
import { requireImportAllowed, spendImportConfirmation } from "../../lib/import-gate.js"
import { assertLinkImportAllowed } from "../../lib/link-imports.js"
import { makeOnTaskCreated } from "../../lib/reconcile/persistence.js"
import { providerKindForSuno, providerKindForSunoMarket } from "../../lib/reconcile/provider-kind.js"
import { cloudTaskId, maybeSunoCloudOutput, shouldRunSunoOnCloud, type SunoProviderUsed } from "./suno-cloud.js"
import { handleSunoSeparate } from "./suno-separate.js"
import {
  SUNO_MASHUP_PROVIDER_COST_USD, SunoCoverByIdRefusedError, sunoMidi, sunoAddInstrumental, sunoAddVocals, sunoConvertWavStem, sunoCoverById, sunoMashup,
} from "../../providers/kie/suno-market.js"
import { sunoMashupTextProblem, type SunoMashupRun } from "../../providers/kie/suno-mashup.js"
import { mashupSourcesFromRecords } from "../../lib/suno-mashup-sources.js"
import { mashupLinesPerTurnOf, mashupStyleAndTitle, mashupVocalsOf, mashupWords, relayedVocals, type MashupRequestTexts, type MashupWords } from "../../lib/suno-mashup-plan.js"
import { fitMashupLyrics } from "../../lib/suno-mashup-lyrics.js"
import { replaceSectionTexts } from "../../lib/suno-replace-section-texts.js"
import { sunoAddTrackTextProblem, type SunoAddTrackDirection, type SunoAddTrackRun } from "../../providers/kie/suno-add-track.js"
import { resolveSunoAddTrackSource, sunoAddTrackLinkProblem, type SunoAddTrackJobType } from "../../lib/suno-add-track-source.js"
import { sunoCoverByIdInput } from "../../providers/kie/suno-cover-by-id.js"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"

/**
 * Upload every Suno track to R2 in parallel under variant-suffixed keys and
 * assemble the persistence-shape output_data. Suno almost always returns two
 * tracks per generation; this surfaces both as variants in the version pill
 * instead of silently throwing the second away.
 *
 * Returns null when no tracks survived the upload filter — caller throws with
 * the operation label.
 */

/**
 * Suno through the connected cloud, shaped back into a SunoTaskResult.
 *
 * The cloud finishes the job on ITS storage and answers with the same
 * `output_data` this instance would have produced (`sunoTracks[]` with
 * `audioUrl`s). Handing those tracks to the normal finalizer re-downloads them
 * into this instance's R2 under its own keys, so a cloud-run Suno job is
 * indistinguishable downstream from a local one.
 *
 * Only used when the install has no KIE key of its own — a keyed install never
 * reaches this and behaves exactly as before.
 */
async function runSunoOnCloud(
  jobType: string,
  payload: Record<string, unknown>,
  onProgress?: (p: number) => Promise<void>,
): Promise<SunoTaskResult> {
  const { runJobOnCloud } = await import("../../providers/nodaro/run-on-cloud.js")
  const output = await runJobOnCloud(jobType, payload, onProgress)
  const tracks = Array.isArray(output.sunoTracks)
    ? (output.sunoTracks as Array<Record<string, unknown>>)
    : typeof output.audioUrl === "string"
      // Single-track operations (convert-wav, separate stems) report only the
      // primary URL; synthesize the one-element list the finalizer expects.
      ? [{ audioUrl: output.audioUrl, id: output.sunoTrackId, title: output.sunoTitle }]
      : []
  return {
    taskId: typeof output.sunoTaskId === "string" ? output.sunoTaskId : "cloud",
    // title / duration / imageUrl are OPTIONAL on SunoTrack. Defaulting them to
    // "" and 0 would turn "unknown" into "empty" and "zero seconds" — a real
    // track would render as 0:00. Absent stays absent.
    tracks: tracks.map((t) => ({
      id: typeof t.id === "string" ? t.id : "",
      audioUrl: typeof t.audioUrl === "string" ? t.audioUrl : "",
      ...(typeof t.title === "string" ? { title: t.title } : {}),
      ...(typeof t.duration === "number" ? { duration: t.duration } : {}),
      ...(typeof t.imageUrl === "string" ? { imageUrl: t.imageUrl } : {}),
      ...(typeof t.lyrics === "string" ? { lyrics: t.lyrics } : {}),
      ...(typeof t.tags === "string" ? { tags: t.tags } : {}),
    })),
  }
}

async function uploadAllSunoTracks(
  result: SunoTaskResult,
  jobId: string,
  jobUserId: string | undefined,
): Promise<Record<string, unknown> | null> {
  const validTracks = result.tracks.filter((t) => t.audioUrl)
  if (validTracks.length === 0) return null
  // POST-PROVIDER: Suno already delivered these tracks (we were billed) — an R2
  // upload failure here is post-delivery, so skip the refund.
  const r2Urls = await runPostProcessing(() =>
    Promise.all(
      validTracks.map((t, i) =>
        uploadToR2(t.audioUrl, variantJobId(jobId, i), "audio", jobUserId),
      ),
    ),
  )
  const primary = validTracks[0]!
  return {
    audioUrl: r2Urls[0]!,
    ...(r2Urls.length > 1 ? { audioUrls: r2Urls } : {}),
    sunoTrackId: primary.id,
    sunoTitle: primary.title,
    sunoDuration: primary.duration,
    sunoImageUrl: primary.imageUrl,
    sunoTaskId: result.taskId,
    sunoTracks: validTracks.map((t, i) => storedSunoTrack(t, r2Urls[i]!)),
    trackCount: validTracks.length,
  }
}

/**
 * Shared tail for every multi-track Suno handler: progress 50→100, persist,
 * commit credits, log. Replaces 8 copies of the same 7-line block.
 */
async function finalizeSunoJob(
  job: Job,
  ctx: JobContext,
  result: SunoTaskResult,
  emptyTracksLabel: string,
  provider: SunoProviderUsed,
  /** What the provider charged for the run, when known (a run on this install's own key). */
  providerCostUsd?: number,
  /** Facts about the run saved beside its tracks (which lane a cover ran on, that the takes are speech). */
  runFacts?: Readonly<Record<string, unknown>>,
): Promise<void> {
  await setJobProgress(job, ctx.jobId, 50)
  const tracksOutput = await uploadAllSunoTracks(result, ctx.jobId, ctx.jobUserId)
  if (!tracksOutput) throw new Error(emptyTracksLabel)
  const outputData = runFacts ? { ...tracksOutput, ...runFacts } : tracksOutput
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const cost = providerCostUsd ?? sunoRequestCostUsd(job.name, job.data?.maxMode, job.data?.model, job.data?.midiUrl)
  if (!await markJobCompleted(ctx.jobId, {
    output_data: outputData,
    provider,
    ...(provider === "kie" && cost !== undefined ? { provider_cost: cost } : {}),
  })) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: ${outputData.audioUrl as string} (${outputData.trackCount as number} tracks)`)
}


/**
 * One line per Suno handler: run it on the cloud when this install has no KIE
 * key, and report whether it did.
 *
 * A helper rather than eight copies of the same branch — every operation here
 * shares the same finalizer, so the only thing that varies is the job type and
 * the empty-result label. A local KIE key always wins; keyed installs never
 * reach this. `relay` is the decision a handler already made for this job (so
 * it is asked once); absent, it is asked here.
 */
async function maybeRunSunoOnCloud(
  job: Job,
  ctx: JobContext,
  jobType: string,
  emptyTracksLabel: string,
  relay?: boolean,
  /** The route body to replay, when it differs from `job.data` (resolved fields). */
  payload?: Record<string, unknown>,
): Promise<boolean> {
  if (!(relay ?? (await shouldRunSunoOnCloud()))) return false
  const result = await runSunoOnCloud(jobType, payload ?? (job.data as Record<string, unknown>), (p) =>
    setJobProgress(job, ctx.jobId, Math.min(45, Math.round(p * 0.45))),
  )
  await finalizeSunoJob(job, ctx, result, emptyTracksLabel, "nodaro")
  return true
}

/**
 * A Suno run that delivers tracks, end to end, for a handler outside this file
 * (a node unit's worker — Suno Speech): run `call` under the progress ramp,
 * then the shared tail (every track stored, the first as the node's audio,
 * `runFacts` saved beside them, credits committed).
 *
 * Never relayed to a connected cloud: the relay knows only the job types it
 * lists (providers/nodaro/run-on-cloud.ts), so an install with no KIE key of
 * its own hears the plain missing-key message from `call` instead of "cannot
 * run on the connection".
 */
export async function runSunoTracksJob(
  job: Job,
  ctx: JobContext,
  emptyTracksLabel: string,
  call: () => Promise<SunoTaskResult>,
  /** The provider's charge for a run on this install's own key (`jobs.provider_cost`). */
  providerCostUsd?: number,
  runFacts?: Readonly<Record<string, unknown>>,
): Promise<void> {
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, call)
  await finalizeSunoJob(job, ctx, result, emptyTracksLabel, "kie", providerCostUsd, runFacts)
}

/**
 * Whether this job relays to the connected cloud (no key of its own), asked
 * once. When it does and the source is a social link, the cloud fetches that
 * link on this account's behalf, so the import is read again and its
 * confirmation spent here, right before the relay, as the local download
 * would. The job id is the request, so a spend the local download repeats
 * later is the same one. The answer is the relay decision the handler passes
 * on, so a connection that changes between two asks never relays a link this
 * did not read.
 */
async function admitRelayedSource(job: Job, ctx: JobContext, uploadUrl: string): Promise<boolean> {
  const relay = await shouldRunSunoOnCloud()
  if (relay && isSocialUrl(uploadUrl)) {
    const rights = importRightsOf(job, ctx)
    await requireImportAllowed(uploadUrl, rights)
    await spendImportConfirmation(uploadUrl, rights)
  }
  return relay
}

const handleSunoGenerate: HandlerFn = async function handleSunoGenerate(job, ctx) {
  const { midiUrl } = job.data as { midiUrl?: string }
  const maxMode = (job.data as { maxMode?: boolean }).maxMode === true
  const { prompt, model, lyrics, style, title, negativeStyle, vocalGender, styleWeight, weirdnessConstraint, audioWeight, customMode, instrumental, duration, personaId, personaModel } = job.data as {
    jobId: string; prompt: string; model?: SunoModel; lyrics?: string; style?: string; title?: string
    negativeStyle?: string; vocalGender?: string; styleWeight?: number; weirdnessConstraint?: number; audioWeight?: number
    customMode?: boolean; instrumental?: boolean; duration?: number
    personaId?: string; personaModel?: "voice_persona" | "style_persona"
  }
  console.log(`[worker] suno-generate ${ctx.jobId} (model: ${model ?? DEFAULT_SUNO_MODEL}, customMode: ${customMode}, instrumental: ${instrumental}${duration != null ? `, duration: ${duration}s` : ""}${personaId ? `, persona: ${personaModel ?? "voice_persona"}` : ""})`)
  // A policy may have changed while the job was queued, including before a relay.
  if (midiUrl) {
    const refusal = midiVocalRefusal({ midiUrl, instrumental, prompt, negativeStyle })
    if (refusal) throw new DeterministicJobError(refusal)
  }
  if (await maybeRunSunoOnCloud(job, ctx, "suno-generate", "Suno returned no tracks")) return

  // B4b: audio PromptPolicy — modesty clause on prompt/negativeStyle and any
  // forced vocalGender, applied at the single convergence both the direct
  // /v1/suno route and the orchestrator reach. No policy registered = identity.
  const _ap = applyPromptPolicies({ prompt, negativePrompt: negativeStyle ?? "", kind: "audio", vocalGender })
  const _prompt = _ap.prompt
  const _negativeStyle = _ap.negativePrompt || undefined
  const _vocalGender = _ap.vocalGender
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, midiUrl ? providerKindForSunoMarket() : providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => midiUrl
      ? sunoMidi({ midiUrl, model, prompt: _prompt, style, lyrics, negativeStyle: _negativeStyle, instrumental, customMode, maxMode },
          { onTaskCreated, modelKey: sunoCreditType(model, "suno-generate") })
      : sunoGenerate({ ...(maxMode ? { maxMode: true } : {}), prompt: _prompt, model, lyrics, style, title, negativeStyle: _negativeStyle, vocalGender: _vocalGender, styleWeight, weirdnessConstraint, audioWeight, customMode, instrumental, duration, personaId, personaModel }, { onTaskCreated, modelKey: sunoCreditType(model, "suno-generate", maxMode) }),
  )
  await finalizeSunoJob(job, ctx, result, "Suno returned no tracks", "kie")
}

const handleSunoCover: HandlerFn = async function handleSunoCover(job, ctx) {
  const maxMode = (job.data as { maxMode?: boolean }).maxMode === true
  const { prompt, uploadUrl, taskId, audioId, model, lyrics, style, title, negativeStyle, vocalGender, customMode, instrumental, personaId, personaModel } = job.data as {
    jobId: string; prompt: string; uploadUrl?: string; taskId?: string; audioId?: string; model?: SunoModel; lyrics?: string; style?: string; title?: string
    negativeStyle?: string; vocalGender?: string; customMode?: boolean; instrumental?: boolean
    personaId?: string; personaModel?: "voice_persona" | "style_persona"
  }
  console.log(`[worker] suno-cover ${ctx.jobId} (model: ${model ?? DEFAULT_SUNO_MODEL}, customMode: ${customMode}, instrumental: ${instrumental}${personaId ? `, persona: ${personaModel ?? "voice_persona"}` : ""}${taskId && audioId ? ", by id" : ""})`)
  const byIds = taskId && audioId ? { taskId, audioId } : undefined
  if (!uploadUrl && !byIds) throw new DeterministicJobError("Suno Cover needs the audio to cover, or a Suno track's ids.")
  let relay: boolean | undefined
  if (uploadUrl) {
    // The deployment's switch, for a run (which reaches the worker without the route): a post or a direct file alike.
    assertLinkImportAllowed(uploadUrl)
    // BEFORE the social-URL download below: the cloud's own handler performs the
    // same download, and the local copy's URL is on a private host it could not
    // fetch anyway — downloading here first would cost bandwidth for a file we
    // then never send.
    relay = await admitRelayedSource(job, ctx, uploadUrl)
  }
  if (await maybeRunSunoOnCloud(job, ctx, "suno-cover", "Suno cover returned no tracks", relay)) return

  // B4b: audio PromptPolicy — same convergence hook as suno-generate.
  const _ap = applyPromptPolicies({ prompt, negativePrompt: negativeStyle ?? "", kind: "audio", vocalGender })
  const _prompt = _ap.prompt
  const _negativeStyle = _ap.negativePrompt || undefined
  const _vocalGender = _ap.vocalGender

  // The caller's own Suno song, by its ids (decided 2026-11-17): the route or
  // the workflow run kept the ids only for a song the run may cover by id —
  // today only a request of ids alone, so `uploadUrl` is absent here until the
  // gate in lib/suno-id-source.ts is lifted; the file branches below are for
  // that day. No file is fetched. It goes by id only when the by-id body says everything
  // the file lane would (the policed prompt included); and when Suno refuses
  // to create it — a track it no longer keeps — the run covers the file
  // instead, in this same job and on the same hold. With no file to fall back
  // on, either case fails the job, which is refunded.
  if (byIds) {
    const byIdParams = { ...(maxMode ? { maxMode: true } : {}), ...byIds, prompt: _prompt, model, lyrics, style, title, negativeStyle: _negativeStyle, vocalGender: _vocalGender, customMode, instrumental, personaId, personaModel }
    if (sunoCoverByIdInput(byIdParams)) {
      try {
        const result = await withProgressRamp(
          job,
          ctx.jobId,
          { start: 5, cap: 45 },
          () => sunoCoverById(byIdParams, { onTaskCreated: makeOnTaskCreated(ctx.jobId, providerKindForSunoMarket()), modelKey: sunoCreditType(model, "suno-cover", maxMode) }),
        )
        console.log(`[worker] suno-cover ${ctx.jobId} ran by id`)
        await finalizeSunoJob(job, ctx, result, "Suno cover returned no tracks", "kie", undefined, { coverLane: "id" })
        return
      } catch (err) {
        if (!(err instanceof SunoCoverByIdRefusedError) || !uploadUrl) throw err instanceof SunoCoverByIdRefusedError ? err.refusal : err
        console.warn(`[worker] suno-cover ${ctx.jobId}: Suno refused the cover by id (${err.message}); covering the file instead`)
      }
    } else if (!uploadUrl) {
      throw new DeterministicJobError("This cover cannot go by the song's ids alone: a prompt beside a style, or a prompt longer than a style may be, needs the song's audio. Connect the audio itself.")
    } else {
      console.log(`[worker] suno-cover ${ctx.jobId}: its prompt does not fit a cover by id; covering the file`)
    }
  }
  if (!uploadUrl) throw new DeterministicJobError("Suno Cover needs the audio to cover, or a Suno track's ids.")

  // If upload_url is a social media URL, download audio to R2 first
  let resolvedUploadUrl = uploadUrl
  if (isSocialUrl(uploadUrl)) {
    console.log(`[worker] Social URL detected for cover, downloading audio first...`)
    resolvedUploadUrl = await downloadAudioToR2(uploadUrl, importRightsOf(job, ctx), { scratchJobId: ctx.jobId })
  }
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => sunoCover({ ...(maxMode ? { maxMode: true } : {}), prompt: _prompt, uploadUrl: resolvedUploadUrl, model, lyrics, style, title, negativeStyle: _negativeStyle, vocalGender: _vocalGender, customMode, instrumental, personaId, personaModel }, { onTaskCreated, modelKey: sunoCreditType(model, "suno-cover", maxMode) }),
  )
  // A cover that was handed ids says which lane ran; a plain file cover's output is as it always was.
  await finalizeSunoJob(job, ctx, result, "Suno cover returned no tracks", "kie", undefined, byIds ? { coverLane: "file" } : undefined)
}

const handleSunoExtend: HandlerFn = async function handleSunoExtend(job, ctx) {
  const maxMode = (job.data as { maxMode?: boolean }).maxMode === true
  const { audioId, defaultParamFlag, prompt, model, style, title, continueAt, negativeStyle, vocalGender, styleWeight, weirdnessConstraint, audioWeight, personaId, personaModel } = job.data as {
    jobId: string; audioId: string; defaultParamFlag?: boolean; prompt?: string; model?: SunoModel; style?: string; title?: string
    continueAt?: number; negativeStyle?: string; vocalGender?: string; styleWeight?: number; weirdnessConstraint?: number; audioWeight?: number
    personaId?: string; personaModel?: "voice_persona" | "style_persona"
  }
  console.log(`[worker] suno-extend ${ctx.jobId} (model: ${model ?? DEFAULT_SUNO_MODEL}, audioId: ${audioId}${personaId ? `, persona: ${personaModel ?? "voice_persona"}` : ""})`)
  if (await maybeRunSunoOnCloud(job, ctx, "suno-extend", "Suno extend returned no tracks")) return

  // B4b: audio PromptPolicy — extend's prompt is optional; feed "" into the
  // transform but write the result back only when the original was defined, so
  // an absent prompt stays undefined (byte-identical when no policy registered).
  const _ap = applyPromptPolicies({ prompt: prompt ?? "", negativePrompt: negativeStyle ?? "", kind: "audio", vocalGender })
  const _prompt = prompt === undefined ? undefined : _ap.prompt
  const _negativeStyle = _ap.negativePrompt || undefined
  const _vocalGender = _ap.vocalGender
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => sunoExtend({ ...(maxMode ? { maxMode: true } : {}), audioId, defaultParamFlag, prompt: _prompt, model, style, title, continueAt, negativeStyle: _negativeStyle, vocalGender: _vocalGender, styleWeight, weirdnessConstraint, audioWeight, personaId, personaModel }, { onTaskCreated, modelKey: sunoCreditType(model, "suno-extend", maxMode) }),
  )
  await finalizeSunoJob(job, ctx, result, "Suno extend returned no tracks", "kie")
}

/** Shared tail for suno-lyrics: local KIE result and cloud replay land here identically. */
async function finalizeSunoLyrics(job: Job, ctx: JobContext, result: SunoLyricsResult, provider: SunoProviderUsed): Promise<void> {
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { lyrics: result.lyrics, sunoTaskId: result.taskId },
    provider,
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: ${result.lyrics.length} lyrics generated`)
}

const handleSunoLyrics: HandlerFn = async function handleSunoLyrics(job, ctx) {
  const { prompt } = job.data as { jobId: string; prompt: string; usageLogId?: string }
  console.log(`[worker] suno-lyrics ${ctx.jobId}`)
  const cloud = await maybeSunoCloudOutput(job, ctx, "suno-lyrics")
  if (cloud) {
    // Lyrics are pure text — the cloud's output_data already IS the local
    // shape, nothing to re-host. Validate rather than trust: an empty payload
    // from a version-skewed cloud must fail loudly, not complete empty.
    const lyrics = Array.isArray(cloud.lyrics)
      ? (cloud.lyrics as Array<Record<string, unknown>>)
          .filter((l) => typeof l?.text === "string")
          .map((l) => ({ text: l.text as string, title: typeof l.title === "string" ? l.title : "" }))
      : []
    if (lyrics.length === 0) throw new Error("nodaro.ai returned no lyrics")
    return finalizeSunoLyrics(job, ctx, { taskId: cloudTaskId(cloud), lyrics }, "nodaro")
  }
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 10, cap: 80 },
    () => sunoLyrics({ prompt }, { onTaskCreated, modelKey: "suno-lyrics" }),
  )
  await finalizeSunoLyrics(job, ctx, result, "kie")
}

/** Shared tail for suno-music-video: upload to this instance's R2, thumbnail, persist. */
async function finalizeSunoMusicVideo(job: Job, ctx: JobContext, result: SunoMusicVideoResult, provider: SunoProviderUsed): Promise<void> {
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: Suno delivered the music video (billed) → the funnel's
  // failures skip the refund. Never watermarked, as before; a file the
  // browser-safe step would change is kept as the original beside its preview.
  const stored = await storeVideoResult({ url: result.videoUrl }, { jobId: ctx.jobId, userId: ctx.jobUserId, watermark: false })
  const r2Url = stored.videoUrl
  await setJobProgress(job, ctx.jobId, 100)
  const thumbUrl = await generateAndUploadThumbnail(r2Url, ctx.jobId, ctx.jobUserId)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { ...storedVideoFields(stored), thumbnailUrl: thumbUrl, sunoTaskId: result.taskId },
    provider,
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: music video generated`)
}

const handleSunoMusicVideo: HandlerFn = async function handleSunoMusicVideo(job, ctx) {
  const { taskId: sunoTaskId, audioId } = job.data as { jobId: string; taskId: string; audioId: string; usageLogId?: string }
  console.log(`[worker] suno-music-video ${ctx.jobId}`)
  const cloud = await maybeSunoCloudOutput(job, ctx, "suno-music-video")
  if (cloud) {
    if (typeof cloud.videoUrl !== "string" || !cloud.videoUrl) throw new Error("nodaro.ai returned no music video")
    return finalizeSunoMusicVideo(job, ctx, { taskId: cloudTaskId(cloud), videoUrl: cloud.videoUrl }, "nodaro")
  }
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => sunoMusicVideo({ taskId: sunoTaskId, audioId }, { onTaskCreated, modelKey: "suno-music-video" }),
  )
  await finalizeSunoMusicVideo(job, ctx, result, "kie")
}

/** What a Song Mashup job carries: the route's fields (an older job's `customMode` / `negativeStyle` are not sent). */
interface SunoMashupJobData extends MashupRequestTexts {
  readonly maxMode?: boolean
  jobId: string
  uploadUrlList: [string, string]
  model?: SunoModel
  vocalGender?: string
}

const SUNO_MASHUP_EMPTY = "Suno mashup returned no tracks"

/**
 * Where a mashup job keeps the words it read (in its BullMQ data), so a retry
 * after them (the mashup request failing) does not pay to transcribe the
 * songs again.
 */
const MASHUP_WORDS_READ_KEY = "__mashupWordsRead"

function keptMashupWords(data: unknown): MashupWords | undefined {
  const kept = (data as Record<string, unknown>)[MASHUP_WORDS_READ_KEY]
  if (typeof kept !== "object" || kept === null) return undefined
  const words = kept as MashupWords
  if (typeof words.costUsd !== "number" || (words.lyrics !== undefined && typeof words.lyrics !== "string")) return undefined
  return words
}

const isSongList = (v: unknown): v is [string, string] =>
  Array.isArray(v) && v.length === 2 && v.every((u) => typeof u === "string" && u.trim() !== "")

/**
 * Song Mashup on KIE's market lane (decided 2026-12-05). The provider sings
 * only the lyrics it is sent, so the Vocals choice decides them
 * (`lib/suno-mashup-plan.ts`): the two songs' own (the default), none, or
 * the person's. A keyless install relays the run with what its records know
 * (the cloud holds none of its rows): the style, the title and, when both
 * songs are known, their lyrics.
 */
const handleSunoMashup: HandlerFn = async function handleSunoMashup(job, ctx) {
  const data = job.data as SunoMashupJobData
  // Two songs or nothing: the route and the workflow run both ask for two, so
  // a job without them is refused before any song is read or paid for.
  if (!isSongList(data.uploadUrlList)) throw new DeterministicJobError("Suno Mashup needs two songs: one for Audio 1 and one for Audio 2.")
  const vocals = mashupVocalsOf(data)
  const linesPerTurn = mashupLinesPerTurnOf(data)
  console.log(`[worker] suno-mashup ${ctx.jobId} (model: ${data.model ?? DEFAULT_SUNO_MODEL}, vocals: ${vocals}, lines per turn: ${linesPerTurn})`)
  const sources = await mashupSourcesFromRecords(data.uploadUrlList, ctx.jobUserId)
  const texts = mashupStyleAndTitle(data, sources)
  const relayed = {
    ...(data.maxMode ? { maxMode: true } : {}),
    uploadUrlList: data.uploadUrlList,
    ...(data.model ? { model: data.model } : {}),
    ...texts,
    ...(data.vocalGender ? { vocalGender: data.vocalGender } : {}),
    linesPerTurn,
    ...relayedVocals(data, sources),
  }
  if (await maybeRunSunoOnCloud(job, ctx, "suno-mashup", SUNO_MASHUP_EMPTY, undefined, relayed)) return

  const kept = keptMashupWords(job.data)
  const words = kept ?? (await mashupWords(data, data.uploadUrlList, sources))
  if (!kept) await job.updateData({ ...(job.data as Record<string, unknown>), [MASHUP_WORDS_READ_KEY]: words })
  const run = policedMashupRun(data, texts, words.lyrics, vocals !== "lyrics")
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSunoMarket())
  await runSunoTracksJob(
    job,
    ctx,
    SUNO_MASHUP_EMPTY,
    // Egressed under the row the run was held under: its Vocals choice's.
    () => sunoMashup(run, { onTaskCreated, modelKey: sunoMashupCreditId(vocals, data.maxMode) }),
    (sunoMaxCostUsd("suno-mashup", data.maxMode) ?? SUNO_MASHUP_PROVIDER_COST_USD) + words.costUsd,
    { mashupVocals: vocals, ...(words.from ? { mashupLyricsFrom: words.from } : {}) },
  )
}

/**
 * The run as the provider receives it. The lyrics pass the audio
 * PromptPolicy (as on every Suno run that sings words). The person's own
 * lyrics are sent as they are: over the limit after it, the run is refused
 * (refunded), never cut. Lyrics the run put together from the songs
 * (`assembled`) are its own choice of sections, so when the policy's text
 * takes them over the limit they are cut by that much, at a section, and
 * policed again. With no lyrics nothing is sung, so no voice is asked for.
 */
function policedMashupRun(
  data: SunoMashupJobData,
  texts: { readonly style: string; readonly title: string },
  lyrics: string | undefined,
  assembled: boolean,
): SunoMashupRun {
  const base: SunoMashupRun = { ...(data.maxMode ? { maxMode: true } : {}), uploadUrlList: data.uploadUrlList, model: data.model, ...texts }
  if (!lyrics) return base
  const police = (text: string) => applyPromptPolicies({ prompt: text, negativePrompt: "", kind: "audio", vocalGender: data.vocalGender })
  const first = police(lyrics)
  const over = (first.prompt ?? "").trim().length - SUNO_MASHUP_LYRICS_MAX
  const shorter = assembled && over > 0 ? fitMashupLyrics(lyrics, lyrics.length - over) : undefined
  const policed = shorter ? police(shorter) : first
  const run: SunoMashupRun = { ...base, lyrics: policed.prompt || undefined, vocalGender: policed.vocalGender }
  const problem = sunoMashupTextProblem(run)
  if (problem) throw new DeterministicJobError(problem)
  return run
}

const handleSunoReplaceSection: HandlerFn = async function handleSunoReplaceSection(job, ctx) {
  const maxMode = (job.data as { maxMode?: boolean }).maxMode === true
  const { model, taskId: sunoTaskId, audioId, infillStartS, infillEndS, prompt, tags, title, fullLyrics, negativeTags } = job.data as {
    model?: string; jobId: string; taskId: string; audioId: string; infillStartS: number; infillEndS: number; prompt: string; tags: string; title?: string
    fullLyrics?: string; negativeTags?: string
  }
  console.log(`[worker] suno-replace-section ${ctx.jobId} (audioId: ${audioId}, ${infillStartS}s-${infillEndS}s)`)
  if (await maybeRunSunoOnCloud(job, ctx, "suno-replace-section", "Suno replace-section returned no tracks")) return

  // The provider refuses a blank title or full lyrics: a request that left
  // one out takes the song's own (`lib/suno-replace-section-texts.ts`).
  const texts = await replaceSectionTexts({ taskId: sunoTaskId, audioId, prompt, title, fullLyrics })
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => sunoReplaceSection({ ...(model ? { model } : {}), ...(maxMode ? { maxMode: true } : {}), taskId: sunoTaskId, audioId, infillStartS, infillEndS, prompt, tags, ...texts, negativeTags }, { onTaskCreated, modelKey: sunoMaxCreditId("suno-replace-section", maxMode) }),
  )
  await finalizeSunoJob(job, ctx, result, "Suno replace-section returned no tracks", "kie")
}

/** What an Add Vocals / Add Instrumental job carries (the route resolves the file and the style; a workflow run may not). */
interface SunoAddTrackJobData extends SunoAddTrackDirection {
  jobId: string
  uploadUrl?: string
  taskId?: string
  audioId?: string
  model?: SunoAddTrackModel
}

/**
 * Add Vocals / Add Instrumental (decided 2026-11-23): the song's file and the
 * person's direction to KIE's market lane. A job queued by the route carries
 * the file and the style already; a workflow run's job may carry only the
 * track's ids, so they are resolved here by the same rule, and a run with no
 * file or no style to take fails (refunded) with the route's message.
 */
async function runSunoAddTrack(
  job: Job,
  ctx: JobContext,
  jobType: SunoAddTrackJobType,
  /** The handler's own relay to a connected cloud (each names its job type), with the resolved body. */
  relay: (payload: Record<string, unknown>) => Promise<boolean>,
): Promise<void> {
  const data = job.data as SunoAddTrackJobData
  const label = jobType === "suno-add-vocals" ? "add-vocals" : "add-instrumental"
  const emptyMessage = `Suno ${label} returned no tracks`
  console.log(`[worker] ${jobType} ${ctx.jobId} (model: ${data.model ?? DEFAULT_SUNO_MODEL}${data.audioId ? `, audioId: ${data.audioId}` : ""})`)
  const source = await addTrackSourceOf(data, ctx, jobType)
  // Relayed with what was resolved here: the cloud holds none of this
  // instance's job rows, so it gets the file, the style and the title (cut to
  // the route's limit: it may be the source song's own), never the ids.
  const { taskId: _taskId, audioId: _audioId, ...direction } = data
  const title = source.title ? Array.from(source.title).slice(0, SUNO_TITLE_MAX).join("") : undefined
  if (await relay({ ...direction, uploadUrl: source.uploadUrl, style: source.style, ...(title ? { title } : {}) })) return

  const run = policedAddTrackRun(data, source, jobType)
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSunoMarket())
  const send = jobType === "suno-add-vocals" ? sunoAddVocals : sunoAddInstrumental
  const result = await withProgressRamp(job, ctx.jobId, { start: 5, cap: 45 }, () => send(run, { onTaskCreated, modelKey: sunoMaxCreditId(jobType, data.maxMode) }))
  await finalizeSunoJob(job, ctx, result, emptyMessage, "kie")
}

/**
 * The song's file and the style, by the route's rule. A workflow run reaches
 * here without the route, so its link is judged here too (the deployment's
 * switch, an unusable link, a social page); a refusal fails the job, refunded.
 */
async function addTrackSourceOf(data: SunoAddTrackJobData, ctx: JobContext, jobType: SunoAddTrackJobType) {
  if (data.uploadUrl) {
    assertLinkImportAllowed(data.uploadUrl)
    const problem = sunoAddTrackLinkProblem(data.uploadUrl)
    if (problem) throw new DeterministicJobError(problem)
  }
  const source = await resolveSunoAddTrackSource({
    jobType, userId: ctx.jobUserId, uploadUrl: data.uploadUrl, taskId: data.taskId, audioId: data.audioId, style: data.style, title: data.title,
  })
  if (!source.ok) throw new DeterministicJobError(source.message)
  return source
}

/**
 * The run as the provider receives it, after the audio PromptPolicy (as on
 * every Suno run that carries the person's words). The texts are sent as they
 * are: one over the provider's limit after the policy is refused (refunded),
 * never cut — a cut would drop what the policy added at the end.
 */
function policedAddTrackRun(
  data: SunoAddTrackJobData,
  source: { readonly uploadUrl: string; readonly style: string; readonly title?: string },
  jobType: SunoAddTrackJobType,
): SunoAddTrackRun {
  const policed = applyPromptPolicies({ prompt: data.prompt ?? "", negativePrompt: data.negativeTags ?? "", kind: "audio", vocalGender: data.vocalGender })
  const run: SunoAddTrackRun = {
    ...(data.maxMode ? { maxMode: true } : {}),
    uploadUrl: source.uploadUrl,
    style: source.style,
    title: source.title ?? "",
    model: data.model,
    prompt: jobType === "suno-add-vocals" ? policed.prompt || undefined : undefined,
    negativeTags: policed.negativePrompt || undefined,
    vocalGender: policed.vocalGender,
    styleWeight: data.styleWeight,
    weirdnessConstraint: data.weirdnessConstraint,
    audioWeight: data.audioWeight,
  }
  const problem = sunoAddTrackTextProblem(run)
  if (problem) throw new DeterministicJobError(problem)
  return run
}

const handleSunoAddInstrumental: HandlerFn = async function handleSunoAddInstrumental(job, ctx) {
  await runSunoAddTrack(job, ctx, "suno-add-instrumental", (payload) =>
    maybeRunSunoOnCloud(job, ctx, "suno-add-instrumental", "Suno add-instrumental returned no tracks", undefined, payload))
}

const handleSunoAddVocals: HandlerFn = async function handleSunoAddVocals(job, ctx) {
  await runSunoAddTrack(job, ctx, "suno-add-vocals", (payload) =>
    maybeRunSunoOnCloud(job, ctx, "suno-add-vocals", "Suno add-vocals returned no tracks", undefined, payload))
}

/** Shared tail for suno-convert-wav: upload the wav to this instance's R2, persist. */
async function finalizeSunoConvertWav(job: Job, ctx: JobContext, result: SunoConvertWavResult, provider: SunoProviderUsed): Promise<void> {
  await setJobProgress(job, ctx.jobId, 50)
  // POST-PROVIDER: Suno delivered the WAV (billed) → skip refund on R2 fail.
  const r2Url = await runPostProcessing(() => uploadToR2(result.audioUrl, ctx.jobId, "audio", ctx.jobUserId))
  await setJobProgress(job, ctx.jobId, 100)
  if (!await shouldSaveJobResult(ctx.jobId)) return
  const ok = await markJobCompleted(ctx.jobId, {
    output_data: { audioUrl: r2Url, sunoTaskId: result.taskId },
    provider,
  })
  if (!ok) return
  await commitJobCredits(ctx.usageLogId, ctx.jobId)
  console.log(`[worker] Job ${ctx.jobId} completed: WAV conversion done`)
}

const handleSunoConvertWav: HandlerFn = async function handleSunoConvertWav(job, ctx) {
  const { taskId: sunoTaskId, audioId, stem } = job.data as { jobId: string; taskId: string; audioId: string; stem?: boolean; usageLogId?: string }
  console.log(`[worker] suno-convert-wav ${ctx.jobId}${stem ? " (a separated stem)" : ""}`)
  const cloud = await maybeSunoCloudOutput(job, ctx, "suno-convert-wav")
  if (cloud) {
    if (typeof cloud.audioUrl !== "string" || !cloud.audioUrl) throw new Error("nodaro.ai returned no WAV")
    return finalizeSunoConvertWav(job, ctx, { taskId: cloudTaskId(cloud), audioUrl: cloud.audioUrl }, "nodaro")
  }
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    // A stem of a Suno separation runs on the endpoint that documents stems;
    // a track keeps its own, as before (decided 2026-11-17).
    () => stem
      ? sunoConvertWavStem({ taskId: sunoTaskId, audioId }, { onTaskCreated, modelKey: "suno-convert-wav" })
      : sunoConvertWav({ taskId: sunoTaskId, audioId }, { onTaskCreated, modelKey: "suno-convert-wav" }),
  )
  await finalizeSunoConvertWav(job, ctx, result, "kie")
}

const handleSunoUploadExtend: HandlerFn = async function handleSunoUploadExtend(job, ctx) {
  const maxMode = (job.data as { maxMode?: boolean }).maxMode === true
  const { uploadUrl, continueAt, defaultParamFlag, instrumental, model, style, title, negativeStyle, vocalGender } = job.data as {
    jobId: string; uploadUrl: string; continueAt: number; defaultParamFlag?: boolean; instrumental?: boolean; model?: SunoModel; style?: string; title?: string
    negativeStyle?: string; vocalGender?: string
  }
  console.log(`[worker] suno-upload-extend ${ctx.jobId} (model: ${model ?? DEFAULT_SUNO_MODEL}, continueAt: ${continueAt}s)`)
  // The deployment's switch, for a run (which reaches the worker without the route): a post or a direct file alike.
  assertLinkImportAllowed(uploadUrl)
  // BEFORE the social-URL download below: the cloud's own handler performs the
  // same download, and the local copy's URL is on a private host it could not
  // fetch anyway — downloading here first would cost bandwidth for a file we
  // then never send.
  const relay = await admitRelayedSource(job, ctx, uploadUrl)
  if (await maybeRunSunoOnCloud(job, ctx, "suno-upload-extend", "Suno upload-extend returned no tracks", relay)) return

  // If upload_url is a social media URL, download audio to R2 first
  let resolvedUploadUrl = uploadUrl
  if (isSocialUrl(uploadUrl)) {
    console.log(`[worker] Social URL detected for upload-extend, downloading audio first...`)
    resolvedUploadUrl = await downloadAudioToR2(uploadUrl, importRightsOf(job, ctx), { scratchJobId: ctx.jobId })
  }
  const onTaskCreated = makeOnTaskCreated(ctx.jobId, providerKindForSuno())
  const result = await withProgressRamp(
    job,
    ctx.jobId,
    { start: 5, cap: 45 },
    () => sunoUploadExtend({ ...(maxMode ? { maxMode: true } : {}), uploadUrl: resolvedUploadUrl, continueAt, defaultParamFlag, instrumental, model, style, title, negativeStyle, vocalGender }, { onTaskCreated, modelKey: sunoMaxCreditId("suno-upload-extend", maxMode) }),
  )
  await finalizeSunoJob(job, ctx, result, "Suno upload-extend returned no tracks", "kie")
}

export const sunoHandlers: Record<string, HandlerFn> = {
  "suno-generate": handleSunoGenerate,
  "suno-cover": handleSunoCover,
  "suno-extend": handleSunoExtend,
  "suno-lyrics": handleSunoLyrics,
  "suno-separate": handleSunoSeparate,
  "suno-music-video": handleSunoMusicVideo,
  "suno-mashup": handleSunoMashup,
  "suno-replace-section": handleSunoReplaceSection,
  "suno-add-instrumental": handleSunoAddInstrumental,
  "suno-add-vocals": handleSunoAddVocals,
  "suno-convert-wav": handleSunoConvertWav,
  "suno-upload-extend": handleSunoUploadExtend,
}
