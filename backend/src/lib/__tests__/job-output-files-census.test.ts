// @test-watches backend/src/**/*.ts
/**
 * CENSUS: every file a job writes is one the expiry walk can find
 * (decided 2026-10-08).
 *
 * The retention reapers (`ee/billing/cleanup-service.ts`) and the admin app
 * expunge (`lib/collect-app-r2-keys.ts`) read a job's files off its WHOLE
 * `output_data` through `lib/job-output-keys.ts`: every string at any depth
 * that is one of our urls, kept when its key is in the job's own key family
 * (`isOwnedObjectKey`: `<prefix>/<jobId>` or `<prefix>/<jobId>-<suffix>`).
 *
 * The walk reaches every SHAPE by construction, so what can still leave a
 * file behind is the KEY a writer picks: one outside the job's family is
 * refused by the fence and outlives its job. So the census is taken over the
 * writers themselves, derived from the code: every call to one of the storage
 * writers or copy helpers in `backend/src` is found and its key argument read,
 * and so is every raw `PutObjectCommand` / `CopyObjectCommand` sent outside
 * `lib/storage.ts` (its `Key:`).
 *
 *   - A key built from the running job's id (`jobId`, `ctx.jobId`,
 *     `opts.jobId`, `job.id`, `${jobId}-…`, `<prefix>/${jobId}.…`,
 *     `variantJobId(jobId, i)`, `mediaObjectKey(jobId, …)`) is in the family:
 *     the census builds the key it makes, nests its url deep in an output, and
 *     asserts the walk returns it.
 *   - A temporary provider upload (a copy of the user's media made only so a
 *     provider can fetch it) goes through the job-scratch writers
 *     (`lib/job-scratch.ts`, decided 2026-10-09): its key is in the job's
 *     scratch folder, which is emptied when the job ends. It is never listed
 *     below as an exception: a staging copy with a key of its own would
 *     outlive its job.
 *   - Any other key must be listed below with WHY — not a job's output (an
 *     upload, a cache). A new writer whose key
 *     is neither fails this test until someone decides which it is. Where one
 *     key expression serves calls with different answers, each call is listed
 *     by the variable it assigns (`<file> :: <key> → <variable>`).
 *
 * What this cannot see: the shapes and keys the private cloud plugins write.
 * They reach storage through the plugin toolkit (`lib/private-plugins/`),
 * whose writers take a key from the plugin (`copyRecastObject` among them, a
 * copy to a key the plugin picks); the plugin-written shapes the app knows of
 * are pinned as fixtures at the bottom.
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("../config.js", () => ({ config: { R2_PUBLIC_URL: "https://cdn.test" } }))
// The family rule's module imports the storage client, which this pure walk never calls.
vi.mock("../storage.js", () => ({ r2KeyFromOurUrl: () => null }))

import { variantJobId } from "@nodaro/shared/workflow"
import {
  inpaintCompositeKey,
  jobFileObjectId,
  ownedJobOutputFiles,
  rawExtensionObjectId,
  rawExtensionReferenceObjectId,
  sideBySideVideoKey,
} from "../job-output-keys.js"
import { applyEdlOutputData } from "../apply-edl-output.js"
import { JOB_SCRATCH_ROOT, jobScratchKey, jobScratchPrefix } from "../job-scratch-keys.js"
import { originalVideoObjectId } from "../video-original-keys.js"
import { parseText, sourceFiles as shippedSourceFiles, relPath } from "./source-scan.js"
import ts from "typescript"

const BACKEND_SRC = join(__dirname, "..", "..")
const JOB = "00000000-0000-4000-8000-0000000000aa"
const OTHER = "00000000-0000-4000-8000-0000000000bb"
const url = (key: string) => `https://cdn.test/${key}`

/** The storage writers and copy helpers (lib/storage.ts); each takes its key
 *  (or what the key is built from) as the second argument. */
const WRITERS = [
  "uploadToR2",
  "uploadBufferToR2",
  "uploadFileToR2",
  "uploadLocalFileToR2Key",
  "uploadFileWithKeyToR2",
  "uploadModelFileToR2",
  "copyRecastObject",
  "copyToTemplatePreview",
  "copyR2ObjectToPrefix",
  "copyOwnObjectToKey",
] as const
/** Writers whose key is derived from an argument that is never a job's id
 *  (`templatePreviewKey(templateId, …)`): never in a job's family. */
const NEVER_IN_FAMILY: ReadonlySet<string> = new Set(["copyToTemplatePreview"])
/** Raw S3 commands that write an object, sent past the writers above. */
const RAW_SENDS = ["PutObjectCommand", "CopyObjectCommand", "CreateMultipartUploadCommand", "Upload"] as const
/** Writers whose second argument is an object ID — the key is
 *  `mediaObjectKey(id, type)` = `<type>s/<id>.<ext>` — rather than a key. */
const ID_ARG_WRITERS: ReadonlySet<string> = new Set(["uploadToR2", "uploadFileToR2", "uploadModelFileToR2"])

/** Files the scan skips, with why. */
const NOT_SCANNED: Readonly<Record<string, string>> = {
  "lib/storage.ts": "defines the writers",
  "lib/private-plugins/types.ts": "the plugin toolkit's interface: signatures, not calls (the plugins' keys are not visible here)",
}
/** Operator scripts are not jobs. */
const isScript = (file: string) => file.startsWith("scripts/")

const UPLOAD = "a user's upload or import: its `assets` row owns the object (the assets phase reaps it), not a job output"
const CACHE = "a content-addressed cache any job may read; never one job's to delete"
const NOT_A_JOB = "not written for a job: the key carries no job id and the object is not a job output"

/**
 * Writer calls whose key is NOT in the running job's family, keyed
 * `<file> :: <key argument>`. Each says why that is right.
 */
