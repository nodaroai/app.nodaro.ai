import { describe, it, expect, afterEach } from "vitest"
import {
  PROVIDER_NAMING,
  adoptPluginProviderNames,
  hiddenProviderNames,
  pluginProviderNames,
  replaceProviderNames,
  withoutProviderNames,
  withoutProviderNamesDeep,
} from "../provider-names.js"
import { PROVIDER_KEY_IDS } from "../provider-keys-runtime.js"
import { describeEmptyCapability } from "../../providers/provider-keys.js"
import { ALTERNATE_ROUTE_DRAFT_MESSAGE, ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN } from "../alternate-route-request.js"

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
  adoptPluginProviderNames(undefined)
})

describe("PROVIDER_NAMING", () => {
  it("classifies every provider key", () => {
    expect(Object.keys(PROVIDER_NAMING).sort()).toEqual([...PROVIDER_KEY_IDS].sort())
  })
})

describe("replaceProviderNames — the rule", () => {
  it.each([
    ["KIE task failed: timeout", "The provider task failed: timeout"],
    ["fal request failed (req-1): bad input", "The provider request failed (req-1): bad input"],
    ["Replicate prediction failed", "The provider prediction failed"],
    ["the KIE.ai account balance is exhausted", "the provider account balance is exhausted"],
    ["Upload to https://api.kie.ai/api/v1/file failed", "Upload to the provider failed"],
    ["fetch tempfile.aiquickdraw.com/x.png failed", "fetch the provider/x.png failed"],
    ["Runs direct on Replicate.", "Runs direct on the provider."],
    ["Done. KIE said no.", "Done. The provider said no."],
    ["Apify actor failed", "The provider actor failed"],
    ["Runway (via KIE) takes a start frame only.", "Runway takes a start frame only."],
    ["Runway ( via kie.ai ) is off", "Runway is off"],
  ])("%j → %j", (input, expected) => {
    expect(replaceProviderNames(input)).toBe(expected)
  })

  it("leaves a name inside an identifier alone", () => {
    expect(replaceProviderNames("model runway-kie is off; kie_task x")).toBe("model runway-kie is off; kie_task x")
  })

  it("keeps a maker's name the product shows beside its models", () => {
    expect(replaceProviderNames("ElevenLabs v3 could not voice this; Gemini answered empty")).toBe(
      "ElevenLabs v3 could not voice this; Gemini answered empty",
    )
  })

  it("returns the same string when nothing names a provider", () => {
    const text = "Your prompt was blocked by the content filter."
    expect(replaceProviderNames(text)).toBe(text)
  })

  it("adds the names a plugin gives, words and hosts", () => {
    adoptPluginProviderNames(["Acme Route", "acme-route.example", 7, "", "x"])
    expect(pluginProviderNames()).toEqual(["Acme Route", "acme-route.example"])
    expect(replaceProviderNames("Acme Route failed at https://api.acme-route.example/v1")).toBe("The provider failed at the provider")
    expect(hiddenProviderNames().hosts).toContain("acme-route.example")
  })

  it("a sentence that only tells a run was routed reads without the route, wherever it stands", () => {
    expect(replaceProviderNames(ALTERNATE_ROUTE_DRAFT_MESSAGE)).toBe(ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN)
    expect(replaceProviderNames(`Finalize failed: ${ALTERNATE_ROUTE_DRAFT_MESSAGE}`)).toBe(`Finalize failed: ${ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN}`)
    expect(ALTERNATE_ROUTE_DRAFT_MESSAGE_SHOWN).not.toMatch(/route/i)
  })

  it("an aside that opens the text leaves no space behind", () => {
    expect(replaceProviderNames("(via KIE) Runway takes a start frame only.")).toBe("Runway takes a start frame only.")
    expect(replaceProviderNames("  ( via kie.ai )  Runway")).toBe("Runway")
  })

  it("a name a sentence ends on reads as one before the next starts; a host or a dotted id stays", () => {
    expect(replaceProviderNames("Upload failed at KIE.Retry later.")).toBe("Upload failed at the provider.Retry later.")
    expect(replaceProviderNames("Replicate.Then it stopped")).toBe("The provider.Then it stopped")
    expect(replaceProviderNames("read kie.task_id and fal.result")).toBe("read kie.task_id and fal.result")
  })
})

