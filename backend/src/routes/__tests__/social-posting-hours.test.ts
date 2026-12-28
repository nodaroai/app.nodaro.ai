/** An account's usual hours: saved for the owner only, and only as real hours. */
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

let saved: Record<string, unknown> | undefined
const MINE = "c1"

vi.mock("../../lib/supabase.js", () => ({
  supabase: {
    from: () => {
      const filters = new Map<string, unknown>()
      const query: Record<string, unknown> = {}
      return Object.assign(query, {
        update: (row: Record<string, unknown>) => { saved = row; return query },
        eq: (column: string, value: unknown) => { filters.set(column, value); return query },
        select: async () => ({ data: filters.get("id") === MINE && filters.get("user_id") === "u1" ? [{ id: MINE }] : [], error: null }),
      })
    },
  },
}))
vi.mock("../../lib/queue.js", () => ({ redis: {} }))

import { setSocialCalendarReadyForTests } from "../../lib/social-calendar-column.js"
import { socialAuthRoutes } from "../social-auth.js"

let app: FastifyInstance
beforeEach(async () => {
  saved = undefined
  setSocialCalendarReadyForTests(true)
  app = Fastify({ logger: false })
  app.addHook("onRequest", async (req) => { (req as { userId?: string }).userId = "u1" })
  await app.register(socialAuthRoutes)
})
afterEach(() => app.close())

const put = (id: string, postingHours: unknown) =>
  app.inject({ method: "PUT", url: `/v1/social/connections/${id}/posting-hours`, payload: { postingHours } })

describe("an account's usual hours", () => {
  it("are saved, and an empty list clears them", async () => {
    const hours = [{ days: [0, 1, 2], time: "19:00" }]
    expect((await put(MINE, hours)).json()).toEqual({ data: { id: MINE, postingHours: hours } })
    expect(saved).toEqual({ posting_hours: hours })
    expect((await put(MINE, [])).statusCode).toBe(200)
    expect(saved).toEqual({ posting_hours: null })
  })

  it.each([[[{ days: [7], time: "19:00" }]], [[{ days: [1], time: "24:00" }]], [[{ days: [], time: "19:00" }]]])("refuses %j", async (hours) => {
    expect((await put(MINE, hours)).statusCode).toBe(400)
    expect(saved).toBeUndefined()
  })

  it("answers not found for someone else's account", async () => {
    expect((await put("c2", [])).statusCode).toBe(404)
  })

  it("wait for the database to have them", async () => {
    setSocialCalendarReadyForTests(false)
    expect((await put(MINE, [])).statusCode).toBe(503)
    expect(saved).toBeUndefined()
  })
})