const OUTSIDE_A_JOB_FAMILY: Readonly<Record<string, string>> = {
  "lib/share-links/card-image/service.ts :: key":
    `${NOT_A_JOB} (a share link's preview picture, \`share-cards/<hash of the token>/<hash of what it shows>.jpg\`: the platform's, made for the link, never a job's output and counted against no quota)`,
  "ee/pipelines/_freecut-timeline.ts :: r2Key": `${UPLOAD} (a pipeline export filed as an asset)`,
  "ee/pipelines/services/pipeline-extract-beat-grid.ts :: r2Key": `${UPLOAD} (the trimmed pipeline music asset)`,
  "ee/lib/trends/media.ts :: trendMediaKey(trendId, sniffed.ext) → url":
    `${NOT_A_JOB} (a trend's catalog media, \`trends/<trendId>/<uuid>.<ext>\`: the trend owns it, never a job — an example keeps its own copy so a deleted job never breaks a trend)`,
  'ee/lib/trends/media.ts :: trendMediaKey(trendId, "mp4") → videoUrl':
    `${NOT_A_JOB} (a trend source clip's display copy, \`trends/<trendId>/<uuid>.mp4\`: the trend owns it, never a job)`,
  'ee/lib/trends/media.ts :: trendMediaKey(trendId, "png") → posterUrl':
    `${NOT_A_JOB} (the display copy's poster, \`trends/<trendId>/<uuid>.png\`: the trend owns it, never a job)`,
  'ee/lib/trends/web-copy.ts :: trendMediaKey(trendId, "mp4") → videoUrl':
    `${NOT_A_JOB} (a trend video's web copy for playback, \`trends/<trendId>/<uuid>.mp4\`, made once a version is published: the trend owns it, never a job)`,
  'ee/lib/trends/preview-clip-media.ts :: trendMediaKey(trendId, "mp4") → videoUrl':
    `${NOT_A_JOB} (a trend's preview input clip, \`trends/<trendId>/<uuid>.mp4\`, cut from its source once at save: the trend owns it, never a job)`,
  'ee/lib/trends/preview-clip-media.ts :: trendMediaKey(trendId, "mp4")':
    `${NOT_A_JOB} (the preview input clip's cut of the trend's stored face mask, \`trends/<trendId>/<uuid>.mp4\`: the trend owns it, never a job)`,
  "lib/audio-soundtrack.ts :: args.key":
    `${CACHE} (a Kling 4.0 soundtrack clip, \`uploads/video/<userId>/soundtrack-<digest>.mp4\`, keyed by the audio, frame and length it is made of: a quote and its run, or a run done again, read one copy)`,
  "ee/lib/trend-radar/stills.ts :: stillKey(post)":
    `${NOT_A_JOB} (a Trend Radar post's still, \`trend-radar/stills/<hash of the post link>.jpg\`, kept for the admin review page because the platform's own still link expires: the radar owns it, never a job; one copy per post, reused by every later read)`,
  "lib/character-lora.ts :: key": `${NOT_A_JOB} (a character's LoRA training zip)`,
  "ee/lib/editor-agent/frames-store.ts :: key":
    `${NOT_A_JOB} (a frame an agent asked of the person's open editor tab, \`editor-frames-tmp/<sessionId>/<commandId>/<name>-<nonce>.jpg\`: made for an editor session, never a job; the daily sweep of that folder removes it after a day)`,
  "lib/large-upload-storage.ts :: key": `${UPLOAD} (the large-upload lane's multipart object, \`uploads/<kind>/<userId>/<uuid>.<ext>\`)`,
  "lib/media-import.ts :: r2Key": UPLOAD,
  "lib/media-import.ts :: thumbKey": UPLOAD,
  "lib/media-portability.ts :: r2Key": UPLOAD,
  "lib/media-url-import.ts :: key": UPLOAD,
  "lib/scraped-media.ts :: outputId": `${UPLOAD} (scraped media)`,
  "lib/video-download.ts :: thumbR2Key": `${NOT_A_JOB} (a downloaded source video's poster)`,
  "lib/video-download.ts :: videoR2Key": `${NOT_A_JOB} (a downloaded source video)`,
  "lib/video-download.ts :: `thumbnails/yt-${outputId}.png`": `${NOT_A_JOB} (a downloaded source video's poster)`,
  "lib/video-frame-fit.ts :: key": `${CACHE} (frame-fit, by source url + plan)`,
  "providers/audio/youtube-extractor.ts :: `yt-extract-${outputId}`":
    `${NOT_A_JOB} (a transcription's source audio extracted from a video link, read by the transcription and never its output; Extract YouTube Audio's own result is stored at its job's slot, \`audios/<jobId>.mp3\`)`,
  "providers/video/edl-timeline.ts :: key": "the render's own resumable chunk checkpoints, deleted by the render itself",
  "routes/media-process.ts :: r2Key": UPLOAD,
  "routes/media-process.ts :: thumbKey": UPLOAD,
  "routes/split-image.ts :: key": `${NOT_A_JOB} (a character sheet split into images)`,
  "routes/telegram-webhook.ts :: `${keyPrefix}-photo.jpg`": `${NOT_A_JOB} (an incoming Telegram message's media)`,
  "routes/telegram-webhook.ts :: `${keyPrefix}-video.mp4`": `${NOT_A_JOB} (an incoming Telegram message's media)`,
  "routes/telegram-webhook.ts :: `${keyPrefix}-audio.ogg`": `${NOT_A_JOB} (an incoming Telegram message's media)`,
  "routes/youtube-audio.ts :: `audios/yt-${outputId}.mp3`": `${NOT_A_JOB} (downloaded source audio)`,
  "routes/youtube-audio.ts :: thumbR2Key": `${NOT_A_JOB} (downloaded source audio's poster)`,
  "services/media-proxy.ts :: key": `${CACHE} (an analysis proxy, by source url + settings)`,
  "services/media-proxy.ts :: manifestKey": `${CACHE} (the proxy's manifest)`,
  "nodes/gif-to-video/worker.ts :: cacheKey": `${CACHE} (GIF → MP4, by content hash; each job's result is its own copy at its slot, \`videos/<jobId>.mp4\`)`,
  "lib/job-cover/cover-store.ts :: newJobCoverKey(userId, sourceKey, ext)":
    `${NOT_A_JOB} (a job's cover picture copy, \`job-covers/<userId>/…\`: kept while a job shows it, lib/job-cover/cover-job-refs.ts)`,
  "lib/presets/preview-copy.ts :: dest": `${NOT_A_JOB} (a user preset's picture, kept at a key the preset owns)`,
  "workers/download-audio.ts :: `audios/cover-src-${outputId}.mp3`":
    `${NOT_A_JOB} (a workflow run's link audio, fetched by the run before any of its jobs and read by its later nodes)`,
  // The copy helpers.
  "ee/services/community/asset-lifecycle.ts :: prefix": `${NOT_A_JOB} (a community listing's copy of an entity's assets, under \`community/<listingId>/\`)`,
  "ee/services/community/copy-entity-assets.ts :: destPrefix":
    `${NOT_A_JOB} (a user's copy of another owner's entity — a community clone or a Keepers copy — under \`user-clones/<userId>/\`)`,
  "ee/lib/keepers-store.ts :: destPrefix": `${NOT_A_JOB} (a Keepers copy's voice sample, under the same \`user-clones/<userId>/\` prefix as its assets)`,
  "routes/workflow-templates.ts :: existingTemplate.id": `${NOT_A_JOB} (a template's durable preview, keyed by the template)`,
  "routes/workflow-templates.ts :: newTemplateId": `${NOT_A_JOB} (a template's durable preview, keyed by the template)`,
  // Raw sends past the writers.
  "lib/retained-images.ts :: key": `${NOT_A_JOB} (a retained image, \`retainedImageKey(row.id)\`: its own row owns and reaps it)`,
  "lib/retained-videos.ts :: key": `${NOT_A_JOB} (a retained video, \`retainedVideoKey(row.id)\`: its own row owns and reaps it)`,
  "ee/lib/editor-projects/bucket.ts :: key": `${NOT_A_JOB} (a video-editor project's file in its own private bucket, under \`editor-projects/<userId>/<projectId>/\`: its project row owns it, and deleting the project deletes it)`,
  "lib/held-objects.ts :: heldKey":
    `${NOT_A_JOB} (a blocked result's file held for an admin's review, \`held/content-check/<jobId>/<random>/<name>\`: never the job's own (\`isOwnedObjectKey\` refuses the held prefix), its content check's record names it, and the hold's own sweep deletes it when it expires)`,
  "lib/private-plugins/scene3d-upload-grants.ts :: key":
    `${NOT_A_JOB} (a presigned PUT into the private scene bucket, keyed by user + revision, with its own reservation record)`,
  // The upload funnel's one write (lib/upload-media.ts `putUploadObject`): the
  // file of POST /v1/upload, the proxy PUT and the handoff POST, and their
  // thumbnails, and the large-upload lane's poster.
  "lib/upload-media.ts :: key": UPLOAD,
}

