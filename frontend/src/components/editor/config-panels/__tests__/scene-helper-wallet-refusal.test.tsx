/**
 * A scene helper whose credits a deployment's external wallet declined: the
 * helper's modal says the wallet's reason (not the raw reply) and offers the
 * step it named, beside Close. A decline that says neither, and every other
 * failure, reads exactly as before, with no link.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { act, render, renderHook, screen } from "@testing-library/react"

vi.mock("@/lib/pipelines-api", () => ({
  pipelinesApi: { runSceneHelper: vi.fn() },
}))

import { pipelinesApi } from "@/lib/pipelines-api"
import { useSceneHelper, type SceneHelperState } from "@/hooks/use-scene-helper"
import { SceneHelperModal } from "../scene-helper-modal"
import { tx } from "@/lib/i18n"
import type { SceneNodeFrontendData } from "@/types/nodes"

const REFUSAL = { reason: "payg_cap", offer: "enable_payg", actionUrl: "https://wallet.example/payg" } as const
// As the pipelines client throws it (throwApiError): the reason as the message, the refusal on the error.
const walletDecline = () =>
  Object.assign(new Error(tx("apiErr.reason.walletPaygCap")), { code: "external_wallet_denied", walletRefusal: REFUSAL })

async function invokeAndFail(err: Error): Promise<SceneHelperState> {
  vi.mocked(pipelinesApi.runSceneHelper).mockRejectedValueOnce(err)
  const { result } = renderHook(() => useSceneHelper("p1", "sc1"))
  await act(async () => {
    await result.current.invoke("audit_prompt", undefined as never)
  })
  return result.current.state
}

function renderModal(state: SceneHelperState) {
  render(<SceneHelperModal state={state} data={{} as SceneNodeFrontendData} onAccept={vi.fn()} onReject={vi.fn()} />)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("useSceneHelper — a helper the wallet declined", () => {
  it("keeps the wallet's reason as the message and the refusal for the modal's offer", async () => {
    expect(await invokeAndFail(walletDecline())).toEqual({
      status: "error",
      name: "audit_prompt",
      message: tx("apiErr.reason.walletPaygCap"),
      walletRefusal: REFUSAL,
    })
  })

  it.each([
    ["a decline that says neither", new Error('402: {"error":{"code":"external_wallet_denied"}}')],
    ["any other failure", new Error('402: {"error":{"code":"insufficient_credits"}}')],
  ])("%s keeps exactly the old state", async (_what, err) => {
    expect(await invokeAndFail(err)).toEqual({ status: "error", name: "audit_prompt", message: err.message })
  })
})

describe("SceneHelperModal — the error view", () => {
  it("says the reason and offers the wallet's step beside Close", () => {
    renderModal({ status: "error", name: "audit_prompt", message: tx("apiErr.reason.walletPaygCap"), walletRefusal: REFUSAL })
    expect(screen.getByText(tx("cfgext.shmFailedWithMessage", { message: tx("apiErr.reason.walletPaygCap") }))).toBeInTheDocument()
    const link = screen.getByTestId("wallet-offer-link")
    expect(link).toHaveTextContent(tx("apiErr.walletOffer.enablePayg"))
    expect(link).toHaveAttribute("href", "https://wallet.example/payg")
    expect(screen.getAllByRole("button", { name: tx("common.close") }).length).toBeGreaterThan(0)
  })

  it("without a refusal reads exactly as before: its message and Close, no link", () => {
    renderModal({ status: "error", name: "audit_prompt", message: "402: raw" })
    expect(screen.getByText(tx("cfgext.shmFailedWithMessage", { message: "402: raw" }))).toBeInTheDocument()
    expect(screen.queryByTestId("wallet-offer-link")).not.toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: tx("common.close") }).length).toBeGreaterThan(0)
  })
})
