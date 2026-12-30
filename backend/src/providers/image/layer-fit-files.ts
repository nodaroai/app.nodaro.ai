/**
 * The fit of a split's layers, from their links (decided 2026-12-29): the
 * picture that was split and each layer are downloaded into a work dir
 * (`downloadFile`: the platform's own link rules, a size cap per file) and
 * fitted on a thread of their own (`fitLayersInThread`, layer-fit-thread.ts),
 * all under one ceiling. A download holds no turn of the fit's threads (only
 * a search does), and one layer's file is on disk at a time.
 *
 * Nothing here throws: a picture that cannot be fetched flags every layer, a
 * layer that cannot be fetched flags that layer, and a layer reached after the
 * deadline is flagged without being fetched. A run's delivery calls this and
 * goes on whatever it answers.
 */

// @reads-none reads only the picture and layer files it downloads into its work dir
import { rm } from "node:fs/promises"
import { join } from "node:path"
import type { LayerFit } from "@nodaro/render-rules"
import { cleanupWorkDir, createWorkDir, downloadFile } from "../video/ffmpeg-utils.js"
import { FIT_JOB_CEILING_MS } from "./layer-fit-limits.js"
import { fitLayersInThread } from "./layer-fit-thread.js"

/** The most bytes one file (the picture or a layer) may have to be fetched for a fit. */
export const FIT_MAX_DOWNLOAD_BYTES = 120 * 1024 * 1024
/** How long one file's download may take. */
export const FIT_DOWNLOAD_TIMEOUT_MS = 20_000

export interface LayerFitFilesParams {
  /** The picture that was split. */
  readonly pictureUrl: string
  /** The layers, in the order their fits are answered. */
  readonly layerUrls: readonly string[]
  /** The work dir's name prefix (the caller's job type). */
  readonly workDirPrefix: string
  /** How long the wait for a thread, the downloads and the fits may take together (default `FIT_JOB_CEILING_MS`). */
  readonly ceilingMs?: number
}

/** One fit per layer, in order. Never throws. */
export async function fitLayerFiles(params: LayerFitFilesParams): Promise<LayerFit[]> {
  const flagged = (): LayerFit[] => params.layerUrls.map(() => ({ placed: false, confidence: 0, reason: "error" as const }))
  if (params.layerUrls.length === 0) return []
  const ceilingMs = params.ceilingMs ?? FIT_JOB_CEILING_MS
  const deadlineAt = Date.now() + ceilingMs
  let workDir: string
  try {
    workDir = await createWorkDir(`${params.workDirPrefix}-fit`)
  } catch {
    return flagged()
  }
  try {
    const fetchTo = async (url: string, name: string): Promise<string> => {
      const left = deadlineAt - Date.now()
      if (left <= 0) throw new Error("out of time")
      const dest = join(workDir, name)
      await downloadFile(url, dest, { maxBytes: FIT_MAX_DOWNLOAD_BYTES, timeoutMs: Math.min(FIT_DOWNLOAD_TIMEOUT_MS, left) })
      return dest
    }
    return await fitLayersInThread(
      () => fetchTo(params.pictureUrl, "picture"),
      params.layerUrls.map((url, i) => () => fetchTo(url, `layer-${i}`)),
      // One layer's file on disk at a time.
      { ceilingMs, onLayerDone: (i) => rm(join(workDir, `layer-${i}`), { force: true }) },
    )
  } catch {
    return flagged()
  } finally {
    await cleanupWorkDir(workDir).catch(() => undefined)
  }
}