/**
 * Writer calls whose key is in the running job's SCRATCH folder
 * (`jobScratchKey`), which `discardJobScratch` empties when the job ends
 * (decided 2026-10-09). Only the job-scratch writers themselves are here;
 * every temporary provider upload calls them.
 */
const CLEANED_AT_JOB_END: Readonly<Record<string, string>> = {
  "lib/job-scratch.ts :: key": "the job-scratch writers: `key` is `jobScratchKey(jobId, …)`, in the folder the job's end empties",
}

/**
 * Every call to the job-scratch writers (or `jobScratchKey`) outside the
 * scratch module, by `<file> :: <file name>`, with the job whose end empties
 * its folder (independent review of the scratch folder, decided 2026-10-09).
 *
 * The writers default to the RUNNING job (`getJobId()`), and with no job id
 * the key falls back to the flat `tmp/provider-input/<name>-<nonce>.<ext>`
 * that no job's end reaches. So a call is cleaned at the job's end only when
 * it runs inside the video worker's job context (`runWithJobCancellation`,
 * where `discardJobScratch` sits in the `finally`) or hands the writer that
 * job's id. A new call site fails this census until someone checks which.
 */
const SCRATCH_CALL_SITES: Readonly<Record<string, string>> = {
  "lib/content-check-tools.ts :: \"content-check-frame\"": "a content check's frames of a video, under the job the check is for: the request names it (`ContentCheckRequest.jobId`, passed as the fifth argument; a check with no job takes no frames), and the tool deletes them when its caller is done or the check fails",
  "lib/voice-replica.ts :: \"replica-source\"": "a one-off voice clone's reference recording, the bytes `readReplica` judged (never the caller's link), sent to KIE: `stageReplica` is called only from the speech handlers, inside a video-worker job (the running job's id)",
  "lib/voice-replica.ts :: \"replica-consent\"": "a one-off voice clone's consent recording, the bytes judged, sent to KIE: from the speech handlers, inside a video-worker job (the running job's id)",
  "lib/private-plugins/toolkit.ts :: name": "the plugin toolkit's `storage.uploadJobScratchFile`: a plugin's job handler, which the video worker runs inside `runWithJobCancellation` (the running job's id; the member takes no job id)",
  "lib/still-input-image.ts :: \"still-input\"": "a GIF or SVG input drawn as a PNG still for an image model: called from the provider router's image calls, which run only inside a video-worker job or a plugin's job handler (the running job's id)",
  "providers/kie/image.ts :: \"prepared-mask\"": "a mask in the form its model reads (Ideogram edit's resized and inverted to black = edit; GPT Image 2.6's an RGBA PNG, transparent = change): the KIE image provider runs only inside a video-worker job (the running job's id)",
  "services/inpaint/composite.ts :: \"mask-composite\"": "a GPT Image 2.6 mask edit's result with the source pasted back outside the mask, which finalize stores as the job's own copy: `opts.jobId` is the image-to-image handler's `ctx.jobId`",
  "providers/kie/video.ts :: \"lip-sync-trimmed\"": "KIE lip-sync's trimmed audio: the KIE video provider runs only inside a video-worker job (the running job's id)",
  "providers/kie/lip-sync-audio.ts :: \"lip-sync-prepared\"": "a per-second-rate lip-sync model's audio (OmniHuman 2.0) — ALWAYS our own MP3 encode of the file the run was priced on (downloaded under the byte cap, decoded and measured, padded when short, the encode measured again), never the caller's URL: called from the KIE video provider's lipSync, inside a video-worker job (the running job's id)",
  "providers/video/repeat-clip.ts :: \"lip-sync-clip-repeated\"": "a film shot's clip repeated to the end of a line longer than it, what the lip-sync model is sent: called only from the lip-sync handler, inside a video-worker job (the running job's id)",
  "providers/kie/video.ts :: \"motion-trimmed\"": "KIE motion control's trimmed video: inside a video-worker job (the running job's id)",
  "providers/kie/video.ts :: \"provider-converted\"": "KIE's format-converted input frames (both conversions): inside a video-worker job (the running job's id)",
  "providers/kie/video.ts :: needsEnlarge ? \"provider-enlarged\" : needsStrip ? \"provider-stripped\" : \"provider-converted\"": "KIE input images re-encoded in their own format only to drop embedded metadata, to enlarge a picture under the model's minimum side, or to give a file a link the receiver takes (MAGI-2's routed send, `reencode`): inside a video-worker job (the running job's id)",
  "providers/kie/gemini-omni-12.ts :: \"provider-omni-source\"": "a Gemini Omni Flash 1.2 source clip cut to what the provider takes: called from the KIE video provider, inside a video-worker job (the running job's id)",
  "providers/kie/reference-video-size.ts :: \"provider-shrunk\"": "a Kling 4 reference video shrunk to the provider's size limit: called from the KIE video provider, inside a video-worker job (the running job's id)",
  "providers/kie/reference-audio-convert.ts :: \"provider-audio-converted\"": "a reference audio clip converted to MP3 for a model that takes WAV or MP3 only (Seedance 2.5 Flash): called from the KIE video provider, inside a video-worker job or a plugin's job handler (the running job's id)",
  "providers/kie/reference-video-reencode.ts :: \"provider-reencoded\"": "a Seedance 2 reference video re-encoded so the provider never receives the clip's original bitstream: called from the KIE video provider, inside a video-worker job or a plugin's job handler (the running job's id)",
  "workers/handlers/heygen-avatar-audio-cap.ts :: \"ai-avatar-audio-cap\"": "HeyGen's capped audio: `jobId` is the avatar handler's `ctx.jobId`",
  "lib/add-captions-nemotron-run.ts :: \"captions-audio\"": "an Add Captions video's audio track, what Nemotron 3.5 Transcribe is sent (decided 2026-11-13): `args.jobId` is the caption handler's `ctx.jobId`; deleted on its own (`discardJobScratchFile`) once the transcription is back, since the job is still rendering when the video worker's end runs",
  "services/social/photo-fit.ts :: \"social-photo\"": "a photo over a network's byte limit (Facebook, Instagram) re-encoded as a JPEG that fits, which the network fetches to post it: `jobId` is the publish job's id, passed explicitly (the sync route's `job.id`, the scheduled worker's job row; neither runs inside a video-worker job); deleted on its own (`discardJobScratchFile`) once the publish call ends, success or failure, and otherwise left to the daily age sweep",
  "lib/face-swap-face-image.ts :: \"face-swap-face\"": "a Face Swap face photo redrawn as an upright JPEG of a size the swap model handles, sent as its input: called only from the face-swap handler inside a video-worker job (`ctx.jobId`, passed explicitly), emptied with the job's folder at the video worker's end",
  "lib/reconcile/face-swap-audio.ts :: \"face-swap-audio\"": "a Face Swap result with the source clip's sound laid back on it, which finalize stores as the job's own copy: written by the Replicate reconcile lane for the job it is recovering (`row.id`, passed explicitly; no job context there), and left to the sweep like `mask-composite`",
  "providers/audio/transcribable-audio.ts :: \"transcribe-audio\"": "a video's (or another audio format's) audio track as MP3, what a lane that reads only audio files is sent (decided 2026-11-22): `transcribe()` is called only from the Add Captions and Transcribe handlers, both inside a video-worker job (the running job's id); deleted on its own (`discardJobScratchFile`) once the transcription is back, since Add Captions is still rendering when the video worker's end runs",
  "providers/audio/separable-audio.ts :: \"separate-audio\"": "a video's sound as MP3, what a separation splits when its source link is a video (Audio Separation, and Suno Separate's URL lane and its fallback): `jobId` is the handler's `ctx.jobId`, passed explicitly, inside a video-worker job; emptied with the job's folder at the video worker's end",
  "workers/handlers/video-ai.ts :: \"extend-tail\"":"a Seedance extend's source tail: `ctx.jobId`",
  "workers/handlers/video-ai.ts :: \"extend-last-frame\"": "a Seedance extend's last frame: `ctx.jobId`",
  "workers/handlers/video-ai.ts :: \"extend-chain-tail\"": "a chained Seedance 2.5 extend's reference, the last seconds of the previous extension's raw mov: `ctx.jobId`",
  "workers/handlers/video-sfx-cap.ts :: \"video-sfx-cap\"": "Video SFX's clip cut to the 300-second cap (what MMAudio is sent): `jobId` is the SFX handler's `ctx.jobId`",
  "workers/handlers/video-mask.ts :: `mask-src-c${chunk.index}`": "Video Mask's chunk of a long clip (what SAM 3 is sent): `ctx.jobId`",
  "workers/handlers/video-mask.ts :: \"mask-src-c0\"": "Video Mask's re-encoded source of a one-request clip (what SAM 3 is sent): `ctx.jobId`",
  "workers/handlers/video-mask.ts :: rleCacheName(value.chunk.index)": "Video Mask's kept chunk segmentation, so a retry after the model answered never pays it again: `jobId` is the handler's `ctx.jobId`",
  "workers/download-audio.ts :: \"cover-src\"": "Suno's re-hosted source audio: `opts.scratchJobId` is the Suno handler's `ctx.jobId` (without one the flat `audios/` key is listed above)",
  "lib/llm-file-link.ts :: `llm-file-${randomUUID()}`": "a PDF too large to send inline, stored so the aggregator can read it by a link ending in `.pdf` (a model whose chat-completions lane reads a document by link; decided 2026-11-17) — the bytes the route read and counted, never the caller's link, under a full random name: `jobId` is the LLM Chat job's own id (`storeLlmFileLinks`, called once the job row exists and its hold is taken), and the route deletes each copy in its `finally` when the call ends (`discardLlmFileLinks`); the job's folder is otherwise left to the daily age sweep",
  "ee/lib/video-remake-side-by-side-job.ts :: name": "a Video Remake trend run's side by side, made for an administrator and kept off the run's row (its runner reads `output_data`): `work.jobId` is the run's id, passed explicitly; the name is `side-by-side-<keyed hash>` (`sideBySideKeyHash`), so the address cannot be guessed from the run's id. The run has ended long before, so no job end empties the folder: the daily age sweep does, and the job's marker holding the record runs out a day earlier (`KEPT_OFF_RUN_READY_SECONDS`)",
  "lib/outside-input-copy.ts :: `outside-input-${randomUUID()}`": "a copy of an input that was not on our storage, made before a model behind the platform sees it (a full random name: copies are served immutable, so two never share a key): `opts.jobId` (a workflow run's orchestrator passes the job's id), else the running job's id inside a video-worker job; a lane with no job yet (a route's guard, before the job row exists) gets the flat key, which only the 7-day age sweep deletes",
}

