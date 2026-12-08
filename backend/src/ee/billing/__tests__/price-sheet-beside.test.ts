/**
 * The words a loaded plugin offers beside the prices of the admin price sheet
 * (ee/billing/price-sheet-beside.ts): asked of the plugin's service, cleaned,
 * limited in time, and given only to an account the operator gate lets
 * through. Display only: whatever goes wrong the sheet answers without them,
 * never an error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PluginPriceSheetAskRow } from "@/lib/private-plugins/types.js"

const OPERATOR = "00000000-0000-4000-8000-0000000000a1"
const ADMIN_ONLY = "00000000-0000-4000-8000-0000000000a2"

const h = vi.hoisted(() => ({
  services: {} as Record<string, unknown>,
  gate: [] as Array<[string, string]>,
  gateOptions: [] as Array<{ quiet?: boolean } | undefined>,
  gateThrows: false,
}))

vi.mock("@/lib/private-plugins/services-registry.js", () => ({ getPluginServices: () => h.services }))
vi.mock("@/ee/middleware/require-platform-operator.js", () => ({
  isPlatformOperator: async (userId: string, where: string, options?: { quiet?: boolean }) => {
    h.gate.push([userId, where])
    h.gateOptions.push(options)
    if (h.gateThrows) throw new Error("adminship could not be read")
    return userId === "00000000-0000-4000-8000-0000000000a1"
  },
}))

const {
  BESIDE_LIST_TIMEOUT_MS,
  BESIDE_OPEN_TIMEOUT_MS,
  BESIDE_VIEWER_TTL_MS,
  _resetBesideViewersForTests,
  cleanBesideList,
  cleanBesideOpen,
  priceSheetBesideList,
  priceSheetBesideOpen,
} = await import("../price-sheet-beside.js")

const row = (id: string, over: Partial<PluginPriceSheetAskRow> = {}): PluginPriceSheetAskRow => ({
  id,
  category: "video",
  what: null,
  baseCredits: 500,
  chargedCredits: 550,
  routed: false,
  routeBaseCredits: null,
  seededBaseCredits: null,
  ...over,
})

const words = (en: string, he = `${en} (he)`) => ({ en, he })

/** A well-formed answer: two columns, a note with a link, and one line. All figures made up. */
const listAnswer = () => ({
  columns: [
    { key: "column-a", label: words("Column A") },
    { key: "column-b", label: words("Column B") },
  ],
  note: { text: words("Figures come from {link}."), link: { href: "/admin/panels/example?view=figures", label: words("the example panel") } },
  openTitle: words("Figures beside the price"),
  lines: {
    "a:1": {
      name: words("Model A"),
      pays: words("Value 2"),
      cells: { "column-a": { value: words("Value 1"), note: words("Column A") }, "column-b": { value: words("Value 3") } },
      mark: { tone: "warn", label: words("Mark W") },
    },
  },
})

const openAnswer = () => ({
  sub: words("All per 10 seconds."),
  pays: words("Note 2"),
  paysFigure: words("Value 2"),
  figures: [
    { label: words("Column A"), value: words("Value 1"), note: words("Note A") },
    { label: words("Column B"), value: words("Value 3") },
  ],
  mark: { tone: "bad", title: words("Mark X"), text: words("Note X.") },
})

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  h.services = {}
  h.gate = []
  h.gateOptions = []
  h.gateThrows = false
  _resetBesideViewersForTests()
  warn =vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  warn.mockRestore()
})

