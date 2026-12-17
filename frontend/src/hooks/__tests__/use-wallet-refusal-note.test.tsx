/**
 * A screen's error beside which a deployment's external wallet tells why it
 * declined: the screen keeps the words it shows, and what the wallet said is
 * bound to the one write that showed them — never to the words themselves.
 */
import { describe, expect, it } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useWalletNotedState } from "../use-wallet-refusal-note"

const DENIED = "The shared wallet could not authorize this generation."
const FIXED = "Generation failed."
const REFUSAL = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
const declined = (walletRefusal: Record<string, string> = REFUSAL) => Object.assign(new Error(DENIED), { code: "external_wallet_denied", walletRefusal })

const render = () => renderHook(() => useWalletNotedState<string | null>(null))
type Hook = ReturnType<typeof render>["result"]
const words = (result: Hook) => result.current[0]
const refusalShown = (result: Hook) => result.current[2].walletRefusalFor(result.current[0])

describe("useWalletNotedState", () => {
  it("shows the words unchanged, and gives back what the wallet said beside them", () => {
    const { result } = render()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote(declined(), DENIED))
    })
    expect(words(result)).toBe(DENIED)
    expect(refusalShown(result)).toEqual(REFUSAL)
  })

  it("gives nothing back beside other words, or no words at all", () => {
    const { result } = render()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote(declined(), DENIED))
    })
    expect(result.current[2].walletRefusalFor("Something else went wrong.")).toBeUndefined()
    for (const none of [null, undefined, ""]) expect(result.current[2].walletRefusalFor(none)).toBeUndefined()
  })

  it("a later write of the same fixed words that notes nothing carries nothing", () => {
    const { result } = render()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote(declined(), FIXED))
    })
    expect(refusalShown(result)).toEqual(REFUSAL)
    act(() => {
      result.current[1](FIXED)
    })
    expect(words(result)).toBe(FIXED)
    expect(refusalShown(result)).toBeUndefined()
  })

  it("a cleared error and a later failure of another kind with the same words carry nothing", () => {
    const { result } = render()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote(declined(), DENIED))
    })
    act(() => {
      result.current[1](null)
    })
    expect(refusalShown(result)).toBeUndefined()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote(new Error(DENIED), DENIED))
    })
    expect(refusalShown(result)).toBeUndefined()
  })

  it("keeps nothing for a decline that says nothing, or any other failure", () => {
    const { result } = render()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote(Object.assign(new Error(DENIED), { code: "external_wallet_denied" }), DENIED))
    })
    expect(refusalShown(result)).toBeUndefined()
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      setError(withWalletNote("not an error", "Failed"))
    })
    expect(refusalShown(result)).toBeUndefined()
  })

  it("a note no write took is dropped, so a later write of its words carries nothing", async () => {
    const { result } = render()
    act(() => {
      result.current[2].withWalletNote(declined(), DENIED)
    })
    await act(async () => {
      await Promise.resolve()
    })
    act(() => {
      result.current[1](DENIED)
    })
    expect(refusalShown(result)).toBeUndefined()
  })

  it("binds the note to an updater's result when it is the noted words", () => {
    const { result } = render()
    act(() => {
      result.current[1](DENIED)
    })
    act(() => {
      const [, setError, { withWalletNote }] = result.current
      const shown = withWalletNote(declined(), FIXED)
      setError((prev) => (prev === DENIED ? shown : prev))
    })
    expect(words(result)).toBe(FIXED)
    expect(refusalShown(result)).toEqual(REFUSAL)
  })
})
