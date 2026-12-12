// @reads-none posts to the configured Slack webhook and keeps its claims in Redis; reads no repo file
import { createHash } from "node:crypto"
import { z } from "zod"
import type { PluginFoundersSlackMessage, PluginFoundersSlackResult } from "../../lib/private-plugins/types.js"
import { HIDE_PROVIDER_DETAILS, providerDetailsHidden } from "../../lib/provider-details.js"
import { isStandbySender } from "./founder-notify.js"
import { getNotifyConfig } from "./notify-config.js"
import { isSlackWebhookValid, sendSlack, type SlackMessage, type SlackResult } from "./slack-client.js"

/**
 * `tk.foundersSlack.post` (lib/private-plugins/types.ts): a plugin posts a
 * message to the founders' Slack channel through the host's own webhook
 * (`notify_slack_webhook_url`, read by `getNotifyConfig`). The webhook never
 * leaves the host.
 *
 * Deduplicated by the message's key for its window, and held to one shared
 * allowance for every plugin together ({@link PLUGIN_SLACK_RATE_LIMIT} per
 * {@link PLUGIN_SLACK_RATE_WINDOW_MINUTES}), both in Redis so every process of
 * the environment counts the same. A Redis that cannot answer lets the message
 * through: a rare double beats a lost alert. Never throws but on a malformed
 * message; no webhook, a standby sender, a repeat, the allowance and a Slack
 * failure each resolve with `{ sent: false, reason }`.
 *
 * Where the deployment hides its provider details (lib/provider-details.ts),
 * no plugin message is posted: its words are the plugin's own and may name a
 * provider, a cost or a route, which the host cannot tell apart. The message
 * is held and answered as on an install with no webhook (`not_configured`),
 * and the log says so in one line (`holdPost`). Off, every post is as before.
 */

export const PLUGIN_SLACK_TEXT_MAX = 3_000
export const PLUGIN_SLACK_DEDUPE_DEFAULT_MINUTES = 60
export const PLUGIN_SLACK_DEDUPE_MAX_MINUTES = 7 * 24 * 60
export const PLUGIN_SLACK_RATE_LIMIT = 20
export const PLUGIN_SLACK_RATE_WINDOW_MINUTES = 10

// Control characters: none in a key; only a newline or a tab in a text.
// eslint-disable-next-line no-control-regex
const KEY_CONTROL = /[\u0000-\u001f\u007f]/
// eslint-disable-next-line no-control-regex
const TEXT_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/

const messageSchema = z.object({
  key: z.string().trim().min(1).max(200).refine((k) => !KEY_CONTROL.test(k), "no control character"),
  text: z.string().refine((t) => t.trim().length > 0, "not empty").refine((t) => !TEXT_CONTROL.test(t), "no control character but a newline or a tab"),
  dedupeMinutes: z.number().int().min(1).max(PLUGIN_SLACK_DEDUPE_MAX_MINUTES).optional(),
})

/** What a post needs from Redis: a claim that expires, its release, and a counter for the window. */
export interface PluginSlackStore {
  claimOnce(key: string, ttlSeconds: number): Promise<boolean>
  release(key: string): Promise<void>
  /** The window's count after this one, or null when it cannot be told. */
  countInWindow(windowKey: string, ttlSeconds: number): Promise<number | null>
}

export interface PluginSlackDeps {
  readonly webhookUrl: () => Promise<string>
  readonly isStandby: () => boolean
  readonly send: (url: string, message: SlackMessage) => Promise<SlackResult>
  readonly store: PluginSlackStore
  readonly now: () => number
}

const redisStore: PluginSlackStore = {
  async claimOnce(key, ttlSeconds) {
    try {
      const { redis } = await import("../../lib/queue-connection.js")
      return (await redis.set(key, "1", "EX", ttlSeconds, "NX")) === "OK"
    } catch {
      return true
    }
  },
  async release(key) {
    try {
      const { redis } = await import("../../lib/queue-connection.js")
      await redis.del(key)
    } catch {
      // A key that cannot be released expires with its window.
    }
  },
  async countInWindow(windowKey, ttlSeconds) {
    try {
      const { redis } = await import("../../lib/queue-connection.js")
      const count = await redis.incr(windowKey)
      if (count === 1) await redis.expire(windowKey, ttlSeconds)
      return count
    } catch {
      return null
    }
  },
}

