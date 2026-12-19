/** A plan tier's pill colours, shared by the Users table and the per-user dashboard. */
export const TIER_COLORS: Readonly<Record<string, string>> = {
  free: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
  basic: "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300",
  starter: "bg-teal-100 text-teal-700 dark:bg-teal-900/40 dark:text-teal-300",
  standard: "bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300",
  pro: "bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300",
  business: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300",
}