/** The scratch writers' callers outside the scratch module, as `<file> :: <file name>`. */
function scratchCallSites(): string[] {
  const re = /\b(uploadJobScratchBuffer|uploadJobScratchFile|jobScratchKey)\(/g
  const sites: string[] = []
  for (const path of sourceFiles(BACKEND_SRC)) {
    const file = relative(BACKEND_SRC, path).split("\\").join("/")
    if (file === "lib/job-scratch.ts" || file === "lib/job-scratch-keys.ts" || isScript(file)) continue
    const src = readFileSync(path, "utf8")
    for (const m of src.matchAll(re)) {
      if (/function\s+$/.test(src.slice(Math.max(0, m.index! - 20), m.index!))) continue
      sites.push(`${file} :: ${squash(callArgs(src, m.index! + m[0].length - 1)[1] ?? "")}`)
    }
  }
  return sites
}

/**
 * Writer calls whose key IS in the job's family but is built where the scan
 * cannot read it (a variable, another row's id). Each gives the key it makes,
 * so the walk is still checked against it.
 */
const IN_FAMILY_BUILT_ELSEWHERE: Readonly<Record<string, { key: (jobId: string) => string; why: string }>> = {
  "ee/lib/content-check-release.ts :: key": {
    key: jobId => `videos/${jobId}-${"a".repeat(32)}.mp4`,
    why: "operator release copies the video and optional thumbnail under the job id and a fresh suffix, recorded in output_data",
  },
  "lib/reconcile/kie.ts :: variantJobId(row.id, i)": {
    key: (j) => `audios/${variantJobId(j, 1)}.mp3`,
    why: "`row` is the jobs row being reconciled: its variants are `<jobId>-v<i>`",
  },
  // Each entry runs the writer's REAL builder (independent review round: two
  // used to restate the key by hand, so a writer could drift out of the family
  // with this census still green).
  "services/inpaint/composite.ts :: inpaintCompositeKey(opts.jobId)": {
    key: (j) => inpaintCompositeKey(j),
    why: "an inpaint job's composite, `inpaint/<jobId>.png`: the job's own slot",
  },
  "ee/lib/video-remake-side-by-side-job.ts :: key": {
    key: (j) => sideBySideVideoKey(j, "s".repeat(32), 1),
    why: "a Video Remake run's side by side, `videos/<jobId>-side-by-side-v<recipe>-<hash>.mp4` (sideBySideObjectKey → sideBySideVideoKey): the run's family, recorded in its output_data",
  },
  // Decided 2026-10-08: these four were known gaps (random keys) and now key
  // in the job's family. Each entry runs the writer's REAL builder.
  // The video result funnel (decided 2026-11-22): every video result is stored
  // by it under the id its caller hands it as `jobId` (in the job's family:
  // video-result-store-totality.test.ts holds every caller's id to that), and a
  // kept original beside it under `<jobId>-master`.
  "lib/video-result-store.ts :: originalId → originalVideoUrl": {
    key: (j) => `videos/${originalVideoObjectId(j)}.mov`,
    why: "a video result's kept original, `videos/<jobId>-master.<ext>` (`originalId = originalVideoObjectId(opts.jobId)`): the job's family, beside its preview at the job's own slot",
  },
  "lib/private-plugins/toolkit.ts :: assemblyIntermediateId() ?? jobFileObjectId(getJobId(), \"combine\")": {
    key: (j) => `videos/${jobFileObjectId(j, "combine")}.mp4`,
    why: "the toolkit's combine-videos result, keyed by the RUNNING job (`getJobId()`, the job whose handler called the toolkit); outside a job no job owns it and the id is random",
  },
  "lib/private-plugins/toolkit.ts :: `images/${jobFileObjectId(getJobId(), \"plate\")}.${ext}`": {
    key: (j) => `images/${jobFileObjectId(j, "plate")}.png`,
    why: "the toolkit's upscaled plate, keyed by the running job like the combine result",
  },
  "workers/scene3d-render-child.ts :: jobFileObjectId(child.id, \"render\")": {
    key: (j) => `videos/${jobFileObjectId(j, "render")}.mp4`,
    why: "Pro 3D Render's delivered video: `child` is the render's own jobs row, and the nonce keeps the key unguessable",
  },
}

const JOB_ID = String.raw`(?:ctx\.|opts\.)?jobId|job\.id`
/** An object id in the job's family. */
const FAMILY_ID = new RegExp(String.raw`^(?:(?:${JOB_ID})|\x60\$\{(?:${JOB_ID})\}-[^\x60/]*\x60|variantJobId\((?:${JOB_ID}), \w+\))$`)
/** A whole key whose last segment starts with the job id, then `-` or `.`. */
const FAMILY_KEY = new RegExp(String.raw`^\x60(?:[\w.-]+/)*\$\{(?:${JOB_ID})\}(?:[-.][^\x60/]*)?\x60$`)
const MEDIA_OBJECT_KEY = /^mediaObjectKey\((.+?), [^)]*\)$/

