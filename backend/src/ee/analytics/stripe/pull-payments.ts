import { getStripe } from "../../billing/stripe-client.js"
import { stripeState, upsertById } from "../sync-state.js"
import { pullStripe, type KindPull } from "./pull.js"
import { stripeSource } from "./source.js"

/** Reads what is new at the payment provider, kind by kind, and remembers how far each was read. */
export const pullPayments = (): Promise<readonly KindPull[]> => pullStripe({ source: stripeSource(getStripe()), state: stripeState(), upsert: upsertById })
