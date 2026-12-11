import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z, type ZodRawShape } from "zod"
import { providerDetailsHidden } from "../../../lib/provider-details.js"
import { supabase } from "../../../lib/supabase.js"
import { buildFunnelView, type ChannelMixRow, type FunnelRpcAnswer } from "../../journey/funnel.js"
import { readOrganization, readOrganizations } from "../orgs.js"
import { checksAsServed, runsAsServed, sourcesAsServed } from "../provider-details-view.js"
import { readAtRisk, readChecks, readExperimentsOf, readHealthDays, readHealthOf, readNewestRuns, readNumbers } from "../read.js"
import { runWithoutWords } from "../run-log.js"
import { readExperiment } from "../store.js"
import { readFailures, readLastThings, readTimeline } from "../weekly/drill.js"
import { PATTERNS } from "../weekly/findings.js"
import { sourceWords } from "../weekly/names.js"
import { countPeople, readPeople, readSummary, readWeeks } from "../weekly/store.js"
import { isWeek, weekRange, weekWords } from "../weekly/week.js"
import { guideAsServed } from "./guide.js"
import { accountPage, atRiskForAssistant, groupForAssistant, healthForAssistant, organizationForAssistant, organizationLineForAssistant, peopleForAssistant, runPage, weekForAssistant } from "./views.js"

/**
 * The customer numbers for an admin's assistant (Claude Code and the like), as
 * read-only tools: who is at risk, one account, what a source is worth, the
 * funnel, retention, revenue, the week, an organization, the checks. The same
 * reads the admin's screens use, so both always say the same, and without
 * names or addresses (views.ts). Served to admins only (ee/routes/admin-assistant.ts).
 *
 * Where provider details are hidden (lib/provider-details.ts) the tools leave
 * out what the admin's screens leave out there (ee/analytics/provider-details-view.ts):
 * what runs cost the platform and what is worked out from it, and the checks
 * held to the invoices. Their descriptions and the guide do not speak of it.
 */

/** The descriptions that speak of what runs cost the platform: as written, and as told where provider details are hidden. */
const DESCRIPTIONS = {
  checks: {
    shown: "What the numbers were checked against (the payment provider's totals, provider invoices, who really left), whether each check held, and how the last nightly runs went.",
    hidden: "What the numbers were checked against (the payment provider's totals, who really left), whether each check held, and how the last nightly runs went.",
  },
  sourceValue: {
    shown: "Per source customers first came from: sign-ups, payers, net revenue, what their runs cost, value per payer, ad spend, cost per payer and months to pay back. Plus the totals.",
    hidden: "Per source customers first came from: sign-ups, payers, net revenue, ad spend and cost per payer. Plus the totals.",
  },
  revenue: {
    shown: "Monthly plan revenue and how it moved (new, expansion, contraction, churn, failed payments, net revenue retention), every month's money after fees, refunds and disputes, and what its runs cost.",
    hidden: "Monthly plan revenue and how it moved (new, expansion, contraction, churn, failed payments, net revenue retention), and every month's money after fees, refunds and disputes.",
  },
  atRisk: {
    shown: "Accounts at risk of leaving, the ones worth most first, with the main reason and the next best action. Accounts are ids with a link to their page.",
    hidden: "Accounts at risk of leaving, the ones who paid most first, with the main reason and the next best action. Accounts are ids with a link to their page.",
  },
} as const

/** An account's view without its value: what it paid less what its runs cost the platform. */
function withoutValue<T extends { readonly valueUsd: unknown }>(view: T): Omit<T, "valueUsd"> {
  const { valueUsd: _value, ...rest } = view
  return rest
}

type Answer = { content: { type: "text"; text: string }[]; isError?: true }

const said = (value: unknown): Answer => ({ content: [{ type: "text", text: JSON.stringify(value) }] })
const refused = (message: string): Answer => ({ content: [{ type: "text", text: message }], isError: true })

const day = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "a day like 2026-11-16")
const week = z.string().refine(isWeek, "the Monday a week began, like 2026-11-16")
const page = z.number().int().min(0).max(1_000).default(0)
const text = z.string().trim().min(1).max(200)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** One address and nothing else: `*` would stand for anything in the lookup. */
const ADDRESS = /^[^\s*@]+@[^\s*@]+$/
const PAGE = 25
const TIMELINE_PAGE = 100
const DAY_MS = 86_400_000
const HISTORY_DAYS = 120
const LONGEST_RANGE_DAYS = 366

