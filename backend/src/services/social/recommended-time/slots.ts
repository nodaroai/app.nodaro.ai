/**
 * The hours a post is recommended to go out at, by network.
 *
 * Every hour is the wall clock of the AUDIENCE, wherever it is: the same hours
 * serve every country. `days`: 0 = Sunday; `start` is inside the slot, `end`
 * is not. `score` only ranks slots: it measures nothing and is never shown.
 *
 * Any change to the slots gets a new version: a post keeps the version its
 * hour came from.
 */
export interface Slot {
  readonly network: string
  /** YouTube only: a long video or a Short. */
  readonly format?: "long" | "short"
  readonly days: readonly number[]
  readonly start: string
  readonly end: string
  readonly score: number
}

export const SLOT_TABLE_VERSION = "2026-12-29"

export const SLOTS: readonly Slot[] = [
  { network: "instagram", days: [6], start: "19:00", end: "22:00", score: 90 },
  { network: "instagram", days: [0], start: "19:00", end: "22:00", score: 80 },
  { network: "instagram", days: [1, 2, 3, 4], start: "18:00", end: "21:00", score: 75 },
  { network: "instagram", days: [3, 4], start: "12:00", end: "14:00", score: 65 },
  { network: "instagram", days: [5], start: "18:00", end: "21:00", score: 50 },
  { network: "facebook", days: [0], start: "19:00", end: "22:00", score: 90 },
  { network: "facebook", days: [6], start: "19:00", end: "22:00", score: 70 },
  { network: "facebook", days: [2, 3, 4], start: "12:00", end: "14:00", score: 65 },
  { network: "facebook", days: [1, 5], start: "12:00", end: "14:00", score: 50 },
  { network: "linkedin", days: [3], start: "14:00", end: "17:00", score: 85 },
  { network: "linkedin", days: [5], start: "13:00", end: "16:00", score: 80 },
  { network: "linkedin", days: [2, 4], start: "13:00", end: "16:00", score: 75 },
  { network: "linkedin", days: [1], start: "13:00", end: "15:00", score: 50 },
  { network: "x", days: [2, 3], start: "09:00", end: "12:00", score: 85 },
  { network: "x", days: [4], start: "09:00", end: "12:00", score: 80 },
  { network: "x", days: [2, 3, 4], start: "12:00", end: "15:00", score: 65 },
  { network: "x", days: [1, 5], start: "09:00", end: "12:00", score: 60 },
  { network: "tiktok", days: [6], start: "19:00", end: "22:00", score: 85 },
  { network: "tiktok", days: [0, 1, 2, 4, 5], start: "18:00", end: "21:00", score: 75 },
  { network: "tiktok", days: [3], start: "18:00", end: "21:00", score: 60 },
  { network: "youtube", format: "long", days: [0], start: "09:00", end: "12:00", score: 85 },
  { network: "youtube", format: "long", days: [5], start: "12:00", end: "14:00", score: 70 },
  { network: "youtube", format: "long", days: [2], start: "09:00", end: "12:00", score: 65 },
  { network: "youtube", format: "long", days: [1], start: "09:00", end: "12:00", score: 60 },
  { network: "youtube", format: "long", days: [4], start: "17:00", end: "20:00", score: 55 },
  { network: "youtube", format: "short", days: [5], start: "18:00", end: "21:00", score: 80 },
  { network: "youtube", format: "short", days: [6], start: "18:00", end: "21:00", score: 75 },
  { network: "youtube", format: "short", days: [4], start: "18:00", end: "21:00", score: 70 },
  { network: "youtube", format: "short", days: [0, 1, 2, 3], start: "18:00", end: "21:00", score: 50 },
]
