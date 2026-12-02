/**
 * The weekly summary's pages: the main thing first, then what to do with example
 * people and their links, what changed and the details; everyone behind a task
 * and what each did; and the failed runs, every one by its id. English and Hebrew.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { lastWholeWeek, mayWriteWeek, useMakeWeek, type Failures, type FindingPeople, type WeekLine, type WeekSummary } from "@/ee/components/admin/numbers/weekly-api"

vi.mock("@/lib/api", () => ({ getAuthHeaders: async () => ({ Authorization: "Bearer t" }) }))
const payer = vi.hoisted(() => ({ on: false, loading: false }))
vi.mock("@/hooks/use-billing-surface", () => ({ useBillingSurface: () => ({ surface: { deploymentPayer: payer.on }, isLoading: payer.loading }) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<object>()), hasAdmin: () => true, hasCredits: () => true }))

import AdminWeeklyPage from "../page"
import AdminWeeklyPeoplePage from "../people/page"
import AdminWeeklyRunsPage from "../runs/page"
import { checkWords } from "../details"
import { linkWords, peoplePath } from "../tasks"

const STUCK = "source-stuck:ai-assistant:chatgpt"
const RUN = "7f3a91c2-1111-4111-8111-111111111111"
const numbers = { signedUp: 312, firstResult: 201, aha: 96, paid: 7, active: 400, runs: 5_000, failedRuns: 400, netUsd: 100 }
const finding = (over: object) => ({ key: "left", kind: "left", source: null, people: 5, before: 3, numbers: {}, patterns: [], ...over })
const words = (n: number) => ({ key: `k${n}`, title: `Task ${n}`, why: `Why ${n}` })

const SUMMARY: WeekSummary = {
  week: "2026-11-16", label: { en: "16–22 Nov 2026", he: "16 עד 22 בנובמבר 2026" }, previousWeek: "2026-11-09", nextWeek: "2026-11-23", writtenBy: "a-model", createdAt: "2026-11-23T06:00:00Z", postedAt: null,
  sourceNames: { "ai-assistant:chatgpt": { en: "ChatGPT", he: "צ׳אט ג׳י־פי־טי" } },
  patternWords: { "never-opened-editor": { en: "Never opened the editor", he: "לא פתחו את העורך בכלל" }, "runs-failed": { en: "Ran something, and it failed", he: "הריצו, וההרצה נכשלה" } },
  examples: [{ finding: STUCK, userId: "u-1", email: "ron@x.test" }, { finding: STUCK, userId: "u-2", email: "tal@x.test" }],
  words: {
    en: { mainTitle: "More people signed up, but people from ChatGPT get stuck.", mainText: "97 came.", findings: [{ key: STUCK, title: "Fix the first steps for people from ChatGPT", why: "63 of 97 made nothing." }, { key: "failed-in-a-row", title: "Check what kept failing", why: "22 people failed." }, words(1), words(2)] },
    he: { mainTitle: "יותר אנשים נרשמו.", mainText: "הגיעו 97.", findings: [{ key: STUCK, title: "לתקן את הצעדים הראשונים", why: "63 לא יצרו כלום." }, { key: "failed-in-a-row", title: "לבדוק מה נכשל", why: "22 נכשלו." }] },
  },
  data: {
    week: "2026-11-16", from: "", to: "", asOf: "2026-11-23", numbers: { now: numbers, before: { ...numbers, signedUp: 289, aha: 100, paid: 5 } }, aha: { step: "second-day", words: { en: "Ran something on a second day", he: "הרצה ביום נוסף" } },
    sources: [{ source: "ai-assistant:chatgpt", signedUp: 97, made: 30, before: 48 }],
    funnel: { steps: [{ key: "visitors", count: 4_000 }, { key: "signed_up", count: 300 }], biggestDrop: { from: "visitors", to: "signed_up", lost: 3_700, rate: 0.08 } },
    findings: [
      finding({ key: STUCK, kind: "source-stuck", people: 63, patterns: [{ key: "never-opened-editor", people: 48 }, { key: "runs-failed", people: 15 }] }),
      finding({ key: "failed-in-a-row", kind: "failed-in-a-row", people: 22 }), finding({ key: "k1" }), finding({ key: "k2" }),
    ],
    clarity: { days: 7, sessions: 900, rage: [{ page: "app.nodaro.ai/pricing", sessions: 18 }], dead: [] },
    checks: [{ name: "funnel", ok: true, ours: 312, theirs: 300 }, { name: "recordings", ok: null, ours: 900, theirs: null }, { name: "links", ok: true, ours: 10, theirs: 10 }],
    refused: [],
  },
}

const PEOPLE: FindingPeople = {
  total: 63, pageSize: 25, steps: 8, sources: [{ source: "ai-assistant:chatgpt", people: 63, name: { en: "ChatGPT", he: "צ׳אט" } }],
  people: [
    { userId: "u-1", email: "ron@x.test", fullName: null, createdAt: "2026-11-18T10:00:00Z", pattern: "never-opened-editor", patternWords: null, sourceName: { en: "ChatGPT", he: "צ׳אט" }, detail: { seconds: 900, editorSeconds: 840, failures: 0, steps: 3, source: "ai-assistant:chatgpt" }, mayWrite: true, last: { at: "2026-11-18T10:16:00Z", what: "run", words: { en: "Ran Generate image, and it failed", he: 'הרצה של "Generate image" שנכשלה' }, run: RUN, model: "model-a", ran: { name: "generate-image", label: "Generate image" } } },
    { userId: "u-2", email: "tal@x.test", fullName: null, createdAt: "2026-11-18T10:00:00Z", pattern: null, patternWords: null, sourceName: { en: "ChatGPT", he: "צ׳אט" }, detail: { seconds: 0, editorSeconds: 0, failures: 0, steps: 0, source: "ai-assistant:chatgpt" }, mayWrite: false, last: null },
  ],
}

const FAILURES: Failures = {
  total: 93, truncated: false, people: 22, pageSize: 25,
  verdict: { kind: "model", title: { en: "Looks like a problem of one model.", he: "נראה כמו בעיה במודל אחד." }, text: { en: "71 of the 93 failures were with model-a.", he: "71 מתוך 93." }, ran: null },
  byModel: [{ name: "model-a", label: "model-a", runs: 212, failed: 71, commonFailure: { en: "No result came in time", he: "לא הגיעה תוצאה בזמן" }, mostlyWith: [{ name: "generate-video", label: "Generate video" }] }],
  byKind: [{ name: "generate-video", label: "Generate video", runs: 180, failed: 52, commonFailure: null, mostlyWith: [{ name: "model-a", label: "model-a" }] }],
  runs: [{ id: RUN, userId: "u-1", email: "adi@x.test", at: "2026-11-18T12:12:00Z", kind: "generate-video", kindName: "Generate video", model: "model-a", what: { en: "No result came in time", he: "לא הגיעה תוצאה בזמן" } }],
}

const WEEKS: readonly WeekLine[] = [
  { week: "2026-11-16", label: SUMMARY.label, title: null, signedUp: 312, findings: 4 },
  { week: "2026-11-09", label: { en: "9–15 Nov 2026", he: "9 עד 15 בנובמבר 2026" }, title: { en: "A quiet week.", he: "שבוע שקט." }, signedUp: 289, findings: 0 },
]

const h = {
  summary: SUMMARY as WeekSummary | null, weeks: WEEKS, runsHere: true, down: false, weeksDown: false, calls: [] as { url: URL; method: string; body: unknown }[],
  /** How a request to write is refused. */
  refused: null as { code: string; message: string } | null,
  /** What the pages behind a task are answered with. */
  failures: FAILURES, people: PEOPLE,
  /** What the week that is being written has, and how it is answered for. */
  written: (): string | null => null,
  made: { started: true, week: "2026-11-16", before: null as string | null },
  /** Held back until a test lets it go. */
  hold: null as Promise<void> | null,
}

