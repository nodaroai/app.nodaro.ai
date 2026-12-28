import { insertAppReport } from "./app-reports.js"
import { supabase } from "./supabase.js"

/**
 * What a connected agent tells the team: something missing, broken, unclear or
 * worth improving. Kept as `app_reports` rows of one kind and read at
 * /admin/agent-suggestions. It is text only: nothing reads one to act on it.
 *
 * The account is the connection's own, never what the agent wrote, so the team
 * can answer the right person. Run ids and links may be sent; passwords and
 * keys are taken out before anything is stored.
 */

export const AGENT_SUGGESTION_KIND = "agent-suggestion"
export const SUGGESTION_TYPES = ["missing", "problem", "unclear", "idea"] as const
export type SuggestionType = (typeof SUGGESTION_TYPES)[number]
/** Suggestions one account may send in 24 hours. */
export const SUGGESTIONS_PER_DAY = 20

const DAY_MS = 86_400_000
const REMOVED = "[removed]"

const SECRETS: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REMOVED],
  // user:password@ in an address
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]*:[^\s/@]+@/gi, `$1${REMOVED}@`],
  [/\bbearer\s+[\w.~+/=-]{8,}/gi, REMOVED],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g, REMOVED],
  [/\b(?:sk|pk|rk|ndr|whsec|ghp|gho|ghs|ghu|github_pat|glpat|xox[abeoprs]|shp(?:at|ss))[-_][\w-]{8,}/gi, REMOVED],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, REMOVED],
  [/\bAIza[\w-]{30,}/g, REMOVED],
  // "password: x", "api key is x", "token=x", also as a link's query
  [
    /((?:pass(?:word|wd|code|phrase)|pwd|secret|api[ _-]?key|access[ _-]?key|(?:access|refresh|auth|id)?[ _-]?token|signature|סיסמה|סיסמא)["'“”]?\s*(?:[:=]|\bis\b)\s*)["'“”]?[^\s"'“”&,;]+/gi,
    `$1${REMOVED}`,
  ],
]

/** The text without anything that looks like a password or a key. */
export function withoutSecrets(text: string): string {
  return SECRETS.reduce((kept, [pattern, put]) => kept.replace(pattern, put), text)
}

export interface AgentSuggestion {
  readonly userId: string
  /** The connection's name, and what the client says it is. */
  readonly clientName: string
  readonly agent?: string
  readonly type: SuggestionType
  readonly title: string
  readonly details: string
  readonly tool?: string
  readonly runId?: string
  readonly link?: string
}

export type SuggestionOutcome = "saved" | "already_sent" | "too_many" | "failed"

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

export async function saveAgentSuggestion(input: AgentSuggestion, now = Date.now()): Promise<SuggestionOutcome> {
  const title = withoutSecrets(input.title).trim()
  const { data, error } = await (supabase.from("app_reports" as "assets") as any)
    .select("title")
    .eq("kind", AGENT_SUGGESTION_KIND)
    .eq("user_id", input.userId)
    .gte("created_at", new Date(now - DAY_MS).toISOString())
    .limit(SUGGESTIONS_PER_DAY)
  // Unread is not "none sent": the limit holds when it cannot be checked.
  if (error || !Array.isArray(data)) return "failed"
  if (data.some((row: { title: string }) => same(row.title, title))) return "already_sent"
  if (data.length >= SUGGESTIONS_PER_DAY) return "too_many"

  const optional = Object.fromEntries(
    Object.entries({ agent: input.agent, tool: input.tool, runId: input.runId, link: input.link })
      .filter((entry): entry is [string, string] => Boolean(entry[1]))
      .map(([key, value]) => [key, withoutSecrets(value)]),
  )
  const saved = await insertAppReport({
    node: "mcp",
    kind: AGENT_SUGGESTION_KIND,
    title,
    userId: input.userId,
    payload: { type: input.type, details: withoutSecrets(input.details), client: input.clientName, ...optional },
  })
  return saved ? "saved" : "failed"
}
