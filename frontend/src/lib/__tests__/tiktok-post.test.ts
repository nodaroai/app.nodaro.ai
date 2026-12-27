import { describe, expect, it } from "vitest"
import type { MessageKey } from "@/lib/i18n"
import type { SocialPostData } from "@/types/nodes"
import { isTiktokPost, tiktokPostProblem } from "../tiktok-post"

describe("tiktokPostProblem", () => {
  it.each<[Pick<SocialPostData, "tiktok" | "privacy">, MessageKey | null]>([
    [{}, "cfgext.ttNeedPrivacy"],
    [{ tiktok: { privacy: "public" } }, null],
    [{ privacy: "public" }, "cfgext.ttNeedPrivacy"],
    [{ tiktok: { privacy: "public", discloseContent: true } }, "cfgext.ttNeedDisclosure"],
    [{ tiktok: { privacy: "public", discloseContent: true, yourBrand: true } }, null],
    [{ tiktok: { privacy: "private", discloseContent: true, brandedContent: true } }, "cfgext.ttBrandedNotPrivate"],
    [{ tiktok: { privacy: "friends", discloseContent: true, brandedContent: true } }, null],
    [{ tiktok: { privacy: "private", brandedContent: true } }, null],
  ])("%j -> %s", (data, problem) => {
    expect(tiktokPostProblem(data)).toBe(problem)
  })
})

it("knows a TikTok post on its own node and on the shared one", () => {
  expect(isTiktokPost("tiktok-post", undefined)).toBe(true)
  expect(isTiktokPost("publish-social", "tiktok")).toBe(true)
  expect(isTiktokPost("publish-social", "x")).toBe(false)
  expect(isTiktokPost("social-search", "tiktok")).toBe(false)
})
