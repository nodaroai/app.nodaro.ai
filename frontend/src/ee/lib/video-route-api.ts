import { getAuthHeaders } from "@/lib/api"

/** Admin → Video route (`/v1/admin/video-route`, backend/src/ee/routes/admin-video-route.ts). */
export type VideoRouteChoice = "default" | "alternate"

export interface VideoRoutePolicy {
  models: Record<string, { route: VideoRouteChoice; services?: Record<string, VideoRouteChoice> }>
  routeBalanceAlertUsd: number | null
  defaultProviderBalanceAlertCredits: number | null
  spendDriftAlertPercent: number
  failureAlert: { failures: number; windowMinutes: number }
  /** A verified bill above this many times the run's quote is held for an admin instead of charged. */
  billAnomalyMultiple: number
  /** Whether an unpaid part of a routed charge blocks new paid runs and is repaid from later funding. Off: recorded and alerted only. */
  enforceUnpaidCharges: boolean
  /**
   * What the route's shared account is known to spend per UTC day on work this platform never records
   * (another user of the same account), in USD (0 to 1,000,000; 0: nothing allowed for). The daily account
   * check takes it off the account's spend before it alerts that the account spent more than everything
   * recorded. An allowance the owner sets from what they know.
   */
  accountOtherSpendUsdPerDay: number
}

/** One UTC day of the daily account check: the route's whole account against everything every environment recorded. */
export interface VideoRouteAccountDay {
  /** YYYY-MM-DD (UTC). */
  day: string
  /** `pending`: the account's spend for the day could not be read yet (it is retried). `unmeasured`: it could not be read while the route still reported that day. */
  status: "measured" | "pending" | "unmeasured"
  /** What the route's account spent that whole UTC day. */
  actualUsd: number | null
  /** Every environment's verified bills the route billed that day. */
  ledgerUsd: number
  /** Every environment's routed image jobs of that day the route billed: the billed figures and how many had one (absent on a day checked before they were counted). */
  imageUsd?: number
  imageJobs?: number
  /** Routed images with no billed figure: at their quote, and those with no quote either. */
  imagePendingUsd?: number
  imageUnpriced?: number
  /** Routed images the route billed that did not complete (a known loss, within the figures above). */
  imageLossUsd?: number
  imageLossJobs?: number
  /** What each environment recorded that day: its verified bills and its routed image jobs' billed figures. */
  byEnv: Record<string, number>
  /** Delivered sends with no bill yet, at the route's estimate. */
  pendingUsd: number
  /** Delivered sends with no bill and no estimate. */
  unpricedSends: number
  /** Alternate-route jobs with no routing decision: their recorded cost. */
  unroutedUsd: number
  unroutedJobs: number
  /** The other-spend allowance applied that day (`accountOtherSpendUsdPerDay`). */
  otherSpendUsd: number
  /** The part of the day's difference offset by the neighbouring day (runs that straddle midnight). */
  straddleUsd: number
  /** What the account spent beyond everything recorded (after the allowance and the straddle); null without an account figure. */
  unrecordedUsd: number | null
  /** What was recorded beyond the account's spend (after the straddle); null without an account figure. */
  overRecordedUsd: number | null
  toleranceUsd: number
  /** The pass day this day's gap was first seen past the tolerance (alerts wait for a later pass). */
  unrecordedSince?: string
  overRecordedSince?: string
  alerted?: { unrecordedUsd?: number; overRecordedUsd?: number }
  /** The environment that ran the check. */
  env: string
  /** When the check ran (ISO time). */
  at: string
}

/** A settlement held because its verified bill is far above its quote. */
export interface VideoRouteHold {
  jobId: string
  /** `anomaly`: its bill is far above its quote. `unbilled`: the route never reported a bill. */
  kind: "anomaly" | "unbilled"
  /** The charge the bill comes to, in credits (taken in full on a confirm). */
  credits: number | null
  billedUsd: number | null
  quotedUsd: number | null
  note: string | null
  heldAt: string
  /** What a charge would take right now: the real bill of every billed send plus the quote of every unbilled one. Null: not computable yet. */
  wouldCharge: number | null
  /** What a release records as the loss right now: the route's bill for its sends (the quote where not billed yet), base credits, no markup or fees. Null: not computable yet. */
  wouldLose: number | null
  /** That total is itself far above the quote: settling at the quote would hold it for its own confirmation instead of charging it. */
  totalAnomalous: boolean
}

export interface VideoRoutePriceFactor {
  factor: number
  updatedAt: string
  by: "auto" | "admin"
  reason?: string
}