/** The key an in-family argument makes for job `jobId` (prefix-agnostic: the
 *  family rule reads the stem). */
function keyMadeBy(writer: string, arg: string, jobId: string): string {
  const sub = (s: string) =>
    s
      .replace(/^\x60|\x60$/g, "")
      .replace(new RegExp(String.raw`\$\{(?:${JOB_ID})\}`, "g"), jobId)
      .replace(/\$\{[^}]*\}/g, "x")
  const media = MEDIA_OBJECT_KEY.exec(arg)
  const id = media ? media[1]! : ID_ARG_WRITERS.has(writer) ? arg : null
  if (id === null) return sub(arg)
  const variant = new RegExp(String.raw`^variantJobId\((?:${JOB_ID}), \w+\)$`).test(id)
  const stem = variant ? variantJobId(jobId, 1) : new RegExp(`^(?:${JOB_ID})$`).test(id) ? jobId : sub(id)
  return `media/${stem}.bin`
}

function isInFamily(writer: string, arg: string): boolean {
  if (NEVER_IN_FAMILY.has(writer)) return false
  const media = MEDIA_OBJECT_KEY.exec(arg)
  if (media) return FAMILY_ID.test(media[1]!)
  return ID_ARG_WRITERS.has(writer) ? FAMILY_ID.test(arg) : FAMILY_KEY.test(arg)
}

