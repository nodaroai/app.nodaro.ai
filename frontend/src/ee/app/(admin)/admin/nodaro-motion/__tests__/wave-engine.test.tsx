/**
 * Admin → Video Remake with a third engine, Nodaro Wave, listed by the server.
 *
 * - Every section that shows engines shows Wave, whatever this environment's engine package runs: the engine's own
 *   block (its internal id beside its name), its engine prompt, its Run defaults and its shot lock. A save replaces
 *   the whole row, so a section that hid an engine would erase its entry.
 * - Under each, while some environment's engine package does not run Wave, one line names those environments; none
 *   for an engine every package runs, and none when every package runs Wave.
 * - The "Offered in" section is on the page, apart from the page's Save.
 * - Run defaults offer each engine only what it runs: the styles the server names, and Economy and Full only where the
 *   server lists a size with both ways (older Wave packages have none). A saved Quality with no such size
 *   shows as unavailable and a save keeps it, as the Resolution select does for a size not offered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../../../../../tools/vitest/ci-limits.mjs"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { ENVIRONMENTS, fetchMock, offerRuns, renderWith, resetRoutes, routes, sentTo } from "../../trends/__tests__/harness"
import AdminNodaroMotionPage from "../page"
import { OFFERED_IN_HEADING, engineNotRunNote } from "../video-remake-offer"

const ENGINES = [
  { id: "nodaro-prism", name: "Nodaro Prism", internal: "seedance-2-5" },
  { id: "nodaro-pulse", name: "Nodaro Pulse", internal: "kling-4" },
  { id: "nodaro-wave", name: "Nodaro Wave", internal: "happywan" },
]
const NOTE = engineNotRunNote("Nodaro Wave", ["production"])
const offerView = (productionRunsWave: boolean) => ({
  body: {
    data: {
      offer: {},
      ids: [
        { id: "nodaro-wave", name: "Nodaro Wave", type: "engine" },
        { id: "nodaro-wave-prime", name: "Nodaro Wave Prime", type: "choice" },
      ],
      environments: [
        { id: "staging", runs: offerRuns() },
        { id: "production", runs: offerRuns({ "nodaro-wave": productionRunsWave, "nodaro-wave-prime": productionRunsWave }) },
      ],
    },
  },
})

const DEFAULTS_GET = "GET /v1/admin/video-remake/defaults"
const DEFAULTS_PUT = "PUT /v1/admin/video-remake/defaults"
// `quality`: per engine, the sizes where Quality offers both ways on this deployment (the server's `qualityOffered`).
const defaultsView = (quality: Record<string, string[]>, defaults: Record<string, unknown> = {}) => ({
  body: {
    data: {
      defaults,
      engines: ENGINES.map(({ id, name }) => ({ id, name })),
      styles: { "nodaro-prism": ["precise", "motion"], "nodaro-pulse": ["precise", "motion"], "nodaro-wave": ["precise"] },
      resolutions: { "nodaro-prism": ["480p", "720p", "1080p"], "nodaro-pulse": ["720p", "1080p"], "nodaro-wave": ["480p", "720p", "1080p"] },
      quality,
    },
  },
})

beforeEach(() => {
  resetRoutes()
  vi.stubGlobal("fetch", fetchMock)
  const never = (key: string) => ({ body: { data: { [key]: null, updatedAt: null, engines: ENGINES } } })
  routes["GET /v1/admin/video-remake/masking"] = () => never("masking")
  routes["GET /v1/admin/video-remake/motion"] = () => ({ body: { data: { motion: null, updatedAt: null, engines: ENGINES, promptStyles: ["precise", "flexible"] } } })
  routes["GET /v1/admin/video-remake/style"] = () => ({ body: { data: { style: null, updatedAt: null, engines: ENGINES, supported: true } } })
  routes["GET /v1/admin/video-remake/steps"] = () => never("steps")
  routes["GET /v1/admin/video-remake/shot-lock"] = () => ({ body: { data: { shotLock: null, updatedAt: null, engines: ENGINES, supported: true } } })
  routes["GET /v1/admin/video-remake/prompt-parts"] = () => ({ body: { data: { promptParts: null, updatedAt: null, engines: ENGINES, styles: ["precise", "motion"] } } })
  routes[DEFAULTS_GET] = () => defaultsView({})
  routes["GET /v1/admin/trends/engine-environments"] = () => ({ body: { data: ENVIRONMENTS } })
  routes["GET /v1/admin/video-remake/offer"] = () => offerView(false)
})
afterEach(() => vi.unstubAllGlobals())

const notesOf = (container: HTMLElement) => within(container).queryAllByTestId("engine-runs-note")

describe("Admin → Video Remake with Nodaro Wave", { timeout: scaledTimeout(20_000) }, () => {
  it("shows Wave in every section that shows engines, each with the note naming where its package does not run it", async () => {
    renderWith(<AdminNodaroMotionPage />)
    const block = (await screen.findByRole("heading", { name: "Nodaro Wave (happywan)" })).closest("section") as HTMLElement
    await waitFor(() => expect(within(block).getByText(NOTE)).toBeInTheDocument())

    const prompt = (await screen.findByRole("heading", { name: /^Engine prompt: Nodaro Wave/ })).closest("section") as HTMLElement
    expect(within(prompt).getByText(NOTE)).toBeInTheDocument()

    const defaults = await screen.findByRole("region", { name: "Run defaults" })
    const waveDefaults = await within(defaults).findByRole("group", { name: "Nodaro Wave" })
    expect(within(waveDefaults).getByText(NOTE)).toBeInTheDocument()
    expect(within(waveDefaults).getByRole("combobox", { name: "Style" })).toHaveValue("precise")

    const shotLock = await screen.findByTestId("shot-lock")
    const waveShotLock = within(shotLock).getByRole("group", { name: "Nodaro Wave" })
    expect(within(waveShotLock).getByText(NOTE)).toBeInTheDocument()

    // Prism and Pulse: every package runs them, so no line under them.
    for (const name of ["Nodaro Prism (Seedance 2.5)", "Nodaro Pulse (Kling 4)"]) {
      expect(notesOf(screen.getByRole("heading", { name }).closest("section") as HTMLElement)).toEqual([])
    }
    expect(notesOf(document.body).every((note) => note.getAttribute("data-engine") === "nodaro-wave")).toBe(true)

    expect(screen.getByRole("region", { name: OFFERED_IN_HEADING })).toBeInTheDocument()
  })

  it("saves the starting engine and style separately from the defaults for runs", async () => {
    const user = userEvent.setup()
    const view = defaultsView({}, { "nodaro-wave": { style: "motion" } })
    view.body.data.styles["nodaro-wave"] = ["precise", "motion"]
    const formStart = { engine: "nodaro-wave", style: "precise" }
    const put = "PUT /v1/admin/video-remake/form-start"
    routes[DEFAULTS_GET] = () => ({ body: { data: { ...view.body.data, formStart, mcpStart: formStart, apiStart: formStart } } })
    routes[put] = (init) => ({ body: { data: JSON.parse(String(init?.body)) } })
    renderWith(<AdminNodaroMotionPage />)
    const panel = within(await screen.findByRole("region", { name: "Browser defaults" }))
    const engine = panel.getByRole("combobox", { name: "Default engine" })
    const style = panel.getByRole("combobox", { name: "Starting style" })
    expect(engine).toHaveValue("nodaro-wave")
    expect(optionValues(engine)).toEqual(ENGINES.map(({ id }) => id))
    expect(style).toHaveValue("precise")
    expect(optionValues(style)).toEqual(["precise", "motion"])
    const save = panel.getByRole("button", { name: "Save Browser defaults" })
    expect(save).toBeDisabled()
    await user.selectOptions(engine, "nodaro-pulse")
    await user.selectOptions(style, "motion")
    await user.click(save)
    await waitFor(() => expect(sentTo(put)).toEqual([{ formStart: { engine: "nodaro-pulse", style: "motion" } }]))
    await waitFor(() => expect(save).toBeDisabled())
    expect(engine).toHaveValue("nodaro-pulse")
    const mcp = within(screen.getByRole("region", { name: "MCP defaults" }))
    const api = within(screen.getByRole("region", { name: "API defaults" }))
    await user.selectOptions(mcp.getByRole("combobox", { name: "Starting style" }), "motion")
    await user.click(mcp.getByRole("button", { name: "Save MCP defaults" }))
    await waitFor(() => expect(sentTo(put)[1]).toEqual({ surface: "mcp", formStart: { engine: "nodaro-wave", style: "motion" } }))
    expect(api.getByRole("combobox", { name: "Starting style" })).toHaveValue("precise")
    await user.selectOptions(api.getByRole("combobox", { name: "Default engine" }), "nodaro-prism")
    await user.click(api.getByRole("button", { name: "Save API defaults" }))
    await waitFor(() => expect(sentTo(put)[2]).toEqual({ surface: "api", formStart: { engine: "nodaro-prism", style: "precise" } }))
    expect(mcp.getByRole("combobox", { name: "Default engine" })).toHaveValue("nodaro-wave")
    expect(engine).toHaveValue("nodaro-pulse")
    expect(sentTo(DEFAULTS_PUT)).toEqual([])
  })

  it("Run defaults offer each engine only the styles the server names: older Wave packages offer Precise alone", async () => {
    renderWith(<AdminNodaroMotionPage />)
    const defaults = await screen.findByRole("region", { name: "Run defaults" })
    await within(defaults).findByRole("group", { name: "Nodaro Wave" })
    const style = (name: string) => within(within(defaults).getByRole("group", { name })).getByRole("combobox", { name: "Style" })
    const values = (select: HTMLElement) => within(select).getAllByRole("option").map((o) => o.getAttribute("value"))
    expect(values(style("Nodaro Wave"))).toEqual(["precise"])
    expect(values(style("Nodaro Prism"))).toEqual(["precise", "motion"])
    expect(values(style("Nodaro Pulse"))).toEqual(["precise", "motion"])
  })

  const qualityOf = (defaults: HTMLElement, name: string) => within(within(defaults).getByRole("group", { name })).getByRole("combobox", { name: "Quality" })
  const optionValues = (select: HTMLElement) => within(select).getAllByRole("option").map((o) => o.getAttribute("value"))

  it("shows Wave Flex, quality and style-only prompts independently of previz", async () => {
    const view = defaultsView({ "nodaro-wave": ["720p", "1080p"] })
    view.body.data.styles["nodaro-wave"].push("motion")
    view.body.data.resolutions["nodaro-wave"].push("4k")
    routes[DEFAULTS_GET] = () => view
    routes["GET /v1/admin/video-remake/prompt-parts"] = () => ({ body: { data: { promptParts: null, updatedAt: null, engines: ENGINES, styles: ["precise", "motion", "styleOnly", "previz"] } } })
    renderWith(<AdminNodaroMotionPage />)
    const defaults = await screen.findByRole("region", { name: "Run defaults" })
    const wave = await within(defaults).findByRole("group", { name: "Nodaro Wave" })
    expect(optionValues(within(wave).getByRole("combobox", { name: "Style" }))).toEqual(["precise", "motion"])
    expect(optionValues(qualityOf(defaults, "Nodaro Wave"))).toEqual(["", "economy", "full"])
    expect(optionValues(within(wave).getByRole("combobox", { name: "Resolution" }))).toContain("4k")
    const tabs = await screen.findByRole("tablist", { name: "Nodaro Wave styles" })
    expect(within(tabs).getByText("Style only")).toBeInTheDocument()
    expect(within(tabs).queryByText("3D previz")).toBeNull()
  })

  it("Run defaults offer Economy and Full only to an engine the server lists a size for: older Wave packages have none", async () => {
    routes[DEFAULTS_GET] = () => defaultsView({ "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["1080p"] })
    const first = renderWith(<AdminNodaroMotionPage />)
    let defaults = await screen.findByRole("region", { name: "Run defaults" })
    await within(defaults).findByRole("group", { name: "Nodaro Wave" })
    expect(optionValues(qualityOf(defaults, "Nodaro Wave"))).toEqual([""])
    expect(optionValues(qualityOf(defaults, "Nodaro Prism"))).toEqual(["", "economy", "full"])
    expect(optionValues(qualityOf(defaults, "Nodaro Pulse"))).toEqual(["", "economy", "full"])
    first.unmount()

    // A deployment that lists no size for Pulse: Pulse offers Automatic alone, as Wave does.
    routes[DEFAULTS_GET] = () => defaultsView({ "nodaro-prism": ["720p"] })
    renderWith(<AdminNodaroMotionPage />)
    defaults = await screen.findByRole("region", { name: "Run defaults" })
    await within(defaults).findByRole("group", { name: "Nodaro Wave" })
    expect(optionValues(qualityOf(defaults, "Nodaro Pulse"))).toEqual([""])
    expect(optionValues(qualityOf(defaults, "Nodaro Wave"))).toEqual([""])
    expect(optionValues(qualityOf(defaults, "Nodaro Prism"))).toEqual(["", "economy", "full"])
  })

  it("a saved Quality on an engine with no such size shows as unavailable, and a save of the section sends it back unchanged", async () => {
    const user = userEvent.setup()
    const saved = { "nodaro-prism": { style: "motion" }, "nodaro-pulse": { style: "precise", quality: "full" }, "nodaro-wave": { style: "precise", quality: "economy" } }
    routes[DEFAULTS_GET] = () => defaultsView({}, saved)
    routes[DEFAULTS_PUT] = (init) => defaultsView({}, JSON.parse(String(init?.body)).defaults)
    renderWith(<AdminNodaroMotionPage />)
    const defaults = await screen.findByRole("region", { name: "Run defaults" })
    await within(defaults).findByRole("group", { name: "Nodaro Wave" })
    await waitFor(() => expect(qualityOf(defaults, "Nodaro Pulse")).toHaveValue("full"))
    expect(within(qualityOf(defaults, "Nodaro Pulse")).getByRole("option", { name: "Full (unavailable)" })).toBeDisabled()
    expect(optionValues(qualityOf(defaults, "Nodaro Pulse"))).toEqual(["", "full"])
    expect(qualityOf(defaults, "Nodaro Wave")).toHaveValue("economy")
    expect(within(qualityOf(defaults, "Nodaro Wave")).getByRole("option", { name: "Economy (unavailable)" })).toBeDisabled()

    const prismStyle = within(within(defaults).getByRole("group", { name: "Nodaro Prism" })).getByRole("combobox", { name: "Style" })
    await user.selectOptions(prismStyle, "precise")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sentTo(DEFAULTS_PUT)).toEqual([{ defaults: { ...saved, "nodaro-prism": { style: "precise" } } }]))
  })

  it("says nothing under Wave once every package runs it", async () => {
    routes["GET /v1/admin/video-remake/offer"] = () => offerView(true)
    renderWith(<AdminNodaroMotionPage />)
    await screen.findByRole("heading", { name: "Nodaro Wave (happywan)" })
    await within(await screen.findByRole("region", { name: OFFERED_IN_HEADING })).findByRole("group", { name: "Nodaro Wave" })
    expect(notesOf(document.body)).toEqual([])
  })
})
