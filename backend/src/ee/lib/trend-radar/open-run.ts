/**
 * The day's run, recorded on the settings row while it is being made (883).
 *
 * One process owns the open run (`run_id`) and keeps it alive with a
 * heartbeat. A run whose heartbeat stopped (its process ended in a deploy) is
 * stale: the next tick continues it under a new id (`claim-run.ts`), and the
 * process that lost it stops at its next candidate. Every write names the run
 * it is about, so two processes never both hold one.
 *
 * Staging runs this code on the shared database before 883 reaches it: with
 * no such columns, a run is untracked (`id: null`) and behaves as before.
 */
import { randomUUID } from "node:crypto"
import { supabase } from "../../../lib/supabase.js"
import { isMissingColumnError } from "../../../lib/postgrest-errors.js"
import type { TrendRadarLastRun } from "./types.js"
import { writeSettings } from "./store.js"

export const RUN_BEAT_MS = 30_000
/** A run with no heartbeat for this long is continued by the next tick. */
export const RUN_STALE_MS = 5 * 60_000
/** Times a day's run is continued automatically before it is closed. */
export const RUN_RESUMES_MAX = 5

export interface OpenRun {
  /** `null`: untracked (the database has no run columns yet). */
  id: string | null
  /** Its day, Israel time. */
  day: string
  /** When it first started (ISO). */
  startedAt: string
  beatAt: string | null
  resumes: number
  /** The day's searches when it first started. */
  searchesBefore: number
}

const SETTINGS_ID = 1
const RUN_COLS = "run_id, run_day, run_started_at, run_beat_at, run_resumes, run_searches_before"
const CLEARED = { run_id: null, run_day: null, run_started_at: null, run_beat_at: null, run_resumes: 0, run_searches_before: 0 }

interface RunRow {
  run_id: string | null
  run_day: string | null
  run_started_at: string | null
  run_beat_at: string | null
  run_resumes: number | null
  run_searches_before: number | null
}

function fail(what: string, error: { message?: string } | null): never {
  throw new Error(`[trend-radar] ${what}: ${error?.message ?? "unknown error"}`)
}

export function isStale(run: OpenRun, now: Date): boolean {
  return !run.beatAt || Date.parse(run.beatAt) < now.getTime() - RUN_STALE_MS
}

function staleFilter(now: Date): string {
  return `run_beat_at.is.null,run_beat_at.lt.${new Date(now.getTime() - RUN_STALE_MS).toISOString()}`
}

/** The open run, or `null` when none is (or the database cannot record one). */
export async function readOpenRun(): Promise<OpenRun | null> {
  const { data, error } = await supabase.from("trend_radar_settings").select(RUN_COLS).eq("id", SETTINGS_ID).maybeSingle()
  if (error) {
    if (isMissingColumnError(error)) return null
    fail("read open run", error)
  }
  const r = data as RunRow | null
  if (!r?.run_id || !r.run_day || !r.run_started_at) return null
  return { id: r.run_id, day: r.run_day, startedAt: r.run_started_at, beatAt: r.run_beat_at, resumes: r.run_resumes ?? 0, searchesBefore: r.run_searches_before ?? 0 }
}

/** Opens a new run; `null` when a live one is open elsewhere. */
export async function openRun(day: string, now: Date, searchesBefore: number): Promise<OpenRun | null> {
  const run: OpenRun = { id: randomUUID(), day, startedAt: now.toISOString(), beatAt: now.toISOString(), resumes: 0, searchesBefore }
  const set = { run_id: run.id, run_day: day, run_started_at: run.startedAt, run_beat_at: run.beatAt, run_resumes: 0, run_searches_before: searchesBefore }
  const take = () =>
    supabase.from("trend_radar_settings").update(set).eq("id", SETTINGS_ID).or(`run_id.is.null,${staleFilter(now)}`).select("id")
  const first = await take()
  if (first.error) {
    if (isMissingColumnError(first.error)) return { ...run, id: null }
    fail("open run", first.error)
  }
  if ((first.data ?? []).length > 0) return run
  // No row changed: a live run is open, or there is no settings row yet.
  const { data: row, error: readError } = await supabase.from("trend_radar_settings").select("id").eq("id", SETTINGS_ID).maybeSingle()
  if (readError) fail("open run", readError)
  if (row) return null
  await writeSettings({})
  const second = await take()
  if (second.error) fail("open run", second.error)
  return (second.data ?? []).length > 0 ? run : null
}

/** Takes over a stale run under a new id; `null` when another process took it first. */
export async function resumeRun(run: OpenRun, now: Date, resumes: number): Promise<OpenRun | null> {
  if (!run.id) return null
  const next: OpenRun = { ...run, id: randomUUID(), beatAt: now.toISOString(), resumes }
  const { data, error } = await supabase
    .from("trend_radar_settings")
    .update({ run_id: next.id, run_beat_at: next.beatAt, run_resumes: resumes })
    .eq("id", SETTINGS_ID)
    .eq("run_id", run.id)
    .or(staleFilter(now))
    .select("id")
  if (error) fail("resume run", error)
  return (data ?? []).length > 0 ? next : null
}

/** Whether the run is still this one's. */
export async function beatRun(run: OpenRun): Promise<boolean> {
  if (!run.id) return true
  const { data, error } = await supabase
    .from("trend_radar_settings")
    .update({ run_beat_at: new Date().toISOString() })
    .eq("id", SETTINGS_ID)
    .eq("run_id", run.id)
    .select("id")
  if (error) fail("beat run", error)
  return (data ?? []).length > 0
}

/** Records the run's report and closes it; `false` when the run was not this one's any more. */
export async function closeRun(run: OpenRun, lastRun: TrendRadarLastRun): Promise<boolean> {
  if (!run.id) {
    await writeSettings({ lastRun, lastRunDate: run.day })
    return true
  }
  const { data, error } = await supabase
    .from("trend_radar_settings")
    .update({ ...CLEARED, last_run: lastRun, last_run_date: run.day, updated_at: new Date().toISOString() })
    .eq("id", SETTINGS_ID)
    .eq("run_id", run.id)
    .select("id")
  if (error) fail("close run", error)
  return (data ?? []).length > 0
}

/** Closes a run that was opened but not started, with no report. */
export async function releaseRun(run: OpenRun): Promise<void> {
  if (!run.id) return
  const { error } = await supabase.from("trend_radar_settings").update(CLEARED).eq("id", SETTINGS_ID).eq("run_id", run.id)
  if (error) fail("release run", error)
}

/** Keeps the run alive while it is made. `held()` turns false once another process took it. */
export function keepRun(run: OpenRun, everyMs: number = RUN_BEAT_MS): { held: () => boolean; stop: () => void } {
  if (!run.id) return { held: () => true, stop: () => undefined }
  let held = true
  let beatAt = Date.now()
  const timer = setInterval(() => {
    beatRun(run).then(
      (ours) => {
        if (ours) beatAt = Date.now()
        else held = false
      },
      // A failed heartbeat is tried again at the next beat. Once none has
      // landed for as long as another process waits before taking the run
      // over, this one lets it go: two never read at once.
      () => {
        if (Date.now() - beatAt >= RUN_STALE_MS - everyMs) held = false
      },
    )
  }, everyMs)
  timer.unref?.()
  return {
    held: () => held,
    stop: () => clearInterval(timer),
  }
}
