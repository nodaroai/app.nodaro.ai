import { z } from "zod"
import { mcpInject, type McpInjectOptions } from "../internal-request.js"
import { passesGate, type ToolGate } from "../tool-schemas.js"
import { errorResult } from "./_verb-helpers.js"
import type { RegisterOpts } from "./verbs-image.js"

/**
 * Instagram auto-replies over MCP: the rules a connected Instagram account
 * (connected with "Instagram (no Facebook needed)") answers comments and
 * direct messages with, a dry run, and what was sent. Every tool goes through
 * the REST routes under /v1/instagram/autoreply, so the plan limits and the
 * rollout switch apply exactly as in the app.
 *
 * A rule answers on Instagram, or (`channel: "facebook"`) on the Facebook Page
 * linked to the account: comments on the Page's posts and Messenger messages.
 *
 * Writing needs `workflows:execute` like the social calendar: a rule sends
 * messages to people by itself once it is on.
 */

const readGate: ToolGate = { required: ["assets:read"] }
const writeGate: ToolGate = { required: ["assets:read", "workflows:execute"] }

interface RuleView {
  readonly id: string
  readonly connectionId: string
  readonly name: string
  readonly channel?: "instagram" | "facebook"
  readonly trigger: "comment" | "dm"
  readonly keywords: readonly string[]
  readonly matchMode: string
  readonly mediaIds: readonly string[]
  readonly publicReply: string | null
  readonly dmText: string
  readonly dmButton: { title: string; url: string } | null
  readonly active: boolean
}

interface AccountView {
  readonly connectionId: string
  readonly username: string
  readonly reconnectNeeded: boolean
  readonly facebookPage?: { readonly pageId: string; readonly name: string; readonly reconnectNeeded: boolean } | null
}

interface SendView {
  readonly channel?: string
  readonly kind: string
  readonly status: string
  readonly reason: string | null
  readonly recipientUsername: string | null
  readonly ruleId: string | null
  readonly createdAt: string
}

interface Stats {
  readonly dmsSent: number
  readonly publicReplies: number
  readonly failed: number
  readonly skipped: number
  readonly allowance: number | null
  readonly remaining: number | null
  readonly paused: boolean
  readonly byRule: ReadonlyArray<{ ruleId: string; name: string; sent: number }>
}

const say = (text: string) => ({ content: [{ type: "text" as const, text }] })

function ruleLine(rule: RuleView): string {
  const onFacebook = rule.channel === "facebook"
  const when = rule.trigger === "comment"
    ? `a comment${rule.mediaIds.length > 0 ? ` on post ${rule.mediaIds.join(", ")}` : " on any post"}${onFacebook ? " of the Facebook Page" : ""}`
    : onFacebook ? "a Messenger message to the Facebook Page" : "a direct message"
  const words = rule.keywords.length > 0 ? `${rule.matchMode === "exact" ? "exactly" : "containing"} ${rule.keywords.map((k) => `"${k}"`).join(" or ")}` : "(any text)"
  return [
    `- ${rule.id} · ${rule.active ? "ON" : "off"} · ${rule.name} · ${onFacebook ? "Facebook" : "Instagram"} · account ${rule.connectionId}`,
    `  when: ${when} ${words}`,
    `  message: ${rule.dmText.replace(/\s+/g, " ").slice(0, 200)}${rule.dmButton ? ` [button "${rule.dmButton.title}" -> ${rule.dmButton.url}]` : ""}`,
    rule.publicReply ? `  public reply: ${rule.publicReply.replace(/\s+/g, " ").slice(0, 200)}` : "",
  ].filter(Boolean).join("\n")
}

type RuleArgs = {
  name?: string
  channel?: "instagram" | "facebook"
  trigger?: "comment" | "dm"
  keywords?: string[]
  match_mode?: "contains" | "exact"
  media_ids?: string[]
  public_reply?: string | null
  dm_text?: string
  button_title?: string
  button_url?: string
  active?: boolean
}

function ruleBody(args: RuleArgs): Record<string, unknown> {
  return {
    ...(args.name !== undefined ? { name: args.name } : {}),
    ...(args.channel !== undefined ? { channel: args.channel } : {}),
    ...(args.trigger !== undefined ? { trigger: args.trigger } : {}),
    ...(args.keywords !== undefined ? { keywords: args.keywords } : {}),
    ...(args.match_mode !== undefined ? { matchMode: args.match_mode } : {}),
    ...(args.media_ids !== undefined ? { mediaIds: args.media_ids } : {}),
    ...(args.public_reply !== undefined ? { publicReply: args.public_reply } : {}),
    ...(args.dm_text !== undefined ? { dmText: args.dm_text } : {}),
    ...(args.button_title !== undefined && args.button_url !== undefined ? { dmButton: { title: args.button_title, url: args.button_url } } : {}),
    ...(args.active !== undefined ? { active: args.active } : {}),
  }
}

