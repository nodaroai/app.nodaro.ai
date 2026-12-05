/**
 * `tk.operatorAlerts.record` — a plugin files an internal alert an admin sees
 * (Admin → Video route, "Routing alerts") beside the host's own, deduplicated
 * by its key the same way. The plugins' alerts are kept in a row of their own
 * (capped there), so a plugin never writes, delays or pushes out a host alert;
 * the same alert again writes nothing; a malformed alert throws and keeps
 * nothing; a message is cut by characters, never through one.
 */
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest"

const h = vi.hoisted(() => ({ rows: new Map<string, unknown>(), writes: [] as string[], env: "production" }))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/runtime-env.js", async (orig) => ({ ...(await orig<typeof import("@/lib/runtime-env.js")>()), getRuntimeEnv: () => h.env }))
vi.mock("@/lib/video-route-policy-store.js", async (orig) => ({
  ...(await orig<typeof import("@/lib/video-route-policy-store.js")>()),
  readSettingsRowValue: async (key: string) => h.rows.get(key) ?? null,
  updateSettingsRow: async (key: string, change: (raw: unknown, at: string | null) => unknown) => {
    const next = change(h.rows.get(key) ?? null, null)
    if (next !== undefined) {
      h.rows.set(key, next)
      h.writes.push(key)
    }
    return next
  },
}))

import { buildToolkit } from "../toolkit.js"
import type { PluginOperatorAlert, PluginOperatorAlertKind } from "../types.js"
import {
  ALERT_MESSAGE_MAX,
  HOST_ALERTS_KEPT,
  PLUGIN_ALERTS_KEPT,
  VIDEO_ROUTE_ALERT_KINDS,
  readVideoRouteAlerts,
  recordVideoRouteAlert,
  type VideoRouteAlert,
} from "@/ee/billing/video-route-alerts.js"

const HOST_ROW = "video_route_alerts:production"
const PLUGIN_ROW = "video_route_alerts:plugin:production"
const record = (alert: PluginOperatorAlert) => buildToolkit().operatorAlerts!.record(alert)
/** Each write a millisecond after the last, so "newest first" is decided by time. */
let clock = Date.parse("2026-12-05T10:00:00.000Z")
const tick = () => vi.setSystemTime(new Date((clock += 1)))

beforeEach(() => {
  h.rows = new Map()
  h.writes = []
  h.env = "production"
  vi.useFakeTimers({ toFake: ["Date"] })
  tick()
})
afterEach(() => {
  vi.useRealTimers()
})

async function hostAlerts(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    tick()
    await recordVideoRouteAlert({ key: `late-bill:job-${i}`, kind: "reconciliation", message: `Host alert ${i}.` })
  }
}

async function pluginAlerts(n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    tick()
    await record({ key: `k${i}`, kind: "reconciliation", message: `Plugin alert ${i}.` })
  }
}