const defaultDeps: PluginSlackDeps = {
  webhookUrl: async () => (await getNotifyConfig()).slackWebhookUrl,
  isStandby: isStandbySender,
  send: sendSlack,
  store: redisStore,
  now: () => Date.now(),
}

function digest(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 40)
}

/** Cut by characters (never through a surrogate pair), with an ellipsis when cut. */
function cut(text: string): string {
  const chars = Array.from(text)
  return chars.length <= PLUGIN_SLACK_TEXT_MAX ? text : `${chars.slice(0, PLUGIN_SLACK_TEXT_MAX - 1).join("")}…`
}

/**
 * A message held where the deployment hides its provider details: not posted,
 * and answered as on an install with no webhook. The log says one line naming
 * the plugin, never the text or the key, once per key for the key's window: a
 * claim of its own, apart from a posted key's, so a plugin that repeats a
 * message (and leaves the repeats to the dedupe) does not fill the log, and a
 * message held while the setting is on can be posted once it is off.
 */
async function holdPost(store: PluginSlackStore, keyDigest: string, windowSeconds: number, pluginName: string): Promise<PluginFoundersSlackResult> {
  if (await store.claimOnce(`notify:plugin-slack:held:${keyDigest}`, windowSeconds)) {
    console.warn(`[plugin-slack] a message from plugin "${pluginName}" was held, not posted: this deployment hides its provider details (${HIDE_PROVIDER_DETAILS})`)
  }
  return { sent: false, reason: "not_configured" }
}

/**
 * Posts a plugin's message. `pluginName` is the plugin the host handed this
 * toolkit to (bound by the loader, `toolkitForPlugin`), never one the message
 * names: a key is deduplicated within its own plugin, so two plugins using the
 * same key never hold back each other's message.
 */
export async function postPluginFoundersSlack(
  message: PluginFoundersSlackMessage,
  pluginName: string,
  deps: PluginSlackDeps = defaultDeps,
): Promise<PluginFoundersSlackResult> {
  const parsed = messageSchema.safeParse(message)
  if (!parsed.success) {
    throw new Error(`tk.foundersSlack.post: ${parsed.error.issues.map((i) => `${i.path.join(".") || "message"}: ${i.message}`).join("; ")}`)
  }
  const { key, text, dedupeMinutes } = parsed.data

  let url: string
  try {
    url = (await deps.webhookUrl()).trim()
  } catch {
    url = ""
  }
  if (!url || !isSlackWebhookValid(url)) return { sent: false, reason: "not_configured" }
  if (deps.isStandby()) return { sent: false, reason: "standby" }

  // The plugin's name and the key, each length-prefixed so no two pairs collide.
  const keyDigest = digest(`${pluginName.length}:${pluginName}:${key}`)
  const windowSeconds = (dedupeMinutes ?? PLUGIN_SLACK_DEDUPE_DEFAULT_MINUTES) * 60
  // Where provider details are hidden, held: a plugin's words may name what the deployment hides.
  if (providerDetailsHidden()) return await holdPost(deps.store, keyDigest, windowSeconds, pluginName)

  const dedupeKey = `notify:plugin-slack:key:${keyDigest}`
  if (!(await deps.store.claimOnce(dedupeKey, windowSeconds))) {
    return { sent: false, reason: "duplicate" }
  }

  const windowMs = PLUGIN_SLACK_RATE_WINDOW_MINUTES * 60_000
  const window = Math.floor(deps.now() / windowMs)
  const count = await deps.store.countInWindow(`notify:plugin-slack:rate:${window}`, PLUGIN_SLACK_RATE_WINDOW_MINUTES * 60 * 2)
  if (count !== null && count > PLUGIN_SLACK_RATE_LIMIT) {
    // Not posted: the key is released, so the same message may go in a later window.
    await deps.store.release(dedupeKey)
    return { sent: false, reason: "rate_limited" }
  }

  const result = await deps.send(url, { text: cut(text), noUnfurl: true })
  if (!result.ok) {
    await deps.store.release(dedupeKey)
    console.warn(`[plugin-slack] a plugin's message was not posted: ${result.error ?? `status ${result.status ?? "unknown"}`}`)
    return { sent: false, reason: "failed" }
  }
  return { sent: true }
}
