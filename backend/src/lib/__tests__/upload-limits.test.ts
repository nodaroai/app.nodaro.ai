/**
 * The direct upload limit (`UPLOAD_DIRECT_MAX_MB`, lib/upload-limits.ts): its
 * bounds and default, each kind's limit under it, that it never lowers the
 * kind's own limit (`getSizeLimit`, which also caps what the server fetches
 * for itself), and that what is sized from the largest upload at boot (the MCP
 * lanes' body limit, the upload memory budget's allowances) follows it.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { config, envSchema } from "../config.js"
import {
  UPLOAD_FORM_ENVELOPE_BYTES,
  declaredFileOverLimit,
  directUploadCapBytes,
  directUploadLimit,
  isStandInWithoutConfig,
  legacyDirectUploadLimit,
  speakerTracksDirectUploadLimit,
} from "../upload-limits.js"
import { checkTokenUploadSize, getSizeLimit, tokenUploadLimit, tokenUploadRuleSentence } from "../../utils/file-validation.js"

const MB = 1024 * 1024
const setting = envSchema.shape.UPLOAD_DIRECT_MAX_MB

describe("UPLOAD_DIRECT_MAX_MB: bounds and default", () => {
  it("unset or blank is 500, which lowers no kind", () => {
    expect(setting.parse(undefined)).toBe(500)
    expect(setting.parse("")).toBe(500)
    expect(setting.parse("  ")).toBe(500)
  })

  it("takes a whole number of MiB from 1 to 500", () => {
    expect(setting.parse("1")).toBe(1)
    expect(setting.parse("95")).toBe(95)
    expect(setting.parse(" 500 ")).toBe(500)
  })

  it.each(["0", "501", "9.5", "-1", "abc", "95MB"])("refuses %j (the API does not start), naming the range", (value) => {
    const parsed = setting.safeParse(value)
    expect(parsed.success).toBe(false)
    if (!parsed.success && parsed.error.issues[0]?.code === "custom") {
      expect(parsed.error.issues[0].message).toBe("a whole number of MiB from 1 to 500")
    }
  })
})

describe("each kind's direct limit", () => {
  const saved = config.UPLOAD_DIRECT_MAX_MB
  afterEach(() => { config.UPLOAD_DIRECT_MAX_MB = saved })

  it("at the default, every kind keeps its own limit", () => {
    config.UPLOAD_DIRECT_MAX_MB = 500
    expect(directUploadLimit("image")).toBe(25 * MB)
    expect(directUploadLimit("audio")).toBe(50 * MB)
    expect(directUploadLimit("video")).toBe(500 * MB)
    expect(directUploadLimit("document")).toBe(25 * MB)
    expect(legacyDirectUploadLimit()).toBe(50 * MB)
    expect(speakerTracksDirectUploadLimit()).toBe(64 * MB)
  })

  it("set to 95: video is 95, every smaller kind keeps its own", () => {
    config.UPLOAD_DIRECT_MAX_MB = 95
    expect(directUploadLimit("image")).toBe(25 * MB)
    expect(directUploadLimit("audio")).toBe(50 * MB)
    expect(directUploadLimit("video")).toBe(95 * MB)
    expect(directUploadLimit("document")).toBe(25 * MB)
  })

  it("set to 30: audio, video, the older routes and a face-track file drop to 30; an image keeps 25", () => {
    config.UPLOAD_DIRECT_MAX_MB = 30
    expect(directUploadLimit("image")).toBe(25 * MB)
    expect(directUploadLimit("audio")).toBe(30 * MB)
    expect(directUploadLimit("video")).toBe(30 * MB)
    expect(legacyDirectUploadLimit()).toBe(30 * MB)
    expect(speakerTracksDirectUploadLimit()).toBe(30 * MB)
  })

  it("never lowers the kind's own limit, which also caps what the server fetches for itself", () => {
    config.UPLOAD_DIRECT_MAX_MB = 30
    expect(getSizeLimit("video")).toBe(500 * MB)
    expect(getSizeLimit("audio")).toBe(50 * MB)
    expect(getSizeLimit("image")).toBe(25 * MB)
  })

  it("the MCP upload lanes follow it: their limit, their refusal and the sentence that states it", () => {
    config.UPLOAD_DIRECT_MAX_MB = 30
    expect(tokenUploadLimit("video")).toBe(30 * MB)
    expect(tokenUploadLimit("image")).toBe(25 * MB)
    expect(tokenUploadRuleSentence("video")).toBe("A video upload takes mp4, webm, mov, avi or mkv, up to 30 MB.")
    expect(checkTokenUploadSize("video", 30 * MB)).toBeNull()
    expect(checkTokenUploadSize("video", 30 * MB + 1)).toMatchObject({ status: 413, code: "file_too_large" })
  })

  it("a stand-in config without the setting (a test's mock) lowers nothing", () => {
    const stash = config.UPLOAD_DIRECT_MAX_MB
    try {
      ;(config as { UPLOAD_DIRECT_MAX_MB?: number }).UPLOAD_DIRECT_MAX_MB = undefined
      expect(directUploadCapBytes()).toBe(Number.POSITIVE_INFINITY)
      expect(directUploadLimit("video")).toBe(500 * MB)
    } finally {
      config.UPLOAD_DIRECT_MAX_MB = stash
    }
  })
})

describe("declaredFileOverLimit", () => {
  const limit = 30 * MB
  it("is null with no declared length, or one within the limit and the form's room", () => {
    expect(declaredFileOverLimit(undefined, limit)).toBeNull()
    expect(declaredFileOverLimit("not a number", limit)).toBeNull()
    expect(declaredFileOverLimit(String(limit + UPLOAD_FORM_ENVELOPE_BYTES), limit)).toBeNull()
  })
  it("is the least the file can be once the declared length is past the limit and the form's room", () => {
    const declared = limit + UPLOAD_FORM_ENVELOPE_BYTES + 1
    expect(declaredFileOverLimit(String(declared), limit)).toBe(limit + 1)
    expect(declaredFileOverLimit([String(declared)], limit)).toBe(limit + 1)
  })
})

describe("what is sized at boot", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.doUnmock("../config.js")
    vi.resetModules()
  })

  async function bootWith(value: string | undefined) {
    vi.resetModules()
    vi.stubEnv("UPLOAD_DIRECT_MAX_MB", value ?? "")
    const validation = await import("../../utils/file-validation.js")
    const budget = await import("../upload-buffer-budget.js")
    return { validation, budget }
  }

  const budgetAtDefault = {
    copyAllowance: Math.ceil(500 * MB * 1.1),
    countedVideo: 500 * MB + Math.ceil(500 * MB * 1.1),
  }

  it("at the default: the MCP lanes' body limit is 500 MB; the budget is sized from 500 MB", async () => {
    const { validation, budget } = await bootWith(undefined)
    expect(validation.TOKEN_UPLOAD_MAX_BYTES).toBe(500 * MB)
    expect(budget.UPLOAD_COPY_ALLOWANCE_BYTES).toBe(budgetAtDefault.copyAllowance)
    expect(budget.MAX_VIDEO_UPLOAD_COUNTED_BYTES).toBe(budgetAtDefault.countedVideo)
  })

  it("set to 95: the MCP lanes' body limit follows it; the memory budget's share and copy allowance do not", async () => {
    const { validation, budget } = await bootWith("95")
    expect(validation.TOKEN_UPLOAD_MAX_BYTES).toBe(95 * MB)
    expect(validation.getSizeLimit("video")).toBe(500 * MB)
    expect(budget.UPLOAD_COPY_ALLOWANCE_BYTES).toBe(budgetAtDefault.copyAllowance)
    expect(budget.MAX_VIDEO_UPLOAD_COUNTED_BYTES).toBe(budgetAtDefault.countedVideo)
    expect(budget.uploadCallerShareBytes(1536 * MB)).toBe(768 * MB)
  })

  it("a stand-in settings module without `config` loads and lowers nothing", async () => {
    vi.resetModules()
    vi.doMock("../config.js", () => ({ hasCredits: () => true }))
    const limits = await import("../upload-limits.js")
    expect(limits.directUploadCapBytes()).toBe(Number.POSITIVE_INFINITY)
    expect(limits.directUploadLimit("video")).toBe(500 * MB)
  })

  it("only that stand-in's error is tolerated: any other failure to read the settings is not", () => {
    expect(isStandInWithoutConfig(new Error('[vitest] No "config" export is defined on the "../config.js" mock. Did you forget?'))).toBe(true)
    expect(isStandInWithoutConfig(new ReferenceError("Cannot access 'config' before initialization"))).toBe(false)
    expect(isStandInWithoutConfig(new TypeError("Cannot read properties of undefined (reading 'UPLOAD_DIRECT_MAX_MB')"))).toBe(false)
  })
})
