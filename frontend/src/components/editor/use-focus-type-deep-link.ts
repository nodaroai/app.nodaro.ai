import { useEffect, useRef } from "react"
import type { SetURLSearchParams } from "react-router-dom"

/** How long the graph must hold still before a `?focusType=` link frames its node. */
export const FOCUS_TYPE_SETTLE_MS = 300

/** The node a link frames: where it stands, and its type. */
interface FocusableNode {
  readonly id: string
  readonly type?: string
  readonly position: { readonly x: number; readonly y: number }
}

/**
 * `?focusType=<node type>`: frame and select the first node of that type once
 * the graph is on the canvas, then drop the param from the address.
 *
 * The node is framed once the graph has held still for
 * {@link FOCUS_TYPE_SETTLE_MS}, so React Flow has finished its layout. A
 * change to the graph inside that window starts the wait again rather than
 * dropping the link, and the node is framed where it then stands. Such a
 * change can be React Flow measuring the nodes, or the workflow store
 * re-issuing the graph when the availability answer lands (decided
 * 2026-12-09). The link is followed once: it is marked done only when the
 * node is framed.
 */
export function useFocusTypeDeepLink(
  focusType: string | null,
  nodes: ReadonlyArray<FocusableNode>,
  setCenter: (x: number, y: number, options: { zoom: number; duration: number }) => unknown,
  selectNode: (id: string) => void,
  setSearchParams: SetURLSearchParams,
): void {
  const focusedRef = useRef(false)
  useEffect(() => {
    if (!focusType || focusedRef.current || nodes.length === 0) return
    const target = nodes.find((n) => n.type === focusType)
    if (!target) return
    const timer = setTimeout(() => {
      focusedRef.current = true
      setCenter(target.position.x + 100, target.position.y + 50, { zoom: 1, duration: 400 })
      selectNode(target.id)
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev)
        next.delete("focusType")
        return next
      }, { replace: true })
    }, FOCUS_TYPE_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [focusType, nodes, setCenter, selectNode, setSearchParams])
}
