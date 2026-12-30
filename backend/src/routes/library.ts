import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { supabase } from "../lib/supabase.js"
import { isCloud } from "../lib/config.js"
import { permanentlyDeleteAsset } from "../lib/asset-delete.js"
import { withoutCompanions } from "../lib/asset-companions.js"
import { judgeUrlForRecording } from "../lib/key-ownership.js"
import { checkIsAdmin } from "../lib/admin-check.js"
import { assetSourceColumns, JOB_SOURCES } from "../lib/job-source.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { fillAssetRenderQuality } from "../lib/render-label-fill.js"
import { keptOriginalsOf } from "../lib/video-record-originals.js"
import { embeddedJobCover } from "../lib/job-cover/library-embed.js"
import { ASSET_SEARCH_COLUMNS, searchTextParam, textSearchFilters } from "../lib/text-search.js"
import { cleanAssetName, savedSongName } from "../lib/asset-names.js"
import { favoriteStateOfFiles, isMissingFavoritesSchema } from "../lib/asset-favorites.js"
import { favoritesTablesPresent } from "../lib/favorites-tables.js"
import { LIBRARY_UPLOAD_SOURCES, libraryCountQuery, libraryPageQuery, type LibraryCursor, type LibraryListing } from "../lib/library-listing.js"
import { LIBRARY_APPS } from "../lib/library-made-in.js"

// ============================================================
// Schemas
// ============================================================

const listLibraryQuery = z.object({
  // `model3d`: the 3D model files a job made (decided 2026-12-27), listed as files (name, format, size).
  type: z.enum(["all", "image", "video", "audio", "model3d"]).optional().default("all"),
  // Search: up to five words, each of which must occur in the filename,
  // ignoring case, every character literal (lib/text-search.ts). Blank = no
  // search. `q` is the documented name, shared with the saved-entity lists;
  // `search` is this route's original name, still accepted. A non-blank `q`
  // wins over `search`; a blank one is no `q`, so `search` then applies.
  q: searchTextParam,
  search: searchTextParam,
  limit: z.coerce.number().int().min(1).max(100).optional().default(40),
  cursor: z.string().uuid().optional(),
  owned: z.coerce.boolean().optional().default(false),
  // Origin filter (migration 285). Validated against the shared vocabulary
  // rather than a free string, so a typo is a 400 instead of a silently empty
  // page. Rows predating 285 have source NULL and match no value — they are
  // reachable only by omitting the filter, which is the honest behaviour for
  // "unknown origin".
  source: z.enum(JOB_SOURCES).optional(),
  // Only what a model made, or only the rest: uploads and imports (lib/library-listing.ts).
  uploadSource: z.enum(LIBRARY_UPLOAD_SOURCES).optional(),
  // Only the files made in one app: Flow or Studio (lib/library-made-in.ts).
  madeIn: z.enum(LIBRARY_APPS).optional(),
  // Only the files the caller favorited (`true`) or did not (`false`): a file
  // a job made by its job's favorite while that job is out of the Trash, an
  // upload (or a file whose job is in the Trash) by its own star
  // (lib/asset-favorites.ts). Works with every other filter and the cursor.
  favorited: z.enum(["true", "false"]).optional(),
})

const assetIdParams = z.object({
  id: z.string().uuid(),
})

const saveGeneratedBody = z.object({
  url: safeUrlSchema,
  type: z.enum(["image", "video", "audio"]),
  filename: z.string().max(255).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  isLibraryItem: z.boolean().optional().default(false),
})

/** A row of the listing's query: the columns it selects (`job`: the embedded job, lib/job-cover/library-embed.ts). */
interface LibraryAssetRow {
  readonly id: string
  readonly user_id: string
  readonly type: string
  readonly filename: string | null
  readonly mime_type: string | null
  readonly size_bytes: number | null
  readonly r2_key: string
  readonly r2_url: string
  readonly metadata: Record<string, unknown> | null
  readonly is_library_item: boolean | null
  readonly upload_source: string | null
  readonly source: string | null
  readonly source_detail: string | null
  readonly created_at: string
  readonly job_id: string | null
  readonly job?: unknown
}