beforeEach(() => {
  localStorage.setItem("nodaro-admin-numbers-language", "en")
  payer.on = false
  h.weeksDown = false
  h.summary = SUMMARY
  h.weeks = WEEKS
  h.runsHere = true
  h.down = false
  h.written = () => null
  h.made = { started: true, week: "2026-11-16", before: null }
  h.hold = null
  h.refused = null
  h.failures = FAILURES
  h.people = PEOPLE
  h.calls = []
  vi.stubGlobal("fetch", vi.fn(async (raw: string, init: RequestInit = {}) => {
    const url = new URL(String(raw), "http://x")
    h.calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined })
    const path = url.pathname.replace("/v1/admin/analytics/weekly", "")
    const answer = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { data } : { error: { message: "There is no summary of that week." } }), { status })
    if (init.method === "POST") return h.refused ? new Response(JSON.stringify({ error: h.refused }), { status: 409 }) : answer(h.made)
    if (path === "" && h.weeksDown) return new Response(JSON.stringify({ error: { code: "internal_error", message: "Failed to load the weeks" } }), { status: 500 })
    if (path === "") return answer({ weeks: h.weeks, runsHere: h.runsHere })
    if (h.down && !path.endsWith("/people") && !path.endsWith("/runs")) return new Response(JSON.stringify({ error: { code: "internal_error", message: "Failed to load the week" } }), { status: 500 })
    if (h.hold && url.search !== "" && h.calls.length > 1) await h.hold
    if (path.endsWith("/people")) return answer(h.people)
    if (path.includes("/people/")) return answer({ things: [{ at: "2026-11-18T08:02:00Z", what: "step", words: { en: "Signed up", he: "הרשמה" }, run: null, model: null, ran: null }, { at: "2026-11-18T08:05:00Z", what: "run", words: { en: "Ran Generate image, and it failed", he: 'הרצה של "Generate image" שנכשלה' }, run: RUN, model: "model-a", ran: { name: "generate-image", label: "Generate image" } }], truncated: false })
    if (path.endsWith("/runs")) return answer(h.failures)
    const written = h.written()
    if (written !== null) return answer({ ...SUMMARY, createdAt: written })
    return h.summary ? answer(h.summary) : answer(null, 404)
  }))
})

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/admin/weekly" element={<AdminWeeklyPage />} />
          <Route path="/admin/weekly/:week" element={<AdminWeeklyPage />} />
          <Route path="/admin/weekly/:week/people" element={<AdminWeeklyPeoplePage />} />
          <Route path="/admin/weekly/:week/runs" element={<AdminWeeklyRunsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const last = (end: string) => [...h.calls].reverse().find((c) => c.url.pathname.endsWith(end))!

describe("the weekly summary", () => {
  it("leads with the main thing, then what to do, each task with examples and their links", async () => {
    renderAt("/admin/weekly")
    expect(await screen.findByRole("heading", { level: 2, name: "More people signed up, but people from ChatGPT get stuck." })).toBeInTheDocument()
    const task = screen.getByRole("heading", { level: 3, name: "Fix the first steps for people from ChatGPT" }).closest("li")!
    expect(task).toHaveTextContent("63 of 97 made nothing.")
    expect(within(task).getByText("ron@x.test")).toBeInTheDocument()
    expect(within(task).getAllByRole("link", { name: "User page" })[0]).toHaveAttribute("href", "/admin/users/u-1")
    expect(within(task).getAllByRole("link", { name: "Recordings" })[0]).toHaveAttribute("href", expect.stringContaining("clarity.microsoft.com"))
    expect(within(task).getByRole("link", { name: "All 63 people, and what each one did" })).toHaveAttribute("href", peoplePath("2026-11-16", STUCK))
    const failing = screen.getByRole("heading", { level: 3, name: "Check what kept failing" }).closest("li")!
    expect(within(failing).getByRole("link", { name: "All failed runs, by model and by node" })).toHaveAttribute("href", "/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    // Every finding is a task, with its reason: the fourth as the first.
    const fourth = screen.getByRole("heading", { level: 3, name: "Task 2" }).closest("li")!
    expect(fourth).toHaveTextContent("Why 2")
    expect(within(fourth).getByRole("link", { name: "All 5 people, and what each one did" })).toHaveAttribute("href", "/admin/weekly/2026-11-16/people?finding=k2")
  })

  it("says what changed, where people came from, how far they got, and the checks", async () => {
    renderAt("/admin/weekly")
    const changed = (await screen.findByRole("heading", { level: 2, name: "What changed since last week" })).closest("section")!
    expect(changed).toHaveTextContent("Signed up312▲ up 8%last week: 289")
    expect(changed).toHaveTextContent("Reached the aha step: ran something on a second day96▼ down 4%last week: 100")
    expect(changed).toHaveTextContent("Paid for the first time7▲ 2 morelast week: 5")
    expect(screen.getByRole("rowheader", { name: "ChatGPT" }).closest("tr")!).toHaveTextContent("9731%48")
    expect(screen.getByText("The biggest drop: 3,700 between “Visited” and “Signed up”.")).toBeInTheDocument()
    const checks = screen.getByRole("region", { name: "Checks" })
    expect(checks).toHaveTextContent("PASSSigned up: 312 here, 300 on the Funnel page")
    expect(checks).toHaveTextContent("WAITINGOur visits against the recording tool's: waiting")
    expect(checks).toHaveTextContent("10 of 10 example links open the right person")
    expect(screen.getByRole("region", { name: "From the recording tool" })).toHaveTextContent("Most angry clicks: app.nodaro.ai/pricing (18)")
  })

  it("runs from a visit to a first payment, as numbers and as shares of the visitors", async () => {
    const now = { ...numbers, visited: 10_000, visitedFrom: null, tookCredits: 280, openedPricing: 150, openedPricingFrom: null }
    const before = { ...numbers, signedUp: 289, aha: 100, paid: 5, visited: 8_000, visitedFrom: null, tookCredits: 250, openedPricing: 120, openedPricingFrom: null }
    h.summary = { ...SUMMARY, data: { ...SUMMARY.data, numbers: { now, before } } }
    renderAt("/admin/weekly")
    const changed = (await screen.findByRole("heading", { level: 2, name: "What changed since last week" })).closest("section")!
    const labels = within(changed).getAllByRole("term").map((t) => t.textContent)
    expect(labels).toEqual(["Visited", "Signed up", "Took the free credits", "Got a first result", "Reached the aha step: ran something on a second day", "Opened the payment page", "Paid for the first time"])
    expect(changed).toHaveTextContent("Visited10,000▲ up 25%last week: 8,000")
    expect(changed).toHaveTextContent("Took the free credits280▲ up 12%last week: 250")
    expect(changed).toHaveTextContent("Opened the payment page150▲ up 25%last week: 120")
    const shares = screen.getByRole("heading", { level: 2, name: "Out of the week's visitors" }).closest("section")!
    expect(shares).toHaveTextContent("Visited10,000▲ up 25%last week: 8,000")
    // 312 of 10,000 against 289 of 8,000: fewer of the visitors signed up, though more did.
    expect(shares).toHaveTextContent("Signed up3.1%▼ down 0.5 points312 of 10,000last week: 3.6%")
    expect(shares).toHaveTextContent("Paid for the first time\u200e<0.1%same as last week7 of 10,000last week: \u200e<0.1%")
  })

  it("says what a week did not count, instead of a nothing", async () => {
    // Visits counted from the Tuesday; the week before not at all, and opening the pricing not recorded then.
    const now = { ...numbers, visited: 900, visitedFrom: "2026-11-17", tookCredits: 280, openedPricing: 150, openedPricingFrom: null }
    const before = { ...numbers, signedUp: 289, aha: 100, paid: 5, visited: null, visitedFrom: null, tookCredits: 250, openedPricing: null, openedPricingFrom: null }
    h.summary = { ...SUMMARY, data: { ...SUMMARY.data, numbers: { now, before } } }
    renderAt("/admin/weekly")
    const changed = (await screen.findByRole("heading", { level: 2, name: "What changed since last week" })).closest("section")!
    expect(changed).toHaveTextContent("Visited900counted from 17 Novlast week: not counted")
    expect(changed).toHaveTextContent("Opened the payment page150last week: not counted")
    const shares = screen.getByRole("heading", { level: 2, name: "Out of the week's visitors" }).closest("section")!
    expect(shares).toHaveTextContent("Signed up—no whole week of visitors to compare with")
  })

  it("shows a dash on a week written before the new steps were counted", async () => {
    renderAt("/admin/weekly")
    const changed = (await screen.findByRole("heading", { level: 2, name: "What changed since last week" })).closest("section")!
    expect(changed).toHaveTextContent("Visited—not in this week's summary")
    expect(changed).toHaveTextContent("Took the free credits—not in this week's summary")
    expect(changed).toHaveTextContent("Opened the payment page—not in this week's summary")
  })

  it("links only to weeks there are", async () => {
    renderAt("/admin/weekly/2026-11-16")
    expect(await screen.findByRole("link", { name: "Previous week" })).toHaveAttribute("href", "/admin/weekly/2026-11-09")
    expect(screen.queryByRole("link", { name: "Next week" })).toBeNull()
    expect(screen.getByRole("link", { name: "9–15 Nov 2026" })).toBeInTheDocument()
  })

  it("reads in Hebrew", async () => {
    renderAt("/admin/weekly")
    await screen.findByText("97 came.")
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByRole("heading", { level: 2, name: "יותר אנשים נרשמו." })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "לכל 63 האנשים, ומה נעשה בכל חשבון" })).toBeInTheDocument()
    expect(screen.getByText("▲ עלייה של 8 אחוז")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("shows every source, the first few and the rest on request", async () => {
    const source = (n: number) => ({ source: `referral:site-${n}.example`, signedUp: 10 - n, made: 1, before: 0 })
    h.summary = { ...SUMMARY, data: { ...SUMMARY.data, sources: Array.from({ length: 10 }, (_, i) => source(i)) } }
    renderAt("/admin/weekly")
    const from = await screen.findByRole("region", { name: "Where they came from" })
    expect(within(from).getAllByRole("rowheader")).toHaveLength(8)
    await userEvent.click(within(from).getByRole("button", { name: "2 more channels" }))
    expect(within(from).getAllByRole("rowheader")).toHaveLength(10)
    // The button stays, and the keyboard with it.
    expect(within(from).getByRole("button", { name: "Fewer channels" })).toHaveFocus()
    // Who came through what is not listed is said: 55 of the 312.
    expect(from).toHaveTextContent("The 10 biggest channels; 257 more signed up through others.")
    await userEvent.click(within(from).getByRole("button", { name: "Fewer channels" }))
    expect(within(from).getAllByRole("rowheader")).toHaveLength(8)
  })

  it("says one of one who came through another channel", async () => {
    const source = { source: "direct", signedUp: 311, made: 1, before: 0 }
    h.summary = { ...SUMMARY, data: { ...SUMMARY.data, sources: [source] } }
    renderAt("/admin/weekly")
    const from = await screen.findByRole("region", { name: "Where they came from" })
    expect(from).toHaveTextContent("one more signed up through another.")
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByRole("region", { name: "מאיפה הגיעו" })).toHaveTextContent("עוד הרשמה אחת הגיעה דרך ערוץ אחר.")
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("says nothing of other channels where all who signed up are listed", async () => {
    h.summary = { ...SUMMARY, data: { ...SUMMARY.data, sources: [{ source: "direct", signedUp: 312, made: 1, before: 0 }] } }
    renderAt("/admin/weekly")
    expect(await screen.findByRole("region", { name: "Where they came from" })).not.toHaveTextContent("more signed up through others")
  })

  it("says when the list of weeks could not be read", async () => {
    h.weeksDown = true
    renderAt("/admin/weekly")
    expect(await screen.findByRole("alert")).toHaveTextContent("The list of weeks could not be read: Failed to load the weeks")
    expect(screen.getByText("97 came.")).toBeInTheDocument()
  })

  it.each(["/admin/weekly", "/admin/weekly/2026-11-16/people?finding=k", "/admin/weekly/2026-11-16/runs?finding=k"])("is not offered where one account pays for everybody: %s", async (path) => {
    payer.on = true
    renderAt(path)
    expect(await screen.findByText("The numbers are not offered here: one account pays for everybody.")).toBeInTheDocument()
    expect(h.calls).toEqual([])
  })

  it("calls a week by its whole name, its years in it, and adds nothing to it", async () => {
    h.weeks = [...WEEKS, { week: "2024-12-30", label: { en: "30 Dec 2024 – 5 Jan 2025", he: "30 בדצמבר 2024 עד 5 בינואר 2025" }, title: null, signedUp: 1, findings: 0 }]
    renderAt("/admin/weekly")
    expect(await screen.findByRole("link", { name: "30 Dec 2024 – 5 Jan 2025" })).toBeInTheDocument()
    expect(screen.getByText("Weekly summary · 16–22 Nov 2026")).toBeInTheDocument()
  })

  it("writes none where weeks are not written, and says so", async () => {
    h.summary = null
    h.weeks = []
    h.runsHere = false
    renderAt("/admin/weekly")
    expect(await screen.findByText(/A week is written in production/)).toBeInTheDocument()
    expect(screen.getByText("No week has been written yet. The first one is written on Monday morning.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Write last week's now" })).toBeNull()
  })

  const posts = () => h.calls.filter((c) => c.method === "POST").map((c) => c.body)
  /** The morning after the last whole week ended. */
  const onMonday = (): string => {
    const last = lastWholeWeek(new Date())
    vi.useFakeTimers({ now: new Date(Date.parse(`${last}T00:00:00Z`) + 7 * 86_400_000 + 3_600_000), toFake: ["Date"] })
    return last
  }

  it("asks before it replaces the one there is, and says so to the server", async () => {
    h.weeks = [{ ...WEEKS[0]!, week: onMonday() }]
    renderAt("/admin/weekly")
    await userEvent.click(await screen.findByRole("button", { name: "Write last week's now" }))
    expect(screen.getByText(/There is one already/)).toBeInTheDocument()
    expect(posts()).toEqual([])
    await userEvent.click(screen.getByRole("button", { name: "Yes" }))
    await waitFor(() => expect(posts()).toEqual([{ replace: true }]))
    vi.useRealTimers()
  })

  it("replaces nothing that was written since the page was opened: the server says that it is there, and then it is asked about", async () => {
    const last = onMonday()
    h.summary = null
    h.weeks = []
    renderAt("/admin/weekly")
    const button = await screen.findByRole("button", { name: "Write last week's now" })
    // Meanwhile it was written, by the clock or by another admin.
    h.weeks = [{ ...WEEKS[0]!, week: last }]
    h.refused = { code: "already_there", message: "That week has a summary." }
    await userEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent("That week has a summary.")
    expect(posts()).toEqual([{ replace: false }])
    await userEvent.click(screen.getByRole("button", { name: "Write last week's now" }))
    expect(await screen.findByText(/There is one already/)).toBeInTheDocument()
    expect(posts()).toHaveLength(1)
    vi.useRealTimers()
  })

  it("says when there is none, and writes last week's on request", async () => {
    h.summary = null
    h.weeks = []
    renderAt("/admin/weekly")
    expect(await screen.findByText(/No week has been written yet/)).toBeInTheDocument()
    await userEvent.click(await screen.findByRole("button", { name: "Write last week's now" }))
    await waitFor(() => expect(h.calls.some((c) => c.method === "POST")).toBe(true))
    expect(posts()).toEqual([{ replace: false }])
    const button = await screen.findByRole("button", { name: "Being written…" })
    expect(button).toHaveAttribute("aria-disabled", "true")
    expect(button).toHaveFocus()
  })

  it("offers to write last week's only while it may be written: when there is none, or a day after it ended", () => {
    const weeks = [{ ...WEEKS[0]!, week: "2026-11-16" }]
    expect(lastWholeWeek(new Date("2026-11-23T00:00:00Z"))).toBe("2026-11-16")
    expect(lastWholeWeek(new Date("2026-11-22T23:59:00Z"))).toBe("2026-11-09")
    expect(mayWriteWeek(weeks, new Date("2026-11-23T08:00:00Z"))).toBe(true)
    expect(mayWriteWeek(weeks, new Date("2026-11-24T00:00:01Z"))).toBe(false)
    expect(mayWriteWeek([], new Date("2026-11-27T08:00:00Z"))).toBe(true)
  })

  describe("while it is written", () => {
    function Maker({ giveUpMs = 60_000 }: { readonly giveUpMs?: number }) {
      const make = useMakeWeek({ askEveryMs: 20, giveUpMs })
      return (
        <button type="button" onClick={() => make.start(true)}>
          {make.busy ? "busy" : make.late ? "late" : "write"}
        </button>
      )
    }
    const renderMaker = (giveUpMs?: number) =>
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })}>
          <Maker giveUpMs={giveUpMs} />
        </QueryClientProvider>,
      )

    it("waits until that week has another than it had, whatever the clock here says", async () => {
      h.made = { started: true, week: "2026-11-16", before: "2026-11-23T06:00:00Z" }
      let now = "2026-11-23T06:00:00Z"
      h.written = () => now
      renderMaker()
      await userEvent.click(screen.getByRole("button", { name: "write" }))
      await waitFor(() => expect(h.calls.filter((c) => c.url.pathname.endsWith("/2026-11-16")).length).toBeGreaterThan(2))
      expect(screen.getByRole("button", { name: "busy" })).toBeInTheDocument()
      // Written by a clock a year behind this browser's: it is another one all the same.
      now = "2025-01-01T00:00:00Z"
      expect(await screen.findByRole("button", { name: "write" })).toBeInTheDocument()
    })

    it("stops waiting for one that does not come, and says so", async () => {
      h.summary = null
      renderMaker(60)
      await userEvent.click(screen.getByRole("button", { name: "write" }))
      expect(await screen.findByRole("button", { name: "late" })).toBeInTheDocument()
    })
  })

  it("is not there for a week without one", async () => {
    h.summary = null
    renderAt("/admin/weekly/2026-01-05")
    expect(await screen.findByText(/There is no summary of that week/)).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "The newest one" })).toHaveAttribute("href", "/admin/weekly")
  })
})

