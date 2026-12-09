/**
 * `?focusType=<node type>` frames and selects that node once the graph has held
 * still for a moment. A change to the graph inside that moment — React Flow
 * measuring the nodes, the store re-issuing the graph when the availability
 * answer lands (decided 2026-12-09) — starts the wait again: the link is never
 * lost to it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"
import { FOCUS_TYPE_SETTLE_MS, useFocusTypeDeepLink } from "../use-focus-type-deep-link"

const node = (id: string, type: string, x = 0, y = 0) => ({ id, type, position: { x, y } })

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function setup(focusType: string | null, nodes: ReturnType<typeof node>[]) {
  const setCenter = vi.fn()
  const selectNode = vi.fn()
  const setSearchParams = vi.fn()
  const view = renderHook(({ graph }) => useFocusTypeDeepLink(focusType, graph, setCenter, selectNode, setSearchParams), { initialProps: { graph: nodes } })
  return { setCenter, selectNode, setSearchParams, view }
}

describe("useFocusTypeDeepLink", () => {
  it("frames and selects the first node of the type once the graph holds still, then drops the param", () => {
    const { setCenter, selectNode, setSearchParams } = setup("video-depth", [node("a", "upload-video"), node("d", "video-depth", 40, 60)])
    vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS - 1)
    expect(selectNode).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(setCenter).toHaveBeenCalledWith(140, 110, { zoom: 1, duration: 400 })
    expect(selectNode).toHaveBeenCalledWith("d")
    const update = setSearchParams.mock.calls[0]![0] as (prev: URLSearchParams) => URLSearchParams
    expect(update(new URLSearchParams("focusType=video-depth&x=1")).toString()).toBe("x=1")
  })

  it("the graph re-issued inside the wait (the same nodes, a new array): the wait starts again and the link still lands", () => {
    const graph = [node("a", "upload-video"), node("d", "video-depth", 40, 60)]
    const { selectNode, setCenter, view } = setup("video-depth", graph)
    vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS - 50)
    view.rerender({ graph: [...graph] })
    vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS - 1)
    expect(selectNode).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(selectNode).toHaveBeenCalledTimes(1)
    expect(selectNode).toHaveBeenCalledWith("d")
    expect(setCenter).toHaveBeenCalledTimes(1)
  })

  it("a node moved inside the wait is framed where it then stands", () => {
    const { setCenter, view } = setup("video-depth", [node("d", "video-depth", 0, 0)])
    vi.advanceTimersByTime(100)
    view.rerender({ graph: [node("d", "video-depth", 500, 300)] })
    vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS)
    expect(setCenter).toHaveBeenCalledWith(600, 350, { zoom: 1, duration: 400 })
  })

  it("followed once: a later change to the graph frames nothing again", () => {
    const graph = [node("d", "video-depth")]
    const { selectNode, view } = setup("video-depth", graph)
    vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS)
    view.rerender({ graph: [...graph] })
    vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS * 2)
    expect(selectNode).toHaveBeenCalledTimes(1)
  })

  it("no param, an empty canvas, or no node of the type: nothing", () => {
    for (const [focusType, graph] of [[null, [node("d", "video-depth")]], ["video-depth", []], ["video-mask", [node("d", "video-depth")]]] as const) {
      const { selectNode } = setup(focusType, [...graph])
      vi.advanceTimersByTime(FOCUS_TYPE_SETTLE_MS * 2)
      expect(selectNode).not.toHaveBeenCalled()
    }
  })
})
