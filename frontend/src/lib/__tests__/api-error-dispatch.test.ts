import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// ---------------------------------------------------------------------------
// Mock: Supabase client
// ---------------------------------------------------------------------------

const mockGetSession = vi.fn()

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({
    auth: { getSession: mockGetSession },
  }),
}))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import {
  editImage,
  StorageExceededError,
  InsufficientCreditsError,
  CharacterNameTakenError,
  PortraitRequiredError,
  TutorialCategoryInUseError,
  ConcurrentModificationError,
  DedupRaceRetryableError,
  UserAllowanceExceededError,
  deleteOrAlreadyGone,
  isNotFoundError,
} from "../api"
import { useLocaleStore } from "@/lib/locale-store"
import { translate } from "@/lib/i18n"
import { en } from "@/lib/i18n/en"
import { he } from "@/lib/i18n/he"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockFetchError(status: number, errBody: unknown) {
  return vi.fn().mockResolvedValue({
    ok: false,
    status,
    json: () => Promise.resolve(errBody),
    text: () => Promise.resolve(JSON.stringify(errBody)),
  })
}

/** Build a fetch mock that rejects res.json() (mimics a non-JSON/empty body). */
function mockFetchUnparseable(status: number) {
  return vi.fn().mockResolvedValue({
    ok: false,
    status,
    json: () => Promise.reject(new SyntaxError("Unexpected end of JSON input")),
    text: () => Promise.resolve(""),
  })
}

function noSession() {
  mockGetSession.mockResolvedValue({ data: { session: null } })
}

