import { useEffect, useState } from "react"
import { useSearchParams } from "react-router-dom"
import type { SortDir, UserSortBy } from "@/ee/hooks/queries/use-admin-queries"
import type { SignupRange } from "@/ee/components/admin/journey/source-api"
import { ALL_TIME, type SignupPreset } from "./signup-range"

/** What the Users table shows: its page, search, sort and filters, opened from the address when a link filters. */
export function useUserFilters() {
  const [page, setPage] = useState(0)
  const [searchQuery, setSearchQuery] = useState("")
  // The search runs on the server over every user, so wait for a pause in
  // typing rather than querying on each keystroke.
  const [debouncedSearch, setDebouncedSearch] = useState("")
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])
  // A link from Site Analytics names a source and a sign-up start (`?source=<key>&from=<iso>`).
  const [linkParams] = useSearchParams()
  const linkedFrom = linkParams.get("from")
  const linkedSource = linkParams.get("source") || null
  // "At risk of leaving" (`?risk=leaving`).
  const linksToRisk = linkParams.get("risk") === "leaving"
  const linkedRange: SignupRange | null =
    linkedFrom && Number.isFinite(Date.parse(linkedFrom)) ? { from: new Date(linkedFrom).toISOString(), to: null } : null
  const [sortBy, setSortBy] = useState<UserSortBy>("created_at")
  const [sortDir, setSortDir] = useState<SortDir>("desc")
  // The first-touch channel filter (browser-direct source only: the payer route has no such filter).
  const [firstTouch, setFirstTouchRaw] = useState("")
  // A source chip of "Where they came from" (a source key, backend touch-source.ts); it and the channel menu exclude each other.
  const [sourceKey, setSourceKeyRaw] = useState<string | null>(linkedSource)
  const setFirstTouch = (value: string) => {
    setFirstTouchRaw(value)
    setSourceKeyRaw(null)
    setPage(0)
  }
  const setSourceKey = (key: string | null) => {
    setSourceKeyRaw(key)
    setFirstTouchRaw("")
    setPage(0)
  }
  // The sign-up range of the table and of the source counts.
  const [signupPreset, setSignupPreset] = useState<SignupPreset>(linkedRange ? "custom" : "all")
  const [signupRange, setSignupRange] = useState<SignupRange>(linkedRange ?? ALL_TIME)
  const pickSignupRange = (preset: SignupPreset, range: SignupRange) => {
    setSignupPreset(preset)
    setSignupRange(range)
    setPage(0)
  }
  return {
    page, setPage, searchQuery, setSearchQuery, debouncedSearch, sortBy, setSortBy, sortDir, setSortDir,
    firstTouch, setFirstTouch, sourceKey, setSourceKey, signupPreset, signupRange, pickSignupRange,
    linkParams, linkedRange,
    /** The address filters the table. */
    linksToFilter: linkedSource !== null || linkedRange !== null || linksToRisk,
    /** The address asks for the customers who may leave. */
    linksToRisk,
  }
}
