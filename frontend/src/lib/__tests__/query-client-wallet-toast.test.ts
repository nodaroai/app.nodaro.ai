// @test-watches frontend/src/main.tsx
/**
 * The query client's own failure toast, for a mutation with no onError of its
 * own: a deployment's external wallet that said why it declined adds its
 * reason and its offer, any other failure toasts exactly as before. The wallet
 * helper is handed in by the app's entry, never imported by the client (the
 * dictionary it reads loads the client back), so the entry must hand it in.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: toastError } }))

import { queryClient, registerWalletOfferToastArgs } from "@/lib/query-client"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { tx } from "@/lib/i18n"

const DENIED = "The shared wallet could not authorize this generation."
const DECLINED = () =>
  Object.assign(new Error(DENIED), {
    code: "external_wallet_denied",
    walletRefusal: { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" },
  })

async function mutationFailsWith(error: unknown, client = queryClient): Promise<void> {
  const mutation = client.getMutationCache().build(client, {
    mutationFn: () => Promise.reject(error),
  })
  await mutation.execute(undefined).catch(() => undefined)
}

afterEach(() => {
  toastError.mockReset()
  queryClient.getMutationCache().clear()
})

describe("the query client's failure toast", () => {
  it("before the entry hands the helper in, every failure toasts as it always did", async () => {
    vi.resetModules()
    const fresh = await import("@/lib/query-client")
    await mutationFailsWith(DECLINED(), fresh.queryClient)
    expect(toastError.mock.calls).toEqual([[DENIED]])
  })

  it("a decline its wallet said why of keeps its message, with the reason as its description and the offer as its button", async () => {
    registerWalletOfferToastArgs(walletOfferToastArgs)
    await mutationFailsWith(DECLINED())
    expect(toastError).toHaveBeenCalledTimes(1)
    const [message, options] = toastError.mock.calls[0] as [string, { description?: string; action?: { label: string } }]
    expect(message).toBe(DENIED)
    expect(options.description).toBe(tx("apiErr.reason.walletDailyCap"))
    expect(options.action?.label).toBe(tx("apiErr.walletOffer.upgrade"))
  })

  it("a decline that says nothing, and any other failure, toast exactly as before", async () => {
    registerWalletOfferToastArgs(walletOfferToastArgs)
    await mutationFailsWith(Object.assign(new Error(DENIED), { code: "external_wallet_denied" }))
    await mutationFailsWith(new Error("Server error"))
    await mutationFailsWith("not an error")
    expect(toastError.mock.calls).toEqual([[DENIED], ["Server error"], ["Something went wrong"]])
  })

  it("the app's entry hands the helper in", () => {
    const entry = readFileSync(join(__dirname, "..", "..", "main.tsx"), "utf8")
    expect(entry).toContain('import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"')
    expect(entry).toContain("registerWalletOfferToastArgs(walletOfferToastArgs)")
  })
})
