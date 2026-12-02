import type { BqType, CopiedField, CopyMode, WarehouseTable } from "./types.js"

/**
 * The numbers' half of the data map: what was counted of each account, what
 * the nightly run worked out of it, and what an admin enters (migrations 870
 * and 800). Left out: what is written in words (the reasons of a score, the
 * week's summary) and the night's results as documents, which the screens and
 * the assistant read from the app database.
 */

const field = (name: string, type: BqType, reason: string, select: string = name): CopiedField => ({ name, select, type, reason })
const MIRROR: CopyMode = { kind: "mirror" }
const day = (reason: string): CopiedField => field("day", "DATE", reason)
const userId = field("user_id", "STRING", "Whose it is; an internal id only.")
const count = (name: string, reason: string): CopiedField => field(name, "INT64", reason)
const usd = (name: string, reason: string): CopiedField => field(name, "NUMERIC", reason)

const ofPerson = (table: Omit<WarehouseTable, "retention" | "copy" | "personColumn">): WarehouseTable => ({ ...table, retention: "behavior", copy: MIRROR, personColumn: "user_id" })
const ofNobody = (table: Omit<WarehouseTable, "retention" | "copy" | "personColumn">): WarehouseTable => ({ ...table, retention: "behavior", copy: MIRROR, personColumn: null })

const customerDays = ofPerson({
  name: "customer_days",
  source: "customer_days",
  description: "What one account did on one day, as counts: what the scores, the cohorts and the values are worked out from. The company's own accounts are in it: leave them out by users.account_kind.",
  key: ["user_id", "day"],
  fields: [
    userId,
    day("Which day, by UTC."),
    count("asked", "How often it asked for something itself; not what a schedule, a webhook or a bot started."),
    count("runs", "How many results it got; a step of another run is not one."),
    count("succeeded", "How many came out well."),
    count("failed", "How many failed."),
    count("images", "How many images came out well."),
    count("videos", "How many videos came out well."),
    count("audio", "How many sounds came out well."),
    count("failed_in_a_row", "How many of the day's last attempts failed in a row; a workflow is one attempt."),
    count("waited_runs", "How many runs the wait was counted of."),
    count("wait_ms", "How long those waited to start, in all."),
    count("credits_used", "Credits its runs were charged."),
    count("own_credits_used", "Of those, what no organization paid for."),
    usd("cost_usd", "What its runs cost the platform, steps and model calls too."),
    count("shares", "How many things it shared."),
    count("workflows", "How many workflows it saved; not those the app made by itself."),
    count("from_template", "How many of those began from a template."),
    count("invites", "How many people it invited."),
    count("visits", "How many visits it made; kept only from the day visits were kept."),
    count("visit_seconds", "How long they lasted, to the last thing done in each."),
    field("updated_at", "TIMESTAMP", "When the day was counted last."),
  ],
})

const customerOldDays = ofPerson({
  name: "customer_old_days",
  source: "customer_old_days",
  description: "What an account's days that are no longer kept came to, as one sum: add it to customer_days for all an account ever cost.",
  key: ["user_id"],
  fields: [
    userId,
    field("last_day", "DATE", "The newest day that is in it."),
    count("runs", "How many results it got until then."),
    count("succeeded", "How many came out well."),
    usd("cost_usd", "What its runs cost the platform until then."),
  ],
})

const modelDays = ofNobody({
  name: "model_days",
  source: "model_days",
  description: "Per day, provider, kind of run, model and kind of account: how many runs, how they ended and what they cost, also of accounts that are gone.",
  key: ["day", "lane", "kind", "model", "account"],
  fields: [
    day("Which day, by UTC."),
    field("lane", "STRING", "Which provider billed it, for comparing with its invoice."),
    field("kind", "STRING", "What kind of run it was."),
    field("model", "STRING", "Which model ran."),
    field("account", "STRING", "Whose runs: a customer's, the company's own, or nobody's (the account is gone)."),
    count("runs", "How many, steps of other runs too."),
    count("succeeded", "How many came out well."),
    count("failed", "How many failed."),
    usd("cost_usd", "What they cost."),
    field("updated_at", "TIMESTAMP", "When the day was counted last."),
  ],
})

