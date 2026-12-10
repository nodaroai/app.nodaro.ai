// @test-watches frontend/src/routes/*.tsx
/**
 * The availability answer (`GET /v1/surface/availability`) is loaded on every
 * page that runs a workflow outside the dashboard — a published app, its
 * embed, a shared presentation — the way the dashboard loads it, so their live
 * estimate prices what this install runs (a Nodaro Video Upscale node with no
 * mode in Sharp where Transparent cannot run) and not the static profile alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const auth = vi.hoisted(() => ({ current: { user: null as null | { id: string }, loading: true } }))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => auth.current }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ authorization: "Bearer t" }) }))

import { SURFACE_AVAILABILITY_FOCUS_GAP_MS, SURFACE_AVAILABILITY_REFRESH_MS, useSurfaceAvailabilityLoader } from "../use-surface-availability-loader"
import {
  __resetSurfaceAvailabilityForTests,
  isModelModeUnavailable,
  noteRouteChoiceRefused,
  routeHiddenChoicesOf,
  subscribeSurfaceAvailability,
  surfaceAvailabilityLoaded,
} from "@/lib/surface-availability"
import { NODARO_VIDEO_UPSCALE_TRANSPARENT_MODE_ID } from "@nodaro/render-rules"

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ nodes: { denied: [] }, models: { denied: [], deniedModes: [NODARO_VIDEO_UPSCALE_TRANSPARENT_MODE_ID] } }), { status: 200 }))
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  __resetSurfaceAvailabilityForTests(null)
})

describe("useSurfaceAvailabilityLoader", () => {
  it("waits for auth, then loads the signed-in viewer's answer (with their auth) and the answer is read", async () => {
    auth.current = { user: null, loading: true }
    const { rerender } = renderHook(() => useSurfaceAvailabilityLoader())
    expect(fetchMock).not.toHaveBeenCalled()

    auth.current = { user: { id: "u1" }, loading: false }
    rerender()
    await waitFor(() => expect(surfaceAvailabilityLoaded()).toBe(true))
    expect(fetchMock).toHaveBeenCalledWith("/v1/surface/availability", { headers: { authorization: "Bearer t" } })
    expect(isModelModeUnavailable(NODARO_VIDEO_UPSCALE_TRANSPARENT_MODE_ID)).toBe(true)
  })

  it("asks nothing for a signed-out viewer (the route needs one), and drops a previous viewer's answer", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], modelModes: [NODARO_VIDEO_UPSCALE_TRANSPARENT_MODE_ID] })
    auth.current = { user: null, loading: false }
    renderHook(() => useSurfaceAvailabilityLoader())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(surfaceAvailabilityLoaded()).toBe(false)
  })
})

describe("an auth event for the same account", () => {
  it("does not ask again: a new user object with the same id is the same viewer (a refused session's burst of events asked about 50 times in 2 seconds)", async () => {
    auth.current = { user: { id: "u1" }, loading: false }
    const { rerender } = renderHook(() => useSurfaceAvailabilityLoader())
    await waitFor(() => expect(surfaceAvailabilityLoaded()).toBe(true))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    for (let event = 0; event < 20; event += 1) {
      auth.current = { user: { id: "u1" }, loading: false }
      rerender()
      await Promise.resolve()
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    auth.current = { user: { id: "u2" }, loading: false }
    rerender()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })
})

describe("a page that stays open reads the answer again (the hidden choices change while it is open)", () => {
  const answer = (hidden?: Record<string, unknown>) =>
    new Response(JSON.stringify({ nodes: { denied: [] }, models: { denied: [], ...(hidden ? { hiddenChoices: hidden } : {}) } }), { status: 200 })

  it("on focus (at most every gap), at the interval while shown, and at once after a choice_not_offered refusal", async () => {
    const intervals = vi.spyOn(window, "setInterval")
    let now = 1_000_000
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now)
    try {
      fetchMock.mockImplementation(async () => answer())
      auth.current = { user: { id: "u1" }, loading: false }
      renderHook(() => useSurfaceAvailabilityLoader())
      await waitFor(() => expect(surfaceAvailabilityLoaded()).toBe(true))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      // A focus right after the read asks nothing; one past the gap reads again, and its answer lands.
      window.dispatchEvent(new Event("focus"))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      now += SURFACE_AVAILABILITY_FOCUS_GAP_MS + 1
      fetchMock.mockImplementation(async () => answer({ "seedance-2-5": { resolution: ["1080p"] } }))
      window.dispatchEvent(new Event("focus"))
      await waitFor(() => expect(routeHiddenChoicesOf("seedance-2-5")).toEqual({ resolution: ["1080p"] }))
      expect(fetchMock).toHaveBeenCalledTimes(2)
      // The interval reads again while the page is shown.
      now += SURFACE_AVAILABILITY_REFRESH_MS
      fetchMock.mockImplementation(async () => answer())
      const tick = intervals.mock.calls.find(([, ms]) => ms === SURFACE_AVAILABILITY_REFRESH_MS)?.[0] as (() => void) | undefined
      expect(tick).toBeTypeOf("function")
      tick!()
      await waitFor(() => expect(routeHiddenChoicesOf("seedance-2-5")).toBeNull())
      expect(fetchMock).toHaveBeenCalledTimes(3)
      // A refusal for a hidden choice reads at once, whatever the gap.
      noteRouteChoiceRefused()
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    } finally {
      clock.mockRestore()
      intervals.mockRestore()
    }
  })

  it("an answer read again that did not change lands nothing (no control re-renders)", async () => {
    fetchMock.mockImplementation(async () => answer({ "seedance-2-5": { resolution: ["1080p"] } }))
    auth.current = { user: { id: "u1" }, loading: false }
    renderHook(() => useSurfaceAvailabilityLoader())
    await waitFor(() => expect(surfaceAvailabilityLoaded()).toBe(true))
    const seen = vi.fn()
    const stop = subscribeSurfaceAvailability(seen)
    noteRouteChoiceRefused()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await new Promise((r) => setTimeout(r, 0))
    expect(seen).not.toHaveBeenCalled()
    stop()
  })
})

describe("every page that runs a workflow outside the dashboard loads the answer", () => {
  const ROUTES = join(dirname(fileURLToPath(import.meta.url)), "../../routes")
  const runners = readdirSync(ROUTES)
    .filter((f) => f.endsWith(".tsx"))
    .filter((f) => /<(PresentationView|MobileAppShell)\b/.test(readFileSync(join(ROUTES, f), "utf8")))

  it("finds the runner pages", () => {
    expect(runners).toEqual(expect.arrayContaining(["app-runner-page.tsx", "embed-page.tsx", "present-page.tsx"]))
  })

  it.each(runners)("%s calls useSurfaceAvailabilityLoader()", (file) => {
    expect(readFileSync(join(ROUTES, file), "utf8")).toMatch(/\buseSurfaceAvailabilityLoader\(\)/)
  })
})
