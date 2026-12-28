import { beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"

vi.mock("../../../agent-suggestions.js", async (orig) => ({ ...(await orig<object>()), saveAgentSuggestion: vi.fn() }))

import { saveAgentSuggestion } from "../../../agent-suggestions.js"
import { newSession } from "../../session.js"
import { registerSuggestionTools } from "../suggestions.js"
import { buildServer, callTool, listTools } from "./_helpers.js"

const ARGS = { type: "problem", title: "Long video fails", details: "It failed three times with no reason.", run_id: "run-1" }

function setup() {
  const server = buildServer()
  registerSuggestionTools({ server, session: newSession({ userId: "u1", scopes: [], clientName: "Grok" }), fastify: Fastify() })
  return server
}

beforeEach(() => vi.mocked(saveAgentSuggestion).mockReset())

describe("send_suggestion", () => {
  it("is there for a connection with no scope at all", async () => {
    expect((await listTools(setup())).map((tool) => tool.name)).toEqual(["send_suggestion"])
  })

  it("sends as the session's account, whatever the call says", async () => {
    vi.mocked(saveAgentSuggestion).mockResolvedValue("saved")
    const res = await callTool(setup(), "send_suggestion", { ...ARGS, userId: "someone-else" })
    expect(res.isError).toBeFalsy()
    expect(saveAgentSuggestion).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", clientName: "Grok", type: "problem", runId: "run-1" }))
  })

  it.each(["too_many", "failed"] as const)("says so when it was not kept (%s)", async (outcome) => {
    vi.mocked(saveAgentSuggestion).mockResolvedValue(outcome)
    expect((await callTool(setup(), "send_suggestion", ARGS)).isError).toBe(true)
  })
})
