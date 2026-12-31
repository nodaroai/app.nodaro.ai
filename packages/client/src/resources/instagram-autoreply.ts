import type { NodaroClientCore } from "../core.js"

/**
 * Instagram auto-replies — rules that answer a comment on your Instagram
 * professional account with a private message (and, if you want, a public
 * reply under the comment), or answer a direct message, on their own.
 *
 * The account is one connected through the `instagram-standalone` social
 * provider (Instagram login, no Facebook Page needed). Instagram allows one
 * private reply per comment, within 7 days of the comment; a rule on direct
 * messages answers only within 24 hours of the person's last message.
 * Messages are not charged credits. On Nodaro Cloud each plan has a monthly
 * message allowance; past it, auto-replies pause until the next month.
 *
 * An account linked to a Facebook Page gets its messages through the Page:
 * connect the Page too (`facebookPageConnectUrl()`), and a rule can then also
 * answer on that Page (`channel: "facebook"`: comments on its posts, and
 * Messenger messages).
 *
 * Rolled out behind the server's `INSTAGRAM_AUTOREPLY` setting: while it is
 * off for the caller every route answers `404 feature_disabled`. A plan limit
 * (accounts, rules) answers `403 plan_limit`.
 */

/** What starts a rule: a comment under a post, or a direct message. */
export type InstagramAutoreplyTrigger = "comment" | "dm"

/** How a keyword is matched: anywhere in the text, or the whole text. */
export type InstagramAutoreplyMatchMode = "contains" | "exact"

/** Where a rule answers: the Instagram account, or the Facebook Page linked to it. */
export type InstagramAutoreplyChannel = "instagram" | "facebook"

/** Who has the feature: nobody, the server's testers, or everyone. */
export type InstagramAutoreplyMode = "off" | "testers" | "on"

/** A link button under the private message. */
export interface InstagramAutoreplyButton {
  /** At most 20 characters. */
  title: string
  /** An `https://` link. */
  url: string
}

/** One auto-reply rule. */
export interface InstagramAutoreplyRule {
  id: string
  /** The Instagram connection the rule answers for. */
  connectionId: string
  name: string
  /** Where the rule answers. */
  channel: InstagramAutoreplyChannel
  trigger: InstagramAutoreplyTrigger
  /** Case-insensitive; empty = every comment (or message). */
  keywords: string[]
  matchMode: InstagramAutoreplyMatchMode
  /** Comment rules: the posts it watches; empty = any post. */
  mediaIds: string[]
  /** Comment rules: the public reply under the comment (max 2,200 characters), or none. */
  publicReply: string | null
  /** The private message (1–1,000 characters). */
  dmText: string
  dmButton: InstagramAutoreplyButton | null
  active: boolean
  createdAt: string
  updatedAt: string
}

/** A new rule. */
export interface InstagramAutoreplyRuleInput {
  /** The Instagram connection's id (a uuid). */
  connectionId: string
  /** 1–80 characters. */
  name: string
  /** Default `"instagram"`. `"facebook"` needs the account's Facebook Page connected first (`409 page_not_connected`). */
  channel?: InstagramAutoreplyChannel
  trigger: InstagramAutoreplyTrigger
  /** At most 20, each 1–50 characters. */
  keywords?: string[]
  /** Default `"contains"`. */
  matchMode?: InstagramAutoreplyMatchMode
  /** At most 50. */
  mediaIds?: string[]
  publicReply?: string | null
  dmText: string
  dmButton?: InstagramAutoreplyButton | null
  /** Default `true`. */
  active?: boolean
}

/** A change to a rule: any of its fields except the connection. */
export type InstagramAutoreplyRulePatch = Partial<Omit<InstagramAutoreplyRuleInput, "connectionId">>

/** A monthly allowance; `null` in a field means unlimited. */
export interface InstagramAutoreplyAllowance {
  monthlyDms: number | null
  accounts: number | null
  rules: number | null
}

/** `GET /v1/instagram/autoreply/status`. */
export interface InstagramAutoreplyStatus {
  enabled: boolean
  mode: InstagramAutoreplyMode
  allowance: InstagramAutoreplyAllowance
  usage: {
    dmsThisMonth: number
    /** The start of the current UTC calendar month. */
    periodStart: string
  }
  /** True when the month's allowance is used up: replies resume next month. */
  paused: boolean
  /** True when "Connect Facebook Page" is offered on this deployment (`facebookPageConnectUrl()`). */
  pagesAvailable?: boolean
}

/** A connected Instagram account that rules can answer for. */
export interface InstagramAutoreplyAccount {
  connectionId: string
  igUserId: string
  username: string
  avatarUrl: string | null
  /** True when the connection must be made again before replies can go out. */
  reconnectNeeded: boolean
  /** The Facebook Page linked to the account, when it is connected. */
  facebookPage?: { pageId: string; name: string; reconnectNeeded: boolean } | null
}

/** `POST /v1/instagram/autoreply/rules/:id/test` — a dry run; nothing is sent. */
export interface InstagramAutoreplyTestInput {
  /** The comment or message text to try. */
  text: string
  /** The post the comment is on (comment rules). */
  mediaId?: string
}

export interface InstagramAutoreplyTestResult {
  matched: boolean
  /** Why it did not match (or would not send), else `null`. */
  reason: string | null
  would: {
    publicReply: string | null
    dm: { text: string; button: InstagramAutoreplyButton | null } | null
  }
}

export type InstagramAutoreplySendKind = "private_reply" | "dm" | "public_reply"
export type InstagramAutoreplySendStatus = "sent" | "failed" | "skipped"

