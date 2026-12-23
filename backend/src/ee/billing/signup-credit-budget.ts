import { supabase } from "../../lib/supabase.js"
import { TIER_CREDITS } from "./stripe-config.js"

const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit" })

export function signupMonth(date: Date): string {
  const parts = month.formatToParts(date)
  const field = (type: "month" | "year") => parts.find((part) => part.type === type)!.value
  return `${field("year")}-${field("month")}-01`
}

/** The trigger is authoritative. This read controls visibility and early refusals. */
export async function signupCreditBudget() {
  const monthStart = signupMonth(new Date())
  try {
    const { data, error } = await supabase.from("signup_credit_months").select("issued").eq("month_start", monthStart).maybeSingle()
    if (error) return null
    const issued = data === null ? 0 : Number(data.issued)
    if (!Number.isSafeInteger(issued) || issued < 0) return null
    return { monthStart, issued, grant: TIER_CREDITS.free }
  } catch {
    return null
  }
}

export function canIssueSignupGrant(limit: number, budget: Awaited<ReturnType<typeof signupCreditBudget>>): boolean {
  return budget !== null && budget.issued + budget.grant <= limit
}
