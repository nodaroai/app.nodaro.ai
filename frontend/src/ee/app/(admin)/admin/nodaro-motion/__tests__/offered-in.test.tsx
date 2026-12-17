/**
 * Admin → Video Remake → Offered in (the `video_remake_offer` setting) and the note under an engine's settings.
 *
 * - One row per listed id (the view's `ids`, in order) and one tick per environment (the view's `environments`).
 * - A tick changes the section's draft only; its own Save sends `{ offer }` in the setting's shape: each listed id
 *   offered somewhere, its environments in the view's order; an id offered nowhere left out.
 * - Beside a tick whose environment's engine package does not run the id (`runs[id] === false`): a note that it can
 *   be saved but has no effect there yet. The tick stays enabled.
 * - An environment the setting names and no package reports is shown ticked, so it can be taken back.
 * - Not one of the stored settings sections: a set never holds it.
 * - The note under an engine's settings names the environments whose package does not run it, and is absent when
 *   every package runs it, for an engine the view does not list, and while the view cannot be read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
}))

import { fetchMock, offerRuns, renderWith, resetRoutes, routes, sentTo } from "../../trends/__tests__/harness"
import { OfferedInSection } from "../components/OfferedInSection"
import { EngineRunsNote } from "../components/EngineRunsNote"
import { MOTION_SETTINGS_KEYS } from "../settings-sections"
import {
  OFFERED_IN_HEADING,
  OFFER_ENVIRONMENT_UNREPORTED,
  OFFER_NOTHING_LISTED,
  OFFER_NOT_RUN_THERE,
  engineNotRunNote,
  offerToSaved,
} from "../video-remake-offer"

const URL = "/v1/admin/video-remake/offer"
const IDS = [
  { id: "nodaro-wave", name: "Nodaro Wave", type: "engine" },
  { id: "nodaro-wave-prime", name: "Nodaro Wave Prime", type: "choice" },
]
const ENVIRONMENTS = [
  { id: "staging", runs: offerRuns() },
  { id: "production", runs: offerRuns({ "nodaro-wave": false, "nodaro-wave-prime": false }) },
]
const view = (offer: unknown = {}, over: { ids?: unknown[]; environments?: unknown[] } = {}) => ({
  body: { data: { offer, ids: over.ids ?? IDS, environments: over.environments ?? ENVIRONMENTS } },
})

beforeEach(() => {
  resetRoutes()
  vi.stubGlobal("fetch", fetchMock)
  routes[`GET ${URL}`] = () => view()
  routes[`PUT ${URL}`] = (init) => view(JSON.parse(String(init?.body)).offer)
})
afterEach(() => vi.unstubAllGlobals())

const row = async (name: string) => within(await screen.findByRole("region", { name: OFFERED_IN_HEADING })).findByRole("group", { name })
const tick = async (name: string, environment: string) => within(await row(name)).findByRole("checkbox", { name: environment })
const saveButton = () => screen.getByRole("button", { name: "Save offer" })

describe("Admin → Video Remake → Offered in", () => {
  it("is not one of the stored settings sections: a set never holds it, and loading one never changes it", () => {
    expect(MOTION_SETTINGS_KEYS).not.toContain("offer")
    expect(MOTION_SETTINGS_KEYS).not.toContain("video-remake-offer")
  })

  it("shows one row per listed id and one tick per environment, nothing ticked when never saved", async () => {
    renderWith(<OfferedInSection />)
    for (const name of ["Nodaro Wave", "Nodaro Wave Prime"]) {
      const group = await row(name)
      expect(within(group).getAllByRole("checkbox")).toHaveLength(2)
      for (const environment of ["staging", "production"]) expect(within(group).getByRole("checkbox", { name: environment })).not.toBeChecked()
    }
    expect(saveButton()).toBeDisabled()
  })

  it("says beside a tick that its environment's engine package does not run the id; the tick stays enabled", async () => {
    renderWith(<OfferedInSection />)
    const production = await tick("Nodaro Wave", "production")
    expect(production).toBeEnabled()
    expect(production).toHaveAccessibleDescription(OFFER_NOT_RUN_THERE)
    const staging = await tick("Nodaro Wave", "staging")
    expect(staging).not.toHaveAccessibleDescription(OFFER_NOT_RUN_THERE)
  })

  it("a tick changes the draft; its Save sends { offer } in the setting's shape, the body an object", async () => {
    const user = userEvent.setup()
    renderWith(<OfferedInSection />)
    await user.click(await tick("Nodaro Wave Prime", "production"))
    await user.click(await tick("Nodaro Wave", "production"))
    await user.click(await tick("Nodaro Wave", "staging"))
    expect(sentTo(`PUT ${URL}`)).toEqual([])
    await user.click(saveButton())
    await waitFor(() => expect(sentTo(`PUT ${URL}`)).toHaveLength(1))
    // Each id in the view's order, its environments in the view's order, whatever order they were ticked in.
    expect(sentTo(`PUT ${URL}`)[0]).toEqual({
      offer: { "nodaro-wave": { environments: ["staging", "production"] }, "nodaro-wave-prime": { environments: ["production"] } },
    })
    expect(JSON.stringify(sentTo(`PUT ${URL}`)[0])).toBe(
      '{"offer":{"nodaro-wave":{"environments":["staging","production"]},"nodaro-wave-prime":{"environments":["production"]}}}',
    )
    await waitFor(() => expect(saveButton()).toBeDisabled())
    expect(await tick("Nodaro Wave", "staging")).toBeChecked()
  })

  it("an id unticked everywhere is left out of what is saved", async () => {
    routes[`GET ${URL}`] = () => view({ "nodaro-wave": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["staging"] } })
    const user = userEvent.setup()
    renderWith(<OfferedInSection />)
    expect(await tick("Nodaro Wave", "staging")).toBeChecked()
    await user.click(await tick("Nodaro Wave", "staging"))
    await user.click(saveButton())
    await waitFor(() => expect(sentTo(`PUT ${URL}`)).toEqual([{ offer: { "nodaro-wave-prime": { environments: ["staging"] } } }]))
  })

  it("shows an environment the setting names and no package reports, ticked, so it can be taken back", async () => {
    routes[`GET ${URL}`] = () => view({ "nodaro-wave": { environments: ["retired-env", "staging"] } })
    const user = userEvent.setup()
    renderWith(<OfferedInSection />)
    const retired = await tick("Nodaro Wave", "retired-env")
    expect(retired).toBeChecked()
    expect(retired).toHaveAccessibleDescription(OFFER_ENVIRONMENT_UNREPORTED)
    expect(within(await row("Nodaro Wave Prime")).queryByRole("checkbox", { name: "retired-env" })).toBeNull()
    await user.click(retired)
    await user.click(saveButton())
    await waitFor(() => expect(sentTo(`PUT ${URL}`)).toEqual([{ offer: { "nodaro-wave": { environments: ["staging"] } } }]))
  })

  it("says a refused save in place", async () => {
    routes[`PUT ${URL}`] = () => ({ status: 400, body: { error: { code: "invalid_request", message: "That environment is not known." } } })
    const user = userEvent.setup()
    renderWith(<OfferedInSection />)
    await user.click(await tick("Nodaro Wave", "staging"))
    await user.click(saveButton())
    expect(await screen.findByRole("alert")).toHaveTextContent("That environment is not known.")
  })

  it("says so when nothing is listed", async () => {
    routes[`GET ${URL}`] = () => view({}, { ids: [] })
    renderWith(<OfferedInSection />)
    expect(await screen.findByText(OFFER_NOTHING_LISTED)).toBeInTheDocument()
  })

  it("the setting as saved keeps listed ids only, in the view's order", () => {
    const v = { offer: {}, ids: IDS as never, environments: ENVIRONMENTS }
    expect(offerToSaved(null, v)).toEqual({})
    expect(
      offerToSaved(
        { "not-listed": { environments: ["staging"] }, "nodaro-wave-prime": { environments: ["production", "staging", "staging"] }, "nodaro-wave": { environments: [] } },
        v,
      ),
    ).toEqual({ "nodaro-wave-prime": { environments: ["staging", "production"] } })
  })
})

describe("the note under an engine's settings", () => {
  it("names the environments whose engine package does not run the engine", async () => {
    renderWith(<EngineRunsNote engine="nodaro-wave" name="Nodaro Wave" />)
    expect(await screen.findByText(engineNotRunNote("Nodaro Wave", ["production"]))).toBeInTheDocument()
    expect(engineNotRunNote("Nodaro Wave", ["production"])).toBe(
      "The engine package of production does not run Nodaro Wave yet: these settings have no effect there until it does.",
    )
  })

  it("is absent when every package runs the engine, Nodaro Prism as Nodaro Wave (the view reports every engine and choice)", async () => {
    routes[`GET ${URL}`] = () => view({}, { environments: [{ id: "staging", runs: offerRuns() }] })
    renderWith(
      <>
        <EngineRunsNote engine="nodaro-wave" name="Nodaro Wave" />
        <EngineRunsNote engine="nodaro-prism" name="Nodaro Prism" />
      </>,
    )
    await waitFor(() => expect(sentTo(`GET ${URL}`)).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByTestId("engine-runs-note")).toBeNull()
  })

  it("is absent while the view cannot be read", async () => {
    routes[`GET ${URL}`] = () => ({ status: 500, body: { error: { code: "internal", message: "down" } } })
    renderWith(<EngineRunsNote engine="nodaro-wave" name="Nodaro Wave" />)
    await waitFor(() => expect(sentTo(`GET ${URL}`)).toHaveLength(1))
    expect(screen.queryByTestId("engine-runs-note")).toBeNull()
  })
})