/** One reply the automation sent, failed to send or skipped. */
export interface InstagramAutoreplySend {
  id: string
  ruleId: string | null
  connectionId: string
  /** Where the reply went. */
  channel?: InstagramAutoreplyChannel
  kind: InstagramAutoreplySendKind
  status: InstagramAutoreplySendStatus
  reason: string | null
  recipientUsername: string | null
  commentId: string | null
  createdAt: string
}

export interface InstagramAutoreplySendsQuery {
  connectionId?: string
  ruleId?: string
  status?: InstagramAutoreplySendStatus
  /** 1–100, default 50. */
  limit?: number
  /** Only sends older than this ISO time (the last item's `createdAt` pages back). */
  before?: string
}

/** `GET /v1/instagram/autoreply/stats` — the current month. */
export interface InstagramAutoreplyStats {
  periodStart: string
  dmsSent: number
  publicReplies: number
  failed: number
  skipped: number
  /** The monthly message allowance; `null` = unlimited. */
  allowance: number | null
  remaining: number | null
  paused: boolean
  byRule: Array<{ ruleId: string; name: string; sent: number }>
}

const BASE = "/v1/instagram/autoreply"

function queryString(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter((e): e is [string, string | number] => e[1] !== undefined && e[1] !== "")
  if (entries.length === 0) return ""
  return `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString()}`
}

export class InstagramAutoreplyResource {
  constructor(private client: NodaroClientCore) {}

  /** `GET /v1/instagram/autoreply/status` → whether it is on for you, your allowance and this month's use. */
  status(): Promise<InstagramAutoreplyStatus> {
    return this.client.request<InstagramAutoreplyStatus>("GET", `${BASE}/status`)
  }

  /** `GET /v1/instagram/autoreply/accounts` → your connected Instagram accounts. */
  async accounts(): Promise<InstagramAutoreplyAccount[]> {
    const res = await this.client.request<{ accounts: InstagramAutoreplyAccount[] }>("GET", `${BASE}/accounts`)
    return [...res.accounts]
  }

  /** `POST /v1/instagram/autoreply/accounts/:connectionId/subscribe` → subscribe the account to comment and message events again. */
  async resubscribe(connectionId: string): Promise<void> {
    await this.client.request<{ success: true }>("POST", `${BASE}/accounts/${encodeURIComponent(connectionId)}/subscribe`)
  }

  /**
   * `GET /v1/social/auth-url?platform=instagram-standalone&variant=pages` → the
   * address to open (in a browser, signed in) to connect the Facebook Page of
   * your Instagram account. Answers `400 provider_not_configured` where the
   * deployment does not offer it.
   */
  async facebookPageConnectUrl(): Promise<string> {
    const res = await this.client.request<{ url: string }>("GET", "/v1/social/auth-url?platform=instagram-standalone&variant=pages")
    return res.url
  }

  /** `GET /v1/instagram/autoreply/rules` → your rules, for one account when `connectionId` is given. */
  async listRules(options: { connectionId?: string } = {}): Promise<InstagramAutoreplyRule[]> {
    const res = await this.client.request<{ rules: InstagramAutoreplyRule[] }>(
      "GET",
      `${BASE}/rules${queryString({ connectionId: options.connectionId })}`,
    )
    return [...res.rules]
  }

  /** `POST /v1/instagram/autoreply/rules` → a new rule (`403 plan_limit` past the plan's rule count). */
  async createRule(input: InstagramAutoreplyRuleInput): Promise<InstagramAutoreplyRule> {
    const res = await this.client.request<{ rule: InstagramAutoreplyRule }>("POST", `${BASE}/rules`, { body: input })
    return res.rule
  }

  /** `PATCH /v1/instagram/autoreply/rules/:id` → change only the fields given. */
  async updateRule(id: string, patch: InstagramAutoreplyRulePatch): Promise<InstagramAutoreplyRule> {
    const res = await this.client.request<{ rule: InstagramAutoreplyRule }>(
      "PATCH",
      `${BASE}/rules/${encodeURIComponent(id)}`,
      { body: patch },
    )
    return res.rule
  }

  /** `DELETE /v1/instagram/autoreply/rules/:id` → remove the rule. */
  async deleteRule(id: string): Promise<void> {
    await this.client.request<{ success: true }>("DELETE", `${BASE}/rules/${encodeURIComponent(id)}`)
  }

  /** `POST /v1/instagram/autoreply/rules/:id/test` → what the rule would do with this text. Sends nothing. */
  testRule(id: string, input: InstagramAutoreplyTestInput): Promise<InstagramAutoreplyTestResult> {
    return this.client.request<InstagramAutoreplyTestResult>(
      "POST",
      `${BASE}/rules/${encodeURIComponent(id)}/test`,
      { body: input },
    )
  }

  /** `GET /v1/instagram/autoreply/sends` → the latest replies sent, failed or skipped, newest first. */
  async listSends(query: InstagramAutoreplySendsQuery = {}): Promise<InstagramAutoreplySend[]> {
    const res = await this.client.request<{ sends: InstagramAutoreplySend[] }>(
      "GET",
      `${BASE}/sends${queryString({ ...query })}`,
    )
    return [...res.sends]
  }

  /** `GET /v1/instagram/autoreply/stats` → this month's counts, for one account when `connectionId` is given. */
  stats(options: { connectionId?: string } = {}): Promise<InstagramAutoreplyStats> {
    return this.client.request<InstagramAutoreplyStats>(
      "GET",
      `${BASE}/stats${queryString({ connectionId: options.connectionId })}`,
    )
  }
}