/** The top-level arguments of the call whose `(` is at `open`. */
function callArgs(src: string, open: number): string[] {
  const out: string[] = []
  const stack: string[] = []
  let cur = ""
  for (let i = open + 1; i < src.length; i++) {
    const c = src[i]!
    const top = stack[stack.length - 1]
    if (top === "'" || top === '"') {
      cur += c
      if (c === "\\") cur += src[++i] ?? ""
      else if (c === top) stack.pop()
      continue
    }
    if (top === "`") {
      cur += c
      if (c === "\\") cur += src[++i] ?? ""
      else if (c === "`") stack.pop()
      else if (c === "$" && src[i + 1] === "{") {
        cur += "{"
        i++
        stack.push("${")
      }
      continue
    }
    if (c === "'" || c === '"' || c === "`" || c === "(" || c === "[" || c === "{") {
      stack.push(c)
      cur += c
      continue
    }
    if (c === ")" || c === "]" || c === "}") {
      if (stack.length === 0) {
        out.push(cur)
        return out
      }
      stack.pop()
      cur += c
      continue
    }
    if (c === "," && stack.length === 0) {
      out.push(cur)
      cur = ""
      continue
    }
    cur += c
  }
  return out
}

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue
      out.push(...sourceFiles(path))
    } else if (name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".d.ts")) {
      out.push(path)
    }
  }
  return out
}

interface WriterCall {
  readonly file: string
  readonly writer: string
  readonly arg: string
  /** `<file> :: <key>` */
  readonly signature: string
  /** `<file> :: <key> → <variable>`, when the call's result is assigned. */
  readonly assigned: string | null
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim()

function call(file: string, writer: string, arg: string, before: string): WriterCall {
  const target = /(\w+)\s*=\s*(?:await\s+)?$/.exec(before)?.[1] ?? null
  const signature = `${file} :: ${arg}`
  return { file, writer, arg, signature, assigned: target ? `${signature} → ${target}` : null }
}

function writerCalls(): WriterCall[] {
  const re = new RegExp(String.raw`\b(${WRITERS.join("|")})\(`, "g")
  const raw = new RegExp(String.raw`\bnew (${RAW_SENDS.join("|")})\(`, "g")
  const calls: WriterCall[] = []
  for (const path of sourceFiles(BACKEND_SRC)) {
    const file = relative(BACKEND_SRC, path).split("\\").join("/")
    if (file in NOT_SCANNED || isScript(file)) continue
    const src = readFileSync(path, "utf8")
    const before = (i: number) => src.slice(Math.max(0, i - 80), i)
    for (const m of src.matchAll(re)) {
      if (/function\s+$/.test(before(m.index!))) continue
      const arg = squash(callArgs(src, m.index! + m[0].length - 1)[1] ?? "")
      calls.push(call(file, m[1]!, arg, before(m.index!)))
    }
    if (file === "lib/storage.ts") continue
    for (const m of src.matchAll(raw)) {
      const params = callArgs(src, m.index! + m[0].length - 1).join(",")
      // An unreadable `Key:` is listed as such, so it fails rather than hides.
      const key = /\bKey:\s*([^,}\n]+)/.exec(params)?.[1]
      calls.push(call(file, m[1]!, key ? squash(key) : `<${m[1]} with no readable Key>`, before(m.index!)))
    }
  }
  return calls
}

