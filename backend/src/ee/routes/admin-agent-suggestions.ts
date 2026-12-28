import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { AGENT_SUGGESTION_KIND } from "../../lib/agent-suggestions.js"
import { supabase } from "../../lib/supabase.js"
import { groupSuggestions, type SuggestionRow } from "../lib/agent-suggestion-groups.js"
import { requireAdmin } from "../middleware/require-admin.js"

/**
 * What connected agents asked for (`send_suggestion`), the similar ones
 * together, with who sent each. Read and marked by the team; nothing here acts
 * on a suggestion.
 */

const ROWS_MAX = 1000
/** Ids in one request to the database, which carries them in its address. */
const IDS_AT_ONCE = 100

const markBody = z.object({
  ids: z.array(z.string().uuid()).min(1).max(ROWS_MAX),
  status: z.enum(["new", "reviewed", "resolved", "dismissed"]),
})

const chunks = <T>(list: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(list.length / IDS_AT_ONCE) }, (_, i) => list.slice(i * IDS_AT_ONCE, (i + 1) * IDS_AT_ONCE))

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null)

/** The accounts' emails; one that cannot be read leaves its email empty rather than failing the page. */
async function emailsOf(rows: readonly SuggestionRow[]): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => (row.user_id ? [row.user_id] : [])))]
  const answers = await Promise.all(chunks(ids).map((part) => (supabase.from("profiles") as any).select("id, email").in("id", part)))
  return new Map(answers.flatMap((answer) => (answer.data ?? []) as Array<{ id: string; email: string }>).map((p) => [p.id, p.email]))
}

export async function adminAgentSuggestionsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/admin/agent-suggestions", { preHandler: requireAdmin }, async (_req, reply) => {
    const { data, error, count } = await (supabase.from("app_reports" as "assets") as any)
      .select("id, title, status, created_at, user_id, payload", { count: "exact" })
      .eq("kind", AGENT_SUGGESTION_KIND)
      .order("created_at", { ascending: false })
      .limit(ROWS_MAX)
    if (error) return reply.status(500).send({ error: { code: "internal_error", message: "The suggestions could not be read." } })
    const rows = (data ?? []) as SuggestionRow[]
    const emails = await emailsOf(rows)
    const groups = groupSuggestions(rows).map((group) => ({
      type: group.type,
      title: group.title,
      status: group.status,
      sent: group.rows.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        userId: row.user_id,
        email: row.user_id ? (emails.get(row.user_id) ?? null) : null,
        details: text(row.payload?.details) ?? "",
        agent: text(row.payload?.agent) ?? text(row.payload?.client),
        tool: text(row.payload?.tool),
        runId: text(row.payload?.runId),
        link: text(row.payload?.link),
      })),
    }))
    return reply.send({ groups, read: rows.length, total: count ?? rows.length })
  })

  app.patch("/v1/admin/agent-suggestions", { preHandler: requireAdmin }, async (req, reply) => {
    const body = markBody.safeParse(req.body ?? {})
    if (!body.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: body.error.issues[0]?.message ?? "Invalid request" } })
    }
    const answers = await Promise.all(
      chunks(body.data.ids).map((ids) =>
        (supabase.from("app_reports" as "assets") as any).update({ status: body.data.status }).eq("kind", AGENT_SUGGESTION_KIND).in("id", ids),
      ),
    )
    if (answers.some((answer) => answer.error)) {
      return reply.status(500).send({ error: { code: "internal_error", message: "The status could not be saved." } })
    }
    return reply.send({ ok: true })
  })
}
