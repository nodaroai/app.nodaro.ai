import { describe, expect, it } from "vitest"
import { eraseOwnAccount } from "../erase.js"
import { USER, fakeDeps, world } from "./fake-deps.js"

/**
 * A person deleting their own account from Settings: they type DELETE; an
 * admin account or one under legal hold is sent to support; a live
 * subscription is cancelled first instead of refusing; a stopped run lets them
 * sign in again; a second run answers already erased.
 */
describe("eraseOwnAccount", () => {
  it("needs DELETE typed exactly, and touches nothing otherwise", async () => {
    for (const typed of ["", "delete", " DELETE", "DELETE ", "Person@Example.test"]) {
      const w = world()
      const r = await eraseOwnAccount(fakeDeps(w), USER, typed)
      expect(r.status).toBe("refused")
      expect(r.refusals.map((x) => x.code)).toEqual(["confirmation_mismatch"])
      expect(w.log).toEqual([])
      expect(w.deleted).toBe(false)
    }
  })

  it("erases the account with DELETE, and audits it as the person's own act without the email", async () => {
    const w = world()
    const r = await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(r.status).toBe("erased")
    expect(w.deleted).toBe(true)
    expect(w.log[0]).toBe("blockSignIn")
    expect(w.log).toContain("deleteAuthUser")
    expect(w.audits).toHaveLength(1)
    expect(w.audits[0]).toMatchObject({ actor: "self", status: "erased" })
    expect(JSON.stringify(w.audits[0]).toLowerCase()).not.toContain("example.test")
  })

  it("refuses an admin account with a contact-support message", async () => {
    const w = world({ selfRoleRefusal: "target_is_admin" })
    const r = await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(r.status).toBe("refused")
    expect(r.refusals[0]).toMatchObject({ code: "target_is_admin" })
    expect(r.refusals[0]!.message).toMatch(/contact support/i)
    expect(w.log).toEqual([])
  })

  it("refuses an account under legal hold with a contact-support message", async () => {
    const w = world({ held: true })
    const r = await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(r.refusals.map((x) => x.code)).toEqual(["legal_hold"])
    expect(r.refusals[0]!.message).toMatch(/contact support/i)
    expect(w.deleted).toBe(false)
  })

  it("cancels a live subscription right after blocking sign-in, before anything is deleted", async () => {
    const w = world({ liveSubscription: true })
    const r = await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(r.status).toBe("erased")
    expect(w.log.slice(0, 2)).toEqual(["blockSignIn", "cancelSubscriptions"])
    expect(w.log.indexOf("cancelSubscriptions")).toBeLessThan(w.log.indexOf("deleteStorage"))
    expect(r.done.join(" ")).toMatch(/Cancelled 1 subscription/)
  })

  it("does not cancel anything when there is no live subscription", async () => {
    const w = world()
    await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(w.log).not.toContain("cancelSubscriptions")
  })

  it("stops when the cancel fails, deletes nothing, and lifts its own sign-in block", async () => {
    const w = world({ liveSubscription: true, fail: new Set(["cancelSubscriptions"]) })
    const r = await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(r.status).toBe("stopped")
    expect(w.deleted).toBe(false)
    expect(w.log).not.toContain("deleteStorage")
    expect(w.log.at(-1)).toBe("unblockSignIn")
    expect(w.audits[0]).toMatchObject({ actor: "self", status: "stopped" })
  })

  it("is idempotent: a second run answers already erased and writes nothing", async () => {
    const w = world()
    w.columns = w.columns.filter((c) => c.table !== "copilot_turns" && c.table !== "app_earnings")
    expect((await eraseOwnAccount(fakeDeps(w), USER, "DELETE")).status).toBe("erased")
    const logged = w.log.length
    const again = await eraseOwnAccount(fakeDeps(w), USER, "DELETE")
    expect(again.status).toBe("already_erased")
    expect(w.log.length).toBe(logged)
  })
})
