/** Operator events for Admin → Video route. Never delivered through user notifications. */
import { z } from "zod"
import { getRuntimeEnv } from "../../lib/runtime-env.js"
import { readSettingsRowValue, updateSettingsRow } from "../../lib/video-route-policy-store.js"

/** The kinds an operator alert is filed under (a plugin's too: `tk.operatorAlerts`, lib/private-plugins/types.ts `PluginOperatorAlertKind`). */
export const VIDEO_ROUTE_ALERT_KINDS = ["price-increase", "settlement", "balance", "reconciliation", "anomaly", "route-unavailable"] as const

export interface VideoRouteAlert {
  key: string
  kind: (typeof VIDEO_ROUTE_ALERT_KINDS)[number]
  message: string
  jobId?: string
  model?: string
  factorKey?: string
  createdAt: string
  updatedAt: string
}

/** The longest message kept, in characters (code points: a longer one is cut, never through a character). */
export const ALERT_MESSAGE_MAX = 2000
/** The most host alerts kept, newest first. */
export const HOST_ALERTS_KEPT = 200
/**
 * Every key a plugin's alert is kept under starts with this, and no host
 * alert's does: in the list the admin sees, a plugin's alert is never taken
 * for, or shown in place of, one of the host's.
 */
export const PLUGIN_ALERT_KEY_PREFIX = "plugin:"
/** The most plugin alerts kept, newest first (their own row: they never take a host alert's place). */
export const PLUGIN_ALERTS_KEPT = 50
/** The longest key a plugin's alert may have (its stable id, not a message). */
export const PLUGIN_ALERT_KEY_MAX = 200

/** The host's own alerts of this environment. Never written by a plugin. */
const hostRowKey = () => `video_route_alerts:${getRuntimeEnv()}`
/**
 * The plugins' alerts of this environment, in a row of their own: a plugin's
 * write never contends with a host alert's compare-and-set, and its cap never
 * pushes a host alert out.
 */
const pluginRowKey = () => `video_route_alerts:plugin:${getRuntimeEnv()}`

function alertsOf(raw: unknown): VideoRouteAlert[] {
  return Array.isArray(raw) ? raw.filter((v): v is VideoRouteAlert =>
    v !== null && typeof v === "object" && typeof v.key === "string" && typeof v.message === "string",
  ) : []
}

const isPluginKey = (key: string): boolean => key.startsWith(PLUGIN_ALERT_KEY_PREFIX)

/** A message as it is kept: at most {@link ALERT_MESSAGE_MAX} code points, never half a character. */
function keptMessage(message: string): string {
  return message.length <= ALERT_MESSAGE_MAX ? message : Array.from(message).slice(0, ALERT_MESSAGE_MAX).join("")
}

/**
 * The list with `alert` written first: one entry per key (a second alert with
 * the same key replaces the first's message and time, keeping when it was
 * first raised), at most `kept` entries. Pure; a new list.
 */
function withAlert(all: readonly VideoRouteAlert[], alert: Omit<VideoRouteAlert, "createdAt" | "updatedAt">, now: string, kept: number): VideoRouteAlert[] {
  const previous = all.find((a) => a.key === alert.key)
  return [
    { ...alert, message: keptMessage(alert.message), createdAt: previous?.createdAt ?? now, updatedAt: now },
    ...all.filter((a) => a.key !== alert.key),
  ].slice(0, kept)
}

/** Persist before acknowledging an alert; callers can retry a failed write by its stable key. */
export async function recordVideoRouteAlert(alert: Omit<VideoRouteAlert, "createdAt" | "updatedAt">): Promise<void> {
  if (isPluginKey(alert.key)) throw new Error(`a host alert's key may not start with "${PLUGIN_ALERT_KEY_PREFIX}" (kept for plugin alerts)`)
  const now = new Date().toISOString()
  await updateSettingsRow(hostRowKey(), (raw) => withAlert(alertsOf(raw), alert, now, HOST_ALERTS_KEPT))
}

/** A control character other than a newline or a tab (the database refuses \u0000 in a JSON value). */
const CONTROL_BUT_NEWLINE_OR_TAB = /(?![\n\t])\p{Cc}/u
/** Half of a character: a surrogate with no partner (the database refuses it in a JSON value). */
const BROKEN_CHARACTER = /\p{Cs}/u

// Not strict: a field a newer contract adds is dropped here, never a refusal (the contract is additive).
const pluginAlertSchema = z.object({
  key: z.string().trim().min(1).max(PLUGIN_ALERT_KEY_MAX)
    .refine((s) => !/\p{Cc}/u.test(s), "a key may not hold a control character")
    .refine((s) => !BROKEN_CHARACTER.test(s), "a key may not hold a broken character"),
  kind: z.enum(VIDEO_ROUTE_ALERT_KINDS),
  message: z.string().trim().min(1)
    .refine((s) => !CONTROL_BUT_NEWLINE_OR_TAB.test(s), "a message may not hold a control character other than a newline or a tab")
    .refine((s) => !BROKEN_CHARACTER.test(s), "a message may not hold a broken character"),
})

/**
 * A plugin's alert (`tk.operatorAlerts.record`, lib/private-plugins/types.ts):
 * kept in the plugins' own row of this environment ({@link PLUGIN_ALERTS_KEPT}
 * at most) and shown with the host's ({@link readVideoRouteAlerts}),
 * deduplicated by its key as the host's are, under
 * {@link PLUGIN_ALERT_KEY_PREFIX} + its key, its message cut at the same
 * length. An alert identical to the one kept under its key (same kind and
 * message) writes nothing. Throws on a malformed alert (no key or one over
 * {@link PLUGIN_ALERT_KEY_MAX} characters, an unknown kind, an empty message,
 * a control character or a broken one) and writes nothing.
 */
export async function recordPluginOperatorAlert(input: unknown): Promise<void> {
  const parsed = pluginAlertSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error(`tk.operatorAlerts.record: ${parsed.error.issues.map((i) => `${i.path.join(".") || "alert"}: ${i.message}`).join("; ")}`)
  }
  const alert = { key: `${PLUGIN_ALERT_KEY_PREFIX}${parsed.data.key}`, kind: parsed.data.kind, message: keptMessage(parsed.data.message) }
  const now = new Date().toISOString()
  await updateSettingsRow(pluginRowKey(), (raw) => {
    const all = alertsOf(raw)
    const same = all.find((a) => a.key === alert.key)
    // The same alert again: nothing to write (no row write, no cache invalidation).
    if (same && same.kind === alert.kind && same.message === alert.message) return undefined
    return withAlert(all, alert, now, PLUGIN_ALERTS_KEPT)
  })
}

/**
 * This environment's alerts, the host's and the plugins' together, newest
 * first. app_settings is admin-only under RLS; the HTTP consumer also requires
 * requireAdmin.
 */
export async function readVideoRouteAlerts(): Promise<VideoRouteAlert[]> {
  const [host, plugin] = await Promise.all([readSettingsRowValue(hostRowKey()), readSettingsRowValue(pluginRowKey())])
  // Stable: at the same moment a host alert stays ahead of a plugin's.
  return [...alertsOf(host), ...alertsOf(plugin)].sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))
}
