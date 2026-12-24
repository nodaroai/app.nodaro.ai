// The upload buffer budget's three refusals map to their own typed errors:
// never StorageExceededError (the account's storage is not full), and the two
// retryable ones carry the answer's Retry-After.
import { describe, it, expect } from "vitest"
import {
  NodaroError,
  RateLimitedError,
  StorageExceededError,
  TooManyUploadsInProgressError,
  UploadTooLargeForServerError,
  UploadsBusyError,
  LargeUploadBusyError,
  throwFromResponse,
} from "../errors.js"

const thrown = (status: number, code: string, headers?: Record<string, string>): unknown => {
  try {
    throwFromResponse(status, { error: { code, message: `m-${code}` } }, headers ? new Headers(headers) : undefined)
  } catch (err) {
    return err
  }
  throw new Error("did not throw")
}

describe("upload buffer budget refusals", () => {
  it("503 uploads_busy is UploadsBusyError with its Retry-After", () => {
    const err = thrown(503, "uploads_busy", { "Retry-After": "10" })
    expect(err).toBeInstanceOf(UploadsBusyError)
    expect(err).toMatchObject({ status: 503, code: "uploads_busy", retryAfterSec: 10, message: "m-uploads_busy" })
  })

  it("503 large_upload_busy is LargeUploadBusyError with its Retry-After, still a NodaroError with the same code", () => {
    const err = thrown(503, "large_upload_busy", { "Retry-After": "3" })
    expect(err).toBeInstanceOf(LargeUploadBusyError)
    expect(err).toBeInstanceOf(NodaroError)
    expect(err).not.toBeInstanceOf(UploadsBusyError)
    expect(err).toMatchObject({ status: 503, code: "large_upload_busy", retryAfterSec: 3 })
    expect(thrown(503, "large_upload_busy")).toMatchObject({ retryAfterSec: undefined })
  })

  it("429 too_many_uploads_in_progress is TooManyUploadsInProgressError, still a RateLimitedError, with its Retry-After", () => {
    const err = thrown(429, "too_many_uploads_in_progress", { "retry-after": "7" })
    expect(err).toBeInstanceOf(TooManyUploadsInProgressError)
    expect(err).toBeInstanceOf(RateLimitedError)
    expect(err).toMatchObject({ status: 429, code: "too_many_uploads_in_progress", retryAfterSec: 7 })
  })

  it("413 upload_exceeds_server_budget is UploadTooLargeForServerError, never a storage error", () => {
    const err = thrown(413, "upload_exceeds_server_budget")
    expect(err).toBeInstanceOf(UploadTooLargeForServerError)
    expect(err).not.toBeInstanceOf(StorageExceededError)
    expect(err).toMatchObject({ status: 413, code: "upload_exceeds_server_budget" })
  })

  it("leaves the other codes as they were", () => {
    expect(thrown(413, "storage_limit_exceeded")).toBeInstanceOf(StorageExceededError)
    expect(thrown(429, "rate_limited")).not.toBeInstanceOf(TooManyUploadsInProgressError)
    const other503 = thrown(503, "upload_unavailable")
    expect(other503).toBeInstanceOf(NodaroError)
    expect(other503).not.toBeInstanceOf(UploadsBusyError)
    // No header, or a date instead of seconds: no retryAfterSec.
    expect(thrown(503, "uploads_busy")).toMatchObject({ retryAfterSec: undefined })
    expect(thrown(503, "uploads_busy", { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" })).toMatchObject({ retryAfterSec: undefined })
  })
})
