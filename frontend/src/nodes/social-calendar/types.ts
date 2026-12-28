import type { SocialCalendarMode, SocialCalendarPostSettings, SocialCalendarShape, SocialCalendarWhen } from "@nodaro/render-rules"
import type { FieldMappings, GeneratedResult } from "@/types/nodes"

/** One chosen account. Its name and network are kept for the card; a run reads only the id and the choices. */
export interface CalendarAccount {
  readonly id: string
  readonly name: string
  readonly platform: string
  /** Its next usual hour, the next one on a later day, or as soon as it is ready. */
  readonly when: SocialCalendarWhen
  /** Tall or wide; left out, the shape its network shows best. */
  readonly shape?: SocialCalendarShape
  /** What a publishing step that was moved here had chosen for its post. */
  readonly settings?: SocialCalendarPostSettings
}

/** What a run put on the calendar (backend/src/services/social/calendar-run.ts). */
export interface CalendarPosts {
  readonly version: 1
  readonly posts: ReadonlyArray<{
    readonly accountId: string
    readonly name: string
    readonly platform: string
    readonly status: "draft" | "queued"
    readonly scheduledAt: string | null
    readonly file: "tall" | "wide" | "video" | "picture" | "text"
    readonly waits?: string
  }>
  readonly skipped: ReadonlyArray<{ readonly accountId: string; readonly name: string; readonly reason: "gone" | "network" | "file" }>
}

/** Calendar: the node's data. Every field here is a node setting gen:skills documents. */
export type SocialCalendarData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobProgress?: number
  /** "wait": posts are drafts until approved. "auto": posts are scheduled by the run itself. */
  mode?: SocialCalendarMode
  /** The accounts to publish to. */
  accounts?: readonly CalendarAccount[]
  /** The posts' text. Text wired into Text wins over it. */
  prompt?: string
  /** The clock the accounts' usual hours are read on (an IANA zone); set from the browser. */
  timeZone?: string
  /** The "posts" output: the last run's posts. */
  calendarPosts?: CalendarPosts
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}
