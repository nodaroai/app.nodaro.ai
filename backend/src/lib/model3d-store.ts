/**
 * Bring a provider's 3D model package into storage (decided 2026-12-27).
 *
 * The package is one temporary ZIP link. It is streamed to a scratch file on
 * disk (never held in memory), its directory is judged against the format's
 * documented layout and the caps in `model3d-archive.ts`, and then:
 *
 *   - a single-file format (GLB, USDZ, 3MF, STL): `model.<format>` is unpacked
 *     to a second scratch file, verified against its checksum, and stored as
 *     `models/<jobId>.<format>`;
 *   - a multi-file format (OBJ, FBX, USD): every accepted entry is unpacked
 *     and verified against its checksum, and a NEW package is written from
 *     those files under the names the directory gave them
 *     (`ZipArchiveWriter`), stored as `models/<jobId>.zip`. The provider's own
 *     bytes are never stored or passed on: an archive's entry headers can name
 *     other files than its directory does, and it can carry bytes no entry
 *     owns, so what a person's tool unpacks could differ from what was judged.
 *     The new package holds only what was judged, within the package size cap.
 *
 * A stored GLB is then read once more (its header and its JSON chunk, never
 * its geometry) and the result says whether a viewer may open it
 * (`modelPreviewable`, the rule in `@nodaro/render-rules` glb-self-contained):
 * a glTF 2.0 binary whose length is the file's, that names no file outside
 * itself and needs no decoder. A GLB that fails the check is NOT a failed run:
 * the person paid for the model and gets it, as a download with no preview.
 *
 * A package that is not what it should be fails the run for good (a
 * `DeterministicJobError`: the same bytes would be refused again). A download
 * or a storage failure is thrown as it is, for the next attempt.
 */
