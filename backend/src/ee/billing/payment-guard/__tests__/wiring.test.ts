// @test-watches backend/src/ee/routes/billing.ts backend/src/ee/routes/stripe-webhook.ts backend/src/ee/billing/auto-recharge.ts backend/src/ee/routes/*.ts backend/src/ee/billing/*.ts backend/src/nodes/*/*.ts
/**
 * A purchase lock holds only if every way to buy asks it. The places that
 * charge a person, or let one add a card, are pinned here: a NEW one fails
 * until it either asks the lock or is listed below with why it need not.
 *
 *   - a Checkout for a plan or a pack, a credit load, a plan upgrade and the
 *     billing portal ask `refuseLockedPurchase` before Stripe is touched;
 *   - an organization's pack Checkout and the auto-recharge ask
 *     `purchaseLockOf` (they are not routes, so they have no reply to refuse on);
 *   - the Stripe webhook hands every event to `recordPaymentAttempt`, which is
 *     where a lock is placed, and asks Stripe for the event again when a lock
 *     could not be placed.
 */
import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { unitRouteFiles } from "../../../../lib/unit-source-files.js"

const EE = fileURLToPath(new URL("../../../", import.meta.url))
const REPO = fileURLToPath(new URL("../../../../../../", import.meta.url))
/** A file under ee/ by its path there; a node unit's route by its absolute path. */
const read = (path: string) => readFileSync(path.startsWith(REPO) ? path : `${EE}${path}`, "utf8")

/**
 * Every source file a purchase can start in: the two ee folders, and the route
 * of every node unit (a unit keeps its route in its own folder, where a walk
 * of ee/routes alone would never see it).
 */
const sources = [
  ...["routes", "billing"].flatMap((dir) =>
    readdirSync(`${EE}${dir}`)
      .filter((name) => name.endsWith(".ts"))
      .map((name) => `${dir}/${name}`),
  ),
  ...unitRouteFiles(REPO),
]

