// @test-watches frontend/src/ee/lib/freecut-ai/run/creative.ts
/**
 * A quoted model call's ceiling (run-pricing.ts `llmCeilingChars`, priced as
 * the route's guard prices a body of that length) is at least the hold the
 * route really makes for the call the run sends: the route's own request
 * (`llm-structured-request.ts`), held by `llmHoldBaseCredits`. Built with an
 * instructions text no smaller than the creative pass's whole source file, a
 * schema of its size, and a dense transcript of the video's length in a Latin
 * and a non-Latin script (one token a character). A ceiling below the hold
 * would refuse every agent run's creative pass.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { llmStructuredBody, plannedStructuredCall, prepareStructuredRequest, structuredCompletionRequest } from "../../../../lib/llm-structured-request.js"
import { llmHoldBaseCredits } from "../../../billing/llm-metered.js"
import { llmPrecheckBaseCreditsImpl } from "../../../billing/llm-billing-impl.js"
import { LLM_TEXT_INPUT_MAX } from "@nodaro/shared/models"
import { LLM_ROUTE_MAX_TOKENS, llmCeilingChars } from "../run-pricing.js"

const MODEL = "claude-sonnet-5.5"
const CREATIVE_SOURCE = readFileSync(join(__dirname, "../../../../../../frontend/src/ee/lib/freecut-ai/run/creative.ts"), "utf8")

/** A schema of a creative pass's size: moments, zooms and titles, each a sentence and words. */
const SCHEMA = {
  type: "object",
  properties: Object.fromEntries(
    ["moments", "zooms", "titles", "trailer"].map((key) => [
      key,
      { type: "array", items: { type: "object", properties: { sentence: { type: "integer" }, quote: { type: "string" }, why: { type: "string" }, look: { type: "string" } }, required: ["sentence", "quote"] } },
    ]),
  ),
  required: ["moments"],
}

/** The video's words as the creative pass sends them: a sentence every 4 s, with its index and times. */
function transcript(seconds: number, script: "latin" | "hebrew"): string {
  const words = script === "latin" ? ["conversation", "important", "together", "something", "remember", "because"] : ["שיחה", "חשובה", "ביחד", "משהו", "לזכור", "כי"]
  const lines: string[] = []
  for (let at = 0, i = 0; at < seconds; at += 4, i++) {
    // 3.5 words a second, dense speech.
    const said = Array.from({ length: 14 }, (_, k) => words[(i + k) % words.length]).join(" ")
    lines.push(JSON.stringify({ i, start: at, end: at + 4, text: said }))
  }
  return lines.join("\n")
}

function routeHold(seconds: number, script: "latin" | "hebrew"): number {
  // The route takes at most LLM_TEXT_INPUT_MAX characters of input: a longer video's words are sent cut to it (or refused).
  const input = transcript(seconds, script).slice(0, LLM_TEXT_INPUT_MAX)
  const body = llmStructuredBody.parse({ system: CREATIVE_SOURCE, input, jsonSchema: SCHEMA, schemaName: "creative", llmModel: MODEL })
  const prepared = prepareStructuredRequest(body)
  if (!prepared.ok) throw new Error(JSON.stringify(prepared.error))
  const planned = plannedStructuredCall(structuredCompletionRequest(body, prepared, body.input), prepared.schema, body.schemaName)
  return llmHoldBaseCredits(planned.modelId, { request: planned.request })
}

describe("a quoted model call's ceiling", () => {
  for (const seconds of [60, 600, 3600]) {
    for (const script of ["latin", "hebrew"] as const) {
      it(`is at least the route's hold for a creative pass of ${seconds} s (${script})`, () => {
        const hold = routeHold(seconds, script)
        const ceiling = llmPrecheckBaseCreditsImpl("llm-structured", { llmModel: MODEL }, llmCeilingChars(seconds))
        expect(hold).toBeGreaterThan(0)
        expect(ceiling, `hold ${hold}, ceiling ${ceiling}`).toBeGreaterThanOrEqual(hold)
      })
    }
  }

  it("is never above the hold of the largest request the route accepts", () => {
    expect(llmCeilingChars(86_400)).toBe(LLM_ROUTE_MAX_TOKENS * 3)
  })
})