const CALLS = writerCalls()

/** The entry a call is listed under: by its assigned variable first, else by its key. */
function listed(c: WriterCall): string | null {
  for (const s of [c.assigned, c.signature]) {
    if (s && (s in OUTSIDE_A_JOB_FAMILY || s in IN_FAMILY_BUILT_ELSEWHERE || s in CLEANED_AT_JOB_END)) return s
  }
  return null
}

describe("the storage writers, as the code has them", () => {
  it("finds the writers (the census is not empty)", () => {
    expect(CALLS.length).toBeGreaterThan(50)
    expect(CALLS.some((c) => c.file === "workers/shared.ts")).toBe(true)
    expect(CALLS.some((c) => c.file === "workers/download-audio.ts")).toBe(true)
    // ...the copy helpers and the raw sends past the writers too.
    expect(CALLS.some((c) => c.writer === "copyR2ObjectToPrefix")).toBe(true)
    expect(CALLS.some((c) => c.writer === "PutObjectCommand" && c.file === "lib/retained-images.ts")).toBe(true)
  })

  it("every writer's key is in the running job's family, or is listed with why", () => {
    const unexplained = CALLS.filter((c) => !isInFamily(c.writer, c.arg) && listed(c) === null).map(
      (c) => `${c.assigned ?? c.signature}   (${c.writer})`,
    )
    // A new entry here: a writer the expiry walk cannot tie to its job. Key it
    // `<prefix>/<jobId>` or `<jobId>-<suffix>`, or list it above with why.
    expect(unexplained).toEqual([])
  })

  it("every listed entry still names a writer call (a stale entry would excuse a new one)", () => {
    const seen = new Set(CALLS.map(listed))
    const stale = [
      ...Object.keys(OUTSIDE_A_JOB_FAMILY),
      ...Object.keys(IN_FAMILY_BUILT_ELSEWHERE),
      ...Object.keys(CLEANED_AT_JOB_END),
    ].filter((s) => !seen.has(s))
    expect(stale).toEqual([])
    // ...and lists no call the rule already admits.
    const redundant = CALLS.filter((c) => isInFamily(c.writer, c.arg) && listed(c) !== null)
    expect(redundant.map((c) => c.signature)).toEqual([])
  })

  it("every skipped file still exists", () => {
    const files = new Set(sourceFiles(BACKEND_SRC).map((p) => relative(BACKEND_SRC, p).split("\\").join("/")))
    expect(Object.keys(NOT_SCANNED).filter((f) => !files.has(f))).toEqual([])
  })

  it("the walk returns every in-family writer's file, wherever the output holds it", () => {
    const missed: string[] = []
    for (const c of CALLS) {
      const entry = listed(c)
      const built = entry === null ? undefined : IN_FAMILY_BUILT_ELSEWHERE[entry]
      if (!built && !isInFamily(c.writer, c.arg)) continue
      const key = built ? built.key(JOB) : keyMadeBy(c.writer, c.arg, JOB)
      for (const output of placements(url(key))) {
        const { files, heldBack } = ownedJobOutputFiles(JOB, output)
        if (!files.some((f) => f.key === key) || heldBack !== 0) missed.push(`${c.signature} → ${key}`)
      }
    }
    expect(missed).toEqual([])
  })
})

