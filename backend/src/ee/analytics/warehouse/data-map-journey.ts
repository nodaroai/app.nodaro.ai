import type { BqType, CopiedField, DerivedField, WarehouseTable } from "./types.js"

/**
 * The journey half of the data map: visits, pages and product steps, as the
 * acquisition journey keeps them (migration 795). A visit's paths are kept
 * without anything that opens a private thing (ee/journey/arrival.ts hides it
 * before it is stored) and sent by the words our own pages are made of, without its
 * ids and a name somebody gave an organization or an app, and a site only when it is
 * one of ours; a campaign's tags and the site a visit came from are sent only when they
 * are made of known words. Left out: the ad click ids, which
 * follow a person across sites, the search words, and page titles.
 */

const field = (name: string, type: BqType, reason: string, select: string = name): CopiedField => ({ name, select, type, reason })
/** A tag of the link it came by. */
const tag = (name: string, reason: string): CopiedField => ({ ...field(name, "STRING", reason), tag: true })
const host = (name: string, reason: string, select: string = name): CopiedField => ({ ...field(name, "STRING", reason, select), host: true })
const path = (name: string, reason: string): CopiedField => ({ ...field(name, "STRING", reason), path: true })
const site = (reason: string): CopiedField => ({ ...field("site", "STRING", reason), site: true })

const visitor = field("visitor_id", "STRING", "Joins a browser's visits before it had an account; a random id, nobody's.")
const userId = field("user_id", "STRING", "Whose visit it was once they signed up, for health and channel value.")

const visits: WarehouseTable = {
  name: "visits",
  source: "visitor_sessions",
  description: "One row per visit: when it began, when the person last did something in it, and how it arrived.",
  retention: "behavior",
  copy: { kind: "history", by: "started_at", windowDays: 35 },
  personColumn: "user_id",
  visitorColumn: "visitor_id",
  key: ["id"],
  fields: [
    field("id", "STRING", "One visit, so each is counted once."),
    visitor,
    userId,
    field("started_at", "TIMESTAMP", "When it began, for visits over time."),
    field("last_seen_at", "TIMESTAMP", "When the person last did something in it, for how long it lasted."),
    site("Which of our sites it was on; staging is left out of every number."),
    path("landing_path", "The page it began on, for which pages bring customers."),
    host("referrer_host", "The site it came from, for channel value."),
    tag("utm_source", "The campaign's source, for channel value."),
    tag("utm_medium", "The campaign's medium, for channel value."),
    tag("utm_campaign", "The campaign, for channel value."),
    field("channel", "STRING", "Which channel it was, as the server worked out."),
    host("channel_source", "Which source within the channel.", "source"),
    field("country", "STRING", "Which country, for where customers are."),
    field("device", "STRING", "Desktop, mobile or tablet."),
    field("pages", "INT64", "How many pages it had.", "pageview_count"),
  ],
}

const pageviews: WarehouseTable = {
  name: "pageviews",
  source: "pageviews",
  description: "Each page of a visit. No title.",
  retention: "behavior",
  copy: { kind: "history", by: "at", windowDays: 7 },
  personColumn: "user_id",
  visitorColumn: "visitor_id",
  key: ["id"],
  fields: [
    field("id", "INT64", "One page of a visit, so each is counted once."),
    field("visit_id", "STRING", "Which visit it was part of.", "session_id"),
    visitor,
    userId,
    field("opened_at", "TIMESTAMP", "When it was opened, for where people get stuck.", "at"),
    site("Which of our sites it was on."),
    path("path", "Which page, for where people get stuck."),
  ],
}

const paymentKind: DerivedField = {
  name: "payment_kind",
  type: "STRING",
  reason: "For a payment step: a live payment, or one filled in from the credit ledger, which no number counts.",
  from: ["name", "once_key"],
  values: ["live", "ledger", "other"],
  derive: (row) => {
    if (row.name !== "paid") return null
    const proof = typeof row.once_key === "string" ? row.once_key : ""
    if (proof.startsWith("paid:ledger:")) return "ledger"
    return proof.startsWith("paid:") ? "live" : "other"
  },
}

const journeyEvents: WarehouseTable = {
  name: "journey_events",
  source: "journey_events",
  description: "Each product step of the funnel: signing up, the free credits, the first run, opening the pricing, a checkout, a payment.",
  retention: "behavior",
  copy: { kind: "history", by: "at", windowDays: 7 },
  personColumn: "user_id",
  visitorColumn: "visitor_id",
  key: ["id"],
  fields: [
    field("id", "INT64", "One step, so each is counted once."),
    field("visit_id", "STRING", "Which visit it happened in.", "session_id"),
    visitor,
    userId,
    field("happened_at", "TIMESTAMP", "When it happened, for the funnel over time.", "at"),
    field("step", "STRING", "Which step of the funnel it was.", "name"),
    paymentKind,
  ],
}

export const JOURNEY_TABLES: readonly WarehouseTable[] = [visits, pageviews, journeyEvents]