export interface VideoRouteView {
  policy: VideoRoutePolicy
  updatedAt: string | null
  route: { present: boolean; v2: boolean }
  models: Array<{ id: string; name: string; capable: boolean }>
  services: { platform: string[]; plugin: string[] }
  /** Whether this build runs routed jobs; a model can be put on the alternate route only when it does. */
  routesPerModel: boolean
  prices: Record<string, Array<{ id: string; base: number; charged: number; defaultCharged: number | null }>>
  factors: Record<string, VideoRoutePriceFactor>
  factorsUpdatedAt: string | null
  /** The last 7 days: accepted requests, refusals, and historical default-route outcomes. */
  outcomes: Array<{ model: string; service: string; alternate: number; kept: Record<string, number>; refused: Record<string, number> }>
  /** `defaultProviderSameEnvironment` false: the default provider's figure is another environment's reading (an older server omits it). */
  balances: {
    route: { availableUsd: number; heldUsd: number; observedAt: string } | null
    defaultProviderCredits: number | null
    defaultProviderSameEnvironment?: boolean | null
  }
  /** Newest first: the recorded cost of a day's routed jobs against the route's own spend that day. */
  alerts: Array<{ key: string; kind: string; message: string; jobId?: string; model?: string; createdAt: string; updatedAt: string }>
  holds: VideoRouteHold[]
  /** What the loaded route takes today with no setting saved; null when it does not say. */
  legacyRouting: Array<{ model: string; service: string }> | null
  /** Entries the route reported that this server does not recognise: they cannot be kept and move to the default provider at the first save. */
  legacyRoutingUnrecognised: Array<{ model: string; service: string }>
  /** Whether unpaid-charge enforcement can be turned on here. */
  environmentNameable: boolean
  /** On the answer to a decision only: whether the settlement applied it already (else its next run does). */
  decided?: { jobId: string; decision: "confirmed" | "rejected" | "quote"; settled: boolean; chargedCredits: number | null; heldForTotal?: boolean }
  /** Newest first (up to 30): this environment's daily spend check. */
  spendDays: VideoRouteSpendDay[]
  /** Newest first (up to 30): the route's whole account, checked once a day for every environment together. */
  accountDays: VideoRouteAccountDay[]
}

/** One day of this environment's daily spend check (backend/src/ee/billing/video-route-watch.ts `SpendDay`). */
export interface VideoRouteSpendDay {
  day: string
  /** This environment's routed jobs that were charged: their bills. */
  recordedUsd: number
  /** This environment's routed jobs that failed after the route billed them (refunded): known losses. */
  lossesUsd: number
  /** This environment's routed image jobs of that day the route billed: the billed figures and how many had one (absent on a day checked before they were counted). */
  imagesUsd?: number
  imageJobs?: number
  /** Its routed images with no billed figure: at their quote, and those with no quote either. */
  imagePendingUsd?: number
  imageUnpriced?: number
  /** Its routed images the route billed that did not complete (a known loss, within the figures above). */
  imageLossUsd?: number
  imageLossJobs?: number
  /** Everything every environment recorded that day (bills, charged and known losses, and routed image jobs' cost): what the shared account's spend is set against. Absent on a day checked before it was kept. */
  allEnvironmentsUsd?: number
  /** The same, per environment. */
  byEnv?: Record<string, number>
  actualUsd: number | null
  videoSeconds: number | null
  /** What the route's SHARED account spent beyond everything every environment recorded: context only (the account check alerts). Measured against this environment alone on a day without `allEnvironmentsUsd`. */
  unexplainedUsd: number | null
  /** What every environment recorded beyond the whole account's spend: context only (the account check alerts it). */
  overRecordedUsd?: number | null
  jobs: number
  failedJobs: number
  at: string
}

const PATH = "/v1/admin/video-route"

/** A request the server refused. A refusal that knows the page's current state carries it (`view`), so the page shows it at once. */
export class VideoRouteRefused extends Error {
  constructor(message: string, readonly status: number, readonly code: string | undefined, readonly view: VideoRouteView | undefined) {
    super(message)
    this.name = "VideoRouteRefused"
  }
}

async function send(url: string, init: RequestInit, fallback: string): Promise<VideoRouteView> {
  const res = await fetch(url, { ...init, headers: { ...(await getAuthHeaders()), ...(init.body ? { "Content-Type": "application/json" } : {}) } })
  const body = (await res.json().catch(() => null)) as { data?: VideoRouteView; error?: { code?: string; message?: string } } | null
  if (!res.ok || !body?.data) throw new VideoRouteRefused(body?.error?.message ?? fallback, res.status, body?.error?.code, res.ok ? undefined : body?.data)
  return body.data
}