describe("everyone behind a task", () => {
  it("is a table of them, with how far each got and the last thing they did", async () => {
    renderAt(peoplePath("2026-11-16", STUCK))
    const row = (await screen.findByRole("button", { name: "ron@x.test" })).closest("tr")!
    expect(row).toHaveTextContent("ChatGPT18 Nov 20263 of 814 minRan Generate image, and it failed7f3a91c2")
    expect(within(row).getByRole("link", { name: "7f3a91c2" })).toHaveAttribute("href", `/admin/job/${RUN}`)
    // A message goes only to those who agreed to marketing emails.
    expect(row).toHaveTextContent("ron@x.testAgreed to marketing emails")
    expect(screen.getByRole("button", { name: "tal@x.test" }).closest("tr")!).toHaveTextContent("tal@x.testDid not agree to marketing emails")
    expect(screen.getByText("63 people")).toBeInTheDocument()
    expect(last("/people").url.searchParams.get("finding")).toBe(STUCK)
  })

  it("shows the rows of the filter before as waiting, and counts nobody, until the new one's come", async () => {
    renderAt(peoplePath("2026-11-16", STUCK))
    await screen.findByText("63 people")
    let letGo = (): void => undefined
    h.hold = new Promise((resolve) => {
      letGo = resolve
    })
    await userEvent.click(screen.getByRole("button", { name: "48: Never opened the editor" }))
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull())
    expect(screen.queryByText("63 people")).toBeNull()
    expect(screen.getByRole("button", { name: "ron@x.test" })).toBeInTheDocument()
    // How many pages it has is not known yet.
    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(h.calls.some((c) => c.url.searchParams.get("page") === "1")).toBe(false)
    letGo()
    expect(await screen.findByText("63 people")).toBeInTheDocument()
    expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  })

  it("says when there is no summary of that week, and counts nobody", async () => {
    h.summary = null
    renderAt(peoplePath("2026-01-05", STUCK))
    expect(await screen.findByText("There is no summary of that week.")).toBeInTheDocument()
    expect(screen.queryByText("63 people")).toBeNull()
  })

  it("reads in Hebrew, a node by the name the editor calls it", async () => {
    renderAt(peoplePath("2026-11-16", STUCK))
    await screen.findByRole("button", { name: "ron@x.test" })
    await userEvent.click(screen.getByRole("button", { name: "עברית" }))
    expect(screen.getByRole("button", { name: "ron@x.test" }).closest("tr")!).toHaveTextContent('הרצה של "יצירת תמונה" שנכשלה')
    await userEvent.click(screen.getByRole("button", { name: "English" }))
  })

  it("opens a row to what that person did, in order, with the run's id", async () => {
    renderAt(peoplePath("2026-11-16", STUCK))
    await userEvent.click(await screen.findByRole("button", { name: "ron@x.test" }))
    const list = await within((await screen.findByText("What they did, in order")).closest("td")!).findByRole("list")
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["18 Nov 10:02Signed up", "18 Nov 10:05Ran Generate image, and it failedmodel-a7f3a91c2"])
    expect(last("/people/u-1").url.pathname).toBe("/v1/admin/analytics/weekly/2026-11-16/people/u-1")
  })

  it("is filtered by what they have in common, and by source, from the first page", async () => {
    renderAt(peoplePath("2026-11-16", STUCK))
    await userEvent.click(await screen.findByRole("button", { name: "Next" }))
    expect(last("/people").url.searchParams.get("page")).toBe("1")
    await userEvent.click(screen.getByRole("button", { name: "48: Never opened the editor" }))
    await waitFor(() => expect(last("/people").url.searchParams.get("pattern")).toBe("never-opened-editor"))
    expect(last("/people").url.searchParams.get("page")).toBe("0")
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Source" }), "ai-assistant:chatgpt")
    await waitFor(() => expect(last("/people").url.searchParams.get("source")).toBe("ai-assistant:chatgpt"))
  })
})

