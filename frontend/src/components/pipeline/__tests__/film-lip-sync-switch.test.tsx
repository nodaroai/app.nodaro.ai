/**
 * The lip sync choice of a film: a labelled switch with the charged price of a
 * spoken line beside it, read from the server for the id the line is held under.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"

const priced = vi.hoisted(() => ({ asked: [] as (string | undefined)[], credits: 137 as number | undefined, edition: true }))
vi.mock("@/hooks/use-model-credit-cost", () => ({
  useModelCreditCost: (id: string | undefined) => {
    priced.asked.push(id)
    return { data: priced.credits }
  },
}))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => priced.edition }))

import { tx } from "@/lib/i18n"
import { FilmLipSyncSwitch } from "../film-lip-sync-switch"

beforeEach(() => {
  priced.asked = []
  priced.credits = 137
  priced.edition = true
})

const show = (videoModel?: string, onChange = vi.fn(), checked = false) => {
  render(<FilmLipSyncSwitch videoModel={videoModel} checked={checked} onChange={onChange} />)
  return screen.getByRole("switch", { name: tx("pipe.lipSync") })
}
const price = (n: number) => tx("pipe.lipSyncPrice", { credits: "137", unit: tx("credits.unit.other"), n })

describe("FilmLipSyncSwitch", () => {
  it("is off, says the most a line costs, and hands on the choice", () => {
    const onChange = vi.fn()
    const toggle = show(undefined, onChange)
    expect(toggle).not.toBeChecked()
    expect(toggle).toHaveAccessibleDescription(expect.stringContaining(price(15)))
    // A run is charged what it used: the figure is a limit, and says so.
    expect(price(15)).toContain("Up to 137")
    fireEvent.click(toggle)
    expect(onChange).toHaveBeenCalledWith(true)
  })

  // Shots of 5 and 6 seconds: both are in the model's first length tier.
  it.each([["kling-turbo", 15], ["minimax", 15]])("on %s it names the price of a line of up to %i seconds, the longest that price is for", (model, seconds) => {
    show(model)
    expect(new Set(priced.asked)).toEqual(new Set([`latentsync:${seconds}s`]))
    expect(screen.getByText(price(seconds))).toBeInTheDocument()
    // Every line is lip-synced on these two, unlike on a model that speaks or is given the voice.
    expect(screen.queryByText(tx("pipe.lipSyncModelSpeaks"))).toBeNull()
    expect(screen.queryByText(tx("pipe.lipSyncModelTakesVoice"))).toBeNull()
  })

  it("a model that says the lines itself has no price for their lip sync, but giving them a character's voice is charged", () => {
    show("veo3_lite")
    expect(screen.getByText(tx("pipe.lipSyncModelSpeaks"))).toBeInTheDocument()
    expect(screen.getByText(tx("pipe.lipSyncRevoiceCharged"))).toBeInTheDocument()
    expect(screen.queryByText(tx("pipe.lipSyncOffCharged"))).toBeNull()
    expect(screen.queryByText(/137/)).toBeNull()
  })

  it.each([undefined, "seedance-2"])("off, it says that the speech of the lines is charged all the same (%s)", (model) => {
    show(model)
    expect(screen.getByText(tx("pipe.lipSyncOffCharged"))).toBeInTheDocument()
  })

  it("on, the speech is in the clips: there is nothing to say about it", () => {
    show(undefined, vi.fn(), true)
    expect(screen.queryByText(tx("pipe.lipSyncOffCharged"))).toBeNull()
  })

  it("a model that is given the voice says which lines are lip-synced, with their price", () => {
    show("seedance-2")
    expect(screen.getByText(tx("pipe.lipSyncModelTakesVoice"))).toBeInTheDocument()
    expect(screen.getByText(price(15))).toBeInTheDocument()
  })

  it("names no figure while the price is not known, but says that lines are charged", () => {
    priced.credits = undefined
    show()
    expect(screen.getByText(tx("pipe.lipSyncCharged"))).toBeInTheDocument()
  })

  it.each([137, undefined])("says nothing about prices in an edition without credits (%s)", (credits) => {
    priced.edition = false
    priced.credits = credits
    expect(show()).toHaveAccessibleDescription(tx("pipe.lipSyncHint"))
  })

  it("nor for a model that says the lines itself", () => {
    priced.edition = false
    expect(show("veo3_lite")).toHaveAccessibleDescription(`${tx("pipe.lipSyncHint")} ${tx("pipe.lipSyncModelSpeaks")}`)
  })
})