describe("temporary provider uploads (decided 2026-10-09)", () => {
  it("the scratch writers key every file in the job's scratch folder, which the job's end empties", () => {
    const src = readFileSync(join(BACKEND_SRC, "lib", "job-scratch.ts"), "utf8")
    // Both writers take the key `jobScratchKey` built, and nothing else.
    expect(src).toMatch(/const key = jobScratchKey\(/)
    const writes = CALLS.filter((c) => c.file === "lib/job-scratch.ts")
    expect(writes.map((c) => c.writer).sort()).toEqual(["uploadBufferToR2", "uploadFileWithKeyToR2"])
    expect(writes.every((c) => c.arg === "key")).toBe(true)
    // The key is in the folder `discardJobScratch` lists and deletes.
    expect(jobScratchKey(JOB, "mask", "png").startsWith(jobScratchPrefix(JOB))).toBe(true)
    expect(jobScratchPrefix(JOB).startsWith(JOB_SCRATCH_ROOT)).toBe(true)
  })

  it("every scratch write runs inside a job the video worker ends, or names its job (a flat fallback key outlives every job)", () => {
    const sites = scratchCallSites()
    expect(sites.length).toBeGreaterThan(0)
    // A new entry here: a temporary provider upload whose job context nobody
    // checked. Outside a job its key is the flat one nothing deletes.
    expect([...new Set(sites)].filter((s) => !(s in SCRATCH_CALL_SITES))).toEqual([])
    // ...and no entry outlives its call (a stale one would excuse a new one).
    expect(Object.keys(SCRATCH_CALL_SITES).filter((s) => !sites.includes(s))).toEqual([])
  })

  it("every worker opening a job context empties its scratch folder when it ends", () => {
    const opened: string[] = []
    for (const path of sourceFiles(BACKEND_SRC)) {
      const file = relative(BACKEND_SRC, path).split("\\").join("/")
      if (file === "lib/job-cancellation.ts") continue
      if (/\brunWithJobCancellation\(/.test(readFileSync(path, "utf8"))) opened.push(file)
    }
    // Another worker running handlers in a job context would write scratch
    // that only the video worker's `finally` empties: wire `discardJobScratch`
    // there before adding it here.
    expect(opened).toEqual(["lib/video-assembly-recovery.ts", "workers/video-worker.ts"])
    for (const file of opened) expect(readFileSync(join(BACKEND_SRC, file), "utf8")).toMatch(/\bdiscardJobScratch\(/)
  })

  it("no exception above excuses a staging copy: one must go through the scratch writers", () => {
    const staging = /stag(?:e|ing)\b|provider[- ]input|scratch|throwaway|temporar/i
    expect(Object.entries(OUTSIDE_A_JOB_FAMILY).filter(([, why]) => staging.test(why)).map(([k]) => k)).toEqual([])
  })

  it("only the scratch module spells the scratch root (a flat temp key next to it would outlive its job)", () => {
    const spelled: string[] = []
    for (const file of shippedSourceFiles()) {
      const text = readFileSync(file, "utf8")
      if (!text.includes("provider-input")) continue
      const visit = (n: ts.Node): void => {
        if ((ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) && n.text.includes("provider-input")) {
          spelled.push(relPath(file))
        }
        ts.forEachChild(n, visit)
      }
      visit(parseText(file, text))
    }
    expect([...new Set(spelled)]).toEqual(["lib/job-scratch-keys.ts"])
  })
})

/** One url, held at the top level, nested, in a list, and in a list of objects. */
function placements(u: string): Array<Record<string, unknown>> {
  return [
    { videoUrl: u },
    { json: { url: u } },
    { imageUrls: [u] },
    { result: { variants: [{ deep: [{ url: u }] }] } },
  ]
}

describe("the output shapes the app knows of", () => {
  it("Apply EDL's output (its real builder): the cut and its poster", () => {
    const output = applyEdlOutputData({
      medium: "video",
      mediaUrl: url(`videos/${JOB}.mp4`),
      thumbnailUrl: url(`thumbnails/${JOB}.png`),
      quality: "final",
      json: { transcript: { sourceUrl: url(`videos/${OTHER}.mp4`) } },
    })
    const { files, heldBack } = ownedJobOutputFiles(JOB, output)
    expect(files.map((f) => f.key).sort()).toEqual([`thumbnails/${JOB}.png`, `videos/${JOB}.mp4`])
    // The transcript's source is the input, not this job's file.
    expect(heldBack).toBe(1)
  })

  it("a Seedance extend: the stitch, its poster, its raw .mov (`-raw`) and its copy of the source clip (`-raw-ref`)", () => {
    // Decided 2026-10-08: both are keyed in the job's family and named in its
    // output, so the walk returns them and the job's expiry deletes them —
    // no hold-back (round 12): a later extend reads its own copy. Extends no
    // longer write the `-raw-ref` copy (they send a cut of the clip from the
    // job's scratch folder), but the outputs of those that did still name it.
    const raw = url(`videos/${rawExtensionObjectId(JOB)}.mov`)
    const ref = url(`videos/${rawExtensionReferenceObjectId(JOB)}.mov`)
    const output = {
      videoUrl: url(`videos/${JOB}.mp4`),
      thumbnailUrl: url(`thumbnails/${JOB}.png`),
      rawExtensionUrl: raw,
      chainReferenceUrl: ref,
    }
    const { files, heldBack } = ownedJobOutputFiles(JOB, output)
    expect(files.map((f) => f.key).sort()).toEqual(
      [`thumbnails/${JOB}.png`, `videos/${JOB}-raw-ref.mov`, `videos/${JOB}-raw.mov`, `videos/${JOB}.mp4`],
    )
    expect(heldBack).toBe(0)
  })

  it("Pro 3D Render's child output: the delivered video", () => {
    const output = { sceneRenderResult: { kind: "video", videoUrl: url(`videos/${jobFileObjectId(JOB, "render")}.mp4`), sceneRevisionId: OTHER, elapsedMs: 1 } }
    expect(ownedJobOutputFiles(JOB, output).files).toHaveLength(1)
  })

  it("a variant fan-out (variantJobId): every variant", () => {
    const urls = [0, 1, 2].map((i) => url(`audios/${variantJobId(JOB, i)}.mp3`))
    const { files } = ownedJobOutputFiles(JOB, { audioUrl: urls[0], audioUrls: urls })
    expect(files).toHaveLength(3)
  })

  // Plugin-written (the cloud plugins): pinned by hand, as the app cannot derive them.
  it("Speaker Frames' descriptor: the track body one level down (`json.url`)", () => {
    const output = {
      json: { version: 1, sources: [{ url: url(`videos/${OTHER}.mp4`) }], url: url(`speaker-tracks/${JOB}.json`), sha256: "a".repeat(64), bytes: 10 },
      notes: [],
    }
    const { files, heldBack } = ownedJobOutputFiles(JOB, output)
    expect(files.map((f) => f.key)).toEqual([`speaker-tracks/${JOB}.json`])
    expect(heldBack).toBe(1)
  })

  it("a plugin's intermediates (`<jobId>-segN`, `<jobId>-segN-lastframe`) inside a checkpoint list", () => {
    const output = { videoUrl: url(`videos/${JOB}.mp4`), checkpoint: { segments: [{ url: url(`videos/${JOB}-seg1.mp4`), frame: url(`images/${JOB}-seg1-lastframe.png`) }] } }
    expect(ownedJobOutputFiles(JOB, output).files).toHaveLength(3)
  })
})
