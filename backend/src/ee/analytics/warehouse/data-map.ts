import { JOURNEY_TABLES } from "./data-map-journey.js"
import { MONEY_TABLES } from "./data-map-money.js"
import { NUMBERS_TABLES } from "./data-map-numbers.js"
import { isInternalAccount } from "../../lib/internal-accounts.js"
import { FAILURE_KINDS, failureKindOf } from "./failure-kind.js"
import type { BqType, CopiedField, CopyMode, DerivedField, WarehouseTable } from "./types.js"

/**
 * The analytics warehouse's data map: everything that leaves the app database
 * for it, and why. Read by the nightly copy (the `select` list comes from
 * here) and held by guard.ts to what may never leave: emails, names, IP
 * addresses, prompts, files and free text. Nothing in the warehouse can name
 * a person except their internal id.
 */

const field = (name: string, type: BqType, reason: string, select: string = name): CopiedField => ({
  name, select, type, reason,
})

const MIRROR: CopyMode = { kind: "mirror" }
const history = (by: string, windowDays: number): CopyMode => ({ kind: "history", by, windowDays })

const id = (reason: string): CopiedField => field("id", "STRING", reason)
const createdAt = (reason: string): CopiedField => field("created_at", "TIMESTAMP", reason)
const userId = (reason: string): CopiedField => field("user_id", "STRING", reason)
const orgId = field("org_id", "STRING", "Which organization paid, for the organization numbers; no name.")
const workspaceId = field("workspace_id", "STRING", "Which workspace paid, for the organization numbers; no name.")

const failureKind: DerivedField = {
  name: "failure_kind",
  type: "STRING",
  reason: "Which kind of failure it was, to tell a model problem from a component problem; never the text.",
  from: ["status", "error_message"],
  values: FAILURE_KINDS,
  derive: (row) => failureKindOf(row.status, row.error_message),
}

const accountKind: DerivedField = {
  name: "account_kind",
  type: "STRING",
  reason: "Whether it is a customer or one of the company's own accounts, which no customer number counts.",
  from: ["role", "email"],
  values: ["customer", "internal"],
  derive: (row) => (isInternalAccount({ role: row.role, email: row.email }) ? "internal" : "customer"),
}

/** The table of accounts: who the warehouse still knows. */
export const USERS_TABLE: WarehouseTable = {
  name: "users",
  source: "profiles",
  description: "One row per account, for counting people and grouping them. No email, name or picture.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["user_id"],
  fields: [
    field("user_id", "STRING", "Joins a person's runs, payments and visits; an internal id only.", "id"),
    createdAt("When the account was made, for signup cohorts and growth."),
    field("tier", "STRING", "The current plan, to tell paying customers from free ones."),
    accountKind,
    field("credits_left", "INT64", "Credits left now, for who is about to run out.", "total_credits"),
    field("subscription_ended_at", "TIMESTAMP", "When a paid plan ended, for churn."),
    { ...field("first_touch_channel", "STRING", "Where the account first came from, for channel value and retention."), tag: true },
    field("first_touch_at", "TIMESTAMP", "When the first visit happened, for channel value and retention."),
    { ...field("last_touch_channel", "STRING", "Where the visit before the first payment came from, for channel value."), tag: true },
    field("last_touch_at", "TIMESTAMP", "When that visit happened, for channel value."),
  ],
}

