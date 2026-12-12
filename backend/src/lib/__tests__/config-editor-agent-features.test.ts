// EDITOR_AGENT_FEATURES: the editor agent features a deployment offers, as a
// comma list of feature names (today `crew`: the crew and show tools and the
// routes they reach; and `runs`: Edit with AI runs an agent starts, with the
// person's own spending limit, and the routes they reach).
//
// Unset means none, so a release that carries a feature changes nothing until
// a deployment lists it. The parse is strict: a name that is not a feature
// refuses to boot, so a typo never leaves a feature off without a word.
import { afterEach, describe, it, expect } from "vitest"
import { config, editorAgentFeatureOn, envSchema } from "../config.js"

const parse = (value: unknown) => envSchema.shape.EDITOR_AGENT_FEATURES.safeParse(value)
const saved = config.EDITOR_AGENT_FEATURES

afterEach(() => {
  config.EDITOR_AGENT_FEATURES = saved
})

describe("EDITOR_AGENT_FEATURES parsing", () => {
  it("is empty when unset: a deployment that never set it offers no editor agent feature", () => {
    const result = parse(undefined)
    expect(result.success).toBe(true)
    expect(result.data).toEqual([])
  })

  it.each([
    ["", []],
    ["   ", []],
    [" , ,", []],
    ["crew", ["crew"]],
    ["CREW", ["crew"]],
    [" Crew ", ["crew"]],
    ["crew,crew", ["crew"]],
    ["crew, ,", ["crew"]],
    ["runs", ["runs"]],
    [" RUNS ", ["runs"]],
    ["crew,runs", ["crew", "runs"]],
    ["runs, crew, runs", ["runs", "crew"]],
  ])("reads %j as %j (a blank line in an env file is unset)", (raw, want) => {
    const result = parse(raw)
    expect(result.success).toBe(true)
    expect(result.data).toEqual(want)
  })

  it.each(["on", "true", "1", "crews", "run", "crew,run", "crew;runs", "crew;show", "all"])("refuses %j: the boot fails rather than guess what was meant", (raw) => {
    expect(parse(raw).success).toBe(false)
  })

  it("a typo stops the whole configuration, naming the setting", () => {
    const result = envSchema.safeParse({ ...process.env, EDITOR_AGENT_FEATURES: "crews" })
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((i) => String(i.path[0]))).toContain("EDITOR_AGENT_FEATURES")
  })

  it("editorAgentFeatureOn reads the list at every use", () => {
    config.EDITOR_AGENT_FEATURES = []
    expect(editorAgentFeatureOn("crew")).toBe(false)
    config.EDITOR_AGENT_FEATURES = ["crew"]
    expect(editorAgentFeatureOn("crew")).toBe(true)
    expect(editorAgentFeatureOn("runs")).toBe(false)
    config.EDITOR_AGENT_FEATURES = ["runs"]
    expect(editorAgentFeatureOn("runs")).toBe(true)
    expect(editorAgentFeatureOn("crew")).toBe(false)
  })
})
