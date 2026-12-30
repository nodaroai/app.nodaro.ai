import { describe, expect, it } from "vitest"
import { COLUMN_OVERRIDES, mayRemain, planFor } from "../columns.js"

const row = (column: string, link: string, onDelete: "cascade" | "set_null" | "no_action" | "restrict" | "set_default" | null) => {
  const [table_schema, table_name, column_name] = column.split(".") as [string, string, string]
  return { table_schema, table_name, column_name, link, on_delete: onDelete }
}

describe("planFor", () => {
  it("follows the foreign key when there is no override", () => {
    expect(planFor(row("public.jobs.user_id", "profiles", "cascade")).kind).toBe("cascade")
    expect(planFor(row("public.transactions.user_id", "profiles", "set_null")).kind).toBe("unlinked")
  })

  it("is fail-closed for what it does not know: a refusing key blocks, a name-only column must be gone", () => {
    for (const od of ["no_action", "restrict", "set_default"] as const) {
      expect(planFor(row("public.tomorrow.user_id", "profiles", od)).kind).toBe("blocker")
    }
    const nameOnly = planFor(row("public.tomorrow.owner_id", "name", null))
    expect(nameOnly.kind).toBe("expected_gone")
    expect(mayRemain(nameOnly)).toBe(false)
  })

  it("only retained columns may still name an erased account", () => {
    for (const plan of Object.values(COLUMN_OVERRIDES)) {
      expect(mayRemain(plan)).toBe(plan.kind === "retained")
    }
  })

  it("every override says why", () => {
    for (const [key, plan] of Object.entries(COLUMN_OVERRIDES)) {
      expect(key).toMatch(/^[a-z_]+\.[a-z0-9_]+\.[a-z0-9_]+$/)
      expect("reason" in plan && plan.reason.length > 10).toBe(true)
    }
  })

  it("scrubs only the fields the database lets a scrub change (migrations 577, 579)", () => {
    for (const key of ["public.content_rights_confirmations.user_id", "public.content_rights_authorizations.user_id"]) {
      const plan = COLUMN_OVERRIDES[key]
      expect(plan?.kind).toBe("scrub_first")
      if (plan?.kind === "scrub_first") expect([...plan.fields].sort()).toEqual(["email", "ip", "user_agent", "user_id"])
    }
  })
})
