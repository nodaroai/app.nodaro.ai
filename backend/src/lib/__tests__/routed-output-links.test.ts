/**
 * A run an alternate route made names only this install's own files in its
 * job's output, and links its own request carried (decided 2026-12-10).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ranOnAlternateRoute, withOwnLinksOnly } from "../routed-output-links.js"

const OURS = "https://cdn.example.com/videos/11111111-2222-4333-8444-555555555555.mp4"
const ROUTE_LINK = "https://files.route.example.com/d/3df86be0?expires=1799505199&key_id=k1&sig=abc"

beforeEach(() => {
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe("ranOnAlternateRoute", () => {
  it("a result the route made, or a row held on a route's kind", () => {
    expect(ranOnAlternateRoute({ provider_kind: "kie-standard" }, { routedVia: "rt:happywan:extend:480p:v" })).toBe(true)
    expect(ranOnAlternateRoute({ provider_kind: "alternate-route" })).toBe(true)
    expect(ranOnAlternateRoute({ provider_kind: "alternate-image-route" }, {})).toBe(true)
  })

  it("never a default-provider run, or one that fell back to it", () => {
    expect(ranOnAlternateRoute({ provider_kind: "kie-standard" })).toBe(false)
    expect(ranOnAlternateRoute({ provider_kind: "pre-task" }, { routedVia: "" })).toBe(false)
    expect(ranOnAlternateRoute({ provider_kind: null }, null)).toBe(false)
    expect(ranOnAlternateRoute({})).toBe(false)
  })
})

describe("withOwnLinksOnly", () => {
  it("leaves the route's link out and keeps every own file and every other field", () => {
    const output = {
      videoUrl: OURS,
      thumbnailUrl: "https://cdn.example.com/images/t.png",
      rawExtensionUrl: ROUTE_LINK,
      smartCuts: [{ boundary: 0, matched: false, psnrDb: null }],
      durationSec: 4.08,
    }
    const { output: kept, dropped } = withOwnLinksOnly(output, { videoUrl: OURS, provider: "happywan-extend" })
    expect(kept).toEqual({
      videoUrl: OURS,
      thumbnailUrl: "https://cdn.example.com/images/t.png",
      smartCuts: [{ boundary: 0, matched: false, psnrDb: null }],
      durationSec: 4.08,
    })
    expect(dropped).toEqual(["rawExtensionUrl"])
    // The input is never changed.
    expect(output.rawExtensionUrl).toBe(ROUTE_LINK)
  })

  it("reaches nested fields and arrays, and names the place, never the link", () => {
    const { output, dropped } = withOwnLinksOnly(
      { a: { b: ROUTE_LINK, c: OURS }, list: [OURS, `${ROUTE_LINK}&x=1`, "plain words"], http: "http://other.example.org/x.mp4" },
      {},
    )
    expect(output).toEqual({ a: { c: OURS }, list: [OURS, null, "plain words"] })
    expect(dropped).toEqual(["a.b", "list[1]", "http"])
    expect(dropped.join(" ")).not.toContain("route.example.com")
  })

  it("an array element left out becomes null, so a parallel array still lines up by index", () => {
    const { output } = withOwnLinksOnly(
      { urls: [ROUTE_LINK, OURS, ROUTE_LINK], durations: [4, 5, 6] },
      {},
    )
    expect(output).toEqual({ urls: [null, OURS, null], durations: [4, 5, 6] })
    expect((output.urls as unknown[]).length).toBe(3)
  })

  it("a sentence that starts like a link is words, not a link, and stays", () => {
    const output = { note: `${ROUTE_LINK} was slow`, spaced: "https://route.example.com/a b", empty: "https://" }
    expect(withOwnLinksOnly(output, {}).output).toBe(output)
  })

  it("a link the caller stored itself (whatever its host) is never left out", () => {
    const stored = "https://storage.other-region.example.net/videos/v.mp4"
    const { output, dropped } = withOwnLinksOnly({ videoUrl: stored, rawExtensionUrl: ROUTE_LINK }, {}, new Set([stored]))
    expect(output).toEqual({ videoUrl: stored })
    expect(dropped).toEqual(["rawExtensionUrl"])
  })

  it("keeps a link the job's own request carried (the person's own audio a draft re-applies)", () => {
    const theirs = "https://media.example.org/voice.mp3"
    const { output, dropped } = withOwnLinksOnly(
      { videoUrl: OURS, draftAudioMux: { kind: "audio-track", audioUrl: theirs }, rawExtensionUrl: ROUTE_LINK },
      { audioUrl: theirs, nested: { refs: [OURS] } },
    )
    expect(output).toEqual({ videoUrl: OURS, draftAudioMux: { kind: "audio-track", audioUrl: theirs } })
    expect(dropped).toEqual(["rawExtensionUrl"])
  })

  it("a link held only in the platform's own notes on the job (the route's records) is not the request's, and is left out", () => {
    const { output, dropped } = withOwnLinksOnly(
      { videoUrl: OURS, rawExtensionUrl: ROUTE_LINK },
      {
        provider: "happywan-extend",
        __alternateRoute: { state: "done", routeId: "rt:x", taskRef: ROUTE_LINK, message: ROUTE_LINK },
        __videoRoute: { env: "staging", nested: { last: ROUTE_LINK } },
        nested: { __imageRouteRun: { at: 1, link: ROUTE_LINK } },
      },
    )
    expect(output).toEqual({ videoUrl: OURS })
    expect(dropped).toEqual(["rawExtensionUrl"])
  })

  it("an output with only own links is returned as it is (the same object)", () => {
    const output = { videoUrl: OURS, kieTaskId: "abc", note: "https in words is not a link" }
    expect(withOwnLinksOnly(output, null).output).toBe(output)
    expect(withOwnLinksOnly(output, null).dropped).toEqual([])
  })

  it("a look-alike of our host is not ours", () => {
    const { dropped } = withOwnLinksOnly(
      { a: "https://cdn.example.com.route.example.com/v.mp4", b: "https://cdn.example.com@route.example.com/v.mp4" },
      {},
    )
    expect(dropped).toEqual(["a", "b"])
  })
})
