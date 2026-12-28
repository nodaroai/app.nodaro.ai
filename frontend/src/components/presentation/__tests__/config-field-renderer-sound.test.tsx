import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { ConfigFieldRenderer } from "../config-field-renderer"

/** What the Generate Audio card of a published app shows, for a node saved with `nodeData`. */
function shown(nodeType: string, nodeData: Record<string, unknown>): boolean {
  const { unmount } = render(<ConfigFieldRenderer nodeType={nodeType} field="generateAudio" value={nodeData.generateAudio} nodeData={nodeData} onChange={vi.fn()} />)
  const on = screen.getByRole("switch").getAttribute("aria-checked") === "true"
  unmount()
  return on
}

it.each(["text-to-video", "generate-video"])("the sound card of %s shows the sound its run makes", (nodeType) => {
  expect(shown(nodeType, {})).toBe(true)
  expect(shown(nodeType, { provider: "seedance-2-5" })).toBe(true)
  expect(shown(nodeType, { provider: "seedance-2-5", sound: false, generateAudio: true })).toBe(false)
  expect(shown(nodeType, { provider: "seedance-2-5", generateAudio: false })).toBe(false)
  // VEO makes the sound whatever it is asked for: its run takes it off a clip asked for without.
  expect(shown(nodeType, { provider: "veo3_lite" })).toBe(true)
  expect(shown(nodeType, { provider: "veo3_lite", generateAudio: false })).toBe(false)
  expect(shown(nodeType, { provider: "veo3_lite", sound: false, generateAudio: true })).toBe(false)
  // Kling 3.0 reads `sound` alone, which this card does not set.
  expect(shown(nodeType, { provider: "kling-3.0", generateAudio: true })).toBe(true)
})