export function registerInstagramAutoreplyTools({ server, session, fastify }: RegisterOpts): void {
  if (!passesGate(session, readGate)) return

  const send = async <T>(opts: McpInjectOptions): Promise<{ data: T } | { refused: ReturnType<typeof errorResult> }> => {
    const res = await mcpInject(fastify, session, opts)
    return res.statusCode >= 400 ? { refused: errorResult(res.statusCode, res.body) } : { data: JSON.parse(res.body) as T }
  }

  server.registerTool(
    "list_instagram_autoreply_rules",
    {
      title: "List Instagram Auto-Reply Rules",
      description:
        "List the Instagram accounts that can answer automatically (connected as \"Instagram (no Facebook needed)\"), the Facebook Page linked to each, and the auto-reply rules of each: where a rule answers (Instagram, or the linked Facebook Page), what starts it (a comment or a direct message, with keywords) and the message it sends.",
      inputSchema: {
        account: z.string().uuid().describe("Only this account's rules (connection id).").optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ account }) => {
      const accounts = await send<{ accounts: AccountView[] }>({ method: "GET", url: "/v1/instagram/autoreply/accounts" })
      if ("refused" in accounts) return accounts.refused
      const rules = await send<{ rules: RuleView[] }>({ method: "GET", url: "/v1/instagram/autoreply/rules", ...(account ? { query: { connectionId: account } } : {}) })
      if ("refused" in rules) return rules.refused
      const accountLines = accounts.data.accounts.map((a) => {
        const page = a.facebookPage ? ` · Facebook Page ${a.facebookPage.name}${a.facebookPage.reconnectNeeded ? " (must be connected again)" : ""}` : ""
        return `- ${a.username} · account ${a.connectionId}${a.reconnectNeeded ? " · must be connected again" : ""}${page}`
      })
      if (accountLines.length === 0) {
        return say("No Instagram account is connected for auto-replies. The user connects one on the Integrations page with \"Instagram (no Facebook needed)\".")
      }
      return say(`Accounts:\n${accountLines.join("\n")}\n\nRules:\n${rules.data.rules.map(ruleLine).join("\n") || "No rules yet."}`)
    },
  )

  server.registerTool(
    "instagram_autoreply_activity",
    {
      title: "Instagram Auto-Reply Activity",
      description: "This month's auto-reply numbers (messages sent, public replies, failures, the plan's allowance and what is left) and the latest replies sent, failed or skipped, with the reason.",
      inputSchema: {
        account: z.string().uuid().describe("One account (connection id); default all.").optional(),
        rule: z.string().uuid().describe("Only this rule's replies.").optional(),
        limit: z.number().int().min(1).max(100).describe("Latest replies to list; default 20.").optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ account, rule, limit }) => {
      const stats = await send<Stats>({ method: "GET", url: "/v1/instagram/autoreply/stats", ...(account ? { query: { connectionId: account } } : {}) })
      if ("refused" in stats) return stats.refused
      const sends = await send<{ sends: SendView[] }>({
        method: "GET",
        url: "/v1/instagram/autoreply/sends",
        query: { limit: String(limit ?? 20), ...(account ? { connectionId: account } : {}), ...(rule ? { ruleId: rule } : {}) },
      })
      if ("refused" in sends) return sends.refused
      const s = stats.data
      const head = [
        `This month: ${s.dmsSent} private messages, ${s.publicReplies} public replies, ${s.failed} failed, ${s.skipped} skipped.`,
        s.allowance === null ? "No monthly limit." : `Allowance ${s.allowance}, ${s.remaining ?? 0} left${s.paused ? " — PAUSED until next month" : ""}.`,
        ...s.byRule.map((r) => `- ${r.name} (${r.ruleId}): ${r.sent} sent`),
      ]
      const lines = sends.data.sends.map((x) => `- ${x.createdAt} · ${x.channel === "facebook" ? "Facebook" : "Instagram"} · ${x.kind} · ${x.status}${x.recipientUsername ? ` · @${x.recipientUsername}` : ""}${x.reason ? ` · ${x.reason}` : ""}`)
      return say(`${head.join("\n")}\n\nLatest:\n${lines.join("\n") || "Nothing yet."}`)
    },
  )

  server.registerTool(
    "test_instagram_autoreply_rule",
    {
      title: "Test Instagram Auto-Reply Rule",
      description: "Dry run: would this rule answer this comment or message text, and with what? Sends nothing.",
      inputSchema: {
        rule: z.string().uuid(),
        text: z.string().max(2200).describe("A comment or message as a person would write it."),
        media_id: z.string().max(64).describe("For a comment rule limited to some posts: the post it is on.").optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ rule, text, media_id }) => {
      const res = await send<{ matched: boolean; reason: string | null; would: { publicReply: string | null; dm: { text: string; button: { title: string; url: string } | null } | null } }>({
        method: "POST",
        url: `/v1/instagram/autoreply/rules/${rule}/test`,
        payload: { text, ...(media_id ? { mediaId: media_id } : {}) },
      })
      if ("refused" in res) return res.refused
      const r = res.data
      if (!r.matched) return say(`No match. ${r.reason ?? ""}`.trim())
      return say([
        `Match.${r.reason ? ` ${r.reason}` : ""}`,
        r.would.dm ? `Private message: ${r.would.dm.text}${r.would.dm.button ? ` [button "${r.would.dm.button.title}" -> ${r.would.dm.button.url}]` : ""}` : "",
        r.would.publicReply ? `Public reply: ${r.would.publicReply}` : "",
      ].filter(Boolean).join("\n"))
    },
  )

  if (!passesGate(session, writeGate)) return

  server.registerTool(
    "save_instagram_autoreply_rule",
    {
      title: "Save Instagram Auto-Reply Rule",
      description:
        "Create an auto-reply rule on one of the user's Instagram accounts (account ids from list_instagram_autoreply_rules), or change one (give `rule`). " +
        "An active rule answers real people by itself: a matching comment gets one private message (Instagram allows one per comment, within 7 days) and optionally a public reply; a DM rule answers within 24 hours of the person's message. " +
        "channel facebook answers on the Facebook Page linked to the account instead (comments on the Page's posts, Messenger messages); the Page must be connected first (list_instagram_autoreply_rules shows it). " +
        "Save it with active: false unless the user asked for it to start now. Plans limit rules, accounts and messages per month.",
      inputSchema: {
        rule: z.string().uuid().describe("Change this rule instead of creating one: only the fields given change.").optional(),
        account: z.string().uuid().describe("The account (connection id) a new rule belongs to.").optional(),
        name: z.string().min(1).max(80).describe("A short name the user will recognise. Required for a new rule.").optional(),
        channel: z.enum(["instagram", "facebook"]).describe("Where the rule answers: instagram (default) or facebook, the Facebook Page linked to the account.").optional(),
        trigger: z.enum(["comment", "dm"]).describe("comment = answer comments on posts with a private message; dm = answer direct messages. Required for a new rule.").optional(),
        keywords: z.array(z.string().min(1).max(50)).max(20).describe("Words that start the rule, case-insensitive. Empty = every comment or message.").optional(),
        match_mode: z.enum(["contains", "exact"]).describe("contains (default): the word anywhere; exact: the whole text.").optional(),
        media_ids: z.array(z.string()).max(50).describe("comment rules only: the post ids the rule watches (Instagram posts, or the Facebook Page's posts for a facebook rule). Empty = any post.").optional(),
        public_reply: z.string().max(2200).nullable().describe("comment rules only: also reply publicly under the comment with this text.").optional(),
        dm_text: z.string().min(1).max(1000).describe("The private message sent, exactly as written. Required for a new rule.").optional(),
        button_title: z.string().min(1).max(20).describe("Optional link button text; give button_url with it.").optional(),
        button_url: z.string().url().describe("Optional https link for the button.").optional(),
        active: z.boolean().describe("Default true: the rule answers by itself from now on. Set false to save it switched off.").optional(),
        clear_button: z.boolean().describe("When changing a rule: remove its button.").optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      if ((args.button_title === undefined) !== (args.button_url === undefined)) {
        return { ...say("Give both button_title and button_url, or neither."), isError: true as const }
      }
      const body = { ...ruleBody(args), ...(args.clear_button ? { dmButton: null } : {}) }
      if (args.rule) {
        const res = await send<{ rule: RuleView }>({ method: "PATCH", url: `/v1/instagram/autoreply/rules/${args.rule}`, payload: body })
        if ("refused" in res) return res.refused
        return say(`Saved.\n${ruleLine(res.data.rule)}`)
      }
      if (!args.account || !args.name || !args.trigger || !args.dm_text) {
        return { ...say("A new rule needs account, name, trigger and dm_text."), isError: true as const }
      }
      const res = await send<{ rule: RuleView }>({ method: "POST", url: "/v1/instagram/autoreply/rules", payload: { connectionId: args.account, ...body } })
      if ("refused" in res) return res.refused
      return say(`Created.\n${ruleLine(res.data.rule)}`)
    },
  )

  server.registerTool(
    "delete_instagram_autoreply_rule",
    {
      title: "Delete Instagram Auto-Reply Rule",
      description: "Delete one auto-reply rule. Its past replies stay in the activity list. To pause a rule instead, save it with active: false.",
      inputSchema: { rule: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ rule }) => {
      const res = await send<{ success: boolean }>({ method: "DELETE", url: `/v1/instagram/autoreply/rules/${rule}` })
      if ("refused" in res) return res.refused
      return say("Deleted.")
    },
  )
}