const ASKS = /refuseLockedPurchase\(|purchaseLockOf\(/
/** Where a function or a route handler starts: a call is asked from the code between it and the call. */
const STARTS = /(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s|\bapp\.(?:get|post|put|patch|delete)\(|\n\s*[A-Za-z]\w*\s*:\s*async\s*\(/g

/** Each call of `call` whose own function or route handler does not ask the lock before it, by line. */
function unaskedCalls(path: string, call: RegExp): number[] {
  const source = read(path)
  const starts = [...source.matchAll(STARTS)].map((m) => m.index ?? 0)
  const lines: number[] = []
  for (const m of source.matchAll(new RegExp(call.source, "g"))) {
    const at = m.index ?? 0
    const start = starts.filter((p) => p < at).pop() ?? 0
    if (!ASKS.test(source.slice(start, at))) lines.push(source.slice(0, at).split("\n").length)
  }
  return lines
}

/** Where the two Stripe calls are wrapped, not made for anyone. */
const DEFINES_THE_CALL = "billing/stripe-english.ts"

/** Files that open a Checkout for a payer the lock does not cover, with why. */
const NOT_A_PERSONS_PURCHASE: Record<string, string> = {
  "routes/deployment-billing.ts": "the deployment's own billing account buys here, never a locked end user",
}

describe("every way a person buys asks the purchase lock", () => {
  const billing = read("routes/billing.ts")
  const route = (start: string) => billing.slice(billing.indexOf(start))

  it("a Checkout, a credit load and a plan upgrade", () => {
    expect(billing).toContain('refuseLockedPurchase(userId, checkoutMode === "subscription" ? "plan" : "credits", reply)')
    expect(billing).toContain('refuseLockedPurchase(userId, "credits", reply)')
    // Every plan change that is not a step down, a move between two prices of one plan included.
    expect(billing).toContain("const isStepDown = newCredits < oldCredits")
    expect(billing).toContain('!isStepDown && (await refuseLockedPurchase(userId, "upgrade", reply))')
  })

  it("a plan change waiting on its payment does not hand a locked account the page to pay it on", () => {
    const change = route('app.post("/v1/billing/change-plan"')
    const waiting = change.slice(change.indexOf("if (stripeSub.pending_update) {"))
    expect(waiting.indexOf('refuseLockedPurchase(userId, "upgrade", reply)')).toBeGreaterThan(0)
    expect(waiting.indexOf('refuseLockedPurchase(userId, "upgrade", reply)')).toBeLessThan(waiting.indexOf("hostedInvoiceUrl("))
  })

  it("asks before the Checkout is created and before the plan is changed", () => {
    const checkout = route('app.post("/v1/billing/create-checkout-session"')
    expect(checkout.indexOf("refuseLockedPurchase(")).toBeGreaterThan(0)
    expect(checkout.indexOf("refuseLockedPurchase(")).toBeLessThan(checkout.indexOf("createCheckoutSession("))
    const load = route('app.post("/v1/billing/create-load-session"')
    expect(load.indexOf("refuseLockedPurchase(")).toBeLessThan(load.indexOf("createCheckoutSession("))
    const change = route('app.post("/v1/billing/change-plan"')
    expect(change.indexOf("refuseLockedPurchase(")).toBeLessThan(change.indexOf("subscriptions.update("))
  })

  it("the billing portal, where a card can be added without buying", () => {
    const portal = route('app.post("/v1/billing/manage-subscription"')
    expect(portal.indexOf("refuseLockedPurchase(userId, null, reply)")).toBeGreaterThan(0)
    expect(portal.indexOf("refuseLockedPurchase(userId, null, reply)")).toBeLessThan(portal.indexOf("createPortalSession("))
  })

  it("an organization's pack, for the member who is buying it", () => {
    const org = read("billing/org-customer.ts")
    const checkout = org.slice(org.indexOf("export async function createOrgPackCheckout("))
    expect(checkout.indexOf("purchaseLockOf(actorUserId)")).toBeGreaterThan(0)
    expect(checkout.indexOf("purchaseLockOf(actorUserId)")).toBeLessThan(checkout.indexOf("createCheckoutSession("))
    // The buyer is named on the Checkout, which is how a failed payment finds its way back to them.
    expect(checkout).toMatch(/metadata: \{[^}]*actorUserId/)
  })

  it("the auto-recharge, before it claims a charge", () => {
    const recharge = read("billing/auto-recharge.ts")
    expect(recharge.indexOf("purchaseLockOf(userId)")).toBeGreaterThan(0)
    expect(recharge.indexOf("purchaseLockOf(userId)")).toBeLessThan(recharge.indexOf('rpc("claim_auto_recharge"'))
  })

  it("nothing else opens a Checkout for a person without asking", () => {
    const openers = sources.filter((path) => path !== DEFINES_THE_CALL && /createCheckoutSession\(/.test(read(path)))
    expect(openers).toContain("routes/billing.ts")
    expect(openers).toContain("billing/org-customer.ts")
    // Each call, in the function or route that makes it: a lock check elsewhere in the same file does not count.
    const unasked = openers.filter((path) => !(path in NOT_A_PERSONS_PURCHASE)).map((path) => [path, unaskedCalls(path, /createCheckoutSession\(/)] as const)
    expect(unasked.filter(([, lines]) => lines.length > 0)).toEqual([])
  })

  it("nothing else opens the billing portal without asking", () => {
    const openers = sources.filter((path) => path !== DEFINES_THE_CALL && /createPortalSession\(/.test(read(path)))
    expect(openers).toContain("routes/billing.ts")
    expect(openers).toContain("billing/org-customer.ts")
    const unasked = openers.map((path) => [path, unaskedCalls(path, /createPortalSession\(/)] as const)
    expect(unasked.filter(([, lines]) => lines.length > 0)).toEqual([])
  })

  it("every exemption still names a file that opens a Checkout", () => {
    for (const path of Object.keys(NOT_A_PERSONS_PURCHASE)) {
      expect(read(path)).toMatch(/createCheckoutSession\(/)
    }
  })
})

describe("every Stripe event reaches the rules", () => {
  const webhook = read("routes/stripe-webhook.ts")
  const handedOver = webhook.indexOf("await recordPaymentAttempt(event)")
  const received = webhook.indexOf("return reply.status(200).send({ received: true })")

  it("the webhook hands each event to recordPaymentAttempt, whatever its handler did", () => {
    expect(webhook).toContain("await recordPaymentAttempt(event)")
    // After the handlers' switch, so a handler that failed or returned early cannot skip it.
    expect(handedOver).toBeGreaterThan(webhook.indexOf("switch (event.type)"))
    expect(handedOver).toBeLessThan(received)
  })

  it("asks Stripe for the event again when a lock could not be placed", () => {
    const between = webhook.slice(handedOver, received)
    expect(between).toMatch(/if \(guard\.retry\) \{\s*return reply\.status\(500\)/)
  })
})
