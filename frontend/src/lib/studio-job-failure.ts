/**
 * What a studio's job poll hands its failure callback beside the job's id:
 * the failed job's credits hint, as `walletRefusalOf` reads it off a carrier
 * (`errorHint`). A step a deployment's external wallet declined carries what
 * the wallet said there, so the studio's toast can tell its reason and offer
 * its step (`walletOfferToastArgs(failed)`); any other failure carries
 * nothing, and the toast is as before.
 */
export interface StudioJobFailure {
  readonly errorHint?: unknown
  /** The job was awaited (`trackAndWait`): its waiter rejects with the failure, and the caller's catch tells it. */
  readonly awaited?: boolean
}
