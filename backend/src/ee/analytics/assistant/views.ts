import { flowBaseUrl } from "../../../lib/deployment-urls.js"
import type { OrganizationLine, OrganizationView } from "../orgs.js"
import type { AtRiskRow, HealthView } from "../read.js"
import type { FailureGroup, Timeline } from "../weekly/drill.js"
import type { WeekPeople, WeekSummary } from "../weekly/store.js"
import { sourceWords } from "../weekly/names.js"
import { toldRecordings } from "../weekly/told.js"
import { PATTERN_WORDS } from "../weekly/words.js"
import type { Pattern } from "../weekly/findings.js"

/**
 * The numbers as an assistant is given them: the same reads the admin's
 * screens use, without any name or address, and without what somebody wrote: of
 * pages only the words our own are made of. An account, an organization and a
 * workspace are their ids and the link to their page, which only an admin can
 * open. Pure.
 */

export const accountPage = (id: string): string => `${flowBaseUrl()}/admin/users/${id}`
export const runPage = (id: string): string => `${flowBaseUrl()}/admin/job/${id}`
export const organizationPage = (id: string): string => `${flowBaseUrl()}/admin/organizations/${id}`
export const weekPage = (week: string): string => `${flowBaseUrl()}/admin/weekly/${week}`

export function healthForAssistant(h: HealthView) {
  return {
    account: h.userId,
    page: accountPage(h.userId),
    asOf: h.asOf,
    score: h.score,
    stage: h.stage,
    risk: h.risk,
    mainReason: h.mainReason?.text.en ?? null,
    reasons: h.reasons.map((r) => ({ points: r.points, text: r.text.en })),
    nextAction: h.nextAction.label.en,
    lastActiveOn: h.lastActiveOn,
    reachedAha: h.reachedAha,
    valueUsd: h.valueUsd,
    netUsd: h.netUsd,
    source: h.source === null ? null : sourceWords(h.source).en,
  }
}

export function atRiskForAssistant(r: AtRiskRow) {
  const { reasons: _reasons, ...health } = healthForAssistant(r)
  return { ...health, plan: r.tier, signedUpOn: r.createdAt.slice(0, 10) }
}

export function organizationLineForAssistant(o: OrganizationLine) {
  return {
    organization: o.id, page: organizationPage(o.id), kind: o.kind, status: o.status, createdOn: o.createdAt.slice(0, 10),
    seats: o.seats, seatsInUse: o.seatsInUse, seatsKnown: o.seatsKnown, spent30: o.spent30, creditsLeft: o.creditsLeft,
  }
}

export function organizationForAssistant(o: OrganizationView) {
  return {
    organization: o.id,
    page: organizationPage(o.id),
    kind: o.kind,
    status: o.status,
    createdOn: o.createdAt.slice(0, 10),
    invited: o.invited,
    health: o.health,
    spend: o.spend,
    credits: o.credits,
    members: o.members.map((m) => ({
      account: m.userId, page: accountPage(m.userId), role: m.role, status: m.status, lastActiveOn: m.lastActiveOn, seatInUse: m.seatInUse,
      runs30: m.runs30, visits30: m.visits30, credits30: m.credits30, score: m.score, risk: m.risk,
    })),
    workspaces: o.workspaces.map((w) => ({
      workspace: w.id, archivedAt: w.archivedAt, members: w.members, allocated: w.allocated, reserved: w.reserved, spent: w.spent, credits30: w.credits30,
    })),
  }
}

export function weekForAssistant(summary: WeekSummary) {
  const { data } = summary
  return {
    week: summary.week,
    page: weekPage(summary.week),
    words: summary.words,
    wordedBy: summary.writtenBy ?? "our own sentences",
    numbers: data.numbers,
    aha: data.aha?.words.en ?? null,
    sources: data.sources.map((s) => ({ ...s, name: sourceWords(s.source).en })),
    funnel: data.funnel,
    findings: data.findings.map((f) => ({ ...f, patterns: f.patterns.map((p) => ({ ...p, what: PATTERN_WORDS[p.key].en })) })),
    recordings: toldRecordings(data.clarity),
    checks: data.checks,
  }
}

/** A group is asked for again by its name, and is named by it. */
export const groupForAssistant = (g: FailureGroup) => ({ ...g, commonFailure: g.commonFailure?.en ?? null, mostlyWith: g.mostlyWith.map((m) => m.name) })

export function peopleForAssistant(answer: WeekPeople, last: ReadonlyMap<string, Timeline["things"][number]>) {
  return {
    total: answer.total,
    sources: answer.sources.map((s) => ({ ...s, name: sourceWords(s.source).en })),
    people: answer.people.map((p) => ({
      account: p.userId,
      page: accountPage(p.userId),
      signedUpOn: p.createdAt.slice(0, 10),
      group: p.pattern === null ? null : (PATTERN_WORDS[p.pattern as Pattern]?.en ?? p.pattern),
      source: sourceWords(p.detail.source).en,
      stepsReached: p.detail.steps,
      secondsOnSite: p.detail.seconds,
      secondsInEditor: p.detail.editorSeconds,
      failuresInARow: p.detail.failures,
      agreedToMarketingEmails: p.mayWrite,
      lastThing: last.get(p.userId)?.words.en ?? null,
    })),
  }
}
