import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NodaroClientCore } from "@nodaro/sdk/core"
import { FileTooLargeError } from "@nodaro/sdk/errors"
import { UploadsResource } from "@nodaro/sdk/uploads"
import { laneRouteOf } from "../upload-limits"

// The editor plans an upload (lib/api.ts `planUpload`) by `laneRouteOf`, its
// copy of the rule the SDK's `uploads.upload` follows. Here the real SDK
// sends each file of a grid (sizes, types, thresholds, type tables, lanes)
// to stand-in routes, and the route it took is held equal to the editor's:
//  - the lane, where the editor plans the lane;
//  - a refusal over the lane's own limit, where the editor refuses with it;
//  - one request, or a refusal over the kind's direct limit, everywhere else.

const MIB = 1024 * 1024
const DIRECT = { image: 25 * MIB, audio: 50 * MIB, video: 95 * MIB, document: 25 * MIB }
const LANE_MAX = 10 * 1024 * MIB

class Client extends NodaroClientCore {
  readonly uploads = new UploadsResource(this)
}

type Taken = { readonly route: "lane" } | { readonly route: "direct" } | { readonly route: "refused"; readonly limitBytes: number | undefined }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

const STORED = { data: { url: "https://cdn/f", thumbnailUrl: null, assetId: "a1", category: "video", filename: "f", mimeType: "video/mp4", sizeBytes: 1, metadata: null, r2Key: "k" } }

/** A client whose requests answer `limits`, store a direct upload, and stop a lane at its start (recorded). */
function sdkWith(limits: unknown): { client: Client; sent: string[] } {
  const sent: string[] = []
  const client = new Client({
    baseUrl: "https://api.test",
    auth: { getToken: () => Promise.resolve("token") },
    fetch: ((input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url).pathname
      if (path === "/v1/uploads/limits") return Promise.resolve(json(limits))
      sent.push(path)
      if (path === "/v1/upload") return Promise.resolve(json(STORED))
      // The lane was chosen: stop it there with a refusal the SDK does not send elsewhere.
      return Promise.resolve(json({ error: { code: "validation_error", message: "stop" } }, 400))
    }) as typeof fetch,
  })
  return { client, sent }
}

/** No key is ever kept, so each file starts afresh. */
const NOTHING_KEPT = { load: () => null, save: () => undefined, clear: () => undefined }

async function routeTaken(client: Client, sent: string[], file: File): Promise<Taken> {
  sent.length = 0
  try {
    await client.uploads.upload(file, { resume: NOTHING_KEPT })
  } catch (err) {
    if (err instanceof FileTooLargeError && sent.length === 0) return { route: "refused", limitBytes: err.limitBytes }
  }
  if (sent[0] === "/v1/uploads/large/start") return { route: "lane" }
  if (sent[0] === "/v1/upload") return { route: "direct" }
  throw new Error(`unexpected requests: ${sent.join(", ")}`)
}

function fileOf(name: string, type: string, size: number): File {
  const file = new File(["x"], name, { type })
  Object.defineProperty(file, "size", { value: size })
  return file
}

const TABLES = {
  aliases: { "audio/x-m4a": "audio/mp4", "video/quicktime": "video/mp4" },
  extensions: { mp4: "video/mp4", m4a: "audio/mp4", mp3: "audio/mpeg", mkv: "video/x-matroska", png: "image/png" },
  uninformative: ["application/octet-stream"],
}

const LANES: Record<string, (threshold: number | null) => Record<string, unknown>> = {
  "open (video, audio)": (t) => ({ available: true, kinds: ["video", "audio"], maxBytes: LANE_MAX, maxDurationSeconds: 1800, ...(t === null ? {} : { thresholdBytes: t }) }),
  "open (video only)": (t) => ({ available: true, kinds: ["video"], maxBytes: LANE_MAX, maxDurationSeconds: 1800, ...(t === null ? {} : { thresholdBytes: t }) }),
  closed: (t) => ({ available: false, kinds: [], maxBytes: 0, ...(t === null ? {} : { thresholdBytes: t }) }),
}

function limitsBody(lane: Record<string, unknown>, tables: boolean) {
  return {
    data: {
      direct: {
        image: { maxBytes: DIRECT.image, mimeTypes: ["image/png", "image/jpeg"] },
        audio: { maxBytes: DIRECT.audio, mimeTypes: ["audio/mpeg", "audio/mp4", "audio/x-m4a"] },
        video: { maxBytes: DIRECT.video, mimeTypes: ["video/mp4", "video/quicktime"] },
        document: { maxBytes: DIRECT.document, mimeTypes: ["application/pdf"] },
      },
      large: lane,
      ...(tables ? { typeResolution: TABLES } : {}),
    },
  }
}

const FILES: readonly (readonly [string, string])[] = [
  ["clip.mp4", "video/mp4"],
  ["clip.mov", "video/quicktime"],
  ["song.mp3", "audio/mpeg"],
  ["take.m4a", "audio/x-m4a"],
  ["photo.png", "image/png"],
  ["film.mkv", "video/x-matroska"],
  ["clip.mp4", "application/octet-stream"],
  ["clip.mp4", ""],
  ["brief.pdf", "application/pdf"],
]
const SIZES = [10 * MIB, 50 * MIB + 1, 64 * MIB, 64 * MIB + 1, 95 * MIB, 95 * MIB + 1, 200 * MIB + 1, LANE_MAX, LANE_MAX + 1]
const THRESHOLDS = [null, 64 * MIB, 200 * MIB, 1.5]

describe("the editor's lane rule is the SDK's", () => {
  // The SDK sends an upload body by XMLHttpRequest where there is one; these stand-ins answer fetch.
  beforeEach(() => vi.stubGlobal("XMLHttpRequest", undefined))
  afterEach(() => vi.unstubAllGlobals())

  for (const [laneName, lane] of Object.entries(LANES)) {
    for (const threshold of THRESHOLDS) {
      for (const tables of [false, true]) {
        it(`lane ${laneName}, threshold ${threshold ?? "none"}, ${tables ? "with" : "without"} type tables`, async () => {
          const { client, sent } = sdkWith(limitsBody(lane(threshold), tables))
          const limits = await client.uploads.limits()
          const mismatches: string[] = []
          for (const [name, type] of FILES) {
            for (const size of SIZES) {
              const file = fileOf(name, type, size)
              const editor = laneRouteOf(file, limits)
              const sdk = await routeTaken(client, sent, file)
              const agrees =
                editor === null
                  ? sdk.route === "direct" || (sdk.route === "refused" && sdk.limitBytes !== LANE_MAX)
                  : editor.route === "lane"
                    ? sdk.route === "lane"
                    : sdk.route === "refused" && sdk.limitBytes === editor.limitBytes
              if (!agrees) mismatches.push(`${name} (${type || "no type"}) ${size}: editor ${JSON.stringify(editor)}, SDK ${JSON.stringify(sdk)}`)
            }
          }
          expect(mismatches).toEqual([])
        })
      }
    }
  }

  it("covers every route on the grid (the comparison is not vacuous)", async () => {
    const seen = new Set<string>()
    const { client, sent } = sdkWith(limitsBody(LANES["open (video, audio)"]!(64 * MIB), true))
    for (const [name, type] of FILES) {
      for (const size of SIZES) {
        const taken = await routeTaken(client, sent, fileOf(name, type, size))
        seen.add(taken.route === "refused" ? `refused:${taken.limitBytes === LANE_MAX ? "lane" : "direct"}` : taken.route)
      }
    }
    expect([...seen].sort()).toEqual(["direct", "lane", "refused:direct", "refused:lane"])
  })
})
