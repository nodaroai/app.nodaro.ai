import { useEffect, useState } from "react"
import { isJustNow } from "./logic"

/** How often the clock is read again while a change shown is still "just now". */
export const NOW_REFRESH_MS = 30_000

/**
 * The moment a history reads "just now" by, for the changes made at `times`.
 * The clock is read when the changes shown change (one made long after the
 * page opened is weighed against that moment, not the page's first), and
 * again every 30 seconds while one of them is still of the last minute; once
 * none is, nothing is waited for.
 */
export function useNowFor(times: readonly string[]): number {
  const shown = times.join("|")
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const made = shown === "" ? [] : shown.split("|")
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = (): void => {
      const current = Date.now()
      setNow(current)
      timer = made.some((iso) => isJustNow(iso, current)) ? setTimeout(read, NOW_REFRESH_MS) : undefined
    }
    read()
    return () => clearTimeout(timer)
  }, [shown])
  return now
}
