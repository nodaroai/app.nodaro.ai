import { describe, expect, it } from "vitest"
import { eraseAccount, previewErasure } from "../erase.js"
import { ADMIN, EMAIL, USER, fakeDeps, world } from "./fake-deps.js"

describe("previewErasure", () => {
  it("lists what names the account and writes nothing", async () => {
    const w = world()
    const p = await previewErasure(fakeDeps(w), ADMIN, USER)
    expect(p.state).toBe("ready")
    expect(p.confirmWith).toBe("email")
    expect(p.database.map((l) => l.column)).toContain("public.jobs.user_id")
    expect(p.database.find((l) => l.column === "public.app_earnings.runner_id")?.plan.kind).toBe("delete_first")
    expect(p.storage).toEqual({ folders: 1, files: 2, editorFiles: 1, keptShared: 1 })
    expect(p.thirdParties).toMatchObject({ stripeCustomerId: "cus_1", everPaid: false, trainedModels: 1, providerVoices: 1 })
    expect(p.manualSteps.length).toBeGreaterThan(0)
    // Listing the storage is a read; nothing else ran.
    expect(w.log).toEqual(["planStorage"])
    expect(w.audits).toEqual([])
  })

  it("shows a refusal for a row the erase does not know", async () => {
    const w = world()
    w.columns.push({ table: "new_table", column: "owner_ref", link: "profiles", onDelete: "no_action", rows: 2 })
    const p = await previewErasure(fakeDeps(w), ADMIN, USER)
    expect(p.state).toBe("refused")
    expect(p.refusals).toEqual([expect.objectContaining({ code: "blocked_by_rows", columns: ["public.new_table.owner_ref"] })])
  })

  it("says already erased for a gone account with nothing left", async () => {
    const w = world({ target: { authUser: null, profile: null }, deleted: true })
    w.columns = w.columns.filter((c) => c.table !== "copilot_turns" && c.table !== "app_earnings")
    const p = await previewErasure(fakeDeps(w), ADMIN, USER)
    expect(p.state).toBe("already_erased")
  })
})

