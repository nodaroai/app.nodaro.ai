/**
 * A withdrawn model (`isModelWithdrawn`, @nodaro/shared/models, decided
 * 2026-12-20) is withheld from the editor's model menus on every install, in
 * every state of the viewer's availability answer, whatever the answer says.
 * The list is empty while nothing is withdrawn, so this withdraws one model
 * (Muse Video 2.0 Extend, the one that was) by replacing the list's readers.
 * The server's doors are held to it in backend/src/lib/__tests__/withdrawn-model.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

const withdrawal = vi.hoisted(() => ({ id: "muse-video-2-extend" }))

vi.mock("@nodaro/shared/models", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nodaro/shared/models")>()
  const isModelWithdrawn = (id: unknown): boolean => id === withdrawal.id
  return {
    ...actual,
    WITHDRAWN_MODEL_IDS: [withdrawal.id],
    isModelWithdrawn,
    modelWithdrawnMessage: (id: unknown) => (isModelWithdrawn(id) ? "withdrawn" : undefined),
  }
})

import { EXTEND_VIDEO_MODELS } from "@nodaro/render-rules"
import { __failSurfaceAvailabilityForTests, __resetSurfaceAvailabilityForTests, isModelUnavailable } from "@/lib/surface-availability"
import { withoutDeniedModels } from "@/components/editor/config-panels/model-options"

afterEach(() => __resetSurfaceAvailabilityForTests(null))

const extendMenu = () => withoutDeniedModels(EXTEND_VIDEO_MODELS, { nodeType: "extend-video" }).map((m) => m.value)

describe.each([
  ["while the answer is awaited", () => __resetSurfaceAvailabilityForTests(null)],
  ["after a read of it failed", () => __failSurfaceAvailabilityForTests()],
  ["once an answer that withholds nothing is in", () => __resetSurfaceAvailabilityForTests({ nodes: [], models: [] })],
])("a withdrawn model, %s", (_state, enter) => {
  it("is unavailable, and left out of the Extend Video menu; the other models stay", () => {
    enter()
    expect(isModelUnavailable(withdrawal.id)).toBe(true)
    expect(isModelUnavailable("seedance-2-5-extend")).toBe(false)
    expect(extendMenu()).not.toContain(withdrawal.id)
    expect(extendMenu()).toContain("seedance-2-5-extend")
  })
})
