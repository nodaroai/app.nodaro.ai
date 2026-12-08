// @vitest-environment node
/**
 * A panel page's conversation with its route: what each interaction sends
 * (exactly the contract's bodies), the 400 ms field debounce, the newest
 * answer winning, an error keeping the view shown, and a route that does not
 * answer never holding the panel.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import type { getPanelView, postPanelView } from "@/ee/lib/admin-panels-api"
import type { PanelView } from "@/ee/lib/admin-panels-types"

const h = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast: { success: h.success, error: h.error } }))
// The session is handed its own requests; the real client is never called.
vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({}) }))

import { PANEL_REQUEST_TIMEOUT_MS } from "@/ee/lib/admin-panels-api"
import { FIELD_DEBOUNCE_MS, createPanelSession } from "../panel-session"
import { PANEL_CHROME } from "../panel-style"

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

  it("a first view named by the page's address is the one asked for, and later sends speak for it", async () => {
    const session = createPanelSession(ROUTE, "en", { get, post }, "other")
    session.start()
    await flush()
    expect(get).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "other" })
    session.pressButton("refresh")
    expect(post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ view: "other", action: "refresh" }))
  })

  it("an answer that names another view than the address asked for wins: the route knows its own views", async () => {
    get.mockResolvedValueOnce(view({ view: "main" }))
    const session = createPanelSession(ROUTE, "en", { get, post }, "gone")
    session.start()
    await flush()
    session.pressButton("refresh")
    expect(post).toHaveBeenLastCalledWith(ROUTE, expect.objectContaining({ view: "main", action: "refresh" }))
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
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 12, on: false }, changed: "pct", changedAll: ["pct"] })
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
  it("POSTs { lang, view, state, action } at once", async () => {
    const session = await started()
    session.pressButton("save")
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 10, on: false }, action: "save" })
  })

  it("a change still waiting goes out first, on its own with its changed; the button only once it is answered", async () => {
    const change = deferred<PanelView>()
    post.mockReturnValueOnce(change.promise)
    const session = await started()
    session.setField("pct", "15")
    session.pressButton("save")
    const state = { scope: "all", pct: 15, on: false }
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state, changed: "pct", changedAll: ["pct"] })
    await flush()
    expect(post).toHaveBeenCalledTimes(1)
    change.resolve(view({ title: "Saved 15" }))
    await flush()
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state, action: "save" })
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).toHaveBeenCalledTimes(2)
  })

  it("a row's open and a row's button send a waiting change first too", async () => {
    const session = await started()
    session.setField("pct", "16")
    session.openRow({ view: "row", label: "Edit", state: { row: "r-1" } })
    await flush()
    expect(post.mock.calls.map(([, body]) => body.changed ?? body.action)).toEqual(["pct", "open"])
    session.setField("pct", "17")
    session.pressRowButton({ action: "drop", label: "Drop", state: { row: "r-2" } })
    await flush()
    expect(post.mock.calls.map(([, body]) => body.changed ?? body.action)).toEqual(["pct", "open", "pct", "drop"])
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
    session.setLanguage("he")
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "he", view: "main", state: { scope: "all", pct: 10, on: false } })
    session.setLanguage("he")
    expect(post).toHaveBeenCalledTimes(1)
  })

  it("a change still waiting goes out first, in the language it was made in", async () => {
    const session = await started("en")
    session.setField("pct", "20")
    session.setLanguage("he")
    await flush()
    const state = { scope: "all", pct: 20, on: false }
    expect(post.mock.calls).toEqual([
      [ROUTE, { lang: "en", view: "main", state, changed: "pct", changedAll: ["pct"] }],
      [ROUTE, { lang: "he", view: "main", state }],
    ])
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).toHaveBeenCalledTimes(2)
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

describe("dispose, and leaving the page", () => {
  it("dispose sends a change still waiting at once, then shows nothing that arrives", async () => {
    post.mockResolvedValueOnce(view({ title: "After" }))
    const session = await started()
    session.setField("pct", "30")
    session.dispose()
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 30, on: false }, changed: "pct", changedAll: ["pct"] })
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).toHaveBeenCalledTimes(1)
    expect(session.getSnapshot().view?.title).toBe("Main")
  })

  it("dispose with nothing waiting sends nothing", async () => {
    const session = await started()
    session.dispose()
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).not.toHaveBeenCalled()
  })

  it("leaving the page sends a change still waiting at once, best effort, waiting for nothing", async () => {
    const leave = vi.fn(() => true)
    const change = deferred<PanelView>()
    post.mockReturnValueOnce(change.promise)
    const session = createPanelSession(ROUTE, "en", { get, post, leave })
    session.start()
    await flush()
    // A change still on its way does not hold the leave send back.
    session.setField("pct", "20")
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS)
    session.setField("on", true)
    session.flushOnLeave()
    expect(leave).toHaveBeenCalledTimes(1)
    expect(leave).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 20, on: true }, changed: "on", changedAll: ["on"] })
    expect(post).toHaveBeenCalledTimes(1)
    session.flushOnLeave()
    expect(leave).toHaveBeenCalledTimes(1)
  })

  it("leaving the page with nothing waiting sends nothing", async () => {
    const leave = vi.fn(() => true)
    const session = createPanelSession(ROUTE, "en", { get, post, leave })
    session.start()
    await flush()
    session.flushOnLeave()
    expect(leave).not.toHaveBeenCalled()
  })
})

describe("a route that does not answer", () => {
  const never = () => new Promise<PanelView>(() => {})

  it("does not hold the panel: after 30 seconds a change is told as not known to be saved, and the button waiting behind it goes out", async () => {
    post.mockImplementationOnce(never).mockResolvedValueOnce(view({ title: "Pressed" }))
    const session = await started()
    session.setField("pct", "12")
    session.pressButton("next")
    expect(post).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(PANEL_REQUEST_TIMEOUT_MS - 1)
    expect(post).toHaveBeenCalledTimes(1)
    expect(session.getSnapshot().busy).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await flush()
    expect(h.error).toHaveBeenCalledWith(PANEL_CHROME.en.changeTimedOut(30))
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 12, on: false }, action: "next" })
    await flush()
    expect(session.getSnapshot()).toMatchObject({ busy: false, view: expect.objectContaining({ title: "Pressed" }) })
  })

  it("a button not answered frees the panel for another button, keeps the view shown, and drops a late answer", async () => {
    const late = deferred<PanelView>()
    post.mockReturnValueOnce(late.promise).mockResolvedValueOnce(view({ title: "Second" }))
    const session = await started("he")
    session.pressButton("first")
    await vi.advanceTimersByTimeAsync(PANEL_REQUEST_TIMEOUT_MS)
    expect(h.error).toHaveBeenCalledWith(PANEL_CHROME.he.timedOut(30))
    expect(session.getSnapshot()).toMatchObject({ busy: false, failed: null, view: expect.objectContaining({ title: "Main" }) })
    session.pressButton("second")
    expect(post).toHaveBeenCalledTimes(2)
    await flush()
    expect(session.getSnapshot().view?.title).toBe("Second")
    late.resolve(view({ title: "Too late" }))
    await flush()
    expect(session.getSnapshot().view?.title).toBe("Second")
  })

  it("a first view not answered in time says so, and a retry asks again", async () => {
    get.mockImplementationOnce(never)
    const session = createPanelSession(ROUTE, "en", { get, post })
    session.start()
    await vi.advanceTimersByTimeAsync(PANEL_REQUEST_TIMEOUT_MS)
    expect(session.getSnapshot()).toMatchObject({ view: null, busy: false, failed: PANEL_CHROME.en.timedOut(30) })
    session.retry()
    await flush()
    expect(session.getSnapshot().view?.title).toBe("Main")
  })
})

describe("changes are never lost", () => {
  it("two quick changes of two fields: the first goes out at the second, each named in its own POST", async () => {
    // A route that answers what it saved.
    post.mockImplementation(async (_route, body) =>
      view({
        blocks: [{ kind: "fields", fields: [{ kind: "number", name: "pct", label: "Percent", value: Number(body.state.pct) }, { kind: "checkbox", name: "on", label: "On", value: body.state.on === true }] }],
      }),
    )
    const session = await started()
    session.setField("pct", "40")
    session.setField("on", true)
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 40, on: false }, changed: "pct", changedAll: ["pct"] })
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS)
    expect(post).toHaveBeenCalledTimes(2)
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 40, on: true }, changed: "on", changedAll: ["on"] })
  })

  it("a change then a tab: the change is POSTed with its changed, and the tab's GET waits for its answer", async () => {
    const change = deferred<PanelView>()
    post.mockReturnValueOnce(change.promise)
    get.mockResolvedValueOnce(view()).mockResolvedValueOnce(view({ title: "Other" }))
    const session = await started()
    session.setField("pct", "50")
    session.selectTab("other")
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 50, on: false }, changed: "pct", changedAll: ["pct"] })
    await flush()
    expect(get).toHaveBeenCalledTimes(1)
    change.resolve(view({ title: "Saved 50" }))
    await flush()
    expect(get).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "other" })
    expect(session.getSnapshot().view?.title).toBe("Other")
  })

  it("a change that fails is told even when a newer request's answer is the one shown", async () => {
    post.mockRejectedValueOnce(new Error("Price not saved"))
    const session = await started()
    session.setField("pct", "60")
    session.pressButton("next")
    await flush()
    expect(h.error).toHaveBeenCalledWith("Price not saved")
    expect(post.mock.calls.map(([, body]) => body.changed ?? body.action)).toEqual(["pct", "next"])
  })

  it("the same field changed again keeps waiting, and changedAll names it once", async () => {
    const session = await started()
    session.setField("pct", "7")
    session.setField("pct", "70")
    expect(post).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS)
    expect(post).toHaveBeenCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 70, on: false }, changed: "pct", changedAll: ["pct"] })
  })
})

describe("a file field's file", () => {
  const withFile = (over: Partial<PanelView> = {}): PanelView =>
    view({
      blocks: [
        { kind: "fields", fields: [{ kind: "number", name: "pct", label: "Percent", value: 10 }, { kind: "file", name: "sheet", label: "A list", maxBytes: 100 }] },
      ],
      ...over,
    })
  const FILE = { fileName: "list.csv", bytes: 3, text: "a,b" }

  it("sends nothing when picked; a field change carries it and the answer keeps it; a button sends it for good", async () => {
    get.mockResolvedValue(withFile())
    post.mockResolvedValue(withFile())
    const session = await started()
    expect(session.getSnapshot().values.sheet).toBe("")
    session.setFile("sheet", FILE)
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS * 2)
    expect(post).not.toHaveBeenCalled()

    session.setField("pct", "12")
    await vi.advanceTimersByTimeAsync(FIELD_DEBOUNCE_MS)
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 12, sheet: "a,b" }, changed: "pct", changedAll: ["pct"] })
    await flush()
    expect(session.getSnapshot().values.sheet).toEqual(FILE)

    session.pressButton("load")
    // The answer showed its own percent; the file it did not hand back is kept.
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 10, sheet: "a,b" }, action: "load" })
    await flush()
    expect(session.getSnapshot().values.sheet).toBe("")
    session.pressButton("again")
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 10, sheet: null }, action: "again" })
  })

  it("a button whose request went through marks the file sent even when a newer request's answer is the one shown", async () => {
    get.mockResolvedValue(withFile())
    const slow = deferred<PanelView>()
    post.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(withFile({ title: "Newer" }))
    const session = await started()
    session.setFile("sheet", FILE)
    session.pressButton("load")
    // A newer request (a language switch, which sends no action) goes out, and its answer is shown
    // first: the file is still held, not sent yet.
    session.setLanguage("he")
    await flush()
    expect(session.getSnapshot().view?.title).toBe("Newer")
    expect(session.getSnapshot().values.sheet).toEqual(FILE)
    // The first request goes through: its answer is not shown, but the file counts as sent.
    slow.resolve(withFile({ title: "Too late" }))
    await flush()
    expect(session.getSnapshot().view?.title).toBe("Newer")
    expect(session.getSnapshot().values.sheet).toBe("")
  })

  it("a button whose request fails keeps the file for the next press", async () => {
    get.mockResolvedValue(withFile())
    post.mockRejectedValueOnce(new Error("Route down"))
    const session = await started()
    session.setFile("sheet", FILE)
    session.pressButton("load")
    await flush()
    expect(session.getSnapshot().values.sheet).toEqual(FILE)
    post.mockResolvedValueOnce(withFile())
    session.pressButton("load")
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 10, sheet: "a,b" }, action: "load" })
    await flush()
    expect(session.getSnapshot().values.sheet).toBe("")
  })

  it("a file taken away is null again", async () => {
    get.mockResolvedValue(withFile())
    const session = await started()
    session.setFile("sheet", FILE)
    session.setFile("sheet", null)
    session.pressButton("load")
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 10, sheet: null }, action: "load" })
  })
})

describe("a table row's button", () => {
  it("POSTs { lang, view, state: { ...state, ...button.state }, action } on the view shown", async () => {
    const session = await started()
    session.pressRowButton({ action: "approve", label: "Approve", state: { row: "r-1", scope: "one" } })
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "one", pct: 10, on: false, row: "r-1" }, action: "approve" })
    session.pressRowButton({ action: "skip", label: "Skip" })
    expect(post).toHaveBeenLastCalledWith(ROUTE, { lang: "en", view: "main", state: { scope: "all", pct: 10, on: false }, action: "skip" })
  })
})
