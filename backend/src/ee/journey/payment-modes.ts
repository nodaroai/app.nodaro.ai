import type Stripe from "stripe"
import { livenessOf, type LiveSet } from "./payment-liveness.js"
import type { PaymentRow } from "./dashboard-reads.js"

/**
 * Asks Stripe whether a stored payment was made in live or test mode, for the
 * payments nothing stored can tell apart (payment-liveness.ts). A key reads
 * only its own mode: an object it finds is of the key's mode, and for one of
 * the other mode Stripe answers `resource_missing` and says a similar object
 * exists in that mode. Any other failure leaves the payment unverified.
 *
 * An object's mode never changes, so an answer is kept for the process's life.
 * Bounded: the newest MAX_LOOKUPS unknown payments per request, a few at a
 * time, and no further batch once a whole batch got no answer.
 */

export const MAX_LOOKUPS = 40
const BATCH = 8
const CACHE_MAX = 5000
const REQUEST = { timeout: 4000, maxNetworkRetries: 0 } as const

/** `true` a live key, `false` a test key, `null` neither (nothing is asked). */
export function keyMode(key: string | undefined | null): boolean | null {
  const m = /^(?:sk|rk)_(live|test)_/.exec(key ?? "")
  return m ? m[1] === "live" : null
}

const cache = new Map<string, boolean>()
/** Lookups on their way: the dashboard's parts ask about the same payments at once. */
const asking = new Map<string, Promise<boolean | null>>()

/** For tests. */
export function __clearPaymentModes(): void {
  cache.clear()
  asking.clear()
}

function remember(id: string, live: boolean): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  cache.set(id, live)
}

type Lookup = Pick<Stripe, "paymentIntents" | "invoices" | "charges" | "refunds">

/** The read for an id, by its prefix; `null` for an id Stripe cannot be asked about here. */
function readerOf(id: string, stripe: Lookup): (() => Promise<unknown>) | null {
  if (id.startsWith("pi_")) return () => stripe.paymentIntents.retrieve(id, {}, REQUEST)
  if (id.startsWith("in_")) return () => stripe.invoices.retrieve(id, {}, REQUEST)
  if (id.startsWith("ch_") || id.startsWith("py_")) return () => stripe.charges.retrieve(id, {}, REQUEST)
  if (id.startsWith("re_")) return () => stripe.refunds.retrieve(id, {}, REQUEST)
  return null
}

/** What Stripe's refusal says about the object's mode; `null` when it says nothing. */
export function modeOfRefusal(err: unknown): boolean | null {
  const e = err as { code?: unknown; message?: unknown } | null
  if (e?.code !== "resource_missing" || typeof e.message !== "string") return null
  const m = /exists in (live|test) mode/i.exec(e.message)
  return m ? m[1]!.toLowerCase() === "live" : null
}

async function ask(read: () => Promise<unknown>, live: boolean): Promise<boolean | null> {
  try {
    await read()
    return live
  } catch (err) {
    return modeOfRefusal(err)
  }
}

/** One lookup per payment at a time, whoever asks. */
function askOnce(id: string, read: () => Promise<unknown>, live: boolean): Promise<boolean | null> {
  const running = asking.get(id)
  if (running) return running
  const started = ask(read, live).finally(() => asking.delete(id))
  asking.set(id, started)
  return started
}

/** The payments' modes, by id: only those Stripe answered for. */
export async function readPaymentModes(
  payments: readonly PaymentRow[],
  known: LiveSet,
  key: string | undefined | null,
  stripeOf: () => Lookup,
): Promise<ReadonlyMap<string, boolean>> {
  const live = keyMode(key)
  const unknown = payments.filter((p) => p.stripe_transaction_id && livenessOf(p, known) === "unverified").map((p) => p.stripe_transaction_id as string)
  const ids = [...new Set(unknown)]
  const modes = new Map<string, boolean>()
  for (const id of ids) {
    const mode = cache.get(id)
    if (mode !== undefined) modes.set(id, mode)
  }
  if (live === null) return modes
  const stripe = stripeOf()
  const open = ids
    .filter((id) => !modes.has(id))
    .flatMap((id) => {
      const read = readerOf(id, stripe)
      return read ? [{ id, read }] : []
    })
    .slice(0, MAX_LOOKUPS)
  for (let i = 0; i < open.length; i += BATCH) {
    const batch = open.slice(i, i + BATCH)
    const answers = await Promise.all(batch.map(({ id, read }) => askOnce(id, read, live)))
    answers.forEach((mode, n) => {
      if (mode === null) return
      const { id } = batch[n]!
      modes.set(id, mode)
      remember(id, mode)
    })
    if (answers.every((a) => a === null)) break
  }
  return modes
}
