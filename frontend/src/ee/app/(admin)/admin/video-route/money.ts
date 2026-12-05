/** The USD figures Admin → Video route shows. */
export function usd(n: number): string {
  return "$" + n.toFixed(2)
}

// Days are kept for 30 days, so a row written before a field existed can lack it: "-" then, never a crash.
export function money(n: number | null | undefined): string {
  return typeof n === "number" ? usd(n) : "-"
}

/** A difference that can fall either way: a minus sign before the dollar sign when it is below zero. */
export function signedMoney(n: number | null | undefined): string {
  return typeof n === "number" && n < 0 ? "−" + usd(-n) : money(n)
}