const jobs: WarehouseTable = {
  name: "jobs",
  source: "jobs",
  description: "One row per run: what it was, what it cost, how long it took and how it ended. No prompt, file or error text.",
  retention: "behavior",
  copy: history("created_at", 35),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("Joins a run to its ledger rows and lets an admin open it."),
    userId("Who ran it, for usage, health and the activation moment."),
    workspaceId,
    orgId,
    field("status", "STRING", "How the run ended, for success rates and failures in a row."),
    failureKind,
    { ...field("type", "STRING", "What kind of run it was; the column alone is rewritten at pickup.", "input_data->>type"), known: "kind" },
    { ...field("job_type", "STRING", "The queue's word for the run, for runs that state no kind of their own."), known: "kind" },
    { ...field("provider", "STRING", "Which lane served the run, for cost and failure rates by provider."), known: "model" },
    { ...field("resolved_model", "STRING", "Which model ran, where the platform resolved one.", "input_data->>resolvedModel"), known: "model" },
    { ...field("requested_model", "STRING", "Which model was asked for, when none was resolved.", "input_data->>model"), known: "model" },
    { ...field("llm_model", "STRING", "Which text model ran, for text runs.", "input_data->>llmModel"), known: "model" },
    { ...field("asked_provider", "STRING", "The model or lane asked for, for runs that record it there.", "input_data->>provider"), known: "model" },
    field("credits_held", "INT64", "Credits held when the run started, for the cost of failed runs.", "credits"),
    field("credits_charged", "INT64", "Credits the run's own hold was charged; calls it made beside it are in the usage charges.", "credits_actual"),
    field("provider_cost_usd", "NUMERIC", "What the provider billed, checked against its invoice.", "provider_cost"),
    field("usage_log_id", "STRING", "Joins the run to its settled credit charge."),
    field("workflow_execution_id", "STRING", "Which workflow run it was part of, so a workflow is not counted as many runs."),
    field("parent_job_id", "STRING", "Marks a run made by another run, so a fan-out is not counted many times."),
    field("origin", "STRING", "Whether it came from the editor, the API or an assistant, for usage by surface.", "source"),
    createdAt("When the run was asked for, for waiting time and activity."),
    field("started_at", "TIMESTAMP", "When work began, for waiting time."),
    field("completed_at", "TIMESTAMP", "When it ended, for run time."),
    field("lane_wait_ms", "INT64", "How long it waited for a slot, for waiting time."),
  ],
}

const creditTransactions: WarehouseTable = {
  name: "credit_transactions",
  source: "credit_transactions",
  description: "Every credit added or spent, all in today's unit. No description text.",
  retention: "behavior",
  copy: history("created_at", 7),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One ledger line, so each is counted once."),
    userId("Whose credits moved, for balances and burn rate."),
    {
      ...field("amount", "INT64", "How many credits moved; minus is a spend. Rows from before the unit change are sent in today's unit."),
      oldCreditUnit: true,
    },
    field("pool", "STRING", "Which pool the credits were in: subscription, top-up or organization.", "credit_type"),
    field("kind", "STRING", "Why they moved: a purchase, a run, a refund, a grant or an expiry.", "source"),
    field("job_id", "STRING", "Which run the credits paid for."),
    orgId,
    workspaceId,
    field("stripe_reference", "STRING", "The payment an organization's purchase came from; only organization lines carry it.", "stripe_transaction_id"),
    createdAt("When it happened, for credit burn over time."),
  ],
}

const payments: WarehouseTable = {
  name: "payments",
  source: "transactions",
  description: "Every top-up, subscription payment and refund the app recorded, in dollars. No receipt and no card.",
  retention: "money",
  copy: history("created_at", 120),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One payment row, so each is counted once."),
    userId("Who paid, for customer value; removed once the account is deleted."),
    field("kind", "STRING", "Whether it was a subscription payment, a top-up or a refund.", "type"),
    field("amount_usd", "NUMERIC", "How much was paid or returned, compared with Stripe to the cent."),
    field("credits_granted", "INT64", "Credits the payment gave; a refund is negative."),
    field("tier", "STRING", "The plan paid for."),
    field("status", "STRING", "Whether the payment stands."),
    field("stripe_reference", "STRING", "The Stripe payment, invoice, refund or dispute it matches.", "stripe_transaction_id"),
    orgId,
    createdAt("When it was recorded."),
  ],
}

