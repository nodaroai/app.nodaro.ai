/**
 * `tk.foundersSlack.post` — a plugin's message to the founders' Slack channel
 * through the host's own webhook: never posted without a webhook or from a
 * standby sender (and never a throw for either), once per key per window, held
 * to the shared allowance, and its key released when it was not posted.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("../../../lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

import {
  PLUGIN_SLACK_RATE_LIMIT,
  PLUGIN_SLACK_TEXT_MAX,
  postPluginFoundersSlack,
  type PluginSlackDeps,
  type PluginSlackStore,
} from "../plugin-founders-slack.js"
import type { SlackMessage } from "../slack-client.js"

const WEBHOOK = "https://hooks.slack.com/services/T000/B000/abc"

function memoryStore(): PluginSlackStore & { keys: Map<string, number>; counts: Map<string, number> } {
  const keys = new Map<string, number>()
  const counts = new Map<string, number>()
  return {
    keys,
    counts,
    async claimOnce(key, ttl) {
      if (keys.has(key)) return false
      keys.set(key, ttl)
      return true
    },
    async release(key) {
      keys.delete(key)
    },
    async countInWindow(windowKey) {
      const next = (counts.get(windowKey) ?? 0) + 1
      counts.set(windowKey, next)
      return next
    },
  }
}

function deps(over: Partial<PluginSlackDeps> = {}): PluginSlackDeps & { sent: SlackMessage[] } {
  const sent: SlackMessage[] = []
  return {
    sent,
    webhookUrl: async () => WEBHOOK,
    isStandby: () => false,
    send: async (_url, message) => {
      sent.push(message)
      return { ok: true, status: 200 }
    },
    store: memoryStore(),
    now: () => Date.parse("2026-12-08T10:00:00Z"),
    ...over,
  }
}

describe("tk.foundersSlack.post", () => {
  it("posts the text once, previews off, and drops a repeat of the same key", async () => {
    const d = deps()
    await expect(postPluginFoundersSlack({ key: "loss:job-1", text: "A run lost money" }, "plugin-a", d)).resolves.toEqual({ sent: true })
    await expect(postPluginFoundersSlack({ key: "loss:job-1", text: "A run lost money" }, "plugin-a", d)).resolves.toEqual({ sent: false, reason: "duplicate" })
    expect(d.sent).toEqual([{ text: "A run lost money", noUnfurl: true }])
  })

  it("holds a key for its window: 60 minutes by default, or the minutes asked", async () => {
    const d = deps()
    await postPluginFoundersSlack({ key: "a", text: "x" }, "plugin-a", d)
    await postPluginFoundersSlack({ key: "b", text: "x", dedupeMinutes: 1440 }, "plugin-a", d)
    expect([...(d.store as ReturnType<typeof memoryStore>).keys.values()]).toEqual([3600, 86_400])
  })

  it("no webhook (or not a webhook address): not posted, no throw", async () => {
    await expect(postPluginFoundersSlack({ key: "k", text: "t" }, "plugin-a", deps({ webhookUrl: async () => "" }))).resolves.toEqual({ sent: false, reason: "not_configured" })
    await expect(postPluginFoundersSlack({ key: "k", text: "t" }, "plugin-a", deps({ webhookUrl: async () => "https://example.com/hook" }))).resolves.toEqual({ sent: false, reason: "not_configured" })
    await expect(postPluginFoundersSlack({ key: "k", text: "t" }, "plugin-a", deps({ webhookUrl: async () => { throw new Error("db down") } }))).resolves.toEqual({ sent: false, reason: "not_configured" })
  })

  it("a standby sender never posts", async () => {
    const d = deps({ isStandby: () => true })
    await expect(postPluginFoundersSlack({ key: "k", text: "t" }, "plugin-a", d)).resolves.toEqual({ sent: false, reason: "standby" })
    expect(d.sent).toEqual([])
  })

  it("the shared allowance: past it, not posted and the key released for a later window", async () => {
    const d = deps()
    for (let i = 0; i < PLUGIN_SLACK_RATE_LIMIT; i++) {
      await expect(postPluginFoundersSlack({ key: `k${i}`, text: "t" }, "plugin-a", d)).resolves.toEqual({ sent: true })
    }
    await expect(postPluginFoundersSlack({ key: "over", text: "t" }, "plugin-a", d)).resolves.toEqual({ sent: false, reason: "rate_limited" })
    // Only the posted keys are held: the refused one was released.
    expect((d.store as ReturnType<typeof memoryStore>).keys.size).toBe(PLUGIN_SLACK_RATE_LIMIT)
    expect(d.sent).toHaveLength(PLUGIN_SLACK_RATE_LIMIT)
  })

  it("the same key from two plugins: each is posted (a key is held within its own plugin)", async () => {
    const d = deps()
    await expect(postPluginFoundersSlack({ key: "daily", text: "from a" }, "plugin-a", d)).resolves.toEqual({ sent: true })
    await expect(postPluginFoundersSlack({ key: "daily", text: "from b" }, "plugin-b", d)).resolves.toEqual({ sent: true })
    await expect(postPluginFoundersSlack({ key: "daily", text: "again" }, "plugin-b", d)).resolves.toEqual({ sent: false, reason: "duplicate" })
    expect(d.sent.map((m) => m.text)).toEqual(["from a", "from b"])
  })

  it("a Slack failure: not posted, the key released so a retry may post", async () => {
    let ok = false
    const d = deps({ send: async () => (ok ? { ok: true, status: 200 } : { ok: false, status: 500, error: "boom" }) })
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    await expect(postPluginFoundersSlack({ key: "k", text: "t" }, "plugin-a", d)).resolves.toEqual({ sent: false, reason: "failed" })
    warn.mockRestore()
    ok = true
    await expect(postPluginFoundersSlack({ key: "k", text: "t" }, "plugin-a", d)).resolves.toEqual({ sent: true })
  })

  it("a long text is cut by characters", async () => {
    const d = deps()
    await postPluginFoundersSlack({ key: "k", text: "é".repeat(PLUGIN_SLACK_TEXT_MAX + 50) }, "plugin-a", d)
    expect(Array.from(d.sent[0]!.text)).toHaveLength(PLUGIN_SLACK_TEXT_MAX)
  })

  it("a malformed message throws and posts nothing", async () => {
    const d = deps()
    await expect(postPluginFoundersSlack({ key: "  ", text: "t" }, "plugin-a", d)).rejects.toThrow(/tk\.foundersSlack\.post: key/)
    await expect(postPluginFoundersSlack({ key: "k", text: "  " }, "plugin-a", d)).rejects.toThrow(/text/)
    await expect(postPluginFoundersSlack({ key: "k\u0001", text: "t" }, "plugin-a", d)).rejects.toThrow(/key/)
    await expect(postPluginFoundersSlack({ key: "k", text: "a\u0007b" }, "plugin-a", d)).rejects.toThrow(/text/)
    await expect(postPluginFoundersSlack({ key: "k", text: "t", dedupeMinutes: 0 }, "plugin-a", d)).rejects.toThrow(/dedupeMinutes/)
    expect(d.sent).toEqual([])
  })

  it("a newline and a tab are kept", async () => {
    const d = deps()
    await postPluginFoundersSlack({ key: "k", text: "line 1\nline\t2" }, "plugin-a", d)
    expect(d.sent[0]!.text).toBe("line 1\nline\t2")
  })
})
