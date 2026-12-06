/**
 * The clock a history reads "just now" by: it moves only while a change shown
 * is still of the last minute, and is read at once when the changes shown change.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { NOW_REFRESH_MS, useNowFor } from "../use-now"

const START = Date.parse("2026-12-03T14:40:00.000Z")
const at = (ms: number): string => new Date(START + ms).toISOString()
const HOUR_AGO = at(-3_600_000)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
})
afterEach(() => {
  vi.useRealTimers()
})

describe("the clock behind 'just now'", () => {
  it("is read again every 30 seconds while a change shown is of the last minute, then left alone", () => {
    const { result } = renderHook(() => useNowFor([at(-10_000), HOUR_AGO]))
    expect(result.current).toBe(START)
    act(() => vi.advanceTimersByTime(NOW_REFRESH_MS))
    expect(result.current).toBe(START + 30_000)
    act(() => vi.advanceTimersByTime(NOW_REFRESH_MS))
    expect(result.current).toBe(START + 60_000)
    // The change is 70 seconds old now: nothing is waited for any more.
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(5 * NOW_REFRESH_MS))
    expect(result.current).toBe(START + 60_000)
  })

  it("does not tick while no change is that new, and reads the clock when one arrives", () => {
    const { result, rerender } = renderHook(({ times }) => useNowFor(times), { initialProps: { times: [HOUR_AGO] } })
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(4 * NOW_REFRESH_MS))
    expect(result.current).toBe(START)
    // A change made two minutes after the page opened is weighed against that moment, not the page's first.
    rerender({ times: [at(120_000), HOUR_AGO] })
    expect(result.current).toBe(START + 120_000)
    act(() => vi.advanceTimersByTime(NOW_REFRESH_MS))
    expect(result.current).toBe(START + 150_000)
  })

  it("stops when the screen goes away", () => {
    const { unmount } = renderHook(() => useNowFor([at(0)]))
    expect(vi.getTimerCount()).toBe(1)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})
