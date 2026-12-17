/**
 * The Edit with AI panel tells what a deployment's external wallet said when
 * it declined a step: under the step's card once the run is over (never inside
 * the card's button), and once per refusal — two steps declined for the same
 * reason, or a refusal the panel already tells above the cards, say it once.
 */
import { describe, it, expect, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { AbilityRows } from "../panel/ability-cards"
import { walletNoteSteps } from "../panel/wallet-notes"
import type { StepOutcomes } from "@/ee/lib/freecut-ai/panel-model"
import { tx } from "@/lib/i18n"

const DAILY = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" } as const
const PAYG = { reason: "payg_cap", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" } as const
const failed = (walletRefusal?: object) => ({ state: "failed" as const, key: "freecutAi.unexpected" as const, ...(walletRefusal ? { walletRefusal } : {}) })

describe("walletNoteSteps", () => {
  it("names the first step of each refusal, in the order drawn, and only failed ones", () => {
    const outcomes: StepOutcomes = { music: failed(DAILY), picture: failed(DAILY), broll: failed(PAYG), titles: { state: "done", key: "freecutAi.waiting" } }
    expect([...walletNoteSteps(["music", "broll", "picture", "titles"], outcomes)]).toEqual(["music", "broll"])
  })

  it("names no step whose refusal the panel already tells above", () => {
    const outcomes: StepOutcomes = { music: failed(DAILY), broll: failed(PAYG) }
    expect([...walletNoteSteps(["music", "broll"], outcomes, [undefined, { ...DAILY }])]).toEqual(["broll"])
  })
})

describe("AbilityRows — a step the wallet declined", () => {
  const draw = (outcomes: StepOutcomes, walletToldAbove?: readonly (object | undefined)[]) =>
    render(<AbilityRows groups={["add", "look"]} asked={[]} outcomes={outcomes} locked={false} hidden={[]} onToggle={vi.fn()} walletToldAbove={walletToldAbove} />)

  it("tells the reason and offers the step under the failed card, outside its button", () => {
    draw({ picture: failed(DAILY) })
    const note = screen.getByTestId("wallet-refusal-note")
    expect(note).toHaveTextContent(tx("apiErr.reason.walletDailyCap"))
    expect(screen.getByTestId("wallet-offer-link")).toHaveAttribute("href", DAILY.actionUrl)
    expect(note.closest("button")).toBeNull()
  })

  it("says one refusal once, however many cards it declined", () => {
    draw({ music: failed(DAILY), picture: failed(DAILY) })
    expect(screen.getAllByTestId("wallet-refusal-note")).toHaveLength(1)
  })

  it("says nothing under a card whose refusal the panel tells above, nor for any other failure", () => {
    draw({ music: failed(DAILY), picture: failed() }, [DAILY])
    expect(screen.queryByTestId("wallet-refusal-note")).toBeNull()
  })
})