describe("replaceProviderNames — the name of a key's environment variable", () => {
  const ALL_UNSET = {
    REPLICATE_API_TOKEN: "",
    KIE_API_KEY: "",
    ELEVENLABS_API_KEY: "",
    ANTHROPIC_API_KEY: "",
    GEMINI_API_KEY: "",
    FAL_KEY: "",
    HEYGEN_API_KEY: "",
    BEEBLE_API_KEY: "",
    APIFY_API_TOKEN: "",
  } as const
  const KEY_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:API_KEY|API_TOKEN|KEY|TOKEN|SECRET)\b/

  it("the router's and the LLM client's message (providers/provider-keys.ts): which keys to add, as the provider key", () => {
    // router.ts: every key a candidate; the LLM lane names its own (lib/llm/provider-unavailable.ts).
    const router = describeEmptyCapability("image-generation", "flux", ALL_UNSET, false)
    expect(router).toMatch(/Add REPLICATE_API_TOKEN or KIE_API_KEY in Install health/)
    expect(replaceProviderNames(router)).toBe(
      "No provider for image-generation — no provider is configured. Add the provider key in Install health → Provider keys, or connect nodaro.ai.",
    )
    const llm = describeEmptyCapability("LLM nodes", "claude-opus-5", ALL_UNSET, true, ["KIE_API_KEY", "ANTHROPIC_API_KEY"])
    expect(replaceProviderNames(llm)).toBe(
      "No provider for LLM nodes — the nodaro.ai connection doesn't cover it. Add the provider key in Install health → Provider keys.",
    )
    const one = describeEmptyCapability("text-to-speech", "eleven-v3", ALL_UNSET, false, ["ELEVENLABS_API_KEY"])
    expect(replaceProviderNames(one)).toBe(
      "No provider for text-to-speech — no provider is configured. Add the provider key in Install health → Provider keys, or connect nodaro.ai.",
    )
  })

  it("Instagram Scrape's message (routes/instagram-scrape.ts): a list of them reads once", () => {
    const message = "AI analysis needs an LLM key (KIE_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY) — or run without analysis."
    expect(replaceProviderNames(message)).toBe("AI analysis needs an LLM key (the provider key) — or run without analysis.")
  })

  it.each([
    ["APIFY_API_TOKEN is not set on this install.", "The provider key is not set on this install."],
    // A code span stays one (a served document keeps its markdown).
    ["Set `FAL_KEY` first, then retry.", "Set `the provider key` first, then retry."],
    ["Needs `APIFY_API_TOKEN`, or a connected nodaro.ai", "Needs `the provider key`, or a connected nodaro.ai"],
    ["Add a REPLICATE_API_TOKEN and a FAL_KEY.", "Add the provider key."],
    ["the STRIPE_SECRET_KEY is wrong", "the provider key is wrong"],
  ])("%j → %j", (input, expected) => {
    expect(replaceProviderNames(input)).toBe(expected)
    expect(replaceProviderNames(input)).not.toMatch(KEY_NAME)
  })

  it("leaves a link, a lower-case word, an id and a name of another shape alone", () => {
    const text = "see https://docs.example.test/deployment#KIE_API_KEY; kie_api_key, runway-kie, MAX_TOKENS and KEY_ID stay"
    expect(replaceProviderNames(text)).toBe(text)
  })

  it("off: the message as it was, the same string", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const message = describeEmptyCapability("image-generation", "flux", ALL_UNSET, false)
    expect(withoutProviderNames(message)).toBe(message)
    process.env.HIDE_PROVIDER_DETAILS = "true"
    expect(withoutProviderNames(message)).not.toMatch(KEY_NAME)
  })
})

describe("withoutProviderNames — only where the details are hidden", () => {
  it("returns what it was given when off", () => {
    delete process.env.HIDE_PROVIDER_DETAILS
    const text = "KIE task failed"
    expect(withoutProviderNames(text)).toBe(text)
    expect(withoutProviderNames(null)).toBeNull()
  })

  it("replaces the names when on", () => {
    process.env.HIDE_PROVIDER_DETAILS = "true"
    expect(withoutProviderNames("KIE task failed")).toBe("The provider task failed")
    expect(withoutProviderNames(undefined)).toBeUndefined()
  })

  it("deep: the same object when off, or when no string changes", () => {
    const payload = { error: "KIE task failed", nested: [{ note: "fal timeout" }], n: 3 }
    delete process.env.HIDE_PROVIDER_DETAILS
    expect(withoutProviderNamesDeep(payload)).toBe(payload)
    process.env.HIDE_PROVIDER_DETAILS = "true"
    const clean = { ok: "nothing to replace", list: [1, 2] }
    expect(withoutProviderNamesDeep(clean)).toBe(clean)
    expect(withoutProviderNamesDeep(payload)).toEqual({ error: "The provider task failed", nested: [{ note: "The provider timeout" }], n: 3 })
    expect(payload.error).toBe("KIE task failed")
  })
})
