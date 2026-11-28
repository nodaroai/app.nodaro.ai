import { hasAdmin } from "../../lib/config.js"
import { recordJourneyEvent, refreshTouches, type JourneyEventName } from "./store.js"

/**
 * Record a product step of the journey from server code (a route, the Stripe
 * webhook). Returns at once; never throws. Only where the admin panel exists
 * to read it.
 */
export function trackJourneyStep(
  userId: string | null | undefined,
  name: JourneyEventName,
  props: Readonly<Record<string, string | number | boolean | null>> = {},
  opts: { readonly onceKey?: string; readonly at?: string; readonly log?: { warn: (o: object, m: string) => void } } = {},
): void {
  if (!userId || !hasAdmin()) return
  void (async () => {
    const recorded = await recordJourneyEvent(userId, name, props, opts)
    // The first payment fixes the account's last touch.
    if (recorded && name === "paid") await refreshTouches(userId)
  })().catch((err: unknown) => {
    opts.log?.warn({ step: name, err: (err as Error).message }, "[journey] step not recorded")
  })
}