beforeEach(() => {
  mockGetSession.mockReset()
  noSession()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// ---------------------------------------------------------------------------
// throwApiError dispatch — driven through ONE representative POST function
// (editImage). Every api.ts function funnels its error body through the same
// throwApiError(err, fallback) call, so pinning the full code→class mapping
// here characterizes the shared error path the future apiJson() helper must
// preserve byte-for-byte.
// ---------------------------------------------------------------------------

describe("throwApiError dispatch (via editImage)", () => {
  // -- storage_limit_exceeded -> StorageExceededError ----------------------

  it("storage_limit_exceeded throws StorageExceededError with all fields", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(413, {
        error: {
          code: "storage_limit_exceeded",
          message: "Out of space",
          usedBytes: 900,
          quotaBytes: 1000,
          remainingBytes: 100,
          tier: "pro",
        },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(StorageExceededError)
      const e = err as StorageExceededError
      expect(e.name).toBe("StorageExceededError")
      expect(e.message).toBe("Out of space")
      expect(e.usedBytes).toBe(900)
      expect(e.quotaBytes).toBe(1000)
      expect(e.remainingBytes).toBe(100)
      expect(e.tier).toBe("pro")
    }
  })

  it("storage_limit_exceeded defaults numeric fields to 0 and tier to 'free' when absent", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(413, { error: { code: "storage_limit_exceeded" } }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(StorageExceededError)
      const e = err as StorageExceededError
      // message falls back to the function's fallback label
      expect(e.message).toBe("Failed to start image editing")
      expect(e.usedBytes).toBe(0)
      expect(e.quotaBytes).toBe(0)
      expect(e.remainingBytes).toBe(0)
      expect(e.tier).toBe("free")
    }
  })

  // -- insufficient_credits / insufficient_app_credits ---------------------

  it("insufficient_credits throws InsufficientCreditsError with code + appCreditsAllowance", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: {
          code: "insufficient_credits",
          message: "Not enough credits",
          appCreditsAllowance: 5,
        },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(InsufficientCreditsError)
      const e = err as InsufficientCreditsError
      expect(e.name).toBe("InsufficientCreditsError")
      expect(e.message).toBe("Not enough credits")
      expect(e.code).toBe("insufficient_credits")
      expect(e.appCreditsAllowance).toBe(5)
    }
  })

  it("insufficient_credits carries the refusal's RAW required and balance, which sit BESIDE `error`", async () => {
    // The figures the editor's not-enough-credits dialog shows for a node's
    // refused Run: what the server compared, never a figure of the client's.
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "insufficient_credits", message: "Insufficient credits. Required: 176, Available: 0" },
        required: 176,
        balance: 0,
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as InsufficientCreditsError
      expect(e).toBeInstanceOf(InsufficientCreditsError)
      expect(e.required).toBe(176)
      expect(e.balance).toBe(0)
    }
  })

  it("a deployment payer's insufficient_credits names what it needs and no balance (the payer's pool stays private)", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "insufficient_credits", message: "This deployment is out of credits." },
        required: 176,
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as InsufficientCreditsError
      expect(e.required).toBe(176)
      expect(e.balance).toBeUndefined()
    }
  })

  it("a figure that is not a number is not carried", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "insufficient_credits", message: "Insufficient credits" },
        required: "176",
        balance: null,
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as InsufficientCreditsError
      expect(e.required).toBeUndefined()
      expect(e.balance).toBeUndefined()
    }
  })

  it("insufficient_app_credits also throws InsufficientCreditsError carrying that code", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: {
          code: "insufficient_app_credits",
          message: "App credits exhausted",
        },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(InsufficientCreditsError)
      const e = err as InsufficientCreditsError
      expect(e.code).toBe("insufficient_app_credits")
      // appCreditsAllowance defaults to 0 when absent
      expect(e.appCreditsAllowance).toBe(0)
    }
  })

  // -- user_allowance_exceeded -> UserAllowanceExceededError (Track A, D10) --

  // The deployment-payer 402. It is NOT the deployment pool running dry (that
  // stays `insufficient_credits`, with the payer's figures redacted): it is
  // THIS user's per-user allowance, and the only person who can refill it is
  // the deployment's billing account. The stock "contact your administrator"
  // copy sends them to someone who genuinely cannot help, so the message the
  // user sees is ours, localized, and never the server's English string.

  it("user_allowance_exceeded throws UserAllowanceExceededError, an InsufficientCreditsError", async () => {
    // Every existing `instanceof InsufficientCreditsError` call site (the app
    // runner's 402 handling among them) must keep working unchanged.
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "user_allowance_exceeded", message: "Your allowance cannot cover this run" },
        required: 12000,
        remaining: 4000,
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(UserAllowanceExceededError)
      expect(err).toBeInstanceOf(InsufficientCreditsError)
      const e = err as UserAllowanceExceededError
      expect(e.name).toBe("UserAllowanceExceededError")
      expect(e.code).toBe("user_allowance_exceeded")
    }
  })

  it("carries D10's RAW required/remaining, which sit BESIDE `error`, not inside it", async () => {
    // The one shape mistake that costs nothing at compile time and shows the
    // user "you need 0, you have 0".
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "user_allowance_exceeded", message: "no" },
        required: 12000,
        remaining: 4000,
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as UserAllowanceExceededError
      expect(e.required).toBe(12000)   // raw credits, not display units
      expect(e.remaining).toBe(4000)
    }
  })

  it("renders OUR copy, not the server's English message", async () => {
    useLocaleStore.setState({ locale: "en" })
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "user_allowance_exceeded", message: "Your allowance cannot cover this run" },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as UserAllowanceExceededError
      expect(e.message).toBe(en["credits.allowanceExceeded"])
      expect(e.message).not.toContain("Your allowance cannot cover this run")
      // It names the fixer and never offers a purchase the user cannot make.
      expect(e.message.toLowerCase()).not.toContain("buy")
      expect(e.message.toLowerCase()).not.toContain("upgrade")
    }
  })

  it("localizes it — the instance this ships to is Hebrew-default", async () => {
    useLocaleStore.setState({ locale: "he" })
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "user_allowance_exceeded", message: "Your allowance cannot cover this run" },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as UserAllowanceExceededError
      expect(e.message).toBe(he["credits.allowanceExceeded"])
      expect(e.message).not.toBe(en["credits.allowanceExceeded"])
    }
    useLocaleStore.setState({ locale: "en" })
  })

  it("leaves the deployment-pool 402 exactly as it was", async () => {
    // `insufficient_credits` still means the PAYER's pool, still redacts the
    // payer's balance, and still carries the server's own message.
    vi.stubGlobal(
      "fetch",
      mockFetchError(402, {
        error: { code: "insufficient_credits", message: "This deployment is out of credits." },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).not.toBeInstanceOf(UserAllowanceExceededError)
      expect((err as InsufficientCreditsError).message).toBe("This deployment is out of credits.")
    }
  })

  // -- name_taken -> CharacterNameTakenError -------------------------------

  it("name_taken throws CharacterNameTakenError with the message", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(409, {
        error: { code: "name_taken", message: "That name is used" },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(CharacterNameTakenError)
      const e = err as CharacterNameTakenError
      expect(e.name).toBe("CharacterNameTakenError")
      expect(e.message).toBe("That name is used")
    }
  })

  it("name_taken falls back to its own default message (NOT the function fallback) when message absent", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(409, { error: { code: "name_taken" } }),
    )

    await expect(editImage("http://img.png")).rejects.toThrow(
      "Name already in use.",
    )
  })

  // -- portrait_required -> PortraitRequiredError --------------------------

  it("portrait_required throws PortraitRequiredError with the message", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(400, {
        error: { code: "portrait_required", message: "Need a portrait" },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(PortraitRequiredError)
      expect((err as PortraitRequiredError).name).toBe("PortraitRequiredError")
      expect((err as PortraitRequiredError).message).toBe("Need a portrait")
    }
  })

  it("portrait_required falls back to its own default message when message absent", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(400, { error: { code: "portrait_required" } }),
    )

    await expect(editImage("http://img.png")).rejects.toThrow(
      "Generate a portrait first — open the Appearance tab",
    )
  })

  // -- category_in_use -> TutorialCategoryInUseError -----------------------

  it("category_in_use throws TutorialCategoryInUseError with videoCount + flowCount", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(409, {
        error: {
          code: "category_in_use",
          message: "Category still referenced",
          videoCount: 3,
          flowCount: 7,
        },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(TutorialCategoryInUseError)
      const e = err as TutorialCategoryInUseError
      expect(e.name).toBe("TutorialCategoryInUseError")
      expect(e.message).toBe("Category still referenced")
      expect(e.videoCount).toBe(3)
      expect(e.flowCount).toBe(7)
    }
  })

  it("category_in_use defaults videoCount/flowCount to 0 when absent", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(409, { error: { code: "category_in_use" } }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as TutorialCategoryInUseError
      expect(e).toBeInstanceOf(TutorialCategoryInUseError)
      expect(e.videoCount).toBe(0)
      expect(e.flowCount).toBe(0)
      // message falls back to the function fallback label
      expect(e.message).toBe("Failed to start image editing")
    }
  })

  // -- concurrent_modification -> ConcurrentModificationError --------------

  it("concurrent_modification throws ConcurrentModificationError with updatedAt", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(409, {
        error: {
          code: "concurrent_modification",
          message: "Row changed",
          updatedAt: "2026-05-31T12:00:00.000Z",
        },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(ConcurrentModificationError)
      const e = err as ConcurrentModificationError
      expect(e.name).toBe("ConcurrentModificationError")
      expect(e.message).toBe("Row changed")
      expect(e.updatedAt).toBe("2026-05-31T12:00:00.000Z")
    }
  })

  it("concurrent_modification defaults updatedAt to empty string when absent", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(409, { error: { code: "concurrent_modification" } }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as ConcurrentModificationError
      expect(e).toBeInstanceOf(ConcurrentModificationError)
      expect(e.updatedAt).toBe("")
    }
  })

  // -- dedup_race_winner_unresolvable -> DedupRaceRetryableError -----------

  it("dedup_race_winner_unresolvable throws DedupRaceRetryableError with retryAfterSeconds", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(503, {
        error: {
          code: "dedup_race_winner_unresolvable",
          message: "Retry shortly",
          retryAfterSeconds: 4,
        },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      expect(err).toBeInstanceOf(DedupRaceRetryableError)
      const e = err as DedupRaceRetryableError
      expect(e.name).toBe("DedupRaceRetryableError")
      expect(e.message).toBe("Retry shortly")
      expect(e.retryAfterSeconds).toBe(4)
    }
  })

  it("dedup_race_winner_unresolvable defaults retryAfterSeconds to 2 when absent", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(503, {
        error: { code: "dedup_race_winner_unresolvable" },
      }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      const e = err as DedupRaceRetryableError
      expect(e).toBeInstanceOf(DedupRaceRetryableError)
      expect(e.retryAfterSeconds).toBe(2)
    }
  })

  // -- generic / fallback paths --------------------------------------------

  it("generic error (message, no special code) throws a plain Error with that message", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(400, { error: { message: "Some plain failure" } }),
    )

    try {
      await editImage("http://img.png")
      throw new Error("did not throw")
    } catch (err) {
      // It must be a PLAIN Error, not any of the typed subclasses.
      expect(err).toBeInstanceOf(Error)
      expect(err).not.toBeInstanceOf(StorageExceededError)
      expect(err).not.toBeInstanceOf(InsufficientCreditsError)
      expect((err as Error).name).toBe("Error")
      expect((err as Error).message).toBe("Some plain failure")
    }
  })

  it("unknown code falls through to a plain Error with the body message", async () => {
    vi.stubGlobal(
      "fetch",
      mockFetchError(400, {
        error: { code: "some_unmapped_code", message: "Mapped message wins" },
      }),
    )

    await expect(editImage("http://img.png")).rejects.toThrow(
      "Mapped message wins",
    )
  })

  it("error body with no message and no code throws Error using the function fallback label", async () => {
    vi.stubGlobal("fetch", mockFetchError(500, { error: {} }))

    await expect(editImage("http://img.png")).rejects.toThrow(
      "Failed to start image editing",
    )
  })

  it("empty/null body (res.json() rejects) throws Error with the function fallback label", async () => {
    vi.stubGlobal("fetch", mockFetchUnparseable(500))

    await expect(editImage("http://img.png")).rejects.toThrow(
      "Failed to start image editing",
    )
  })

  it("body without an `error` envelope throws Error with the function fallback label", async () => {
    // No top-level `error` key at all — errObj is undefined.
    vi.stubGlobal("fetch", mockFetchError(500, { message: "ignored top-level" }))

    await expect(editImage("http://img.png")).rejects.toThrow(
      "Failed to start image editing",
    )
  })
})