describe("the failed runs behind a task", () => {
  it("say what it looks like, by model and by node, and every run by its id", async () => {
    renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    expect(await screen.findByText("Looks like a problem of one model.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "model-a" }).closest("tr")!).toHaveTextContent("model-a21271 (33%)No result came in timeGenerate video")
    const run = screen.getByRole("link", { name: "7f3a91c2" })
    expect(run).toHaveAttribute("href", `/admin/job/${RUN}`)
    expect(run.closest("tr")!).toHaveTextContent("18 Nov 14:12adi@x.testmodel-aGenerate videoNo result came in time")
    expect(screen.getByText(/This is a guess from the data/)).toBeInTheDocument()
  })

  it("say when there is no summary of that week, and nothing of what stood out in it", async () => {
    h.summary = null
    h.failures = { ...FAILURES, total: 0, people: 0, byModel: [], byKind: [], runs: [] }
    renderAt("/admin/weekly/2026-01-05/runs?finding=failed-in-a-row")
    expect(await screen.findByText("There is no summary of that week.")).toBeInTheDocument()
    expect(screen.queryByText("Looks like a problem of one model.")).toBeNull()
    expect(screen.queryByText(/No failed runs to show/)).toBeNull()
  })

  it("say nothing of what happened where nothing failed, and why a filter shows none", async () => {
    h.failures = { ...FAILURES, total: 0, people: 0, byModel: [], byKind: [], runs: [] }
    const none = renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    expect(await screen.findByText("No failed runs to show: runs their owner deleted are not kept.")).toBeInTheDocument()
    expect(screen.queryByText("What seems to have happened")).toBeNull()
    expect(screen.queryByText(/credits go back/)).toBeNull()
    none.unmount()
    h.failures = { ...FAILURES, total: 0, runs: [] }
    renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    await userEvent.click(await screen.findByRole("button", { name: "model-a" }))
    expect(await screen.findByText("No failed runs of this model and node together.")).toBeInTheDocument()
  })

  it.each(["people", "runs"])("say it when the week itself could not be read: %s", async (page) => {
    h.down = true
    renderAt(`/admin/weekly/2026-11-16/${page}?finding=failed-in-a-row`)
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to load the week")
  })

  it("of the filter before are shown as waiting, and no page of theirs is turned, until the new one's come", async () => {
    renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    await screen.findByText("Looks like a problem of one model.")
    let letGo = (): void => undefined
    h.hold = new Promise((resolve) => {
      letGo = resolve
    })
    h.failures = { ...FAILURES, total: 8 }
    await userEvent.click(screen.getByRole("button", { name: "model-a" }))
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull())
    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(h.calls.some((c) => c.url.searchParams.get("page") === "1")).toBe(false)
    letGo()
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull())
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull()
    expect(screen.getByRole("link", { name: "7f3a91c2" })).toBeInTheDocument()
  })

  it("past the last page are the last page's, not none", async () => {
    renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    await userEvent.click(await screen.findByRole("button", { name: "Next" }))
    await waitFor(() => expect(last("/runs").url.searchParams.get("page")).toBe("1"))
    // Their owners deleted most of them meanwhile.
    h.failures = { ...FAILURES, total: 8, runs: [] }
    await screen.findByText("Showing 26–50 of 93")
    await userEvent.click(screen.getByRole("button", { name: "Next" }))
    expect(await screen.findByText("Showing 1–25 of 93")).toBeInTheDocument()
    expect(last("/runs").url.searchParams.get("page")).toBe("2")
    expect(screen.getByRole("link", { name: "7f3a91c2" })).toBeInTheDocument()
    expect(screen.queryByText(/No failed runs to show/)).toBeNull()
  })

  it("are filtered by a model or a node", async () => {
    renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    await userEvent.click(await screen.findByRole("button", { name: "model-a" }))
    await waitFor(() => expect(last("/runs").url.searchParams.get("model")).toBe("model-a"))
    await userEvent.click(screen.getByRole("button", { name: "Generate video" }))
    await waitFor(() => expect(last("/runs").url.searchParams.get("kind")).toBe("generate-video"))
  })

  it("can copy a run's whole id", async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    renderAt("/admin/weekly/2026-11-16/runs?finding=failed-in-a-row")
    await userEvent.click(await screen.findByRole("button", { name: `Copy run ID ${RUN}` }))
    expect(writeText).toHaveBeenCalledWith(RUN)
  })
})

