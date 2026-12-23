/**
 * Admin → Video Remake → Shown in Tools: one group per environment, one tick per engine and choice, the view's
 * `shown` ticked; Save sends every environment's ids in the view's order; a refusal is said in place; an id its
 * environment does not offer says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasAdmin: () => true }))

import { fetchMock, renderWith, resetRoutes, routes, sentTo } from "../../trends/__tests__/harness"
import { SHOWN_IN_TOOLS_HEADING, SHOWN_NOT_OFFERED, ShownInToolsSection } from "../components/ShownInToolsSection"

const URL = "/v1/admin/video-remake/tools-shown"
const IDS = [
  { id: "nodaro-prism", name: "Nodaro Prism", type: "engine" },
  { id: "nodaro-wave", name: "Nodaro Wave", type: "engine" },
  { id: "nodaro-wave-prime", name: "Nodaro Wave Prime", type: "choice" },
]
const view = (shown: Record<string, string[]> = {}) => ({
  body: {
    data: {
      ids: IDS,
      environments: [
        { id: "staging", shown: shown.staging ?? ["nodaro-wave"], offered: { "nodaro-prism": true, "nodaro-wave": true, "nodaro-wave-prime": true } },
        { id: "production", shown: shown.production ?? ["nodaro-wave"], offered: { "nodaro-prism": true, "nodaro-wave": true, "nodaro-wave-prime": false } },
      ],
    },
  },
})

beforeEach(() => {
  resetRoutes()
  vi.stubGlobal("fetch", fetchMock)
  routes[`GET ${URL}`] = () => view()
  routes[`PUT ${URL}`] = (init) => view(JSON.parse(String(init?.body)).shown)
})
afterEach(() => vi.unstubAllGlobals())

const tick = async (environment: string, name: string) => {
  const section = await screen.findByRole("region", { name: SHOWN_IN_TOOLS_HEADING })
  return within(await within(section).findByRole("group", { name: environment })).getByRole("checkbox", { name })
}

describe("Admin → Video Remake → Shown in Tools", () => {
  it("ticks what each environment shows, and says where an id is not offered", async () => {
    renderWith(<ShownInToolsSection />)
    for (const environment of ["staging", "production"]) {
      expect(await tick(environment, "Nodaro Wave")).toBeChecked()
      expect(await tick(environment, "Nodaro Prism")).not.toBeChecked()
    }
    expect(await tick("production", "Nodaro Wave Prime")).toHaveAccessibleDescription(SHOWN_NOT_OFFERED)
    expect(await tick("staging", "Nodaro Wave Prime")).not.toHaveAccessibleDescription(SHOWN_NOT_OFFERED)
    expect(screen.getByRole("button", { name: "Save shown" })).toBeDisabled()
  })

  it("changes one environment alone and saves both", async () => {
    const user = userEvent.setup()
    renderWith(<ShownInToolsSection />)
    await user.click(await tick("staging", "Nodaro Prism"))
    expect(sentTo(`PUT ${URL}`)).toEqual([])
    await user.click(screen.getByRole("button", { name: "Save shown" }))
    await waitFor(() => expect(sentTo(`PUT ${URL}`)).toEqual([{ shown: { staging: ["nodaro-prism", "nodaro-wave"], production: ["nodaro-wave"] } }]))
    await waitFor(() => expect(screen.getByRole("button", { name: "Save shown" })).toBeDisabled())
    expect(await tick("staging", "Nodaro Prism")).toBeChecked()
  })
})
