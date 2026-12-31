/**
 * Instagram auto-replies (comment-to-DM automation) for accounts connected
 * through Instagram Login (`instagram-standalone`), and on the Facebook Page
 * linked to such an account once that Page is connected too. Every
 * call goes through `apiJson`, so errors carry the server's `code`
 * (`plan_limit`, `feature_disabled`, ...) and a translated message.
 */
import { apiJson } from "@/lib/api"

export type AutoReplyMode = "off" | "testers" | "on"
/** Where a rule answers: the Instagram account, or the Facebook Page linked to it. */
export type AutoReplyChannel = "instagram" | "facebook"
export type AutoReplyTrigger = "comment" | "dm"
export type AutoReplyMatchMode = "contains" | "exact"
export type AutoReplySendKind = "private_reply" | "dm" | "public_reply"
export type AutoReplySendStatus = "sent" | "failed" | "skipped"

export interface AutoReplyStatus {
  readonly enabled: boolean
  readonly mode: AutoReplyMode
  readonly allowance: {
    readonly monthlyDms: number | null
    readonly accounts: number | null
    readonly rules: number | null
  }
  readonly usage: { readonly dmsThisMonth: number; readonly periodStart: string }
  readonly paused: boolean
  /** Whether "Connect Facebook Page" is offered on this deployment. Absent on an older server. */
  readonly pagesAvailable?: boolean
}

export interface AutoReplyFacebookPage {
  readonly pageId: string
  readonly name: string
  readonly reconnectNeeded: boolean
}

export interface AutoReplyAccount {
  readonly connectionId: string
  readonly igUserId: string
  readonly username: string
  readonly avatarUrl: string | null
  readonly reconnectNeeded: boolean
  /** The linked Facebook Page once it is connected. Absent on an older server. */
  readonly facebookPage?: AutoReplyFacebookPage | null
}

export interface AutoReplyButton {
  readonly title: string
  readonly url: string
}

export interface AutoReplyRule {
  readonly id: string
  readonly connectionId: string
  readonly name: string
  /** Absent on an older server: Instagram. */
  readonly channel?: AutoReplyChannel
  readonly trigger: AutoReplyTrigger
  readonly keywords: readonly string[]
  readonly matchMode: AutoReplyMatchMode
  readonly mediaIds: readonly string[]
  readonly publicReply: string | null
  readonly dmText: string
  readonly dmButton: AutoReplyButton | null
  readonly active: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

export interface AutoReplyRuleInput {
  readonly connectionId: string
  readonly name: string
  readonly channel?: AutoReplyChannel
  readonly trigger: AutoReplyTrigger
  readonly keywords?: readonly string[]
  readonly matchMode?: AutoReplyMatchMode
  readonly mediaIds?: readonly string[]
  readonly publicReply?: string | null
  readonly dmText: string
  readonly dmButton?: AutoReplyButton | null
  readonly active?: boolean
}

export type AutoReplyRulePatch = Partial<Omit<AutoReplyRuleInput, "connectionId">>

export interface AutoReplyTestResult {
  readonly matched: boolean
  readonly reason: string | null
  readonly would: {
    readonly publicReply: string | null
    readonly dm: { readonly text: string; readonly button: AutoReplyButton | null } | null
  }
}

export interface AutoReplySend {
  readonly id: string
  readonly ruleId: string | null
  readonly connectionId: string
  readonly channel?: AutoReplyChannel
  readonly kind: AutoReplySendKind
  readonly status: AutoReplySendStatus
  readonly reason: string | null
  readonly recipientUsername: string | null
  readonly commentId: string | null
  readonly createdAt: string
}

export interface AutoReplyStats {
  readonly periodStart: string
  readonly dmsSent: number
  readonly publicReplies: number
  readonly failed: number
  readonly skipped: number
  readonly allowance: number | null
  readonly remaining: number | null
  readonly paused: boolean
  readonly byRule: ReadonlyArray<{ readonly ruleId: string; readonly name: string; readonly sent: number }>
}

const BASE = "/v1/instagram/autoreply"

export function getAutoReplyStatus(): Promise<AutoReplyStatus> {
  return apiJson(`${BASE}/status`, { method: "GET", label: "apiErr.igAutoLoad" })
}

export function listAutoReplyAccounts(): Promise<{ accounts: AutoReplyAccount[] }> {
  return apiJson(`${BASE}/accounts`, { method: "GET", label: "apiErr.igAutoLoad" })
}

export function resubscribeAutoReplyAccount(connectionId: string): Promise<{ success: true }> {
  return apiJson(`${BASE}/accounts/${encodeURIComponent(connectionId)}/subscribe`, {
    method: "POST",
    label: "apiErr.igAutoSubscribe",
  })
}

/** The Meta address that connects the Facebook Page of an Instagram account (the Pages login of the same network). */
export function getFacebookPageConnectUrl(): Promise<{ url: string }> {
  return apiJson("/v1/social/auth-url?platform=instagram-standalone&variant=pages", {
    method: "GET",
    label: "apiErr.getAuthURL",
  })
}

/** The account name as Instagram shows it: one "@", whether or not the stored name already has it. */
export function instagramHandle(username: string): string {
  return username.replace(/^@+/, "")
}

export function listAutoReplyRules(connectionId: string): Promise<{ rules: AutoReplyRule[] }> {
  return apiJson(`${BASE}/rules?connectionId=${encodeURIComponent(connectionId)}`, {
    method: "GET",
    label: "apiErr.igAutoLoad",
  })
}

export function createAutoReplyRule(input: AutoReplyRuleInput): Promise<{ rule: AutoReplyRule }> {
  return apiJson(`${BASE}/rules`, { method: "POST", body: { ...input }, label: "apiErr.igAutoSave" })
}

export function updateAutoReplyRule(id: string, patch: AutoReplyRulePatch): Promise<{ rule: AutoReplyRule }> {
  return apiJson(`${BASE}/rules/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { ...patch },
    label: "apiErr.igAutoSave",
  })
}

export function deleteAutoReplyRule(id: string): Promise<{ success: true }> {
  return apiJson(`${BASE}/rules/${encodeURIComponent(id)}`, { method: "DELETE", label: "apiErr.igAutoDelete" })
}

export function testAutoReplyRule(id: string, body: { text: string; mediaId?: string }): Promise<AutoReplyTestResult> {
  return apiJson(`${BASE}/rules/${encodeURIComponent(id)}/test`, {
    method: "POST",
    body: { ...body },
    label: "apiErr.igAutoTest",
  })
}

export function listAutoReplySends(connectionId: string, limit = 50): Promise<{ sends: AutoReplySend[] }> {
  const query = new URLSearchParams({ connectionId, limit: String(limit) })
  return apiJson(`${BASE}/sends?${query.toString()}`, { method: "GET", label: "apiErr.igAutoLoad" })
}

export function getAutoReplyStats(connectionId: string): Promise<AutoReplyStats> {
  return apiJson(`${BASE}/stats?connectionId=${encodeURIComponent(connectionId)}`, {
    method: "GET",
    label: "apiErr.igAutoLoad",
  })
}

/** The server's error code (`plan_limit`, `feature_disabled`, ...), when it sent one. */
export function apiErrorCode(err: unknown): string | undefined {
  const code = err instanceof Error ? (err as { code?: unknown }).code : undefined
  return typeof code === "string" ? code : undefined
}
