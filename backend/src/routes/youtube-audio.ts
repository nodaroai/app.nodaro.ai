// @reads-none reads only the audio and thumbnail yt-dlp writes to the OS temp dir
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { safeUrlSchema, isAllowedSocialVideoUrl } from "../lib/url-validator.js"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promises as fs } from "node:fs"
import { ytProxyOption } from "../providers/video/yt-proxy.js"
import { runYtDlpOptions } from "../providers/video/ytdlp-options-run.js"
import { uploadFileWithKeyToR2, uploadBufferToR2 } from "../lib/storage.js"
import { formatZodError } from "../lib/zod-error.js"
import { isImportRefusal, requireImportAllowed, spendImportConfirmation } from "../lib/import-gate.js"
import { importViaOf } from "../lib/import-via.js"
import { requireAppWriteScope } from "../lib/scope-prehandler.js"

const videoAudioBody = z.object({
  url: safeUrlSchema.refine(
    (url) => isAllowedSocialVideoUrl(url),
    { message: "Must be a link to a video's page" },
  ),
  // The content rights confirmation this import is made under
  // (`POST /v1/content-rights/confirm`): checked and spent before the fetch.
  // Optional until `content_rights_required` is on.
  confirmationId: z.string().uuid().optional(),
})

export async function youtubeAudioRoutes(app: FastifyInstance) {
  // An import lands a file in the account: a connected app needs a scope that lets it write.
  // yt-dlp downloads and encodes in the request (lib/slow-route.ts).
  app.post("/v1/youtube-audio", { preHandler: requireAppWriteScope(), config: { slowRoute: true } }, async (req, reply) => {
    const parsed = videoAudioBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { url, confirmationId } = parsed.data
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }

    // The site's policy and the rights check (reads) come before anything
    // else; the confirmation is spent right before yt-dlp runs, below.
    const rights = { userId, confirmationId, lane: "route" as const, requestId: req.id, via: importViaOf(req), appId: req.appAuthorization?.appId ?? null, authorizationId: req.appAuthorization?.authorizationId ?? null }
    try {
      await requireImportAllowed(url, rights)
    } catch (e) {
      if (isImportRefusal(e)) return reply.status(403).send({ error: { code: e.code, message: e.message } })
      throw e
    }

    // Nothing else can refuse the import now: spend the confirmation, then
    // fetch. Outside the try below: a spend failure that is not a refusal is
    // the server's own error, never a "youtube_error" with its text.
    try {
      await spendImportConfirmation(url, rights)
    } catch (e) {
      if (isImportRefusal(e)) return reply.status(403).send({ error: { code: e.code, message: e.message } })
      throw e
    }

    const outputId = randomUUID()
    // Use %(ext)s template so yt-dlp controls the final extension
    const baseName = `yt-audio-${outputId}`
    const outputTemplate = join(tmpdir(), `${baseName}.%(ext)s`)
    const expectedPath = join(tmpdir(), `${baseName}.mp3`)

    try {
      console.log(`[youtube-audio] Downloading audio from: ${url}`)

      const ytDlpOptions: Record<string, unknown> = {
        extractAudio: true,
        audioFormat: "mp3",
        audioQuality: 0,
        output: outputTemplate,
        noPlaylist: true,
        noCheckCertificates: true,
        preferFreeFormats: true,
        writeThumbnail: true,
        convertThumbnails: "jpg",
        // Route YouTube through the residential proxy when configured — the datacenter IP is
        // bot-blocked. YouTube-scoped + no-op when unset (see `yt-proxy`).
        ...ytProxyOption(url),
        // Use Android client to bypass JS runtime requirement
        extractorArgs: "youtube:player_client=android",
        addHeader: [
          "referer:youtube.com",
          "user-agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        ],
      }
      // `-x --audio-format mp3` runs yt-dlp's own ffmpeg to ENCODE: admitted like any ffmpeg, and stopped
      // with its whole process group at the hold.
      await runYtDlpOptions(url, ytDlpOptions)

      // Find the actual audio file - yt-dlp may use different naming
      let actualPath = expectedPath
      try {
        await fs.access(expectedPath)
      } catch {
        // Search for alternative extensions yt-dlp might produce
        const alternatives = [".m4a", ".webm", ".opus", ".ogg", ".wav"]
        let found = false
        for (const ext of alternatives) {
          const altPath = join(tmpdir(), `${baseName}${ext}`)
          try {
            await fs.access(altPath)
            actualPath = altPath
            found = true
            break
          } catch {
            continue
          }
        }
        if (!found) {
          throw new Error("yt-dlp did not produce an output file")
        }
      }

      // Validate file has content
      const stat = await fs.stat(actualPath)
      if (stat.size === 0) {
        throw new Error("Downloaded audio file is empty")
      }

      console.log(`[youtube-audio] Downloaded to: ${actualPath} (${stat.size} bytes)`)

      // Upload audio to R2 with correct MP3 content type
      const r2Url = await uploadFileWithKeyToR2(actualPath, `audios/yt-${outputId}.mp3`, "audio/mpeg")

      // Cleanup audio temp file
      await fs.unlink(actualPath).catch(() => {})

      // Find and upload thumbnail (yt-dlp writes it alongside audio)
      let thumbnailUrl: string | undefined
      const thumbExtensions = [".jpg", ".webp", ".png"]
      for (const ext of thumbExtensions) {
        const thumbPath = join(tmpdir(), `${baseName}${ext}`)
        try {
          await fs.access(thumbPath)
          const thumbStat = await fs.stat(thumbPath)
          if (thumbStat.size > 0) {
            const thumbBuffer = await fs.readFile(thumbPath)
            const contentType = ext === ".jpg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png"
            const thumbR2Key = `thumbnails/yt-${outputId}${ext}`
            thumbnailUrl = await uploadBufferToR2(thumbBuffer, thumbR2Key, contentType)
            console.log(`[youtube-audio] Uploaded thumbnail to R2: ${thumbnailUrl}`)
          }
          await fs.unlink(thumbPath).catch(() => {})
          break
        } catch {
          continue
        }
      }

      console.log(`[youtube-audio] Uploaded audio to R2: ${r2Url}`)

      return { url: r2Url, thumbnailUrl: thumbnailUrl ?? null }
    } catch (err) {
      // Cleanup on error - try all possible paths
      const audioExts = [".mp3", ".m4a", ".webm", ".opus", ".ogg", ".wav"]
      const thumbExts = [".jpg", ".webp", ".png"]
      for (const ext of [...audioExts, ...thumbExts]) {
        await fs.unlink(join(tmpdir(), `${baseName}${ext}`)).catch(() => {})
      }

      const message = err instanceof Error ? err.message : "Failed to download audio from video"
      console.error(`[youtube-audio] Error: ${message}`)

      return reply.status(500).send({
        error: { code: "youtube_error", message },
      })
    }
  })
}
