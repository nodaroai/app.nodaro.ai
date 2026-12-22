import { supabase } from "./supabase.js"
import { FEED_LIVE_JOB_FILTER, MAX_PREVIEWS, previewUrlOf, type SessionPreview, type SessionRow } from "./generation-sessions.js"

type Item = {
  session_id: string
  job_id: string
  removed_at: string | null
  job: { type: string | null; origin: string | null; status: string; thumbnail: string | null }
}

const empty = (): SessionPreview => ({ itemCount: 0, removedCount: 0, previewUrls: [] })

/** The two modes share a session. Reading only its four newest previews
 * misses a mode entirely when its last result is older than those four.
 * Project just the classification and thumbnail fields, across a whole
 * page of owned sessions at once, never the prompts or video payloads. */
export async function videoSessionPreviews(rows: SessionRow[], userId: string) {
  const modes = new Map(rows.map(row => [row.id, { video: empty(), remake: empty() }]))
  const covers = new Map(rows.map(row => [row.id, row.cover_job_id]))
  const size = 500
  if (rows.length) for (let offset = 0; ; offset += size) {
    const { data, error } = await supabase.from("session_items")
      .select("session_id,job_id,removed_at,job:jobs!job_id!inner(status,type:input_data->>type,origin:input_data->>origin,thumbnail:output_data->>thumbnailUrl)")
      .eq("user_id", userId).eq("job.user_id", userId)
      .in("session_id", [...modes.keys()]).is(FEED_LIVE_JOB_FILTER, null).is("job.parent_job_id", null)
      .order("added_at", { ascending: false }).order("job_id", { ascending: false }).order("session_id")
      .range(offset, offset + size - 1)
    if (error) return { modes, error }
    for (const item of (data ?? []) as unknown as Item[]) {
      const { job, session_id: id } = item
      const pair = modes.get(id)
      if (!pair || !job) continue
      const mode = job.type === "cast-swap" || job.origin === "video-remake" ? pair.remake : pair.video
      if (item.removed_at) {
        mode.removedCount++
        continue
      }
      mode.itemCount++
      const cover = covers.get(id) === item.job_id
      if (job.status !== "completed" || (!cover && mode.previewUrls.length >= MAX_PREVIEWS)) continue
      const url = previewUrlOf({ thumbnailUrl: job.thumbnail })
      if (url) mode.previewUrls = (cover ? [url, ...mode.previewUrls] : [...mode.previewUrls, url]).slice(0, MAX_PREVIEWS)
    }
    if (!data || data.length < size) break
  }
  return { modes, error: null }
}
