/**
 * Whether an account is the company's own (staff, or an address of the
 * company): never counted as a customer.
 */
export const INTERNAL_EMAIL_SUFFIX = "@nodaro.ai"

export function isInternalAccount(account: { readonly role?: unknown; readonly email?: unknown }): boolean {
  if (typeof account.role === "string" && account.role !== "" && account.role !== "user") return true
  return typeof account.email === "string" && account.email.trim().toLowerCase().endsWith(INTERNAL_EMAIL_SUFFIX)
}
