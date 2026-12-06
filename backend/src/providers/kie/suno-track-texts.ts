/**
 * What the tracks of a finished Suno task sing, read once from the
 * provider's record of the task (decided 2026-12-05, for Song Mashup).
 *
 * A song made in description mode (Create Music's default) records no lyrics
 * of its own on our side: Suno writes them, and the provider's record holds
 * them per track as `prompt`, beside the style it chose as `tags`. Tracks
 * finished since 2026-12-05 keep both on the job (`sunoTracks[].lyrics` /
 * `.tags`); an older song's are read here. The provider keeps a task's files
 * for 14 days; its record still answered for songs 11 days old (2026-12-05).
 *
 * One request per lane, never a poll: the task is finished. The old music
 * endpoint (`/api/v1/generate/record-info`) knows the tasks made there, the
 * market endpoint (`/api/v1/jobs/recordInfo`) the ones made on it, so the
 * caller names the lane when it knows it, and both are asked when it does
 * not. A failed or unreadable answer is "nothing known", never an error: the
 * caller then transcribes the song instead.
 */
import { config } from "../../lib/config.js"
import { KIE_API_BASE } from "./client.js"
import { providerFetch } from "../egress.js"
import { sunoTrackTextsOf } from "./suno-client.js"
import { sunoMarketTracksOf } from "./suno-market.js"

export interface SunoTrackTexts {
  readonly id: string
  readonly lyrics?: string
  readonly tags?: string
  readonly title?: string
}

export type SunoTaskLane = "old" | "market"

const RECORD_PATHS: Readonly<Record<SunoTaskLane, string>> = {
  old: "/api/v1/generate/record-info",
  market: "/api/v1/jobs/recordInfo",
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
}

async function readRecord(taskId: string, lane: SunoTaskLane): Promise<Record<string, unknown> | undefined> {
  try {
    const res = await providerFetch(
      { provider: "kie", operation: "suno.recordInfo", modelKey: null, body: undefined, dimensions: {} },
      `${KIE_API_BASE}${RECORD_PATHS[lane]}?taskId=${encodeURIComponent(taskId)}`,
      { headers: { Authorization: `Bearer ${config.KIE_API_KEY ?? ""}` }, signal: AbortSignal.timeout(10_000) },
    )
    if (!res.ok) return undefined
    return asRecord(asRecord(await res.json())?.data)
  } catch {
    return undefined
  }
}

function oldLaneTexts(data: Record<string, unknown> | undefined): SunoTrackTexts[] {
  const tracks = asRecord(data?.response)?.sunoData
  if (!Array.isArray(tracks)) return []
  return tracks.flatMap((entry) => {
    const t = asRecord(entry)
    const id = typeof t?.id === "string" ? t.id : undefined
    if (!t || !id) return []
    const title = typeof t.title === "string" && t.title.trim() !== "" ? t.title : undefined
    return [{ id, ...sunoTrackTextsOf(t), ...(title ? { title } : {}) }]
  })
}

function marketLaneTexts(data: Record<string, unknown> | undefined): SunoTrackTexts[] {
  return sunoMarketTracksOf(data).flatMap((t) =>
    t.id ? [{ id: t.id, ...(t.lyrics ? { lyrics: t.lyrics } : {}), ...(t.tags ? { tags: t.tags } : {}), ...(t.title ? { title: t.title } : {}) }] : [],
  )
}

/** The tracks of a finished task with what each sings, or [] when the provider cannot say. */
export async function readSunoTrackTexts(taskId: string, lane?: SunoTaskLane): Promise<readonly SunoTrackTexts[]> {
  if (!config.KIE_API_KEY) return []
  const lanes: readonly SunoTaskLane[] = lane ? [lane] : ["old", "market"]
  for (const l of lanes) {
    const data = await readRecord(taskId, l)
    const texts = l === "old" ? oldLaneTexts(data) : marketLaneTexts(data)
    if (texts.length > 0) return texts
  }
  return []
}
