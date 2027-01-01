// @test-units-by-name prices the lip-sync, text-to-speech and llm-chat nodes it names, at Kling Avatar's own rows
/**
 * A voice in a listing is priced at the words it speaks, where the listing can
 * read them, and so is the Lip Sync it drives:
 *
 *  1. a template's voice that an AI text node writes for speaks the line saved in
 *     the template, not the most that node can write; an app keeps that bound;
 *  2. every Lip Sync model priced by its audio's length reads such a voice by its
 *     script, not only those with a rate per second.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"

const { flag, settings } = vi.hoisted(() => ({
  flag: { on: true },
  settings: { cost_markup_percent: 0, service_margin_percent: {} as Record<string, number> },
}))

// No model_pricing rows: every price falls back to STATIC_CREDIT_COSTS.
function modelPricingQuery() {
  const query = {
    select: () => query,
    order: () => query,
    eq: () => query,
    single: async () => ({ data: null, error: { code: "PGRST116" } }),
    range: async () => ({ data: [], error: null }),
  }
  return query
}
vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (table: string) => {
      if (table !== "model_pricing") throw new Error(`unexpected table ${table}`)
      return modelPricingQuery()
    },
  },
}))
vi.mock("@/lib/app-settings.js", () => ({ getAppSettings: async () => settings }))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/config.js")>()
  return { ...orig, hasCredits: () => true, speechLengthPricingEnabled: () => flag.on }
})

import { buildLipSyncCreditId, estimateScriptDurationSec } from "@nodaro/shared/credits"
import { STATIC_CREDIT_COSTS, estimateWorkflowListingCredits, invalidateModelPricingCache } from "../credits.js"
import { withSavedLines } from "../../../lib/template-saved-lines.js"

beforeEach(() => invalidateModelPricingCache())

type N = { id: string; type: string; data: Record<string, unknown> }
const LINE = "Honestly? I tried it once, and now my whole street wants to know where I got it from."
const writer = (data: Record<string, unknown> = {}): N => ({ id: "llm", type: "llm-chat", data: { ...data } })
const voice = (data: Record<string, unknown> = {}): N => ({ id: "tts", type: "text-to-speech", data: { textSource: "connected", directText: "", provider: "elevenlabs-turbo", ...data } })
const lips: N = { id: "lips", type: "lip-sync", data: { provider: "kling-avatar" } }
const wires = [
  { source: "llm", target: "tts", sourceHandle: "text", targetHandle: "prompt" },
  { source: "tts", target: "lips", sourceHandle: "audio", targetHandle: "audio" },
]
const listed = async (nodes: N[], publishType: "template" | "app", edges = wires) => (await estimateWorkflowListingCredits(nodes, edges, { publishType })).preview
/** What the Lip Sync adds to the listing. */
const lipsOf = async (nodes: N[], publishType: "template" | "app") => (await listed([...nodes, lips], publishType)) - (await listed(nodes, publishType, wires.slice(0, 1)))

describe("a template's voice that an AI text node writes for", () => {
  it("is listed at the line saved in the template, and so is its Lip Sync", async () => {
    const saved = await lipsOf([writer({ generatedText: LINE }), voice()], "template")
    const spoken = await lipsOf([writer({ generatedText: LINE }), voice({ textSource: "direct", directText: LINE })], "template")
    expect(saved).toBe(spoken)
    expect(saved).toBeLessThanOrEqual(STATIC_CREDIT_COSTS[buildLipSyncCreditId("kling-avatar", 15)]!)
  })

  it("is listed at the most the node can write while the template holds no line", async () => {
    const none = await lipsOf([writer(), voice()], "template")
    expect(none).toBeGreaterThan(10 * (await lipsOf([writer({ generatedText: LINE }), voice()], "template")))
  })

  it("keeps that bound in an app, whose user brings words of their own", async () => {
    expect(await listed([writer({ generatedText: LINE }), voice(), lips], "app")).toBe(await listed([writer(), voice(), lips], "app"))
  })
})

describe("a Lip Sync priced by its audio's length, on a voice whose script the listing reads", () => {
  it("is listed at the seconds the script takes, in an app too", async () => {
    const seconds = estimateScriptDurationSec(LINE)
    const short = await lipsOf([writer(), voice({ textSource: "direct", directText: LINE })], "app")
    const long = await lipsOf([writer(), voice({ textSource: "direct", directText: LINE.repeat(10) })], "app")
    expect(seconds).toBeLessThan(15)
    expect(short).toBeLessThanOrEqual(STATIC_CREDIT_COSTS[buildLipSyncCreditId("kling-avatar", 15)]!)
    expect(long).toBeGreaterThan(short)
  })
})

describe("withSavedLines", () => {
  const read = (nodes: N[], caps?: Record<string, number | null>, edges = wires) => withSavedLines(nodes, edges, caps).find((n) => n.id === "tts")!.data

  it("takes the longest line of a node that ran once a row", () => {
    expect(read([writer({ generatedText: "b", __listResults: ["a", LINE, "b"] }), voice()]).directText).toBe(LINE)
  })

  it("leaves a voice whose words are its own, an input or mapped, and one with several texts wired in", () => {
    const own = voice({ textSource: "direct", directText: "Mine." })
    expect(read([writer({ generatedText: LINE }), own])).toBe(own.data)
    const plain = voice()
    expect(read([writer({ generatedText: LINE }), plain], { "tts:directText": null })).toBe(plain.data)
    const mapped = voice({ fieldMappings: { directText: { source: "llm" } } })
    expect(read([writer({ generatedText: LINE }), mapped])).toBe(mapped.data)
    expect(read([writer({ generatedText: LINE }), plain], undefined, [...wires, { source: "other", target: "tts", sourceHandle: "text", targetHandle: "prompt" }])).toBe(plain.data)
  })

  it("changes nothing of the graph it is given", () => {
    const nodes = [writer({ generatedText: LINE }), voice()]
    const before = structuredClone(nodes)
    withSavedLines(nodes, wires)
    expect(nodes).toEqual(before)
  })
})
