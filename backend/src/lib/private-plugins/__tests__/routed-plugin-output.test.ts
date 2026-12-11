/**
 * What a plugin's routed run may leave where the job's owner reads it
 * (decided 2026-12-10): its route links and task ids are held under a
 * server-only key, and the plugin reads them back unchanged.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ROUTE_HELD_KEY,
  _resetRoutedPluginJobsForTests,
  isRouteTaskId,
  noteRoutedPluginJob,
  pluginJobUsedRoute,
  pluginOutputToWrite,
  withRouteValuesHeld,
  withRouteValuesRestored,
  withoutRouteHeld,
} from "../routed-plugin-output.js"
import { withoutServerOnlyKeys } from "../../job-output-visibility.js"

const OURS = "https://cdn.example.com/videos/11111111-2222-4333-8444-555555555555.mp4"
const ROUTE_LINK = "https://files.route.example.com/d/3df86be0?expires=1799505199&key_id=k1&sig=abc"
const ROUTE_TASK = "alt:r:cnQtMQ.c2VnLTE:task-ref-1"
const KIE_LINK = "https://tempfile.provider.example.org/v/abc.mp4"

/** A Generate Video Pro checkpoint after two routed segments. */
function proCheckpoint(): Record<string, unknown> {
  return {
    pro: {
      version: 1,
      segments: [
        { index: 0, taskId: ROUTE_TASK, providerUrl: ROUTE_LINK, r2Url: OURS, routeSend: { key: "k0" } },
        { index: 1, taskId: `${ROUTE_TASK}-2`, providerUrl: `${ROUTE_LINK}&n=2`, r2Url: null },
      ],
      clipUrls: [OURS, ROUTE_LINK],
    },
    __proResume: { at: 3, link: ROUTE_LINK },
    note: "kept as it is",
  }
}