const customerHealth = ofPerson({
  name: "customer_health",
  source: "customer_health",
  description: "How each customer is doing as of the last night: the score, the risk of leaving, the next thing to do and what they are worth.",
  key: ["user_id"],
  fields: [
    userId,
    field("as_of", "DATE", "The day the score is for."),
    count("score", "The health score, 0 to 100."),
    field("stage", "STRING", "New, active or left."),
    field("risk", "STRING", "The risk of leaving: low, medium or high."),
    field("next_action", "STRING", "The next thing to do about them."),
    field("last_active_on", "DATE", "When they last ran or visited anything."),
    field("reached_aha", "BOOL", "Whether they reached the step that goes with staying."),
    usd("value_usd", "What stayed of what they paid, less what their runs cost."),
    usd("net_usd", "What stayed of what they paid, after fees and what was returned."),
    { ...field("source", "STRING", "Where they first came from."), plain: true },
    field("computed_at", "TIMESTAMP", "When it was worked out."),
  ],
})

const customerHealthDays = ofPerson({
  name: "customer_health_days",
  source: "customer_health_days",
  description: "The score of each customer on each day, kept for 400 days.",
  key: ["user_id", "day"],
  fields: [
    userId,
    day("Which day's score it is."),
    count("score", "The health score, 0 to 100."),
    field("stage", "STRING", "New, active or left."),
    field("risk", "STRING", "The risk of leaving that day."),
    field("next_action", "STRING", "The next thing to do, as of that day."),
  ],
})

const experimentMembers = ofPerson({
  name: "experiment_members",
  source: "experiment_members",
  description: "Who is in an experiment and in which half, for checking its answer again.",
  key: ["experiment", "user_id"],
  fields: [
    field("experiment", "STRING", "Which experiment."),
    userId,
    field("arm", "STRING", "Message or control."),
    field("entered_on", "DATE", "When they entered, for when their 14 days are over."),
    field("action", "STRING", "What the message would be about."),
    field("reachable", "BOOL", "Whether they could be written to when they entered."),
  ],
})

const segments = ofPerson({
  name: "customer_segments",
  source: "customer_segments",
  description: "What the mailing tool was last told of an account that said yes to marketing messages.",
  key: ["user_id"],
  fields: [
    userId,
    field("stage_told", "STRING", "The stage it was told.", "sent->>customerStage"),
    field("risk_told", "STRING", "The risk of leaving it was told.", "sent->>riskOfLeaving"),
    field("aha_told", "STRING", "Whether it was told the step that goes with staying was reached.", "sent->>reachedAha"),
    field("action_told", "STRING", "The next thing to do it was told; none outside the message half.", "sent->>nextBestAction"),
    field("sent_at", "TIMESTAMP", "When it was told."),
  ],
})

const weeklyPeople = ofPerson({
  name: "weekly_people",
  source: "weekly_people",
  description: "The accounts each finding of a week's summary is about.",
  key: ["week", "finding", "user_id"],
  fields: [
    field("week", "DATE", "The Monday the week began."),
    field("finding", "STRING", "Which finding of the week."),
    userId,
    count("position", "Its place in the list; the first few are the examples."),
    field("pattern", "STRING", "What it has in common with others of the finding."),
  ],
})

const checks = ofNobody({
  name: "checks",
  source: "analytics_checks",
  description: "Each number held to a source outside the app: ours, theirs, and whether they agree.",
  key: ["check_id", "period"],
  fields: [
    field("check_id", "STRING", "Which check it is.", "name"),
    field("period", "STRING", "What it is about: a month, or now."),
    field("ok", "BOOL", "Whether the two agree; nothing when it could not be told."),
    usd("ours", "Our own number, to compare with theirs."),
    usd("theirs", "The number it was held to."),
    field("checked_at", "TIMESTAMP", "When it was made."),
  ],
})

const adSpend = ofNobody({
  name: "ad_spend",
  source: "ad_spend",
  description: "What was spent on a source in a month, as an admin entered it.",
  key: ["month", "source"],
  fields: [
    field("month", "DATE", "The first day of the month."),
    { ...field("source", "STRING", "Which source the money was spent on."), plain: true },
    usd("usd", "How much, in dollars."),
    field("updated_at", "TIMESTAMP", "When it was entered."),
  ],
})

