// @vitest-environment node
/**
 * A panel page's conversation with its route: what each interaction sends
 * (exactly the contract's bodies), the 400 ms field debounce, the newest
 * answer winning, and an error keeping the view shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import type { getPanelView, postPanelView } from "@/ee/lib/admin-panels-api"
import type { PanelView } from "@/ee/lib/admin-panels-types"

const h = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: h.success, error: h.error } }))
// The session is handed its own requests; the real client is never called.
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))

import { FIELD_DEBOUNCE_MS, createPanelSession } from "../panel-session"

const ROUTE = "/v1/admin/example"

const view = (over: Partial<PanelView> = {}): PanelView => ({
  dir: "ltr",
  title: "Main",
  tabs: [
    { view: "main", label: "Main", selected: true },
    { view: "other", label: "Other" },
  ],
  state: { scope: "all" },
  blocks: [
    {
      kind: "fields",
      fields: [
        { kind: "number", name: "pct", label: "Percent", value: 10 },
        { kind: "checkbox", name: "on", label: "On", value: false },
      ],
    },
  ],
  ...over,
})

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

let get: Mock<typeof getPanelView>
let post: Mock<typeof postPanelView>

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  get = vi.fn<typeof getPanelView>(async () => view())
  post = vi.fn<typeof postPanelView>(async () => view())
})
afterEach(() => {
  vi.useRealTimers()
})

async function started(lang: "he" | "en" = "en") {
  const session = createPanelSession(ROUTE, lang, { get, post })
  session.start()
  await flush()
  return session
}

describe("loading", () => {
  it("GETs the default view in the chosen language, then shows it", async () => {
    const session = await started("he")
    expect(get).toHaveBeenCalledWith(ROUTE, { lang: "he" })
    expect(session.getSnapshot().view?.title).toBe("Main")
    expect(session.getSnapshot().values).toEqual({ pct: "10", on: false })
    expect(session.getSnapshot().busy).toBe(false)
  })

  it("a failed first load says why, toasts, and a retry loads again", async () => {
    get.mockRejectedValueOnce(new Error("Route down"))
    const session = await started()
    expect(session.getSnapshot()).toMatchObject({ view: null, failed: "Route down" })
    expect(h.error).toHaveBeenCalledWith("Route down")
    session.retry()
    await flush()
    expect(session.getSnapshot()).toMatchObject({ failed: null, view: expect.objectContaining({ title: "Main" }) })
  })
})

describe("a field change", () => {
  it("waits 400 ms after the last change, then POSTs { lang, view, state, changed } once", async () => {
    const session = await started()
    session.setField("pct", "1")
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS - 1)
    session.setField("pct", "12")
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS - 1)
    expect(post).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 12, on: false }, changed: "pct" })
  })

  it("shows the answer, and its toast", async () => {
    post.mockResolvedValueOnce(view({ title: "Recomputed", toast: { tone: "ok", text: "Saved" } }))
    const session = await started()
    session.setField("on", true)
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS)
    expect(session.getSnapshot().view?.title).toBe("Recomputed")
    expect(h.success).toHaveBeenCalledWith("Saved")
  })

  it("keeps what was typed after the request went out when its answer arrives", async () => {
    const answer = deferred<PanelView>()
    post.mockReturnValueOnce(answer.promise)
    const session = await started()
    session.setField("pct", "12")
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS)
    session.setField("pct", "123")
    answer.resolve(view({ title: "For 12" }))
    await flush()
    expect(session.getSnapshot().view?.title).toBe("For 12")
    expect(session.getSnapshot().values.pct).toBe("123")
  })
})

describe("a button", () => {
  it("POSTs { lang, view, state, action } at once, with a field change still waiting folded in", async () => {
    const session = await started()
    session.setField("pct", "15")
    session.pressButton("save")
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 15, on: false }, action: "save" })
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).toHaveBeenCalledTimes(1)
  })

  it("an error keeps the view shown and toasts the route's message", async () => {
    post.mockRejectedValueOnce(new Error("Not saved"))
    const session = await started()
    session.pressButton("save")
    await flush()
    expect(session.getSnapshot()).toMatchObject({ failed: null, busy: false, view: expect.objectContaining({ title: "Main" }) })
    expect(h.error).toHaveBeenCalledWith("Not saved")
  })
})

describe("a table row's open", () => {
  it("POSTs { lang, view: open.view, state: { ...state, ...open.state }, action: \"open\" }, and later sends speak for that view", async () => {
    post.mockResolvedValueOnce(view({ title: "One row", tabs: undefined, state: { scope: "all", row: "r-1" } }))
    const session = await started()
    session.openRow({ view: "row", label: "Edit", state: { row: "r-1", scope: "one" } })
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "row", state: { scope: "one", pct: 10, on: false, row: "r-1" }, action: "open" })
    await flush()
    session.pressButton("save")
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "row", state: { scope: "all", row: "r-1", pct: 10, on: false }, action: "save" })
  })
})

describe("an answer that names its view", () => {
  it("moves the session to that view: a button that goes back to a list keeps the host in step", async () => {
    post.mockResolvedValueOnce(view({ title: "One row", tabs: undefined, state: { row: "r-1" } }))
    post.mockResolvedValueOnce(view({ view: "main", title: "Main" }))
    const session = await started()
    session.openRow({ view: "row", label: "Edit", state: { row: "r-1" } })
    await flush()
    session.pressButton("back")
    expect(post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ view: "row", action: "back" }))
    await flush()
    session.pressButton("refresh")
    expect(post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ view: "main", action: "refresh" }))
  })
})

describe("a tab", () => {
  it("GETs its view; later sends speak for that view", async () => {
    get.mockResolvedValueOnce(view()).mockResolvedValueOnce(view({ title: "Other", tabs: [{ view: "main", label: "Main" }, { view: "other", label: "Other", selected: true }] }))
    const session = await started()
    session.selectTab("other")
    expect(get).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "other" })
    await flush()
    session.pressButton("refresh")
    expect(post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ view: "other", action: "refresh" }))
  })

  it("a late answer of an older request is dropped", async () => {
    const slow = deferred<PanelView>()
    post.mockReturnValueOnce(slow.promise)
    get.mockResolvedValueOnce(view()).mockResolvedValueOnce(view({ title: "Other" }))
    const session = await started()
    session.pressButton("slow")
    session.selectTab("other")
    await flush()
    slow.resolve(view({ title: "Too late" }))
    await flush()
    expect(session.getSnapshot().view?.title).toBe("Other")
  })
})

describe("the language", () => {
  it("re-asks the current view and state in the new language (a POST with neither changed nor action)", async () => {
    const session = await started("en")
    session.setField("pct", "20")
    session.setLanguage("he")
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "he", view: "main", state: { scope: "all", pct: 20, on: false } })
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).toHaveBeenCalledTimes(1)
    session.setLanguage("he")
    expect(post).toHaveBeenCalledTimes(1)
  })

  it("before the first view, loads it in the new language", async () => {
    const first = deferred<PanelView>()
    get.mockReturnValueOnce(first.promise)
    const session = createPanelSession(ROUTE, "en", { get, post })
    session.start()
    session.setLanguage("he")
    expect(get).toHaveBeenLastCalledWith(ROUTE, { lang: "he" })
    expect(post).not.toHaveBeenCalled()
  })
})

describe("after dispose", () => {
  it("shows nothing that arrives and sends no waiting change", async () => {
    const session = await started()
    session.setField("pct", "30")
    session.dispose()
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).not.toHaveBeenCalled()
  })
})
