// @vitest-environment node
import { describe, expect, it } from "vitest"
import { PHONE_TOOLBAR_CLEARANCE, focusFrame } from "../focus-frame"

const node = { nodeW: 200, nodeH: 100 }

describe("focusFrame", () => {
  it("is what it always was on a desktop: 60 % of the area beside the panel, no vertical shift", () => {
    const frame = focusFrame({ nodeW: 400, nodeH: 300, isMobile: false, panelW: 384, viewportW: 1366, viewportH: 768 })
    expect(frame.zoom).toBeCloseTo(Math.min(((1366 - 384) * 0.6) / 400, (768 * 0.6) / 300))
    expect(frame.centerYOffset).toBe(0)
  })

  it("is what it always was on an upright phone: the centre moved by 15 % of the height", () => {
    const frame = focusFrame({ ...node, isMobile: true, panelW: 0, viewportW: 390, viewportH: 844 })
    expect(frame.zoom).toBeCloseTo(Math.min((390 * 0.6) / 200, (844 * 0.6) / 100))
    expect(frame.centerYOffset).toBeCloseTo(-844 * 0.15)
  })

  it.each([
    [667, 375],
    [780, 360],
    [844, 390],
    [932, 430],
  ])("puts the node between the toolbar row and the sheet's peek on a phone held sideways (%i×%i)", (w, h) => {
    const pane = { top: 41, height: h - 41 }
    const { zoom, centerYOffset } = focusFrame({ ...node, isMobile: true, panelW: 0, viewportW: w, viewportH: h, pane })
    // The node's centre is at y = 0 in canvas units; the canvas centres `centerYOffset` on the pane's middle.
    const nodeMid = pane.height / 2 - centerYOffset * zoom
    const top = nodeMid - (node.nodeH * zoom) / 2
    const bottom = nodeMid + (node.nodeH * zoom) / 2
    expect(top).toBeGreaterThanOrEqual(PHONE_TOOLBAR_CLEARANCE)
    expect(bottom).toBeLessThanOrEqual(h * 0.85 - pane.top)
  })
})