/** The `title` of an embedded `job:jobs!job_id(title)`, whichever shape the embed arrived in; null when there is none. */
export function embeddedJobTitle(embed: unknown): string | null {
  const job = (Array.isArray(embed) ? embed[0] : embed) as { title?: unknown } | null | undefined
  return typeof job?.title === "string" && job.title !== "" ? job.title : null
}

/** A listed file as the route answers it; `favorited` absent when it could not be read. */
function toLibraryItem(a: LibraryAssetRow, favorited: boolean | undefined, originalVideoUrl?: string) {
  return {
    id: a.id,
    type: a.type,
    filename: a.filename,
    mimeType: a.mime_type,
    sizeBytes: a.size_bytes,
    url: a.r2_url,
    // A video a job of the caller's made, whose job keeps its untouched
    // original beside this file: that original, as the job's own output names
    // it (what a Download gives; lib/video-record-originals.ts). Absent on
    // every other row, another person's shared item included.
    ...(originalVideoUrl ? { originalVideoUrl } : {}),
    thumbnailUrl: (a.metadata as Record<string, unknown>)?.thumbnail_url ?? null,
    // Without the row's companions (lib/asset-companions.ts): the keys of the
    // job's hidden files, kept for the row's delete and refund, never answered.
    metadata: withoutCompanions(a.metadata),
    isLibraryItem: a.is_library_item ?? false,
    uploadSource: a.upload_source ?? "manual_upload",
    // Origin of the media (migration 285). `null` = created before the
    // column existed; render as "unknown" rather than guessing.
    source: a.source ?? null,
    sourceDetail: a.source_detail ?? null,
    // The job that made the file; `null` for an upload, or once that job's
    // history is deleted (`assets.job_id` is ON DELETE SET NULL).
    jobId: a.job_id ?? null,
    // The name that job's owner gave it (`PATCH /v1/jobs/:id`); null when the
    // job is unnamed, or when there is no job. A to-one embed arrives as an
    // object, but a one-element array is accepted too (the list route's lesson).
    title: embeddedJobTitle(a.job),
    // The job's picture: its owner's cover, else the provider's art; null for an upload.
    coverUrl: embeddedJobCover(a.job),
    // Whether the caller favorited the file (lib/asset-favorites.ts); absent
    // when that could not be read.
    ...(favorited !== undefined ? { favorited } : {}),
    createdAt: a.created_at,
  }
}

/**
 * Where the page after `cursor` starts, or null when the id names no row (the
 * listing then starts at the top, as it always has). Any row's timestamp, a
 * row without a file included: a page served before the files-only rule could
 * end on one, and its cursor still resolves to the rows after it.
 */
async function readLibraryCursor(cursor: string): Promise<LibraryCursor | null> {
  // restricted-read: the cursor's own timestamp, never answered
  const { data: cursorRow } = await supabase
    .from("assets")
    .select("created_at")
    .eq("id", cursor)
    .single()
  return cursorRow ? { id: cursor, createdAt: cursorRow.created_at as string } : null
}

/**
 * Each listed file's favorite flag. A list filtered by it answers the filter's
 * value — the rows came through the same predicate. Otherwise one read for
 * the page; when it fails the flag is left OUT (null) — never `false` for a
 * file that is starred, which a client's next star toggle would then remove.
 */
async function favoritedFlags(
  req: FastifyRequest,
  userId: string,
  rows: readonly LibraryAssetRow[],
  favorited: boolean | undefined,
): Promise<((row: LibraryAssetRow) => boolean) | null> {
  if (favorited !== undefined) return () => favorited
  try {
    const state = await favoriteStateOfFiles(userId, rows)
    return (row) => state.get(row.id) ?? false
  } catch (err) {
    req.log.warn({ err }, "library favorites unavailable: favorited omitted")
    return null
  }
}

/** The `favorited` filter before migration 688 reaches this database. */
function favoritesFilterNotAvailable(reply: FastifyReply) {
  return reply.status(503).send({
    error: { code: "not_available", message: "Filtering the library by favorites is not available on this server yet." },
  })
}

