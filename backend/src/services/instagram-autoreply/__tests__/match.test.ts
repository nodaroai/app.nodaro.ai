import { describe, it, expect } from "vitest"
import { firstMatchingRule, keywordsMatch, ruleMatchesComment, ruleMatchesMessage } from "../match.js"
import type { Rule } from "../rules.js"

const rule = (over: Partial<Rule> = {}): Rule => ({
  id: "r1",
  connectionId: "c1",
  name: "Link",
  channel: "instagram",
  trigger: "comment",
  keywords: ["link"],
  matchMode: "contains",
  mediaIds: [],
  publicReply: null,
  dmText: "Here it is",
  dmButton: null,
  active: true,
  createdAt: "",
  updatedAt: "",
  ...over,
})

describe("keywordsMatch", () => {
  it("matches a whole word, case-insensitively, in any script", () => {
    expect(keywordsMatch(rule(), "Send me the LINK please")).toBe(true)
    expect(keywordsMatch(rule(), "linked in")).toBe(false)
    expect(keywordsMatch(rule({ keywords: ["קישור"] }), "אפשר קישור?")).toBe(true)
    expect(keywordsMatch(rule({ keywords: ["free guide"] }), "the  FREE   guide!")).toBe(true)
  })

  it("exact compares the whole text; no keywords answers everything but empty text", () => {
    expect(keywordsMatch(rule({ matchMode: "exact" }), " Link ")).toBe(true)
    expect(keywordsMatch(rule({ matchMode: "exact" }), "link please")).toBe(false)
    expect(keywordsMatch(rule({ keywords: [] }), "anything")).toBe(true)
    expect(keywordsMatch(rule(), "")).toBe(false)
  })
})

describe("rule matching", () => {
  it("a comment rule respects its posts and its switch", () => {
    expect(ruleMatchesComment(rule({ mediaIds: ["m1"] }), { text: "link", mediaId: "m1" })).toBe(true)
    expect(ruleMatchesComment(rule({ mediaIds: ["m1"] }), { text: "link", mediaId: "m2" })).toBe(false)
    expect(ruleMatchesComment(rule({ active: false }), { text: "link" })).toBe(false)
    expect(ruleMatchesComment(rule({ trigger: "dm" }), { text: "link" })).toBe(false)
  })

  it("a DM rule answers messages only", () => {
    expect(ruleMatchesMessage(rule({ trigger: "dm" }), { text: "link" })).toBe(true)
    expect(ruleMatchesMessage(rule(), { text: "link" })).toBe(false)
  })

  it("the first matching rule wins", () => {
    const rules = [rule({ id: "a", keywords: ["price"] }), rule({ id: "b" }), rule({ id: "c" })]
    expect(firstMatchingRule(rules, { text: "link" }, ruleMatchesComment)?.id).toBe("b")
    expect(firstMatchingRule(rules, { text: "hello" }, ruleMatchesComment)).toBeNull()
  })
})