/**
 * In another interface language the server's English gives way to the
 * dictionary: the action's headline, then a translated reason when the code
 * has a fixed meaning, or the server's own detail when it does not.
 */
describe("throwApiError in the interface language (Hebrew)", () => {
  const headline = translate("he", "apiErr.startImageEditing")
  const withReason = (reason: string) => translate("he", "apiErr.withReason", { context: headline, reason })

  beforeEach(() => useLocaleStore.setState({ locale: "he" }))
  afterEach(() => useLocaleStore.setState({ locale: "en" }))

  it("translates the reason of a fixed-meaning code and keeps the code and the server's words", async () => {
    vi.stubGlobal("fetch", mockFetchError(404, { error: { code: "not_found", message: "Workflow not found" } }))
    const err = await editImage("http://img.png").catch((e: unknown) => e)
    expect((err as Error).message).toBe(withReason(translate("he", "apiErr.reason.notFound")))
    expect((err as { code?: string }).code).toBe("not_found")
    expect((err as { serverMessage?: string }).serverMessage).toBe("Workflow not found")
  })

  it("keeps a detail the code cannot carry after the translated headline", async () => {
    vi.stubGlobal("fetch", mockFetchError(400, { error: { code: "validation_error", message: "No file provided" } }))
    await expect(editImage("http://img.png")).rejects.toThrow(withReason("No file provided"))
  })

  it("shows the translated headline alone when the server sent no message", async () => {
    vi.stubGlobal("fetch", mockFetchUnparseable(502))
    await expect(editImage("http://img.png")).rejects.toThrow(headline)
    expect(headline).not.toBe(en["apiErr.startImageEditing"])
  })

  it("gives a refusal with its own sentence that sentence, not the server's English", async () => {
    vi.stubGlobal("fetch", mockFetchError(409, { error: { code: "name_taken", message: "Name already in use." } }))
    await expect(editImage("http://img.png")).rejects.toThrow(he["apiErr.nameTaken"])
  })
})