beforeEach(() => {
  vi.stubEnv("R2_PUBLIC_URL", "https://cdn.example.com")
  vi.stubEnv("R2_PUBLIC_FALLBACK_DOMAIN", "")
  _resetRoutedPluginJobsForTests()
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe("isRouteTaskId", () => {
  it("a routed job's or a plugin segment's route id, and nothing else", () => {
    expect(isRouteTaskId(ROUTE_TASK)).toBe(true)
    expect(isRouteTaskId("alt:abc")).toBe(true)
    expect(isRouteTaskId("alt-image:abc")).toBe(true)
    expect(isRouteTaskId("4f9a1c0e2b")).toBe(false)
    expect(isRouteTaskId("salt:abc")).toBe(false)
    expect(isRouteTaskId("alt: a cat on a mat")).toBe(false)
    expect(isRouteTaskId(7)).toBe(false)
  })
})

describe("withRouteValuesHeld", () => {
  it("takes every route link and task id out of what the owner reads, and keeps them under the server-only key", () => {
    const input = proCheckpoint()
    const held = withRouteValuesHeld(input, { prompt: "a cat" })
    // What any job read returns (top-level `__` keys dropped) names neither.
    const visible = JSON.stringify(withoutServerOnlyKeys(held))
    expect(visible).not.toContain("route.example.com")
    expect(visible).not.toContain("alt:")
    expect(withoutServerOnlyKeys(held)).toEqual({
      pro: {
        version: 1,
        // An object key is removed; an array element becomes null, so indexes still line up.
        segments: [
          { index: 0, r2Url: OURS, routeSend: { key: "k0" } },
          { index: 1, r2Url: null },
        ],
        clipUrls: [OURS, null],
      },
      note: "kept as it is",
    })
    // The plugin's own server-only state is left as it is.
    expect(held.__proResume).toEqual({ at: 3, link: ROUTE_LINK })
    expect(held[ROUTE_HELD_KEY]).toBeDefined()
    // The input is never changed.
    expect(input).toEqual(proCheckpoint())
  })

  it("keeps a link the job's request carried", () => {
    const theirs = "https://media.example.org/voice.mp3"
    const held = withRouteValuesHeld({ audioUrl: theirs, providerUrl: ROUTE_LINK }, { voice: { url: theirs } })
    expect(withoutServerOnlyKeys(held)).toEqual({ audioUrl: theirs })
  })

  it("held values come back exactly where the plugin put them", () => {
    const input = proCheckpoint()
    expect(withRouteValuesRestored(withRouteValuesHeld(input, {}))).toEqual(input)
  })

  it("holding twice changes nothing (a write after a restored read)", () => {
    const once = withRouteValuesHeld(proCheckpoint(), {})
    expect(withRouteValuesHeld(once, {})).toEqual(once)
  })

  it("is written with nothing held too, so a later write still knows the job used the route", () => {
    const held = withRouteValuesHeld({ videoUrl: OURS }, {})
    expect(held).toEqual({ videoUrl: OURS, [ROUTE_HELD_KEY]: { v: 1, held: [] } })
    expect(pluginJobUsedRoute("another-process-job", held)).toBe(true)
  })
})

describe("withRouteValuesRestored", () => {
  it("an output with nothing held is returned as it is", () => {
    const output = { videoUrl: OURS }
    expect(withRouteValuesRestored(output)).toBe(output)
    expect(withRouteValuesRestored(null)).toBeNull()
  })

  it("a value the plugin since replaced is not put back over it", () => {
    const held = withRouteValuesHeld({ a: { providerUrl: ROUTE_LINK }, list: [ROUTE_LINK] }, {})
    const rewritten = { ...held, a: { providerUrl: OURS }, list: [OURS] }
    expect(withRouteValuesRestored(rewritten)).toEqual({ a: { providerUrl: OURS }, list: [OURS] })
  })

  it("a held place that no longer exists is skipped", () => {
    const held = withRouteValuesHeld({ pro: { segments: [{ providerUrl: ROUTE_LINK }] } }, {})
    expect(withRouteValuesRestored({ ...held, pro: null })).toEqual({ pro: null })
  })
})

describe("withoutRouteHeld", () => {
  it("drops the held key and gives nothing back", () => {
    const held = withRouteValuesHeld({ a: { providerUrl: ROUTE_LINK }, b: 1 }, {})
    expect(withoutRouteHeld(held)).toEqual({ a: {}, b: 1 })
    const plain = { b: 1 }
    expect(withoutRouteHeld(plain)).toBe(plain)
  })
})

describe("pluginOutputToWrite", () => {
  it("holds only what the output names: a value the row held that the output dropped stays gone", () => {
    const stored = withRouteValuesHeld({ pro: { segments: [{ taskId: ROUTE_TASK, r2Url: OURS }] }, gone: { providerUrl: ROUTE_LINK } }, {})
    const written = pluginOutputToWrite("job-9", { pro: { segments: [{ r2Url: OURS }] }, extra: 1 }, { request: {}, stored })
    expect(withoutServerOnlyKeys(written)).toEqual({ pro: { segments: [{ r2Url: OURS }] }, extra: 1 })
    expect(withRouteValuesRestored(written)).toEqual({ pro: { segments: [{ r2Url: OURS }] }, extra: 1 })
  })

  it("a run that never touched the route is written exactly as given (provider links included)", () => {
    const output = { pro: { segments: [{ taskId: "4f9a1c0e2b", providerUrl: KIE_LINK }] } }
    expect(pluginOutputToWrite("job-1", output, { request: {} })).toBe(output)
  })

  it("a job the toolkit handed a routed result holds every foreign link, the default provider's too", () => {
    noteRoutedPluginJob("job-2")
    const out = pluginOutputToWrite("job-2", { pro: { segments: [{ taskId: "4f9a1c0e2b", providerUrl: KIE_LINK }] } }, { request: {} })
    expect(JSON.stringify(withoutServerOnlyKeys(out))).not.toContain("provider.example.org")
    // A default provider's task id is not the route's, and stays.
    expect(withoutServerOnlyKeys(out)).toEqual({ pro: { segments: [{ taskId: "4f9a1c0e2b" }] } })
  })

  it("decides by content when this process never saw the run (a restart): a route task id written or stored", () => {
    const written = pluginOutputToWrite("job-3", { segs: [{ taskId: ROUTE_TASK, providerUrl: ROUTE_LINK }] }, { request: {} })
    expect(JSON.stringify(withoutServerOnlyKeys(written))).not.toContain("route.example.com")
    const stored = withRouteValuesHeld({ x: 1 }, {})
    const later = pluginOutputToWrite("job-4", { providerUrl: ROUTE_LINK }, { request: {}, stored })
    expect(withoutServerOnlyKeys(later)).toEqual({})
  })
})