type LibraryQuery = z.infer<typeof listLibraryQuery>

/** What the parsed query asks the listing for. */
function toListing(userId: string, query: LibraryQuery): LibraryListing {
  return {
    userId,
    owned: query.owned,
    type: query.type,
    // One `or=` per word, ANDed with each other, the library rule and the cursor's.
    searchFilters: textSearchFilters(ASSET_SEARCH_COLUMNS, query.q ?? query.search),
    source: query.source,
    uploadSource: query.uploadSource,
    madeIn: query.madeIn,
    favorited: query.favorited === undefined ? undefined : query.favorited === "true",
  }
}

// ============================================================
// Routes
// ============================================================

export async function libraryRoutes(app: FastifyInstance) {
  // GET /v1/library - List user's uploaded assets
  app.get("/v1/library", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = listLibraryQuery.safeParse(req.query)
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: parsed.error.issues[0]?.message ?? "Invalid query",
        },
      })
    }

    const { limit, cursor } = parsed.data
    // One set of filters for the page AND its count (lib/library-listing.ts),
    // so `totalCount` describes the same list. Both keep only the rows that
    // are files (decided 2026-11-12).
    const listing = toListing(userId, parsed.data)
    // The favorites filter reads migration 688's function: until it is here,
    // say so rather than answer a list that is not the one asked for.
    if (listing.favorited !== undefined && !favoritesTablesPresent()) return favoritesFilterNotAvailable(reply)

    const after = cursor ? await readLibraryCursor(cursor) : null
    // The exact count (first page only) runs beside the page: it drives the
    // preview navigation's bounds, so it stays `count: "exact"`.
    const countQuery = cursor ? null : libraryCountQuery(listing)
    const [{ data, error }, countResult] = await Promise.all([libraryPageQuery(listing, limit, after), countQuery ?? Promise.resolve(null)])
    if (error) {
      if (listing.favorited !== undefined && isMissingFavoritesSchema(error)) return favoritesFilterNotAvailable(reply)
      return sendInternalError(reply, req, error, "Failed to load library")
    }
    const totalCount: number | null = countResult?.count ?? null

    // The select is built from parts, so supabase-js cannot infer the row: name it here.
    const rows = (data ?? []) as unknown as LibraryAssetRow[]
    const hasMore = rows.length > limit
    const pageRows = hasMore ? rows.slice(0, limit) : rows
    const nextCursor = hasMore ? pageRows[pageRows.length - 1]?.id ?? null : null

    // A render made before its Preview label was stored carries none on the
    // file: take it from the job that made it — one batched lookup for the page,
    // none when no file needs one (decided 2026-10-05; read-time, never written).
    const items = await fillAssetRenderQuality(pageRows)
    const favoritedOf = await favoritedFlags(req, userId, pageRows, listing.favorited)
    // The kept original beside each listed video, named only to the owner of
    // the job that made it (decided 2026-12-25): a shared item of another
    // person's names none. One read of the caller's own jobs for the page,
    // none when no row is a job's stored video.
    const originals = await keptOriginalsOf(items.map((a) => (a.type === "video" ? a.r2_url : null)), userId)
    const assets = items.map((a) => toLibraryItem(a, favoritedOf ? favoritedOf(a) : undefined, a.type === "video" ? originals.get(a.r2_url) : undefined))

    return { data: assets, nextCursor, ...(totalCount !== null && { totalCount }) }
  })

  // POST /v1/library/:id/promote - Promote asset to shared library (admin only)
  app.post("/v1/library/:id/promote", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = assetIdParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsParsed.error.issues[0]?.message ?? "Invalid asset ID",
        },
      })
    }

    const { id } = paramsParsed.data

    // Only admins can promote
    const isAdmin = await checkIsAdmin(userId)
    if (!isAdmin) {
      return reply.status(403).send({
        error: { code: "forbidden", message: "Only admins can promote assets to the shared library" },
      })
    }

    const { error } = await supabase
      .from("assets")
      .update({ is_library_item: true })
      .eq("id", id)

    if (error) {
      return sendInternalError(reply, req, error, "Failed to promote asset")
    }

    return { success: true }
  })

  // POST /v1/library/:id/demote - Demote asset from shared library (admin only)
  app.post("/v1/library/:id/demote", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = assetIdParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsParsed.error.issues[0]?.message ?? "Invalid asset ID",
        },
      })
    }

    const { id } = paramsParsed.data

    // Only admins can demote
    const isAdmin = await checkIsAdmin(userId)
    if (!isAdmin) {
      return reply.status(403).send({
        error: { code: "forbidden", message: "Only admins can remove assets from the shared library" },
      })
    }

    const { error } = await supabase
      .from("assets")
      .update({ is_library_item: false })
      .eq("id", id)

    if (error) {
      return sendInternalError(reply, req, error, "Failed to demote asset")
    }

    return { success: true }
  })

  // DELETE /v1/library/:id - Remove or permanently delete an asset
  // ?permanent=true → delete R2 file + DB record (used by /library storage page)
  // default         → set in_library=false only (used by workflow Media Library modal)
  app.delete("/v1/library/:id", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const paramsParsed = assetIdParams.safeParse(req.params)
    if (!paramsParsed.success) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: paramsParsed.error.issues[0]?.message ?? "Invalid asset ID",
        },
      })
    }

    const { id } = paramsParsed.data
    const permanent = (req.query as Record<string, string>)?.permanent === "true"

    if (permanent) {
      // Permanent delete: remove R2 file + DB record + update storage
      // restricted-read: a delete's own pre-check; whether a restricted file may be deleted is the evidence hold, a later change
      const { data: asset, error: fetchError } = await supabase
        .from("assets") // tenant-scope-ignore: ownership verified post-fetch below (404 vs 403 are distinct answers)
        // `job_id` and `relay_job_id` are the relay delete rule's inputs
        // (lib/asset-delete.ts): supplying both here answers
        // `resolveAssetProvenance` from this row instead of paying a second
        // `assets` lookup per permanent delete. Behaviour is identical either
        // way — this is the round trip, not the rule.
        .select("id, user_id, r2_key, size_bytes, job_id, relay_job_id")
        .eq("id", id)
        .single()

      if (fetchError || !asset) {
        return reply.status(404).send({
          error: { code: "not_found", message: "Asset not found" },
        })
      }

      if (asset.user_id !== userId) {
        return reply.status(403).send({
          error: { code: "forbidden", message: "You do not own this asset" },
        })
      }

      // The delete itself (cross-table referrer safety, R2 object, row,
      // storage decrement) is the platform's canonical permanent delete,
      // shared with POST /v1/media/delete — see lib/asset-delete.ts.
      // `blockOnOwnJobReferrers: true` keeps this page's semantics: removing
      // a library row must never break the gallery / job-history entry that
      // still reads the same object from jobs.output_data.
      const result = await permanentlyDeleteAsset({
        userId,
        asset,
        blockOnOwnJobReferrers: true,
      })

      if (!result.ok) {
        // Evidence of a complaint stays until the case is closed or the
        // restriction lifted (migration 582): one sentence, no detail.
        if ("held" in result) {
          return reply.status(409).send({ error: { code: "content_held", message: "This file cannot be deleted right now." } })
        }
        return sendInternalError(reply, req, result.dbError, "Failed to delete asset")
      }

      return { success: true }
    }

    // Soft remove: set in_library = false (keeps R2 file and asset record)
    const { error: updateError } = await supabase
      .from("assets")
      .update({ in_library: false })
      .eq("id", id)
      .eq("user_id", userId)

    if (updateError) {
      return sendInternalError(reply, req, updateError, "Failed to remove asset from library")
    }

    return { success: true }
  })

  // POST /v1/library/save-generated - Save a generated asset to the library
  app.post("/v1/library/save-generated", async (req, reply) => {
    const userId = req.userId
    if (!userId) {
      return reply.status(401).send({
        error: { code: "unauthorized", message: "Authentication required" },
      })
    }

    const parsed = saveGeneratedBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { url, type, filename, metadata, isLibraryItem } = parsed.data

    try {
      // Only admins on cloud edition can save to shared library
      if (isLibraryItem) {
        if (!isCloud()) {
          return reply.status(403).send({
            error: {
              code: "forbidden",
              message: "Shared library is only available on cloud edition",
            },
          })
        }

        const isAdmin = await checkIsAdmin(userId)
        if (!isAdmin) {
          return reply.status(403).send({
            error: {
              code: "forbidden",
              message: "Only admins can save to the shared library",
            },
          })
        }
      }

      // Whose file (lib/key-ownership.ts; decided 2026-10-15). A row filed
      // here is one a permanent delete later acts on, so an object on OUR
      // storage is recorded only when the caller provably made it: one of
      // their jobs' outputs, their upload, or a file in their upload folder.
      // The refusal is the same whether or not the object exists. A url
      // elsewhere is not ours to judge and is recorded as it always was —
      // as its own key, which can never name one of our objects.
      const target = await judgeUrlForRecording(userId, url)
      if (target.kind === "refused") {
        req.log.warn({ userId }, "[save-generated] refused: not an object this user made")
        return reply.status(403).send({
          error: {
            code: "forbidden",
            message: "Only a file you generated or uploaded can be saved to your library",
          },
        })
      }
      const r2Key = target.kind === "owned" ? target.key : url
      const r2Url = target.kind === "owned" ? target.url : url

      // Determine filename from URL if not provided
      const resolvedFilename =
        filename ?? r2Url.split("/").pop() ?? `generated-${type}`

      // Determine mime type from type
      const mimeTypeMap: Record<string, string> = {
        image: "image/png",
        video: "video/mp4",
        audio: "audio/mpeg",
      }

      // Already in this user's library? An object of ours is matched by its
      // key, so another spelling of its url finds the same row (the upload's
      // own row, the worker's row for an output); a url elsewhere by itself.
      // restricted-read: a write's own dedup pre-check, answering an id and never the file
      const existingQuery = supabase.from("assets").select("id").eq("user_id", userId)
      const { data: existing, error: existingError } = await (target.kind === "owned"
        ? existingQuery.eq("r2_key", r2Key).limit(1).maybeSingle()
        : existingQuery.eq("r2_url", url).maybeSingle())

      if (existingError) {
        return sendInternalError(reply, req, existingError, "Failed to save asset")
      }

      if (existing) {
        // Asset record exists — just mark it as in_library
        const { error: updateError } = await supabase
          .from("assets")
          .update({ in_library: true })
          .eq("id", existing.id)
          .eq("user_id", userId)

        if (updateError) {
          return sendInternalError(reply, req, updateError, "Failed to save asset")
        }

        return { data: { id: existing.id, isLibraryItem } }
      }

      // A song's take saved from the canvas (its second take is filed only so)
      // is named after its title, read off the caller's own job that made it,
      // as the worker names the first take (lib/asset-names.ts); a name the
      // caller sends is kept.
      const songName =
        type === "audio" && target.kind === "owned" && !cleanAssetName(metadata?.name)
          ? await savedSongName(userId, r2Key, [url, r2Url])
          : undefined

      // Create asset record with in_library = true
      const { data: asset, error: insertError } = await supabase
        .from("assets")
        .insert({
          user_id: userId,
          type,
          filename: resolvedFilename,
          mime_type: mimeTypeMap[type] ?? "application/octet-stream",
          size_bytes: 0,
          r2_key: r2Key,
          r2_url: r2Url,
          // `storedImage` is the upload path's own record of a file it measured: never a caller's to write.
          metadata: { ...withoutCompanions(metadata), ...(songName ? { name: songName } : {}), storedImage: undefined },
          is_library_item: isLibraryItem,
          upload_source: "generated",
          // Which surface saved this into the library (migration 285). There
          // is no job row on this path — the request IS the origin.
          ...assetSourceColumns(req),
          in_library: true,
        })
        .select("id")
        .single()

      if (insertError) {
        return sendInternalError(reply, req, insertError, "Failed to save asset")
      }

      return { data: { id: asset.id, isLibraryItem } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save asset")
    }
  })
}
