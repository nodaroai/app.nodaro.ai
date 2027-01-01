import { z } from "zod"
import { israelParts } from "../notifications/israel-time.js"

const query = z.union([
  z.strictObject({
    range: z.enum(["all", "24h", "48h", "7d", "30d"]).default("7d"),
  }),
  z.strictObject({
    range: z.literal("custom"),
    from: z.iso.date(),
    to: z.iso.date(),
  }),
])

// Israel changes its clocks after midnight. Resolve each boundary separately,
// including the day after the inclusive end date (23/25-hour days).
function midnight(date: string, next = false) {
  const target = Date.parse(date + "T00:00:00Z") + (next ? 86400000 : 0)
  let at = target
  for (let i = 0; i < 3; i++) {
    const { date, secondsOfDay } = israelParts(new Date(at))
    at += target - Date.parse(date + "T00:00:00Z") - secondsOfDay * 1000
  }
  return at
}

export function pricingRange(input: unknown, now = Date.now()) {
  const parsed = query.safeParse(input)
  if (!parsed.success) return null
  const q = parsed.data
  if (q.range === "custom") {
    if (q.from < "1970-01-01" || q.from > q.to || q.to > israelParts(new Date(now)).date) return null
    return {
      since: new Date(midnight(q.from)).toISOString(),
      until: new Date(Math.min(now, midnight(q.to, true))).toISOString(),
    }
  }
  const hours = { "24h": 24, "48h": 48, "7d": 168, "30d": 720 }
  return {
    since: q.range === "all" ? null : new Date(now - hours[q.range] * 3600000).toISOString(),
    until: new Date(now).toISOString(),
  }
}