/**
 * #722 — the owner-scoped DELETE routes answer 404 `not_found` when nothing
 * matched. A delete handler reads that as "already gone" (the requested end
 * state), never as a failure.
 */
describe("isNotFoundError / deleteOrAlreadyGone", () => {
  it("recognises the generic error the 404 not_found body becomes", async () => {
    vi.stubGlobal("fetch", mockFetchError(404, { error: { code: "not_found", message: "Face not found" } }))
    let caught: unknown
    try {
      await editImage("http://img.png")
    } catch (err) {
      caught = err
    }
    expect(isNotFoundError(caught)).toBe(true)
    expect((caught as Error).message).toBe("Face not found")
  })

  it("is false for every other failure, and for non-errors", () => {
    expect(isNotFoundError(Object.assign(new Error("x"), { code: "forbidden" }))).toBe(false)
    expect(isNotFoundError(new Error("x"))).toBe(false)
    expect(isNotFoundError({ code: "not_found" })).toBe(false)
    expect(isNotFoundError(undefined)).toBe(false)
  })

  it("deleteOrAlreadyGone resolves a not_found delete and rethrows anything else", async () => {
    await expect(deleteOrAlreadyGone(Promise.reject(Object.assign(new Error("gone"), { code: "not_found" })))).resolves.toBeUndefined()
    await expect(deleteOrAlreadyGone(Promise.resolve({ success: true }))).resolves.toEqual({ success: true })
    await expect(deleteOrAlreadyGone(Promise.reject(new Error("boom")))).rejects.toThrow("boom")
  })
})