describe("the words of it", () => {
  it("say who a task is about, one or many", () => {
    expect(linkWords(SUMMARY.data.findings[0]!).en).toBe("All 63 people, and what each one did")
    expect(linkWords({ ...SUMMARY.data.findings[2]!, people: 1 }).en).toBe("Who it is, and what they did")
  })

  it("say how far apart our visits and the recording tool's are", () => {
    expect(checkWords({ name: "recordings", ok: true, ours: 100, theirs: 96 }).en).toBe("Visits: 100 here, 96 in the recording tool (4% apart)")
    // A gap has its reason beside it: fewer of theirs is who did not allow it, more of theirs is what we missed.
    expect(checkWords({ name: "recordings", ok: true, ours: 200, theirs: 70 })).toEqual({
      en: "Visits: 200 here, 70 in the recording tool (65% apart): who does not allow recording is not in it",
      he: "ביקורים: 200 אצלנו, 70 בכלי שמקליט (פער של 65 אחוז): מי שלא מאשרים הקלטה לא מופיעים בו",
    })
    expect(checkWords({ name: "recordings", ok: false, ours: 50, theirs: 75 }).en).toBe("Visits: 50 here, 75 in the recording tool (50% apart): some were not counted here")
    // None of ours and many of theirs is the case it is for: that is no gap of nothing.
    expect(checkWords({ name: "recordings", ok: false, ours: 0, theirs: 50 })).toEqual({
      en: "Visits: 0 here, 50 in the recording tool: some were not counted here",
      he: "ביקורים: 0 אצלנו, 50 בכלי שמקליט: חלק לא נספרו אצלנו",
    })
    expect(checkWords({ name: "links", ok: null, ours: 0, theirs: 0 }).en).toBe("No example links this week")
  })
})
