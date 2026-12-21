/**
 * What crosses the wire for an agent's export: the panel's report as the
 * server takes it, the command args the tab gets, what the server verifies of
 * a finished export before it keeps it, and the export as an agent reads it.
 *
 * Nothing the tab reports is passed on as it came: its state and reason are
 * codes from closed lists, its numbers are bounded, and the finished video is
 * named only by a Media id the server looked up as the person's own video,
 * made since the export began. Its name, size and kind come from that row,
 * never from the tab. The version the page cut is kept only when the session's
 * project has a version of that number labelled "Exported". The export's view
 * still passes the read allowlist (`tabFieldsForApp`) on its way to an app, as
 * every answer built from what a tab reported does.
 */
import { z } from "zod"
import { RESTRICTED_ASSET_COLUMN } from "../../../lib/content-restrictions-column.js"
import { supabase } from "../../../lib/supabase.js"
import { readProject } from "../editor-projects/rows.js"
import { EXPORTED_LABEL } from "../editor-projects/versions.js"
import { EXPORT_ID_PATTERN, EXPORT_SEQ_MAX, EXPORT_WAIT_S } from "./keys.js"
import {
  EXPORT_QUALITIES,
  EXPORT_SIZES,
  REPORTED_EXPORT_STATES,
  type ExportAsset,
  type ExportRecord,
  type ExportResult,
  type ExportSettings,
} from "./export-store.js"

/** Why an export failed or ended, as the panel may say it: a closed list, never the tab's own words. */
export const EXPORT_REASONS = [
  "storage_full",
  "too_long_for_media",
  "upload_failed",
  "render_failed",
  "codec_unsupported",
  "revision_changed",
  "media_missing",
  "nothing_to_export",
  "export_not_started",
  "page_refused",
  "person_busy",
] as const

/**
 * Why the server itself ended an export (`failed` or `interrupted`, or one
 * that waited too long, `expired`): a closed list too. A tab's refusal of a
 * start is kept as one of these, never as the tab's own code (`endReasonOf`).
 */
export const SERVER_END_REASONS = [
  "not_sent",
  "tab_not_connected",
  "unavailable_here",
  "refused",
  "tab_lost",
  "tab_reloaded",
  "session_ended",
  "export_off",
  "not_answered",
] as const

const TAB_CODE_REASONS: Readonly<Record<string, (typeof EXPORT_REASONS)[number] | (typeof SERVER_END_REASONS)[number]>> = {
  revision_changed: "revision_changed",
  nothing_to_export: "nothing_to_export",
  media_missing: "media_missing",
  export_not_started: "export_not_started",
  export_failed: "page_refused",
  export_unavailable_here: "unavailable_here",
  tab_not_connected: "tab_not_connected",
}

/** The reason an export the server ends for a refusal is kept with: from the closed lists, any other code `refused`. */
export function endReasonOf(code: string): string {
  return Object.hasOwn(TAB_CODE_REASONS, code) ? TAB_CODE_REASONS[code]! : "refused"
}

/** A report is a few numbers and codes: bounded far below this. */
export const EXPORT_REPORT_BODY_LIMIT = 8 * 1024

/** The versions table (`ee/lib/editor-projects/rows.ts`), read here for a version's creation time, which its record does not carry. */
const VERSIONS_TABLE = "editor_project_versions"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A side of a video, in pixels: wide enough for 8K, never a number that is not one. */
const side = z.number().int().min(1).max(16_384)

export const exportReportBody = z
  .object({
    // A report's seq counts up from 1, one a report: far under this. Kept small so Redis and every reader read it exactly.
    seq: z.number().int().min(0).max(EXPORT_SEQ_MAX),
    state: z.enum(REPORTED_EXPORT_STATES),
    progress: z.number().min(0).max(1).optional(),
    // A reason outside the list (a newer panel's) is kept as none, never refused: the report still lands.
    reason: z.enum(EXPORT_REASONS).optional().catch(undefined),
    by: z.enum(["person", "agent"]).optional(),
    assetId: z.string().regex(UUID).optional(),
    version: z.number().int().min(1).max(2_147_483_647).optional(),
    seconds: z.number().min(0).max(86_400).optional(),
    width: side.optional(),
    height: side.optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.state === "done" && body.assetId === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["assetId"], message: "a finished export names its Media file" })
  })
export type ExportReportBody = z.infer<typeof exportReportBody>

export const exportStartBody = z
  .object({
    expectRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    size: z.enum(EXPORT_SIZES).default("project"),
    quality: z.enum(EXPORT_QUALITIES).default("high"),
  })
  .strict()

export const isExportId = (value: string): boolean => EXPORT_ID_PATTERN.test(value)

