import { z } from "zod"
import { autoreplyFacebookReady } from "../../lib/autoreply-facebook-column.js"

/**
 * An auto-reply rule: when a comment (or a direct message) matches, what is
 * sent back. One shape for the routes, the MCP tools and the engine; the
 * database row is mapped once, here.
 */

export const TRIGGERS = ["comment", "dm"] as const
export const MATCH_MODES = ["contains", "exact"] as const
/** Where a rule answers: the Instagram account, or the Facebook Page linked to it. */
export const CHANNELS = ["instagram", "facebook"] as const
export type Channel = (typeof CHANNELS)[number]

/** Instagram's button template text limit: a longer message is sent as text with the link after it. */
export const BUTTON_TEXT_MAX = 640

const keyword = z.string().trim().min(1).max(50)
const buttonSchema = z.object({
  title: z.string().trim().min(1).max(20),
  url: z.string().trim().url().max(2000).refine((u) => u.startsWith("https://"), "The link must start with https://"),
})

const ruleFields = {
  name: z.string().trim().min(1).max(80),
  channel: z.enum(CHANNELS).optional(),
  trigger: z.enum(TRIGGERS),
  keywords: z.array(keyword).max(20).optional(),
  matchMode: z.enum(MATCH_MODES).optional(),
  mediaIds: z.array(z.string().trim().regex(/^[0-9A-Za-z_]{1,64}$/)).max(50).optional(),
  publicReply: z.string().trim().min(1).max(2200).nullable().optional(),
  dmText: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((t) => Buffer.byteLength(t, "utf8") <= 1000, "The message is too long for Instagram: 1000 bytes at most (a letter outside English takes 2 or more)."),
  dmButton: buttonSchema.nullable().optional(),
  active: z.boolean().optional(),
}

export const ruleInputSchema = z.object({ connectionId: z.string().uuid(), ...ruleFields })
export const rulePatchSchema = z
  .object(ruleFields)
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, "Nothing to change")

export type RuleInput = z.infer<typeof ruleInputSchema>
export type RulePatch = z.infer<typeof rulePatchSchema>

export interface Rule {
  readonly id: string
  readonly connectionId: string
  readonly name: string
  readonly channel: Channel
  readonly trigger: (typeof TRIGGERS)[number]
  readonly keywords: readonly string[]
  readonly matchMode: (typeof MATCH_MODES)[number]
  readonly mediaIds: readonly string[]
  readonly publicReply: string | null
  readonly dmText: string
  readonly dmButton: { readonly title: string; readonly url: string } | null
  readonly active: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

export interface RuleRow {
  id: string
  user_id: string
  connection_id: string
  name: string
  channel?: string | null
  trigger: string
  keywords: string[] | null
  match_mode: string
  media_ids: string[] | null
  public_reply: string | null
  dm_text: string
  dm_button_title: string | null
  dm_button_url: string | null
  active: boolean
  created_at: string
  updated_at: string
}

const BASE_RULE_COLUMNS =
  "id, user_id, connection_id, name, trigger, keywords, match_mode, media_ids, public_reply, dm_text, dm_button_title, dm_button_url, active, created_at, updated_at"

/** The columns a rule is read from: `channel` only once migration 999131 is in the database. */
export function ruleColumns(): string {
  return autoreplyFacebookReady() ? `${BASE_RULE_COLUMNS}, channel` : BASE_RULE_COLUMNS
}

export function ruleFromRow(row: RuleRow): Rule {
  return {
    id: row.id,
    connectionId: row.connection_id,
    name: row.name,
    channel: row.channel === "facebook" ? "facebook" : "instagram",
    trigger: row.trigger === "dm" ? "dm" : "comment",
    keywords: row.keywords ?? [],
    matchMode: row.match_mode === "exact" ? "exact" : "contains",
    mediaIds: row.media_ids ?? [],
    publicReply: row.public_reply,
    dmText: row.dm_text,
    dmButton: row.dm_button_title && row.dm_button_url ? { title: row.dm_button_title, url: row.dm_button_url } : null,
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** The row columns a create or a change writes. A comment-only field is cleared on a DM rule. */
export function rowFields(input: Partial<Omit<RuleInput, "connectionId">>, trigger: string | undefined): Record<string, unknown> {
  const isDm = trigger === "dm"
  const out: Record<string, unknown> = {}
  if (input.name !== undefined) out.name = input.name
  if (input.channel !== undefined && autoreplyFacebookReady()) out.channel = input.channel
  if (input.trigger !== undefined) out.trigger = input.trigger
  if (input.keywords !== undefined) out.keywords = [...new Set(input.keywords.map((k) => k.toLowerCase()))]
  if (input.matchMode !== undefined) out.match_mode = input.matchMode
  if (input.mediaIds !== undefined || isDm) out.media_ids = isDm ? [] : [...new Set(input.mediaIds ?? [])]
  if (input.publicReply !== undefined || isDm) out.public_reply = isDm ? null : (input.publicReply ?? null)
  if (input.dmText !== undefined) out.dm_text = input.dmText
  if (input.dmButton !== undefined) {
    out.dm_button_title = input.dmButton?.title ?? null
    out.dm_button_url = input.dmButton?.url ?? null
  }
  if (input.active !== undefined) out.active = input.active
  return out
}
