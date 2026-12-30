import { describe, expect, it } from "vitest"
import { postRulesProblem } from "../post-rules.js"

const photos = (n: number) => Array.from({ length: n }, () => ({ type: "photo" }))
const video = { type: "video" }

describe("postRulesProblem", () => {
  it.each([
    ["x", "post-tweet", photos(4), false],
    ["x", "post-tweet", photos(5), true],
    ["x", "post-tweet", [...photos(1), video], true],
    ["linkedin", "post-image", photos(20), false],
    ["linkedin", "post-image", photos(21), true],
    ["linkedin", "post-image", [...photos(1), video], true],
    ["linkedin", "post-video", [video], false],
    ["tiktok", "post-image", photos(35), false],
    ["tiktok", "post-image", photos(36), true],
    ["tiktok", "post-video", [video], false],
    ["tiktok", "post-video", photos(2), true],
    ["instagram", "post-carousel", photos(10), false],
  ] as const)("%s %s with %o", (platform, action, media, refused) => {
    expect(postRulesProblem({ platform, action, media }) !== null).toBe(refused)
  })

  it("a first comment is for X and LinkedIn; an empty one is no comment", () => {
    const say = (platform: string, firstComment: string) => postRulesProblem({ platform, action: "post-text", media: [], firstComment })
    expect(say("x", "a")).toBeNull()
    expect(say("linkedin", "a")).toBeNull()
    expect(say("facebook", "a")).toMatch(/X and LinkedIn only/)
    expect(say("facebook", " ")).toBeNull()
  })
})