const providerInvoices = ofNobody({
  name: "provider_invoices",
  source: "provider_invoices",
  description: "What a model provider invoiced for a month, as an admin entered it.",
  key: ["month", "lane"],
  fields: [
    field("month", "DATE", "The first day of the month."),
    field("lane", "STRING", "Which provider."),
    usd("usd", "How much, in dollars."),
    field("updated_at", "TIMESTAMP", "When it was entered."),
  ],
})

const clarityDays = ofNobody({
  name: "clarity_days",
  source: "clarity_days",
  description: "The recording tool's own totals per day, by page, source, channel and device. Its counting is its own: never add it to ours.",
  key: ["day", "dimension", "counted_of"],
  fields: [
    day("Which day it answered for."),
    field("dimension", "STRING", "What it is by: a page, a source, a channel or a device."),
    { ...field("counted_of", "STRING", "Which page, source, channel or device.", "key"), page: true },
    count("sessions", "How many visits, by its own counting."),
    count("bot_sessions", "How many of those it takes for bots."),
    count("users", "How many different people, by its own counting."),
    count("dead_click_sessions", "Visits with clicks that did nothing."),
    count("rage_click_sessions", "Visits with angry clicks."),
    count("quick_back_sessions", "Visits that went back at once."),
    count("error_sessions", "Visits with a script error."),
    field("scroll_depth", "NUMERIC", "How far down the page they went, in percent."),
    count("active_seconds", "How long they were active, as it says."),
    field("pulled_at", "TIMESTAMP", "When it was asked."),
  ],
})

const consentCounts = ofNobody({
  name: "consent_counts",
  source: "consent_counts",
  description: "How often each wording of the privacy popup was shown and answered, per day, environment, popup, country and event. Counts only: no account, no address, nothing that tells one visitor from another.",
  key: ["day", "env", "version", "mode", "country", "event"],
  fields: [
    day("Which day, by UTC."),
    field("env", "STRING", "Which backend counted it: production or staging, kept apart."),
    count("version", "Which wording of the popup was shown."),
    field("mode", "STRING", "Which popup: the banner that asks first, or the notice."),
    field("country", "STRING", "The country the network edge named, ?? when it named none."),
    field("event", "STRING", "What happened: shown, or which answer was given."),
    count("count", "How many times, on that day; a total, never a visitor."),
  ],
})

const siteStepCounts = ofNobody({
  name: "site_step_counts",
  source: "site_step_counts",
  description: "How many browsers reached each visitor step of the sites, counted once a day without knowing who, per day, environment, site, signed out or in, step, service, reason, country and kind of device. Counts only: no account, no address, nothing that tells one visitor from another.",
  key: ["day", "env", "site", "audience", "mark", "service", "reason", "country", "device"],
  fields: [
    day("Which day, by UTC."),
    field("env", "STRING", "Which backend counted it: production or staging, kept apart."),
    { ...field("site", "STRING", "Which site, one of ours; * for the total over every site."), site: true, everySite: true },
    field("audience", "STRING", "Signed out (out) or signed in (in)."),
    field("mark", "STRING", "Which step: a visit, a sign-in offered, the pricing opened, a service opened or touched, a run blocked or resumed, a sign-up met, or a visitor-day held back by the per-network cap."),
    field("service", "STRING", "Which service the step is about, other for one not on the list; empty for none, * for every one."),
    field("reason", "STRING", "Why, where the step has a reason; empty for none, * for every one."),
    field("country", "STRING", "The country the network edge named, ?? when it named none."),
    field("device", "STRING", "Which kind of device: desktop, mobile or tablet; empty when unknown."),
    count("count", "How many visitor-days, on that day; a total, never a visitor."),
  ],
})

export const NUMBERS_TABLES: readonly WarehouseTable[] = [
  customerDays, customerOldDays, modelDays, customerHealth, customerHealthDays, experimentMembers, segments, weeklyPeople, checks, adSpend, providerInvoices, clarityDays,
  consentCounts, siteStepCounts,
]