describe("throwApiError keeps a refusal's own reason beside its code", () => {
  it("a route's refusal (422 route_cannot_take_request) carries `reason`, so the editor can name what it refused", async () => {
    vi.stubGlobal("fetch", mockFetchError(422, {
      error: { code: "route_cannot_take_request", reason: "other", message: "This model can't run this request right now; try another model or setting.", identifier: "seedance-2-5:8s:720p" },
    }))
    const err = (await editImage("http://img.png").catch((e: unknown) => e)) as Error & { code?: string; reason?: string }
    expect(err.code).toBe("route_cannot_take_request")
    expect(err.reason).toBe("other")
    expect(err.message).toBe("This model can't run this request right now; try another model or setting.")
  })

  it("a body with no reason adds none", async () => {
    vi.stubGlobal("fetch", mockFetchError(404, { error: { code: "not_found", message: "Workflow not found" } }))
    const err = await editImage("http://img.png").catch((e: unknown) => e)
    expect(err).not.toHaveProperty("reason")
  })
})

describe("a refusal for a choice the model is not offered right now", () => {
  it("is thrown with its reason, and the page reads the hidden choices again", async () => {
    const availability = await import("@/lib/surface-availability")
    const refresh = vi.spyOn(availability, "noteRouteChoiceRefused")
    vi.stubGlobal(
      "fetch",
      mockFetchError(422, { error: { code: "route_cannot_take_request", reason: "choice_not_offered", message: "The 1080p resolution isn't available for this model right now. Pick another resolution.", choice: { setting: "resolution", value: "1080p" } } }),
    )
    await expect(editImage("http://img.png")).rejects.toMatchObject({ code: "route_cannot_take_request", reason: "choice_not_offered" })
    expect(refresh).toHaveBeenCalledTimes(1)
    // Another refusal reads nothing again.
    vi.stubGlobal("fetch", mockFetchError(422, { error: { code: "route_cannot_take_request", reason: "other", message: "No." } }))
    await expect(editImage("http://img.png")).rejects.toMatchObject({ reason: "other" })
    expect(refresh).toHaveBeenCalledTimes(1)
    refresh.mockRestore()
  })
})