export function fetchVideoRoute(): Promise<VideoRouteView> {
  return send(PATH, { method: "GET" }, "Could not load the video route setting")
}

/** Saves the policy as edited on the page read at `expectedUpdatedAt` (a newer one is refused: reload). */
export function saveVideoRoutePolicy(args: { policy: VideoRoutePolicy; expectedUpdatedAt: string | null }): Promise<VideoRouteView> {
  return send(PATH, { method: "PUT", body: JSON.stringify(args) }, "Could not save the video route setting")
}

export function revertVideoRoutePolicy(): Promise<VideoRouteView> {
  return send(`${PATH}/revert`, { method: "POST" }, "Could not revert the video route setting")
}

/** Saves the whole factor table, as edited on the table read at `expectedUpdatedAt` (a newer one is refused: reload). */
export function saveVideoRouteFactors(args: { factors: Record<string, { factor: number; reason?: string }>; expectedUpdatedAt: string | null }): Promise<VideoRouteView> {
  return send(`${PATH}/factors`, { method: "PUT", body: JSON.stringify(args) }, "Could not save the price factors")
}

/**
 * Confirms (charges in full) or rejects (releases the hold, a recorded loss) a held settlement.
 * A confirm or a settle-at-quote states the total the admin was shown (`expectedChargedCredits`):
 * the server decides nothing when the total is no longer that one.
 */
export function decideVideoRouteHold(args: { jobId: string; decision: "confirm" | "quote" | "reject"; expectedChargedCredits?: number }): Promise<VideoRouteView> {
  return send(`${PATH}/holds/${encodeURIComponent(args.jobId)}`, { method: "POST", body: JSON.stringify({ decision: args.decision, ...(args.expectedChargedCredits !== undefined ? { expectedChargedCredits: args.expectedChargedCredits } : {}) }) }, "Could not decide the held settlement")
}

/**
 * Admin → Video route, the route's switches per environment (`/v1/admin/video-routes/switches`,
 * backend/src/ee/routes/admin-video-route-switches.ts): which switchable task types the alternate route
 * takes, and where a run it accepted and failed is run again on the default provider. Each names the
 * environments it is on in; nothing saved is every switch off.
 */
export interface VideoRouteSwitchesView {
  /** model → task type → the environments where the route takes it. */
  taskTypes: Record<string, Record<string, { environments: string[] }>>
  retry: { environments: string[] }
  /** The pairs the route can be switched to take. */
  switchable: { model: string; taskType: string }[]
  /** The recorded environments, then any other a saved row names. */
  environments: string[]
}

export type VideoRouteSwitches = Pick<VideoRouteSwitchesView, "taskTypes" | "retry">

const SWITCHES_PATH = "/v1/admin/video-routes/switches"

async function sendSwitches(init: RequestInit, fallback: string): Promise<VideoRouteSwitchesView> {
  const res = await fetch(SWITCHES_PATH, { ...init, headers: { ...(await getAuthHeaders()), ...(init.body ? { "Content-Type": "application/json" } : {}) } })
  const body = (await res.json().catch(() => null)) as { data?: VideoRouteSwitchesView; error?: { message?: string } } | null
  if (!res.ok || !body?.data) throw new Error(body?.error?.message ?? fallback)
  return body.data
}

export function fetchVideoRouteSwitches(): Promise<VideoRouteSwitchesView> {
  return sendSwitches({ method: "GET" }, "Could not load the video route's switches")
}

/** Saves both switches whole (each environment's ticks). */
export function saveVideoRouteSwitches(switches: VideoRouteSwitches): Promise<VideoRouteSwitchesView> {
  return sendSwitches({ method: "PUT", body: JSON.stringify(switches) }, "Could not save the video route's switches")
}

/** `policy` with each model and service the route takes today set to the alternate route (a first save's starting point). */
export function withLegacyRouting(policy: VideoRoutePolicy, legacy: VideoRouteView["legacyRouting"]): VideoRoutePolicy {
  if (!legacy || legacy.length === 0) return policy
  const models = { ...policy.models }
  for (const { model, service } of legacy) {
    const entry = models[model] ?? { route: "default" as const }
    models[model] = { ...entry, services: { ...(entry.services ?? {}), [service]: "alternate" } }
  }
  return { ...policy, models }
}