const usage: WarehouseTable = {
  name: "usage",
  source: "usage_logs",
  description: "Every credit hold and what it settled to, per run.",
  retention: "behavior",
  copy: history("created_at", 35),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One hold, so each is counted once."),
    userId("Whose credits were held."),
    field("job_id", "STRING", "Which run the hold was for."),
    field("price_id", "STRING", "Which price the run was charged at.", "action"),
    field("credits_held", "INT64", "Credits held for the run.", "credits_used"),
    field("credits_charged", "INT64", "Credits the hold settled to."),
    field("state", "STRING", "Whether the hold was settled, refunded or is still open.", "status"),
    orgId,
    workspaceId,
    createdAt("When it was held, for credit use over time."),
  ],
}

const consents: WarehouseTable = {
  name: "consents",
  source: "user_consents",
  description: "Each person's answer to a consent question, so a marketing message goes only to people who said yes.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["user_id", "kind"],
  fields: [
    userId("Whose answer it is."),
    field("kind", "STRING", "Which consent it is, for instance to marketing emails."),
    field("state", "STRING", "Whether it is granted, declined, withdrawn or stopped.", "status"),
    field("granted_at", "TIMESTAMP", "When it was granted."),
    field("withdrawn_at", "TIMESTAMP", "When it was taken back."),
    field("version", "INT64", "Which wording they agreed to.", "consent_version"),
    createdAt("When the question was first asked."),
  ],
}

const subscriptions: WarehouseTable = {
  name: "subscriptions",
  source: "subscriptions",
  description: "Each subscription as our database holds it, for renewals, cancellations and payment trouble.",
  retention: "money",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One subscription, so each is counted once."),
    userId("Whose subscription it is."),
    field("stripe_subscription_id", "STRING", "Matches the subscription in Stripe's own data."),
    field("stripe_price_id", "STRING", "Which plan and price it is on."),
    field("tier", "STRING", "The plan it grants."),
    field("status", "STRING", "Whether it is active, late, paused or ended."),
    field("current_period_start", "TIMESTAMP", "When the paid period began."),
    field("current_period_end", "TIMESTAMP", "When it ends or renews."),
    field("cancel_at_period_end", "BOOL", "Whether it is set to end, a strong sign of leaving."),
    field("cancel_at", "TIMESTAMP", "When it is set to end."),
    field("canceled_at", "TIMESTAMP", "When it was cancelled."),
    createdAt("When it began, for renewals and cohorts."),
  ],
}

const stripeCustomers: WarehouseTable = {
  name: "stripe_customers",
  source: "stripe_customers",
  description: "Which Stripe customer is which account, so Stripe's own money data can be counted per person.",
  retention: "money",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["stripe_customer_id"],
  fields: [
    field("stripe_customer_id", "STRING", "The Stripe customer id, to join Stripe's own data; not the customer's name or email."),
    userId("The account it belongs to."),
    orgId,
    createdAt("When the link was made."),
  ],
}

const workflows: WarehouseTable = {
  name: "workflows",
  source: "workflows",
  description: "When a workflow was made, also by the app itself, and whether it began from a template. Never its name or its content.",
  retention: "behavior",
  copy: history("created_at", 7),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One workflow, so each is counted once."),
    userId("Who saved it, for the activation moment."),
    field("template_id", "STRING", "Which template it began from, for the activation moment."),
    createdAt("When it was saved."),
  ],
}

const shares: WarehouseTable = {
  name: "shares",
  source: "share_links",
  description: "When someone shared something. Never the link itself.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One share, so each is counted once."),
    field("user_id", "STRING", "Who shared, for the activation moment.", "owner_id"),
    field("kind", "STRING", "Whether a run, a session or a project was shared."),
    createdAt("When it was shared."),
    field("revoked_at", "TIMESTAMP", "When sharing was turned off."),
  ],
}

const copilotTurns: WarehouseTable = {
  name: "copilot_turns",
  source: "copilot_turns",
  description: "Each turn of the in-editor assistant and what it cost, so model cost matches the invoices.",
  retention: "behavior",
  copy: history("started_at", 35),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One turn, so each is counted once."),
    userId("Whose turn it was."),
    { ...field("model_id", "STRING", "Which model served it."), known: "model" },
    field("lane", "STRING", "Which provider served it, for cost by provider."),
    field("job_id", "STRING", "The run it led to, if any."),
    field("status", "STRING", "How the turn ended."),
    field("cost_usd", "NUMERIC", "What the provider charged for it."),
    field("credits_charged", "INT64", "Credits charged for it."),
    field("started_at", "TIMESTAMP", "When it began, for waiting time."),
    field("finished_at", "TIMESTAMP", "When it ended, for how long it took."),
  ],
}

