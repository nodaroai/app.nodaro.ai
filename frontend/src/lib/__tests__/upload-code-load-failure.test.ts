import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// The upload code (lib/sdk-upload.ts) is loaded on demand. Failing to load it
// (a dropped connection, a release that replaced the file) is an interruption
// trying again can change: it is offered Retry, in the neutral interrupted
// words, never shown as a refusal.

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { getSession: () => Promise.resolve({ data: { session: null } }) } }),
}))
vi.mock("@/lib/sdk-upload", () => {
  throw new TypeError("Failed to fetch dynamically imported module")
})

import { isFinalUploadFailure, uploadFailureText, uploadFile } from "../api"
import { queryClient } from "../query-client"
import { useLocaleStore } from "../locale-store"

const LIMITS = {
  data: {
    direct: { image: { maxBytes: 25 * 1024 * 1024, mimeTypes: ["image/png"] } },
    large: { available: false, kinds: ["video", "audio"], maxBytes: 1, maxDurationSeconds: 1 },
  },
}

beforeEach(() => {
  queryClient.clear()
  useLocaleStore.setState({ locale: "en" })
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(LIMITS), { status: 200, headers: { "content-type": "application/json" } })))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("the upload code failing to load", () => {
  it("is retryable, in the neutral interrupted words", async () => {
    const err = await uploadFile(new File(["x"], "photo.png", { type: "image/png" })).catch((e: unknown) => e)
    expect(isFinalUploadFailure(err)).toBe(false)
    expect(uploadFailureText(err, "photo.png")).toBe("The upload of photo.png was interrupted. Try again.")
  })
})
