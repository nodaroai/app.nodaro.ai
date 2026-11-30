import { outsideHoldScopes } from "../../lib/concurrency-lanes/hold.js"

/**
 * Work an admin starts and does not wait for (the nightly run, the week's
 * summary): it takes minutes and says how it went in its own log. It runs
 * outside the request's lane scope, whose slot is given back when the request
 * ends. Work a deploy cuts short is made again: the run by the next night, the
 * week by the next quarter of an hour or by the admin.
 *
 * Every route that calls it is listed, with why, in
 * lib/concurrency-lanes/__tests__/lane-funnel-census.test.ts.
 */
export function startDetached(work: () => Promise<unknown>, onError: (err: unknown) => void): void {
  outsideHoldScopes(() => {
    void work().catch(onError)
  })
}
