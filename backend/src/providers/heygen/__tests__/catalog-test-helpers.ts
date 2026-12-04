/**
 * Shared fixtures for the HeyGen catalog tests (catalog.test.ts — the fill /
 * delta / chunk behaviour; catalog-shared-store.test.ts — the Redis snapshot,
 * lock and convergence behaviour).
 */
import type { vi } from "vitest"

export function makeResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/**
 * Route `fetch` for /v3/avatars/looks by ownership: each ownership gets its
 * pages served in order (by call count), other URLs fall through to `other`.
 * The catalog fetches the account's own (private) looks and the public
 * presets as two streams, so tests describe both.
 */
export function routeLooks(
  fetchMock: ReturnType<typeof vi.fn>,
  pages: { private?: unknown[]; public?: unknown[] },
  other?: (url: string) => Response | Promise<Response>,
): void {
  const served = { private: 0, public: 0 }
  fetchMock.mockImplementation(async (input: unknown) => {
    const url = String(input)
    if (!url.includes("/v3/avatars/looks")) {
      if (other) return other(url)
      throw new Error("unexpected fetch: " + url)
    }
    const ownership = new URL(url).searchParams.get("ownership") === "private" ? "private" : "public"
    const list = pages[ownership] ?? [{ code: 0, message: "success", data: [] }]
    const page = list[Math.min(served[ownership], list.length - 1)]
    served[ownership]++
    return makeResponse(page)
  })
}

/** The real `setImmediate`, captured when this module loads — before any test
 *  calls `vi.useFakeTimers()`, which fakes the global one. */
const realSetImmediate = globalThis.setImmediate

/** Let every chain of already-resolved awaits run to its end (the store check,
 *  the refresh lock, a page and its failure are all microtasks; fake timers do
 *  not run those). A real macrotask runs only once the microtask queue is
 *  empty, so this drains it completely, however deep the chain. A fixed count
 *  of `await Promise.resolve()` cannot: how many turns one `await` of an async
 *  call costs is a V8 detail that differs between Node versions (the same
 *  chain took 22 turns on Node 26 and 24 on Node 22). Work that waits on a
 *  timer or on a promise a test still holds stays pending, as before. */
export async function settle(): Promise<void> {
  await new Promise<void>((resolve) => realSetImmediate(resolve))
}

/** One /v3/avatars/looks page holding a single photo-avatar look. */
export function lookPage(id: string, next?: string) {
  return {
    code: 0,
    message: "success",
    data: [{ id, avatar_type: "photo_avatar", name: id, gender: "Female", preview_image_url: `https://cdn.example.com/${id}.jpg` }],
    ...(next ? { next_token: next, has_more: true } : {}),
  }
}

/** The endpoint the voice catalog reads (HeyGen retired /v2/voices). */
export const VOICES_PATH = "/v3/models/audio/voices"

/** One public voice as GET /v3/models/audio/voices lists it; `over` replaces fields. */
export function rawVoice(id: string, over: Record<string, unknown> = {}) {
  return {
    voice_id: id,
    mode: "instant",
    name: id,
    language: "en",
    gender: "female",
    status: "ACTIVE",
    created_at: 1_760_000_000,
    preview_audio_url: `https://cdn.example.com/${id}.mp3`,
    tags: ["Calm"],
    locale: "en-US",
    ...over,
  }
}

/** One GET /v3/models/audio/voices page; `next` sets the cursor to the next page. */
export function voicePage(voices: readonly unknown[], next?: string) {
  return { data: voices, has_more: next !== undefined, next_token: next ?? null }
}
