/**
 * A deployment's external wallet declining a film pipeline's reservation:
 * `reservePipelineCredits` hands the wallet's reason and offer on as
 * `walletRefusal` (createPipeline → POST /v1/pipelines, branchPipeline,
 * seedPipeline answer with them), and a decline without them is the refusal
 * it always was.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({ authorize: vi.fn() }))
vi.mock("../../billing/external-wallet.js", () => ({ externalWalletActive: () => true, authorizeExternalReservation: h.authorize }))
// No account is blocked here, and nothing is read for it.
vi.mock("../../../lib/access-blocks.js", () => ({ blockedReservationRefusal: async () => null }))

import { reservePipelineCredits } from "../credits.js"
import { ExternalWalletError } from "../../billing/external-wallet-client.js"

const MESSAGE = "The shared wallet could not authorize this generation."

function database() {
  const rpc = vi.fn(async (name: string) => ({ data: name === "reserve_credits" ? "usage-1" : null, error: null }))
  const query = {
    update: vi.fn(() => query), eq: vi.fn(() => query), select: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: { id: "pipeline-1" }, error: null })),
  }
  return { rpc, from: vi.fn(() => query) }
}

const reserve = () => reservePipelineCredits({ supabase: database() as never, userId: "user-1", pipelineId: "pipeline-1", credits: 30 })

beforeEach(() => vi.clearAllMocks())

describe("a pipeline reservation the deployment's wallet declined", () => {
  it("carries the wallet's reason and offer to the pipeline's refusal", async () => {
    const refusal = { reason: "payg_payment", offer: "enable_payg", actionUrl: "https://wallet.example.test/payg" } as const
    h.authorize.mockRejectedValueOnce(new ExternalWalletError("external_wallet_denied", refusal))
    expect(await reserve()).toEqual({ ok: false, reason: "external_wallet_denied", detail: MESSAGE, walletRefusal: refusal })
  })

  it("a decline without them is the refusal it always was", async () => {
    h.authorize.mockRejectedValueOnce(new ExternalWalletError("external_wallet_denied"))
    expect(await reserve()).toEqual({ ok: false, reason: "external_wallet_denied", detail: MESSAGE })
  })
})