describe("priceSheetBesideList: the words beside every price", () => {
  it("nothing without a plugin, or one without the member: the gate is not even asked", async () => {
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
    h.services = { priceSheet: {} }
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
    h.services = { priceSheet: { list: "not a function" } }
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
    expect(h.gate).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  it("asks the plugin with the rows and the viewer, and answers what it said, cleaned", async () => {
    const list = vi.fn(async () => listAnswer())
    h.services = { priceSheet: { list } }
    const rows = [row("a:1"), row("b:2", { category: "image" })]
    expect(await priceSheetBesideList(OPERATOR, rows)).toEqual(listAnswer())
    expect(list).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledWith({ actorUserId: OPERATOR, rows })
  })

  it("a viewer the operator gate does not let through gets nothing, and the plugin is not asked", async () => {
    const list = vi.fn(async () => listAnswer())
    h.services = { priceSheet: { list } }
    expect(await priceSheetBesideList(ADMIN_ONLY, [row("a:1")])).toBeNull()
    expect(await priceSheetBesideList(null, [row("a:1")])).toBeNull()
    expect(list).not.toHaveBeenCalled()
    // Only a named account is put to the gate.
    expect(h.gate.map(([userId]) => userId)).toEqual([ADMIN_ONLY])
  })

  it("viewing is no attempt on the money surface: the gate is asked quietly, once a minute per viewer, not on every ask", async () => {
    vi.useFakeTimers()
    const list = vi.fn(async () => listAnswer())
    const open = vi.fn(async () => ({ figures: [] }))
    h.services = { priceSheet: { list, open } }
    const ask = { row: row("a:1"), saved: { baseCredits: 500, chargedCredits: 550 } }
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).not.toBeNull()
    for (let typed = 0; typed < 5; typed += 1) expect(await priceSheetBesideOpen(OPERATOR, ask)).not.toBeNull()
    expect(await priceSheetBesideList(ADMIN_ONLY, [row("a:1")])).toBeNull()
    expect(await priceSheetBesideOpen(ADMIN_ONLY, ask)).toBeNull()
    expect(h.gate.map(([userId]) => userId)).toEqual([OPERATOR, ADMIN_ONLY])
    expect(h.gateOptions).toEqual([{ quiet: true }, { quiet: true }])
    // A verdict is kept a minute at most: then the gate is asked again.
    await vi.advanceTimersByTimeAsync(BESIDE_VIEWER_TTL_MS)
    expect(await priceSheetBesideOpen(ADMIN_ONLY, ask)).toBeNull()
    expect(h.gate.map(([userId]) => userId)).toEqual([OPERATOR, ADMIN_ONLY, ADMIN_ONLY])
    expect(BESIDE_VIEWER_TTL_MS).toBe(60_000)
  })

  it("a gate that cannot be read is no: nothing is shown, nothing is thrown", async () => {
    const list = vi.fn(async () => listAnswer())
    h.services = { priceSheet: { list } }
    h.gateThrows = true
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
    expect(list).not.toHaveBeenCalled()
  })

  it("a plugin that throws, or answers null: nothing, and the log says only that it was not read", async () => {
    h.services = { priceSheet: { list: async () => { throw new Error("Column A's note is unreadable") } } }
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    const logged = warn.mock.calls.flat().join(" ")
    expect(logged).toContain("not read")
    // Never the plugin's own words.
    expect(logged).not.toContain("Column A")
    expect(logged).not.toContain("unreadable")
    h.services = { priceSheet: { list: async () => null } }
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
  })

  it("an answer that throws while it is read (a getter, a proxy) is no answer, never an error", async () => {
    const getter = {
      ...listAnswer(),
      get lines(): unknown { throw new Error("Column A's note is unreadable") },
      get figures(): unknown { throw new Error("Column A's note is unreadable") },
    }
    const proxy = new Proxy({}, { get: () => { throw new Error("no") }, has: () => { throw new Error("no") } })
    const revoked = Proxy.revocable({}, {})
    revoked.revoke()
    const ask = { row: row("a:1"), saved: { baseCredits: 500, chargedCredits: 550 } }
    for (const answer of [getter, proxy, revoked.proxy]) {
      h.services = { priceSheet: { list: async () => answer, open: async () => answer } }
      expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).toBeNull()
      expect(await priceSheetBesideOpen(OPERATOR, ask)).toBeNull()
    }
    const logged = warn.mock.calls.flat().join(" ")
    expect(logged).toContain("not read")
    expect(logged).not.toContain("Column A")
  })

  it("a plugin that is late is not waited for past the limit; its late answer is dropped", async () => {
    vi.useFakeTimers()
    let answer: (value: unknown) => void = () => {}
    h.services = { priceSheet: { list: () => new Promise((resolve) => { answer = resolve }) } }
    const asked = priceSheetBesideList(OPERATOR, [row("a:1")])
    // The gate is answered first; the clock starts when the plugin is asked.
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(BESIDE_LIST_TIMEOUT_MS - 1)
    let settled = false
    void asked.then(() => { settled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await asked).toBeNull()
    answer(listAnswer())
    expect(BESIDE_LIST_TIMEOUT_MS).toBe(4000)
    expect(warn.mock.calls.flat().join(" ")).toContain("not read")
  })

  it("an answer in time clears its clock: nothing is left running", async () => {
    vi.useFakeTimers()
    h.services = { priceSheet: { list: async () => listAnswer() } }
    expect(await priceSheetBesideList(OPERATOR, [row("a:1")])).not.toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe("cleanBesideList: what of a plugin's answer the sheet keeps", () => {
  const ids = new Set(["a:1", "b:2", "__proto__"])

  it("keeps a well-formed answer as it is", () => {
    expect(cleanBesideList(listAnswer(), ids)).toEqual(listAnswer())
  })

  it("an answer that is not an object, or has no heading for the open price, is no answer", () => {
    for (const raw of [null, undefined, "text", 7, [], { ...listAnswer(), openTitle: undefined }, { ...listAnswer(), openTitle: { en: "", he: " " } }]) {
      expect(cleanBesideList(raw, ids)).toBeNull()
    }
  })

  it("at most four columns, each with a plain key and a label; a bad one is dropped, a key said twice is kept once", () => {
    const raw = {
      ...listAnswer(),
      columns: [
        { key: "one", label: words("One") },
        { key: "Bad Key", label: words("Bad") },
        { key: "one", label: words("One again") },
        { key: "x".repeat(25), label: words("Too long a key") },
        { key: "two", label: { en: "Two" } },
        { key: "three" },
        "not a column",
        { key: "four", label: words("Four") },
        { key: "five", label: words("Five") },
        { key: "six", label: words("Six") },
      ],
    }
    expect(cleanBesideList(raw, ids)?.columns).toEqual([
      { key: "one", label: words("One") },
      // A language left out takes the other's words.
      { key: "two", label: { en: "Two", he: "Two" } },
      { key: "four", label: words("Four") },
      { key: "five", label: words("Five") },
    ])
    expect(cleanBesideList({ ...listAnswer(), columns: "none" }, ids)?.columns).toEqual([])
  })

  it("lines only for the ids of the sheet, and of a line only what is well formed", () => {
    const raw = {
      ...listAnswer(),
      lines: {
        "a:1": {
          name: { he: "מודל א" },
          pays: { en: "x".repeat(500), he: "ok" },
          cells: {
            "column-a": { value: words("Value 1"), note: 7 },
            "column-b": { note: words("no value") },
            "not-a-column": { value: words("9") },
          },
          mark: { tone: "purple", label: words("?") },
        },
        "b:2": { mark: { tone: "good", label: words("Mark Y") } },
        "not-in-the-sheet": { name: words("Ghost") },
        __proto__: { name: words("Proto") },
      },
    }
    const lines = cleanBesideList(raw, ids)?.lines ?? {}
    expect(Object.keys(lines).sort()).toEqual(["a:1", "b:2"])
    expect(lines["a:1"]).toEqual({
      name: { en: "מודל א", he: "מודל א" },
      // A string past its limit is not cut: the item is dropped. So is a cell with no value, and a mark of an unknown tone.
      cells: { "column-a": { value: words("Value 1") } },
    })
    expect(lines["b:2"]).toEqual({ mark: { tone: "good", label: words("Mark Y") } })
    expect(cleanBesideList({ ...listAnswer(), lines: ["a:1"] }, ids)?.lines).toEqual({})
  })

  it("a line of an id spelled like an object's own machinery is kept as a line, never read from the prototype", () => {
    const raw = { ...listAnswer(), lines: JSON.parse('{"__proto__": {"name": {"en": "Odd id", "he": "Odd id"}}}') as Record<string, unknown> }
    const lines = cleanBesideList(raw, ids)?.lines ?? {}
    expect(Object.keys(lines)).toEqual(["__proto__"])
    expect(Object.getPrototypeOf(lines)).toBe(Object.prototype)
    // Without a line of that name in the answer there is none: the prototype is not a line.
    expect(Object.keys(cleanBesideList(listAnswer(), new Set(["__proto__", "constructor"]))?.lines ?? {})).toEqual([])
  })

  it("the note keeps a link only to an admin page or an https address; without one its mark is taken out of the text", () => {
    const withLink = (href: unknown) => cleanBesideList({ ...listAnswer(), note: { text: words("See {link} for more."), link: { href, label: words("the panel") } } }, ids)?.note
    expect(withLink("/admin/panels/example?view=figures")).toEqual({ text: words("See {link} for more."), link: { href: "/admin/panels/example?view=figures", label: words("the panel") } })
    expect(withLink("https://example.com/page")?.link?.href).toBe("https://example.com/page")
    expect(withLink("/admin")?.link?.href).toBe("/admin")
    expect(withLink("/admin/panels/example#figures")?.link?.href).toBe("/admin/panels/example#figures")
    for (const href of [
      "javascript:alert(1)",
      "http://example.com",
      "//example.com",
      "/administrator",
      "/v1/admin/x",
      "",
      7,
      "x".repeat(600),
      // Out of the admin pages, or off this site, by the path's own spelling.
      "/admin/../../x",
      "/admin/..",
      "/admin//example.com",
      "/admin/\\example.com",
      "/admin\\..\\x",
      // Spaces and control characters inside the address, a line break among them.
      "/admin/pan els",
      "/admin/panels\nX-Injected: 1",
      "/admin/panels\u0000",
      "/admin/panels x",
      "/admin?view=a b",
      "https://exa mple.com",
      "https://example.com/\r\nx",
      "https://example.com\\@evil.example",
      "https://",
      "https://[bad",
    ]) {
      expect(withLink(href), JSON.stringify(href).slice(0, 40)).toEqual({ text: { en: "See  for more.", he: "See  for more. (he)" } })
    }
    // Every mark is taken out, not only the first: none is left on the screen as text.
    const twice = cleanBesideList({ ...listAnswer(), note: { text: words("{link} and {link}.") } }, ids)?.note
    expect(twice).toEqual({ text: { en: " and .", he: " and . (he)" } })
    expect(cleanBesideList({ ...listAnswer(), note: { text: 5 } }, ids)).not.toHaveProperty("note")
    expect(cleanBesideList({ ...listAnswer(), note: undefined }, ids)).not.toHaveProperty("note")
  })
})

describe("priceSheetBesideOpen: the words beside the open price, at the price typed", () => {
  const ask = { row: row("a:1", { baseCredits: 300, chargedCredits: 330 }), saved: { baseCredits: 500, chargedCredits: 550 } }

  it("asks the plugin with the row at the price typed, the saved price and the viewer", async () => {
    const open = vi.fn(async () => openAnswer())
    h.services = { priceSheet: { open } }
    expect(await priceSheetBesideOpen(OPERATOR, ask)).toEqual(openAnswer())
    expect(open).toHaveBeenCalledWith({ actorUserId: OPERATOR, row: ask.row, saved: ask.saved })
  })

  it("nothing without the member, for a viewer the gate does not let through, when the plugin throws or answers null", async () => {
    expect(await priceSheetBesideOpen(OPERATOR, ask)).toBeNull()
    const open = vi.fn(async () => openAnswer())
    h.services = { priceSheet: { open } }
    expect(await priceSheetBesideOpen(ADMIN_ONLY, ask)).toBeNull()
    expect(open).not.toHaveBeenCalled()
    h.services = { priceSheet: { open: async () => { throw new Error("no") } } }
    expect(await priceSheetBesideOpen(OPERATOR, ask)).toBeNull()
    h.services = { priceSheet: { open: async () => null } }
    expect(await priceSheetBesideOpen(OPERATOR, ask)).toBeNull()
  })

  it("is waited for two seconds, no longer", async () => {
    vi.useFakeTimers()
    h.services = { priceSheet: { open: () => new Promise(() => {}) } }
    const asked = priceSheetBesideOpen(OPERATOR, ask)
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(BESIDE_OPEN_TIMEOUT_MS)
    expect(await asked).toBeNull()
    expect(BESIDE_OPEN_TIMEOUT_MS).toBe(2000)
  })
})

describe("cleanBesideOpen: what of a plugin's answer the open price keeps", () => {
  it("keeps a well-formed answer as it is", () => {
    expect(cleanBesideOpen(openAnswer())).toEqual(openAnswer())
  })

  it("an answer that is not an object is no answer; one with nothing in it has no boxes", () => {
    for (const raw of [null, undefined, "text", 7, []]) expect(cleanBesideOpen(raw)).toBeNull()
    expect(cleanBesideOpen({})).toEqual({ figures: [] })
  })

  it("at most three boxes, each with a heading and a figure; what is malformed is dropped", () => {
    const raw = {
      sub: 5,
      pays: { en: "Note 2" },
      paysFigure: words("x".repeat(200)),
      figures: [
        { label: words("One"), value: words("1") },
        { label: words("No figure") },
        "nothing",
        { label: words("Two"), value: words("2"), note: { en: 3 } },
        { label: words("Three"), value: words("3"), note: words("at three") },
        { label: words("Four"), value: words("4") },
      ],
      mark: { tone: "good", title: words("Mark Y"), text: 9 },
    }
    expect(cleanBesideOpen(raw)).toEqual({
      pays: { en: "Note 2", he: "Note 2" },
      figures: [
        { label: words("One"), value: words("1") },
        { label: words("Two"), value: words("2") },
        { label: words("Three"), value: words("3"), note: words("at three") },
      ],
      mark: { tone: "good", title: words("Mark Y") },
    })
    // A mark with no heading, or of a tone the sheet does not draw, is no mark.
    expect(cleanBesideOpen({ figures: [], mark: { tone: "good" } })).toEqual({ figures: [] })
    expect(cleanBesideOpen({ figures: [], mark: { tone: "loud", title: words("?") } })).toEqual({ figures: [] })
    for (const tone of ["bad", "warn", "good", "none"]) expect(cleanBesideOpen({ figures: [], mark: { tone, title: words("T") } })?.mark?.tone).toBe(tone)
  })
})
