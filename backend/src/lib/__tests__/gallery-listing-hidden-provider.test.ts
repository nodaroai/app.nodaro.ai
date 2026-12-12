import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// ---------------------------------------------------------------------------
// A gallery card's `model` on a deployment that hides its provider details
// (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the job's own model
// choice, never the column that names what served it. With the variable
// unset, a job whose input names no model still reads that column, as before.
// ---------------------------------------------------------------------------

const db = vi.hoisted(() => ({
  selects: [] as string[],
  rows: [] as Array<Record<string, unknown>>,
}))
vi.mock("@/lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  const proxy: unknown = new Proxy(chain, {
    get(_t, prop) {
      if (prop === "then") {
        return (resolve: (v: unknown) => void) => {
          // The count query selects `id` with head:true; the page query selects the job columns.
          const last = db.selects[db.selects.length - 1] ?? ""
          resolve(last.startsWith("id,") ? { data: db.rows, error: null } : { data: null, error: null, count: db.rows.length })
        }
      }
      return (...args: unknown[]) => {
        if (prop === "select") db.selects.push(String(args[0]))
        return proxy
      }
    },
  })
  return { supabase: { from: () => proxy } }
})

import { readGalleryPage } from "../gallery-listing.js"
import { OWNER_VIEW_MODERATION } from "../gallery-moderation.js"
import { setTitleColumnPresentForTests } from "../jobs-title-column.js"

function job(id: string, inputProvider: string | undefined, servedBy: string | null) {
  return {
    id,
    job_type: "generate-image",
    input_data: { prompt: "a lighthouse at dusk", ...(inputProvider ? { provider: inputProvider } : {}) },
    output_data: { imageUrl: `https://r2/${id}.png` },
    completed_at: "2026-11-09T06:00:00.000Z",
    user_id: "00000000-0000-4000-8000-000000000001",
    provider: servedBy,
    title: null,
  }
}

async function models(): Promise<Array<[string, string | null]>> {
  db.rows = [job("chosen", "gpt-image", "kie"), job("served", undefined, "kie"), job("none", undefined, null)]
  const page = await readGalleryPage({ limit: 10, includePrivate: false, moderation: OWNER_VIEW_MODERATION })
  return page.rows.map((row) => [row.item.id, row.item.model])
}

beforeEach(() => {
  db.selects = []
  db.rows = []
  setTitleColumnPresentForTests(true)
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("readGalleryPage — a card's model", () => {
  it("unset: the job's own model choice, else the column that served it", async () => {
    expect(await models()).toEqual([
      ["chosen", "gpt-image"],
      ["served", "kie"],
      ["none", null],
    ])
  })

  it("hidden: the job's own model choice only; a job with none reads null", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(await models()).toEqual([
      ["chosen", "gpt-image"],
      ["served", null],
      ["none", null],
    ])
  })
})