describe("tk.operatorAlerts.record", () => {
  it("keeps the alert in the plugins' own row of this environment, shown with the host's, newest first", async () => {
    await recordVideoRouteAlert({ key: "balance:route", kind: "balance", message: "Host alert." })
    tick()
    await record({ key: "route-balance", kind: "balance", message: "A route's balance is low." })
    expect(h.writes).toEqual([HOST_ROW, PLUGIN_ROW])
    const alerts = await readVideoRouteAlerts()
    expect(alerts.map((a) => a.key)).toEqual(["plugin:route-balance", "balance:route"])
    expect(alerts[0]).toMatchObject({ kind: "balance", message: "A route's balance is low." })
    // Another environment keeps its own.
    h.env = "staging"
    expect(await readVideoRouteAlerts()).toEqual([])
  })

  it("a full host list keeps every host alert when a plugin files one", async () => {
    await hostAlerts(HOST_ALERTS_KEPT)
    tick()
    await record({ key: "route-balance", kind: "balance", message: "A route's balance is low." })
    const alerts = await readVideoRouteAlerts()
    expect(alerts).toHaveLength(HOST_ALERTS_KEPT + 1)
    expect(alerts.filter((a) => !a.key.startsWith("plugin:"))).toHaveLength(HOST_ALERTS_KEPT)
    expect(alerts.some((a) => a.key === "late-bill:job-0")).toBe(true)
  })

  it("keeps at most its own share: the plugins' oldest go first, every host alert stays untouched", async () => {
    await hostAlerts(3)
    const host = structuredClone(h.rows.get(HOST_ROW))
    await pluginAlerts(PLUGIN_ALERTS_KEPT + 10)
    expect(h.rows.get(HOST_ROW)).toEqual(host)
    const alerts = await readVideoRouteAlerts()
    expect(alerts.filter((a) => a.key.startsWith("plugin:"))).toHaveLength(PLUGIN_ALERTS_KEPT)
    expect(alerts.some((a) => a.key === "plugin:k9")).toBe(false)
    expect(alerts.some((a) => a.key === "plugin:k10")).toBe(true)
    expect(alerts.filter((a) => a.key.startsWith("late-bill:"))).toHaveLength(3)
  })

  it("deduplicates by key as the host does: the same key replaces the message and time and keeps when it was first raised", async () => {
    vi.setSystemTime(new Date("2026-12-05T10:00:00.000Z"))
    await record({ key: "k", kind: "reconciliation", message: "First." })
    vi.setSystemTime(new Date("2026-12-05T11:00:00.000Z"))
    await record({ key: "  k  ", kind: "anomaly", message: "Second." })
    const alerts = await readVideoRouteAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toMatchObject({ key: "plugin:k", kind: "anomaly", message: "Second.", createdAt: "2026-12-05T10:00:00.000Z", updatedAt: "2026-12-05T11:00:00.000Z" })
  })

  it("the same alert again writes nothing", async () => {
    await record({ key: "k", kind: "balance", message: "Low." })
    tick()
    await record({ key: "k", kind: "balance", message: "Low." })
    expect(h.writes).toEqual([PLUGIN_ROW])
    // A changed message (or kind) is written.
    tick()
    await record({ key: "k", kind: "balance", message: "Lower." })
    expect(h.writes).toEqual([PLUGIN_ROW, PLUGIN_ROW])
  })

  it("is shown apart from the host's: never taken for a host alert of the same key", async () => {
    await recordVideoRouteAlert({ key: "balance:route", kind: "balance", message: "Host alert." })
    tick()
    await record({ key: "balance:route", kind: "balance", message: "Plugin alert." })
    const alerts = await readVideoRouteAlerts()
    expect(alerts.find((a) => a.key === "balance:route")?.message).toBe("Host alert.")
    expect(alerts.find((a) => a.key === "plugin:balance:route")?.message).toBe("Plugin alert.")
    // A host alert under the plugins' prefix is a bug, refused.
    await expect(recordVideoRouteAlert({ key: "plugin:x", kind: "balance", message: "No." })).rejects.toThrow(/plugin:/)
  })

  it("cuts a long message by characters, never through one (host and plugin alike)", async () => {
    const long = "x".repeat(ALERT_MESSAGE_MAX - 1) + "\u{1F600}".repeat(5)
    await record({ key: "long", kind: "settlement", message: long })
    await recordVideoRouteAlert({ key: "long-host", kind: "settlement", message: long })
    for (const alert of await readVideoRouteAlerts()) {
      expect(Array.from(alert.message)).toHaveLength(ALERT_MESSAGE_MAX)
      expect(alert.message.endsWith("x\u{1F600}")).toBe(true)
      expect(/\p{Cs}/u.test(alert.message)).toBe(false)
    }
  })

  it("refuses a control character (a newline and a tab are fine) and a broken character", async () => {
    await expect(record({ key: "k", kind: "balance", message: "Bad\u0000byte." })).rejects.toThrow(/control character/)
    await expect(record({ key: "k", kind: "balance", message: "Bell\u0007." })).rejects.toThrow(/control character/)
    await expect(record({ key: "k", kind: "balance", message: "Half \uD83D of a face." })).rejects.toThrow(/broken character/)
    await expect(record({ key: "k\u0000", kind: "balance", message: "Bad key." })).rejects.toThrow(/control character/)
    expect(h.rows.size).toBe(0)
    await record({ key: "k", kind: "balance", message: "Line one.\n\tLine two." })
    expect((await readVideoRouteAlerts())[0]!.message).toBe("Line one.\n\tLine two.")
  })

  it("throws on a malformed alert and keeps nothing", async () => {
    const bad = [
      { key: "", kind: "balance", message: "No key." },
      { key: "k".repeat(201), kind: "balance", message: "Key too long." },
      { key: "k", kind: "billing", message: "Unknown kind." },
      { key: "k", kind: "balance", message: "   " },
      { kind: "balance", message: "No key at all." },
    ]
    for (const alert of bad) await expect(record(alert as unknown as PluginOperatorAlert)).rejects.toThrow(/tk\.operatorAlerts\.record/)
    expect(h.rows.size).toBe(0)
  })

  it("ignores a field this host does not know (the contract is additive)", async () => {
    await record({ key: "k", kind: "balance", message: "With more.", severity: "high" } as unknown as PluginOperatorAlert)
    const [alert] = await readVideoRouteAlerts()
    expect(alert).toMatchObject({ key: "plugin:k", kind: "balance", message: "With more." })
    expect(alert).not.toHaveProperty("severity")
  })

  it("files under exactly the host's kinds", () => {
    expectTypeOf<PluginOperatorAlertKind>().toEqualTypeOf<VideoRouteAlert["kind"]>()
    expectTypeOf<PluginOperatorAlertKind>().toEqualTypeOf<(typeof VIDEO_ROUTE_ALERT_KINDS)[number]>()
  })
})
