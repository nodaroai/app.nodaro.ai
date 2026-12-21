// @reads-none reads only the GIF it downloads into a work dir
import { join } from "node:path"
import { promises as fs } from "node:fs"
import { createHash } from "node:crypto"
import { gifToVideo } from "../../providers/video/gif-to-video.js"
import { copyOwnObjectToKey, uploadFileWithKeyToR2, getR2ObjectSize } from "../../lib/storage.js"
import { cleanupWorkDir, createWorkDir, downloadFile } from "../../providers/video/ffmpeg-utils.js"
import { commitJobCredits, generateAndUploadThumbnail, markJobCompleted, setJobProgress, shouldSaveJobResult } from "../../workers/shared.js"
import type { UnitWorker } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

// The video-queue handler: download the GIF, convert it to an H.264 MP4
// (providers/video/gif-to-video.ts) — or reuse the content-addressed cached
// MP4 of the same GIF and settings — then thumbnail, complete, commit.
//
// The job's result is always its OWN file, at its own slot
// (`videos/<jobId>.mp4`), charged to its owner's storage: the platform's proof
// of whose a file is, retention and deletes find a job's output by that key,
// and the shared cache object is never one job's. A miss encodes once and
// stores the result there and in the cache (the cache's copy is the
// platform's, charged to nobody); a hit copies the cached MP4 to the job's
// slot inside storage, with no second encode.
export const worker: UnitWorker = async function handleGifToVideo(job, ctx) {
  const { gifUrl, loopToMinimum, targetDuration, interpolate, alphaBackground } = job.data as {
    jobId: string
    gifUrl: string
    loopToMinimum?: boolean
    targetDuration?: number
    interpolate?: boolean
    alphaBackground?: "white" | "black"
  }
  console.log(`[worker] ${descriptor.type} ${ctx.jobId}: loop=${loopToMinimum} target=${targetDuration}s interp=${interpolate} bg=${alphaBackground}`)
  await setJobProgress(job, ctx.jobId, 3)

  const workDir = await createWorkDir(descriptor.type)
  try {
    const gifPath = join(workDir, "input.gif")
    await downloadFile(gifUrl, gifPath)
    await setJobProgress(job, ctx.jobId, 20)

    // Content-addressed cache: the same reference GIF is reused across many
    // generations, and minterpolate is expensive enough that recomputing it
    // per run is noticeable. Key by the GIF bytes + the conversion params so a
    // settings change misses the cache. On a hit we reuse the already-encoded
    // MP4 and skip conversion entirely.
    const gifBytes = await fs.readFile(gifPath)
    // `v` salts the cache: bump it whenever the conversion pipeline changes so
    // pre-change cached MP4s aren't served (content-addressed caching pins the
    // exact output bytes, bugs included). v2: real GIF-cadence minterpolate.
    const paramsSig = JSON.stringify({ v: 2, loopToMinimum, targetDuration, interpolate, alphaBackground })
    const hash = createHash("sha256").update(gifBytes).update(paramsSig).digest("hex")
    const cacheKey = `videos/gif2mp4/${hash}.mp4`

    let videoUrl: string | null = null
    let cached = false
    let meta: Record<string, unknown> = {}
    if (await getR2ObjectSize(cacheKey) > 0) {
      try {
        videoUrl = await copyOwnObjectToKey(cacheKey, `videos/${ctx.jobId}.mp4`, ctx.jobUserId ?? "")
        cached = true
        console.log(`[worker] ${descriptor.type} ${ctx.jobId}: cache hit ${cacheKey}`)
      } catch (err) {
        // The cached copy could not be copied (gone since it was seen): encode it again.
        console.warn(`[worker] ${descriptor.type} ${ctx.jobId}: cache copy failed, converting: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (videoUrl === null) {
      const result = await gifToVideo({
        gifPath, workDir, loopToMinimum, targetDuration, interpolate, alphaBackground,
      })
      await setJobProgress(job, ctx.jobId, 80)
      videoUrl = await uploadFileWithKeyToR2(result.outputPath, `videos/${ctx.jobId}.mp4`, "video/mp4", ctx.jobUserId)
      // Fill the cache for the next run; the job's result is already stored, so a failure here only costs a later encode.
      await uploadFileWithKeyToR2(result.outputPath, cacheKey, "video/mp4").catch((err: unknown) => {
        console.warn(`[worker] ${descriptor.type} ${ctx.jobId}: caching the MP4 failed: ${err instanceof Error ? err.message : String(err)}`)
      })
      meta = {
        gifSourceFrames: result.sourceFrames,
        gifSourceDuration: result.sourceDurationSeconds,
        outputDuration: result.outputDurationSeconds,
        loopStrategy: result.loopStrategy,
        loops: result.loops,
        seamless: result.seamless,
        interpolated: result.interpolated,
        ...(result.warning ? { warning: result.warning } : {}),
      }
    }

    await cleanupWorkDir(workDir)
    await setJobProgress(job, ctx.jobId, 90)
    const thumbUrl = await generateAndUploadThumbnail(videoUrl, ctx.jobId, ctx.jobUserId)
    await setJobProgress(job, ctx.jobId, 100)

    if (!await shouldSaveJobResult(ctx.jobId)) return
    const ok = await markJobCompleted(ctx.jobId, {
      output_data: { videoUrl, thumbnailUrl: thumbUrl, cached, ...meta },
    })
    if (!ok) return
    await commitJobCredits(ctx.usageLogId, ctx.jobId)
    console.log(`[worker] Job ${ctx.jobId} completed: ${videoUrl}${cached ? " (cached)" : ""}`)
  } catch (err) {
    await cleanupWorkDir(workDir)
    throw err
  }
}
