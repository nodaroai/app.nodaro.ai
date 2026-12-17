/**
 * A screen's error beside which a deployment's external wallet tells why it
 * declined, and offers its next step.
 *
 * A call the wallet declined throws the sentence of a decline that says
 * nothing (`throwApiError`), with the wallet's refusal beside its code. A
 * screen that shows a caught error keeps showing those words, exactly as
 * before, and renders `<WalletRefusalNote refusal={walletRefusalFor(error)} />`
 * beside them: the wallet's reason, and its offer as a link.
 *
 *   const [error, setError, { withWalletNote, walletRefusalFor }] = useWalletNotedState<string | null>(null)
 *   …
 *   catch (err) {
 *     setError(withWalletNote(err, err instanceof Error ? err.message : tx("…")))
 *   }
 *
 * The error's state and what the wallet said live together, so the note is
 * bound to the one write that showed it, not to its words: `withWalletNote(err,
 * shown)` returns `shown` unchanged and hands what `err` carries
 * (`walletRefusalOf`) to the setter's next write of those words; every other
 * write — a later failure with the same fixed words, a clear, a success
 * message — keeps nothing. `walletRefusalFor(shown)` gives it back while
 * `shown` is the state's words. Any other failure keeps nothing, and the note
 * renders nothing. What is kept lives in the component's state, for the
 * session: never saved, never sent.
 */
import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react"
import type { ExternalWalletRefusal } from "@nodaro/shared/credits"
import { walletRefusalOf } from "@/lib/wallet-refusal-copy"

interface Noted<T> {
  readonly value: T
  /** What the wallet said, bound to the write that set `value`. */
  readonly refusal?: ExternalWalletRefusal
}

/** A note waiting for the setter's write of these words, within the same task. */
interface Pending {
  readonly shown: unknown
  readonly refusal: ExternalWalletRefusal | undefined
}

export interface WalletRefusalNoteState {
  /** `shown`, unchanged, noting the refusal `caught` carries (or that it carries none) for the setter's write of it. */
  readonly withWalletNote: <V>(caught: unknown, shown: V) => V
  /** The refusal to tell beside `shown`: only while it is the state's words, as the write that noted them set them. */
  readonly walletRefusalFor: (shown: unknown) => ExternalWalletRefusal | undefined
}

/** `useState`, whose writes carry what a deployment's wallet said beside the words they show (see above). */
export function useWalletNotedState<T>(initial: T | (() => T)): readonly [T, Dispatch<SetStateAction<T>>, WalletRefusalNoteState] {
  const [noted, setNoted] = useState<Noted<T>>(() => ({ value: typeof initial === "function" ? (initial as () => T)() : initial }))
  const pending = useRef<Pending | undefined>(undefined)

  const setValue = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    const note = pending.current
    pending.current = undefined
    setNoted((prev) => {
      const value = typeof next === "function" ? (next as (prev: T) => T)(prev.value) : next
      const refusal = note?.refusal !== undefined && Object.is(note.shown, value) ? note.refusal : undefined
      // The same words and no refusal on either side: the state as it was, so React skips the render as useState does.
      if (refusal === undefined && prev.refusal === undefined && Object.is(prev.value, value)) return prev
      return refusal !== undefined ? { value, refusal } : { value }
    })
  }, [])

  const withWalletNote = useCallback(<V,>(caught: unknown, shown: V): V => {
    const note: Pending = { shown, refusal: walletRefusalOf(caught) }
    pending.current = note
    // A note no write took in this task is dropped, so it never binds to a later write.
    queueMicrotask(() => {
      if (pending.current === note) pending.current = undefined
    })
    return shown
  }, [])

  const walletRefusalFor = useCallback(
    (shown: unknown): ExternalWalletRefusal | undefined =>
      shown !== undefined && shown !== null && shown !== "" && Object.is(shown, noted.value) ? noted.refusal : undefined,
    [noted],
  )

  const tools = useMemo<WalletRefusalNoteState>(() => ({ withWalletNote, walletRefusalFor }), [withWalletNote, walletRefusalFor])
  return [noted.value, setValue, tools] as const
}