import { createWriteStream } from "node:fs"
import { mkdtemp, open, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { inspectGlb, type GlbInspection } from "@nodaro/render-rules"
import { model3dFileName, model3dIsSingleFile, type Model3dFormat, type Model3dJobOutput } from "@nodaro/shared/media"
import { boundedPublicChunks, PublicDownloadTooLargeError } from "./safe-fetch-bytes.js"
import { DEFAULT_DOWNLOAD_LIMITS } from "./transfer-watchdog.js"
import { uploadModelFileToR2 } from "./storage.js"
import { extractZipEntry, readZipDirectory, ZipArchiveError, ZipArchiveWriter } from "./zip-archive.js"
import {
  MODEL3D_ARCHIVE_MAX_BYTES,
  MODEL3D_ARCHIVE_MAX_ENTRIES,
  MODEL3D_UNPACK_TIMEOUT_MS,
  Model3dArchiveError,
  planModel3dArchive,
} from "./model3d-archive.js"

/** How long the provider may take to answer the download request (the body is then held to the size-scaled rule). */
const RESPONSE_TIMEOUT_MS = 60_000

export interface StoredModel3d {
  /** The stored download: the model file, or the package. */
  readonly url: string
  /** What the job's output says about the model. */
  readonly output: Model3dJobOutput
}

/** A broken package, in the words a person reads on the failed run. */
function brokenPackage(err: ZipArchiveError): Model3dArchiveError {
  const reason = err.code === "too_many_entries" ? "too_many_files" : err.code === "entry_too_large" ? "too_large" : "unexpected_file"
  return new Model3dArchiveError(reason, "The 3D model package could not be used: it is damaged or is not a model package.")
}

/** Judge the GLB at `path` from its header, its JSON chunk and the first bytes of each embedded picture (the file is never read whole). */
async function inspectGlbFile(path: string, bytes: number): Promise<GlbInspection> {
  const file = await open(path, "r")
  try {
    return await inspectGlb(async (offset, length) => {
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await file.read(buffer, 0, length, offset)
      return buffer.subarray(0, bytesRead)
    }, bytes)
  } finally {
    await file.close()
  }
}

export async function storeModel3dPackage(input: {
  /** The provider's temporary link to the ZIP package. */
  sourceUrl: string
  jobId: string
  /** Whose storage the model counts against. */
  userId: string | undefined
  /** The format the run asked for. */
  format: Model3dFormat
  signal?: AbortSignal
}): Promise<StoredModel3d> {
  const { sourceUrl, jobId, userId, format, signal } = input
  const dir = await mkdtemp(join(tmpdir(), "model3d-"))
  try {
    const archivePath = join(dir, "package.zip")
    try {
      await pipeline(
        Readable.from(boundedPublicChunks(sourceUrl, {
          maxBytes: MODEL3D_ARCHIVE_MAX_BYTES, timeoutMs: RESPONSE_TIMEOUT_MS, label: "File", rate: DEFAULT_DOWNLOAD_LIMITS,
          ...(signal ? { signal } : {}),
        })),
        createWriteStream(archivePath, { flags: "wx" }),
      )
    } catch (err) {
      if (err instanceof PublicDownloadTooLargeError) {
        throw new Model3dArchiveError("too_large", `The 3D model package could not be used: it is larger than ${MODEL3D_ARCHIVE_MAX_BYTES / (1024 * 1024)} MB.`)
      }
      throw err
    }
    const archiveBytes = (await stat(archivePath)).size

    const unpackLimit = AbortSignal.timeout(MODEL3D_UNPACK_TIMEOUT_MS)
    const unpackSignal = signal ? AbortSignal.any([signal, unpackLimit]) : unpackLimit
    const file = await open(archivePath, "r")
    let storedPath = archivePath
    try {
      const archive = await readZipDirectory(file, archiveBytes, { maxEntries: MODEL3D_ARCHIVE_MAX_ENTRIES })
      const plan = planModel3dArchive(archive.entries, format, archiveBytes)
      if (plan.kind === "file") {
        storedPath = join(dir, "model.bin")
        await extractZipEntry(file, archive, plan.entry, storedPath, { signal: unpackSignal })
      } else {
        // What a person downloads is a package written here, from the entries
        // the plan accepted: each is unpacked (cut short, a wrong checksum or
        // more bytes than stated is refused), added under the directory's own
        // name, and removed again, so one entry at a time is on disk.
        storedPath = join(dir, "rebuilt.zip")
        const writer = await ZipArchiveWriter.create(storedPath, { scratchDir: dir, maxBytes: MODEL3D_ARCHIVE_MAX_BYTES, signal: unpackSignal })
        try {
          let index = 0
          for (const entry of plan.entries) {
            const unpackedPath = join(dir, `entry-${index++}`)
            await extractZipEntry(file, archive, entry, unpackedPath, { signal: unpackSignal })
            await writer.addFile(entry.name, unpackedPath)
            await rm(unpackedPath, { force: true })
          }
          await writer.finish()
        } finally {
          await writer.close()
        }
      }
    } catch (err) {
      if (err instanceof ZipArchiveError) throw brokenPackage(err)
      if (unpackLimit.aborted && !signal?.aborted) {
        throw new Model3dArchiveError("too_large", "The 3D model package could not be used: unpacking it took too long.")
      }
      throw err
    } finally {
      await file.close()
    }

    const bytes = (await stat(storedPath)).size
    // Judged on the very file that is stored, before it is.
    const glb = format === "glb" ? await inspectGlbFile(storedPath, bytes) : undefined
    if (glb && !glb.previewable) console.warn(`[model3d] ${jobId}: the GLB is delivered as a download only (${glb.reason})`)
    const url = await uploadModelFileToR2(storedPath, jobId, format, userId)
    const output: Model3dJobOutput = {
      ...(model3dIsSingleFile(format) ? { modelUrl: url } : { modelArchiveUrl: url }),
      modelFormat: format,
      modelFileName: model3dFileName(format),
      modelBytes: bytes,
      ...(glb ? { modelPreviewable: glb.previewable } : {}),
    }
    return { url, output }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
