/**
 * Suggestions from agents, the similar ones together: the same type, and
 * titles that share most of their words. Read-time only, so a better rule
 * needs no change to what is stored.
 */

export type SuggestionStatus = "new" | "reviewed" | "resolved" | "dismissed"

export interface SuggestionRow {
  readonly id: string
  readonly title: string
  readonly status: SuggestionStatus
  readonly created_at: string
  readonly user_id: string | null
  readonly payload: Readonly<Record<string, unknown>> | null
}

export interface SuggestionGroup {
  readonly type: string
  readonly title: string
  readonly status: SuggestionStatus
  /** Newest first. */
  readonly rows: readonly SuggestionRow[]
}

const SMALL_WORDS = new Set("a an and are as at be by can cannot could for from has have how i in is it no not of on or that the there this to was way when with you".split(" "))
/** The share of the two titles' words both have. */
const ALIKE = 0.5

function wordsOf(title: string): ReadonlySet<string> {
  const all = title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const kept = all.filter((word) => !SMALL_WORDS.has(word)).map((word) => (word.length > 3 ? word.replace(/s$/, "") : word))
  return new Set(kept.length > 0 ? kept : all)
}

function alike(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  const shared = [...a].filter((word) => b.has(word)).length
  const either = a.size + b.size - shared
  return either > 0 && shared / either >= ALIKE
}

/**
 * The team's last decision, but one marked done that was sent again since is
 * new again: it did not help everybody.
 */
export function groupStatus(newestFirst: readonly SuggestionRow[]): SuggestionStatus {
  const decided = newestFirst.findIndex((row) => row.status !== "new")
  if (decided < 0) return "new"
  const status = newestFirst[decided]!.status
  return status === "resolved" && decided > 0 ? "new" : status
}

export function groupSuggestions(newestFirst: readonly SuggestionRow[]): SuggestionGroup[] {
  const groups: Array<{ type: string; words: ReadonlySet<string>; rows: SuggestionRow[] }> = []
  for (const row of newestFirst) {
    const type = typeof row.payload?.type === "string" ? row.payload.type : "idea"
    const words = wordsOf(row.title)
    const home = groups.find((group) => group.type === type && alike(group.words, words))
    if (home) home.rows.push(row)
    else groups.push({ type, words, rows: [row] })
  }
  return groups
    .map(({ type, rows }) => ({ type, title: rows[0]!.title, status: groupStatus(rows), rows }))
    .sort((a, b) => b.rows.length - a.rows.length)
}
