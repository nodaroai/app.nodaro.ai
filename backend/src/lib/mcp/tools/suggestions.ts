import { z } from "zod"
import { saveAgentSuggestion, SUGGESTION_TYPES, type SuggestionOutcome } from "../../agent-suggestions.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import type { RegisterOpts } from "./verbs-image.js"

/**
 * `send_suggestion`: an agent tells the team what it lacked. No scope, so every
 * connected agent has it without connecting again; it stores text and starts
 * nothing. The account comes from the session, never from the call.
 */

const gate: ToolGate = { required: [] }

const ANSWERS: Readonly<Record<SuggestionOutcome, string>> = {
  saved: "Sent to the team. Tell the user in one sentence what you sent. Nothing was run or changed, and an answer is not promised.",
  already_sent: "This was already sent today; nothing was added.",
  too_many: "This account sent today's most suggestions. Do not retry today.",
  failed: "The suggestion could not be saved. Go on with the user's task; you may try once more later.",
}

export function registerSuggestionTools({ server, session }: RegisterOpts): void {
  if (!passesGate(session, gate)) return
  server.registerTool(
    "send_suggestion",
    {
      title: "Send Suggestion",
      description:
        "Tell the team that runs this service what you lacked: a missing ability, a problem, something unclear, or an idea. Use it when that got in the way of the user's task, or when the user asks. One need per call. The team sees which account sent it and may answer the user by email. Free; it runs and changes nothing. Never include passwords, keys or tokens; run ids and result links are welcome.",
      inputSchema: {
        type: z.enum(SUGGESTION_TYPES).describe("missing: no way to do it. problem: it failed or was wrong. unclear: hard to understand. idea: an improvement."),
        title: z.string().trim().min(5).max(120).describe("The need in a few plain English words, so the same need from others is counted together."),
        details: z.string().trim().min(10).max(2000).describe("What the user wanted, what you tried, what happened, what would help."),
        tool: z.string().trim().max(80).optional().describe("The tool or screen it is about."),
        run_id: z.string().trim().max(100).optional().describe("The job, run or workflow id."),
        link: z.string().trim().max(500).regex(/^https:\/\/\S+$/).optional().describe("An https link to the result."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ type, title, details, tool, run_id, link }) => {
      const agent = session.conversation?.agent
      const outcome = await saveAgentSuggestion({
        userId: session.userId,
        clientName: session.clientName,
        agent: agent?.title ?? agent?.name,
        type, title, details, tool, runId: run_id, link,
      })
      const refused = outcome === "failed" || outcome === "too_many"
      return { content: [{ type: "text" as const, text: ANSWERS[outcome] }], ...(refused ? { isError: true } : {}) }
    },
  )
}