describe("eraseAccount", () => {
  it("runs every step in order, deletes the account, checks and audits without the email", async () => {
    const w = world()
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, "  person@example.TEST ")
    expect(r.status).toBe("erased")
    expect(r.problems).toEqual([])
    expect(w.log).toEqual([
      "blockSignIn",
      "planStorage",
      "deleteStorage",
      "loops:email",
      "stripe:cus_1",
      "lora:char-1",
      "voice:voice-1",
      "prepare:delete_first:admin_messages.user_id",
      "prepare:delete_first:app_earnings.runner_id",
      "deleteAuthUser",
      "revoke:youtube",
      "forgetVisitors",
      `segment:${EMAIL}`,
      "sweep:copilot_turns.user_id",
    ])
    expect(r.kept.join("\n")).toMatch(/credit_transactions/)
    expect(r.kept.join("\n")).toMatch(/retained_image_gc/)
    expect(w.audits).toHaveLength(1)
    expect(JSON.stringify(w.audits[0]).toLowerCase()).not.toContain(EMAIL.toLowerCase())
  })

  it("refuses a typed email that is not the account's, before any write", async () => {
    const w = world()
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, "someone-else@example.test")
    expect(r.status).toBe("refused")
    expect(r.refusals.map((x) => x.code)).toEqual(["confirmation_mismatch"])
    expect(w.log).toEqual([])
  })

  it("asks for the account id when it has no email", async () => {
    const w = world({ target: { authUser: { id: USER, email: null }, profile: { email: null, role: "user" } } })
    expect((await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)).status).toBe("refused")
    expect((await eraseAccount(fakeDeps(w), ADMIN, USER, USER)).status).toBe("erased")
  })

  it.each([
    ["an admin", { roleRefusal: "target_is_admin" as const }, "target_is_admin"],
    ["the payer", { roleRefusal: "payer_account_protected" as const }, "payer_account_protected"],
    ["oneself", { roleRefusal: "cannot_erase_self" as const }, "cannot_erase_self"],
    ["a legal hold", { held: true }, "legal_hold"],
    ["a live subscription", { liveSubscription: true }, "live_subscription"],
  ])("refuses %s and writes nothing", async (_name, over, code) => {
    const w = world(over)
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.status).toBe("refused")
    expect(r.refusals.map((x) => x.code)).toContain(code)
    expect(w.log).toEqual([])
  })

  it("refuses when a count could not be read: an error is never a zero", async () => {
    const w = world()
    w.columns.push({ table: "visits", column: "user_id", onDelete: "cascade", rows: 0, error: "permission denied" })
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.status).toBe("refused")
    expect(r.refusals[0]).toMatchObject({ code: "inventory_unreadable", columns: ["public.visits.user_id"] })
    expect(w.log).toEqual([])
  })

  it("refuses an organization owner", async () => {
    const w = world()
    w.columns.push({ table: "organizations", column: "owner_user_id", onDelete: "restrict", rows: 1 })
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.refusals.map((x) => x.code)).toEqual(["blocked_by_rows"])
    expect(w.log).toEqual([])
  })

  it("keeps the Stripe customer of an account that paid, and says why", async () => {
    const w = world()
    w.outside = { ...w.outside, everPaid: true }
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.status).toBe("erased")
    expect(w.log.some((l) => l.startsWith("stripe:"))).toBe(false)
    expect(r.kept.join("\n")).toMatch(/tax law/)
  })

  it("stops before the account's deletion when a step before it fails, and a second run carries on", async () => {
    const w = world()
    w.fail.add("loops:email")
    const first = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(first.status).toBe("stopped")
    expect(w.log).not.toContain("deleteAuthUser")
    expect(first.problems[0]).toMatch(/Loops/)
    expect(w.audits).toHaveLength(1)

    w.fail.clear()
    w.log = []
    const second = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(second.status).toBe("erased")
    expect(w.log).toContain("deleteAuthUser")
  })

  it("does not delete the account when the Auth deletion fails", async () => {
    const w = world()
    w.fail.add("deleteAuthUser")
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.status).toBe("stopped")
    expect(w.deleted).toBe(false)
  })

  it("reports rows the check still finds, and an unreadable count, as problems", async () => {
    const w = world()
    w.columns.push({ table: "mystery", column: "user_id", link: "name", onDelete: null, rows: 2 })
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.status).toBe("erased_with_problems")
    expect(r.problems.join("\n")).toMatch(/public\.mystery\.user_id: 2 row\(s\) still name the account/)
  })

  it("reports files left in the account's folders", async () => {
    const w = world({ remainingFiles: 3 })
    const r = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(r.status).toBe("erased_with_problems")
    expect(r.problems.join("\n")).toMatch(/3 file\(s\)/)
  })

  it("is idempotent: a second run on the gone account answers already erased and writes nothing", async () => {
    const w = world()
    expect((await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)).status).toBe("erased")
    w.log = []
    const again = await eraseAccount(fakeDeps(w), ADMIN, USER, EMAIL)
    expect(again.status).toBe("already_erased")
    expect(w.log).toEqual([])
    expect(w.audits).toHaveLength(1)
  })

  it("finishes what an earlier run left on a gone account", async () => {
    const w = world({ target: { authUser: null, profile: null }, deleted: true, remainingFiles: 2 })
    w.columns = [{ table: "copilot_turns", column: "user_id", link: "name", onDelete: null, rows: 1, rowsAfterDelete: 1 }]
    const fake = fakeDeps(w)
    const remaining = { n: 2 }
    const r = await eraseAccount({ ...fake, remainingFiles: async () => remaining.n, deleteStorage: async (p) => ((remaining.n = 0), fake.deleteStorage(p)) }, ADMIN, USER, "anything")
    expect(r.status).toBe("erased")
    expect(w.log).toEqual(["planStorage", "deleteStorage", "loops:userId", "sweep:copilot_turns.user_id"])
  })
})