/** The account of an id or an address; null when there is none. The address is only looked up with, and only a whole one finds anybody. */
async function accountOf(account: string): Promise<string | null> {
  const byId = UUID.test(account)
  if (!byId && !ADDRESS.test(account)) return null
  const query = supabase.from("profiles").select("id, email")
  const { data, error } = await (byId ? query.eq("id", account.toLowerCase()) : query.ilike("email", account.replace(/[\\%_]/g, "\\$&"))).limit(2)
  if (error) throw new Error(`[assistant] the account could not be looked up: ${error.message}`)
  const asked = account.toLowerCase()
  const same = ((data ?? []) as { id: string; email: string | null }[]).filter((p) => (byId ? p.id : p.email?.toLowerCase()) === asked)
  return same.length === 1 ? (same[0]?.id ?? null) : null
}

async function rpc<T>(name: string, args: Readonly<Record<string, unknown>>): Promise<T | null> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(`[assistant] ${name} could not be read: ${error.message}`)
  return (data as T | null) ?? null
}

/** The very numbers of the admin Funnel page. */
async function funnel(from: string, to: string, channel: string | undefined) {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`) + DAY_MS
  const range = { from: new Date(start).toISOString(), to: new Date(end).toISOString(), previousFrom: new Date(start - (end - start)).toISOString() }
  const [answer, current, previous] = await Promise.all([
    rpc<FunnelRpcAnswer>("journey_funnel", { p_from: range.from, p_to: range.to, p_channels: channel ? [channel] : null, p_source: null, p_campaign: null, p_landing: null }),
    rpc<ChannelMixRow[]>("journey_channel_mix", { p_from: range.from, p_to: range.to }),
    rpc<ChannelMixRow[]>("journey_channel_mix", { p_from: range.previousFrom, p_to: range.from }),
  ])
  const { options: _options, unavailable: _unavailable, ...view } = buildFunnelView({ answer: answer ?? {}, current: current ?? [], previous: previous ?? [], range })
  return view
}

interface Tool<S extends ZodRawShape> {
  readonly title: string
  readonly description: string
  readonly input: S
  readonly run: (args: z.infer<z.ZodObject<S>>) => Promise<Answer>
}

function register<S extends ZodRawShape>(server: McpServer, name: string, tool: Tool<S>, onError: (name: string, err: unknown) => void): void {
  const run = async (args: unknown): Promise<Answer> => {
    try {
      return await tool.run(z.object(tool.input).parse(args ?? {}))
    } catch (err) {
      onError(name, err)
      // The reason is in the log: a database's words are not an answer.
      return refused(`${name} could not be answered right now.`)
    }
  }
  server.registerTool(name, { title: tool.title, description: tool.description, inputSchema: tool.input, annotations: { readOnlyHint: true, openWorldHint: false } }, run as never)
}

type Register = <S extends ZodRawShape>(name: string, tool: Tool<S>) => void

/** Whether this server hides provider details, and its guide: both settled once, as it is made, so a description and an answer never disagree. */
interface Telling {
  readonly hidden: boolean
  readonly guide: string
}

const descriptionOf = (telling: Telling, words: { readonly shown: string; readonly hidden: string }): string => (telling.hidden ? words.hidden : words.shown)

function registerCompany(add: Register, telling: Telling): void {
  add("guide", { title: "Guide", description: "What every number means, how to answer from them, and what not to do. Read it once before answering.", input: {}, run: async () => said(telling.guide) })

  add("company_overview", {
    title: "Company overview",
    description: "How many customers there are, new, active, paying, at each risk of leaving; the step that goes with staying (aha); the experiment, and what the one before it said.",
    input: {},
    run: async () => {
      const [{ asOf, overview, aha, experiment }, { before }] = await Promise.all([readNumbers(), readExperiment()])
      return said({ asOf, overview, aha, experiment, experimentBefore: before })
    },
  })

  add("funnel", {
    title: "Funnel",
    description: "Visitors, sign-ups, free credits, first result, checkout, paid, over a range of days: the same numbers as the admin Funnel page, with the biggest drop and the channel cards. Defaults to the last 30 days.",
    input: { from: day.optional(), to: day.optional().describe("The last day, included."), channel: z.string().regex(/^[a-z][a-z-]{0,39}$/).optional().describe("One channel, like paid-search.") },
    run: async ({ from, to, channel }) => {
      const until = to ?? new Date().toISOString().slice(0, 10)
      const since = from ?? new Date(Date.parse(`${until}T00:00:00Z`) - 29 * DAY_MS).toISOString().slice(0, 10)
      if (since > until) return refused("The range runs backwards.")
      if (Date.parse(until) - Date.parse(since) > LONGEST_RANGE_DAYS * DAY_MS) return refused("A year at most at a time.")
      return said(await funnel(since, until, channel))
    },
  })

  add("numbers_checks", {
    title: "Checks",
    description: descriptionOf(telling, DESCRIPTIONS.checks),
    input: {},
    run: async () => {
      const [checks, runs] = await Promise.all([readChecks(), readNewestRuns()])
      // Served before the runs lose their words: a step's status is told from them.
      return said({ checks: checksAsServed(checks), runs: runsAsServed(runs).map(runWithoutWords) })
    },
  })
}

function registerMoney(add: Register, telling: Telling): void {
  add("source_value", {
    title: "Value by source",
    description: descriptionOf(telling, DESCRIPTIONS.sourceValue),
    input: {},
    run: async () => {
      const { asOf, sources: read } = await readNumbers()
      const sources = sourcesAsServed(read)
      return said({ asOf, sources: (sources?.sources ?? []).map((s) => ({ ...s, name: sourceWords(s.source).en })), totals: sources?.totals ?? null })
    },
  })

  add("retention", {
    title: "Retention",
    description: "Of the people who signed up in a month (or came from a source), how many ran something in each 30 days after. Asked only of people who lived through the whole stretch.",
    input: { source: text.optional().describe("A source key, like ai-assistant:chatgpt: its months alone.") },
    run: async ({ source }) => {
      const { asOf, retention } = await readNumbers()
      if (source === undefined) return said({ asOf, all: retention?.all ?? null, byMonth: retention?.byMonth ?? [], bySource: retention?.bySource ?? [] })
      return said({ asOf, source, byMonth: retention?.monthsOfSource[source] ?? [], whole: retention?.bySource.find((r) => r.key === source) ?? null })
    },
  })

  add("revenue", {
    title: "Revenue",
    description: descriptionOf(telling, DESCRIPTIONS.revenue),
    input: {},
    run: async () => {
      const { asOf, revenue, money, costs } = await readNumbers()
      if (telling.hidden) return said({ asOf, recurring: revenue, moneyByMonth: money })
      return said({ asOf, recurring: revenue, moneyByMonth: money, modelCostByMonth: costs })
    },
  })
}

function registerPeople(add: Register, telling: Telling): void {
  add("customers_at_risk", {
    title: "Customers at risk",
    description: descriptionOf(telling, DESCRIPTIONS.atRisk),
    input: { risk: z.enum(["high", "medium"]).optional().describe("Only this risk; both when left out."), page },
    run: async ({ risk, page: at }) => {
      const answer = await readAtRisk({ risks: risk ? [risk] : ["high", "medium"], page: at, pageSize: PAGE })
      const customers = answer.rows.map(atRiskForAssistant)
      return said({ total: answer.total, page: at, pageSize: PAGE, customers: telling.hidden ? customers.map(withoutValue) : customers })
    },
  })

  add("customer", {
    title: "One customer",
    description: "One account's health score with every reason, its scores over time, the next best action and the experiments it is in. Give its id, or its address to look it up.",
    input: { account: text },
    run: async ({ account }) => {
      const id = await accountOf(account)
      if (!id) return refused("There is no such account.")
      const since = new Date(Date.now() - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10)
      const [health, days, experiments] = await Promise.all([readHealthOf([id]), readHealthDays(id, since), readExperimentsOf(id)])
      const one = health[id]
      if (!one) return said({ account: id, page: accountPage(id), health: null, why: "The account is the company's own, or has not been counted yet." })
      const view = healthForAssistant(one)
      return said({ ...(telling.hidden ? withoutValue(view) : view), scores: days, experiments })
    },
  })

  add("customer_timeline", {
    title: "What one customer did",
    description: "What one account did between two days, in order and a page at a time: steps, pages and runs, with the id of every run.",
    input: { account: text, from: day, to: day.describe("The last day, included."), page },
    run: async ({ account, from, to, page: at }) => {
      const id = await accountOf(account)
      if (!id) return refused("There is no such account.")
      const timeline = await readTimeline(id, { from: `${from}T00:00:00Z`, to: new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS).toISOString() }, at, TIMELINE_PAGE, true)
      return said({
        account: id, accountPage: accountPage(id), runPages: runPage("<run>"), page: at, pageSize: TIMELINE_PAGE, total: timeline.total, more: timeline.truncated,
        things: timeline.things.map((t) => ({ at: t.at, what: t.words.en, ...(t.run ? { run: t.run } : {}), ...(t.model ? { model: t.model } : {}) })),
      })
    },
  })

}

function registerOrganizations(add: Register): void {
  add("organizations", {
    title: "Organizations",
    description: "Every organization in one line (seats, seats in use, spend, credits left), or one of them by id with its health and members. Organizations are ids with a link to their page.",
    input: { organization: z.uuid().optional() },
    run: async ({ organization }) => {
      if (organization === undefined) return said((await readOrganizations()).map(organizationLineForAssistant))
      const one = await readOrganization(organization)
      return one ? said(organizationForAssistant(one)) : refused("There is no such organization.")
    },
  })
}

function registerWeek(add: Register): void {
  add("weekly_summary", {
    title: "Weekly summary",
    description: "What users did in a week against the week before: numbers, sources, what stood out (findings) and the checks. The last one when no week is given; `weeks` lists which there are.",
    input: { week: week.optional() },
    run: async ({ week: asked }) => {
      const [summary, weeks] = await Promise.all([readSummary(asked), readWeeks()])
      if (!summary) return refused("There is no summary of that week.")
      return said({ ...weekForAssistant(summary), weeks: weeks.map((w) => ({ week: w.week, label: weekWords(w.week).en })) })
    },
  })

  add("finding_people", {
    title: "People of a finding",
    description: "Everyone a weekly finding is about: how far each got, how long they stayed, where they came from and the last thing they did. Accounts are ids.",
    input: { week, finding: text.describe("The finding's key, from weekly_summary."), group: z.enum(PATTERNS).optional(), source: text.optional(), page },
    run: async ({ week: asked, finding, group, source, page: at }) => {
      const answer = await readPeople({ week: asked, finding, page: at, pageSize: PAGE, ...(group ? { pattern: group } : {}), ...(source ? { source } : {}) })
      return said({ page: at, pageSize: PAGE, ...peopleForAssistant(answer, await readLastThings(answer.people.map((p) => p.userId), weekRange(asked), true)) })
    },
  })

  add("failed_runs", {
    title: "Failed runs of a finding",
    description: "The failed runs behind a weekly finding: what they look like, by model, by kind of run, and one by one with each run's id and page.",
    input: { week, finding: text, model: text.optional(), kind: text.optional(), page },
    run: async ({ week: asked, finding, model, kind, page: at }) => {
      const [people, f] = await Promise.all([
        countPeople(asked, finding),
        readFailures(weekRange(asked), finding, { page: at, pageSize: PAGE, ...(model ? { model } : {}), ...(kind ? { kind } : {}) }),
      ])
      return said({
        page: at, pageSize: PAGE, people, total: f.total, truncated: f.truncated, looksLike: { title: f.verdict.title.en, text: f.verdict.text.en },
        byModel: f.byModel.map(groupForAssistant),
        byKind: f.byKind.map(groupForAssistant),
        runs: f.runs.map((r) => ({ run: r.id, page: runPage(r.id), account: r.userId, at: r.at, kind: r.kind, model: r.model, failure: r.what.en })),
      })
    },
  })
}

/** A server with every tool, made for one request. */
export function numbersServer(onError: (tool: string, err: unknown) => void = () => {}): McpServer {
  const telling: Telling = { hidden: providerDetailsHidden(), guide: guideAsServed() }
  const server = new McpServer({ name: "nodaro-numbers", version: "1.0.0" }, { capabilities: { tools: { listChanged: false } }, instructions: telling.guide })
  const add: Register = (name, tool) => register(server, name, tool, onError)
  registerCompany(add, telling)
  registerMoney(add, telling)
  registerPeople(add, telling)
  registerOrganizations(add)
  registerWeek(add)
  return server
}