/** The args of the commands a tab gets. */
export const exportCommandArgs = {
  /** `waitMs`: how long the person has to answer one that waits for them (the server ends it `expired` then; the panel closes its question). */
  start: (exportId: string, expectRevision: number, settings: ExportSettings, awaitingPerson: boolean) => ({
    exportId,
    expectRevision,
    ...settings,
    awaitingPerson,
    ...(awaitingPerson ? { waitMs: EXPORT_WAIT_S * 1000 } : {}),
  }),
  cancel: (exportId: string) => ({ exportId }),
}

/**
 * The export's start is this server's clock; a Media file's and a version's
 * creation are the database's. Both run on network time, so they differ by
 * well under a second; 10 s covers a drift we would see elsewhere first, and
 * keeps a file or version made before the export began out.
 */
export const CLOCK_SKEW_MS = 10_000
const NAME_MAX = 255

interface AssetRow {
  id: string
  type: string | null
  filename: string | null
  size_bytes: number | null
  created_at: string | null
}

/**
 * The finished export's Media file, when `assetId` is a video of `userId`'s
 * made since `since` (ms, less `CLOCK_SKEW_MS`) and not under a content restriction; else null. Its name and size are
 * the row's. That no other export claimed it is held in the report's own step (`export-scripts.ts`). Throws only when
 * the database cannot be read.
 */
export async function verifiedExportAsset(userId: string, assetId: string, since: number, tab: { seconds?: number; width?: number; height?: number }): Promise<ExportAsset | null> {
  if (!UUID.test(assetId)) return null
  const { data, error } = await supabase
    .from("assets")
    // fileless-read: a lookup by id of the person's own row; the address is never read
    .select("id, type, filename, size_bytes, created_at")
    .eq("id", assetId)
    .eq("user_id", userId)
    .is(RESTRICTED_ASSET_COLUMN, null)
    .maybeSingle()
  if (error) throw new Error(`Failed to read the exported file: ${error.message}`)
  const row = data as AssetRow | null
  if (!row || row.type !== "video") return null
  const made = row.created_at ? Date.parse(row.created_at) : Number.NaN
  if (!Number.isFinite(made) || made < since - CLOCK_SKEW_MS) return null
  const name = (row.filename ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim()
  return {
    assetId: row.id,
    name: Array.from(name).slice(0, NAME_MAX).join("") || `export-${row.id.slice(0, 8)}.mp4`,
    bytes: typeof row.size_bytes === "number" && Number.isFinite(row.size_bytes) ? row.size_bytes : null,
    seconds: tab.seconds ?? null,
    width: tab.width ?? null,
    height: tab.height ?? null,
  }
}

/**
 * The version the page cut for a finished export, when the session's project
 * (the person's own) has a version of that number labelled "Exported"; else
 * none, with why. Throws only when the database cannot be read.
 */
export async function verifiedExportVersion(userId: string, projectId: string | null, version: number | undefined, since: number): Promise<Pick<ExportResult, "version" | "versionNote">> {
  if (version === undefined) return { version: null, versionNote: "not_saved" }
  if (!projectId || !UUID.test(projectId) || !(await readProject(userId, projectId))) return { version: null, versionNote: "not_verified" }
  const { data, error } = await supabase.from(VERSIONS_TABLE).select("number, label, created_at").eq("project_id", projectId).eq("number", version).maybeSingle()
  if (error) throw new Error(`Failed to read the exported version: ${error.message}`)
  const record = data as { number: number; label: string; created_at: string | null } | null
  const made = record?.created_at ? Date.parse(record.created_at) : Number.NaN
  // A version labelled Exported, cut since this export began: never an older one.
  if (!record || record.label !== EXPORTED_LABEL || !Number.isFinite(made) || made < since - CLOCK_SKEW_MS) return { version: null, versionNote: "not_verified" }
  return { version: { number: record.number }, versionNote: null }
}

/** How the tab stands, as the server sees it. */
export type ExportTab = "connected" | "tab_away" | "waiting_for_tab" | "ended"

/** An export as an agent reads it (camelCase: the MCP tool spells it its own way). Built only from what the server kept. */
export function exportView(record: ExportRecord, tab: ExportTab): Record<string, unknown> {
  const result = record.result
  return {
    exportId: record.exportId,
    state: record.state,
    ...(record.progress !== null ? { progress: record.progress } : {}),
    ...(record.reason ? { reason: record.reason } : {}),
    ...(record.by ? { by: record.by } : {}),
    tab,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    settings: record.meta.settings,
    expectRevision: record.meta.expectRevision,
    asset: result?.asset ?? null,
    version: result?.version ?? null,
    ...(result?.versionNote ? { versionNote: result.versionNote } : {}),
  }
}