const llmCalls: WarehouseTable = {
  name: "llm_calls",
  source: "llm_calls",
  description: "Each model call a film pipeline made and what it cost, so model cost matches the invoices.",
  retention: "behavior",
  copy: history("created_at", 7),
  personColumn: "user_id",
  key: ["id"],
  fields: [
    id("One call, so each is counted once."),
    userId("Whose pipeline made it."),
    field("pipeline_id", "STRING", "Which pipeline made it."),
    { ...field("model_id", "STRING", "Which model served it."), known: "model" },
    field("lane", "STRING", "Which provider served it, for cost by provider."),
    field("cost_usd", "NUMERIC", "What the provider charged for it."),
    field("duration_ms", "INT64", "How long it took, for waiting time."),
    field("success", "BOOL", "Whether the call worked."),
    createdAt("When it happened, for cost over time."),
  ],
}

const organizations: WarehouseTable = {
  name: "organizations",
  source: "organizations",
  description: "Organizations as ids and states, for organization health. Never their names.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: "owner_user_id",
  key: ["id"],
  fields: [
    id("One organization, so each is counted once."),
    field("kind", "STRING", "Whether it is a team or a school."),
    field("status", "STRING", "Whether it is active, waiting, suspended or deleted."),
    field("owner_user_id", "STRING", "The account that owns it."),
    createdAt("When it was made."),
  ],
}

const organizationMembers: WarehouseTable = {
  name: "organization_members",
  source: "organization_members",
  description: "Who belongs to which organization, for seats and activity.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["org_id", "user_id"],
  fields: [
    field("org_id", "STRING", "Which organization, for seats and activity."),
    userId("Which member, for seats and who is active."),
    field("role", "STRING", "Owner, admin or member."),
    field("status", "STRING", "Active or suspended."),
    field("joined_at", "TIMESTAMP", "When they joined, for seats over time."),
  ],
}

const workspaces: WarehouseTable = {
  name: "workspaces",
  source: "workspaces",
  description: "Workspaces as ids, for organization spend. Never their names.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: null,
  key: ["id"],
  fields: [
    id("One workspace, so each is counted once."),
    field("org_id", "STRING", "The organization it belongs to."),
    field("archived_at", "TIMESTAMP", "When it was archived."),
    createdAt("When it was made."),
  ],
}

const workspaceMembers: WarehouseTable = {
  name: "workspace_members",
  source: "workspace_members",
  description: "Who belongs to which workspace, for seats and caps.",
  retention: "behavior",
  copy: MIRROR,
  personColumn: "user_id",
  key: ["workspace_id", "user_id"],
  fields: [
    field("workspace_id", "STRING", "Which workspace, for spend and caps."),
    field("org_id", "STRING", "The organization it is in."),
    userId("Which member, for seats and who is active."),
    field("role", "STRING", "Admin or member."),
    field("status", "STRING", "Active or suspended."),
    field("credit_cap", "INT64", "Their monthly credit cap, if any."),
    createdAt("When they were added."),
  ],
}

/**
 * Every table that is copied each night, in the order it is. The accounts come
 * first: whoever is not in their list is forgotten (forget.ts) before anything
 * else is copied.
 */
export const WAREHOUSE_TABLES: readonly WarehouseTable[] = [
  USERS_TABLE,
  jobs, creditTransactions, payments, usage, consents, subscriptions, stripeCustomers, ...MONEY_TABLES, ...JOURNEY_TABLES,
  workflows, shares, copilotTurns, llmCalls, organizations, organizationMembers, workspaces, workspaceMembers,
  ...NUMBERS_TABLES,
]
