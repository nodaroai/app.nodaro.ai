/**
 * The voices of the ElevenLabs account the deployment's key belongs to: its
 * cloned, generated (Voice Design) and professional voices, and the library
 * voices saved to it. What `GET /v1/voices/account` serves as "My ElevenLabs
 * voices", and what the voice lock's resolver (`lib/voice-gender.ts`) reads to
 * place one of them.
 *
 * Only where the key is the operator's own (`accountVoicesEnabled`): on a
 * self-hosted install those voices are the operator's to use; on the cloud the
 * key is the platform's, and its account's voices are no user's.
 *
 * Spoken through the existing direct path: a voice id of the key's own account
 * is a voice the provider has for that key, so text-to-speech takes it as is
 * (a deliberate pick, `voiceType: "custom"`, never replaced by a default).
 *
 * In-memory, 5-minute TTL (a voice cloned on ElevenLabs shows up soon), keyed
 * by the key (a key pasted on /setup is another account), stampede-safe. A
 * failed read lists nothing and is not cached.
 */
import { config, isCloud } from "./config.js"
import { ELEVENLABS_BASE_URL } from "../providers/elevenlabs/client.js"
import { providerFetch } from "../providers/egress.js"
import type { ElevenLabsVoice } from "./premade-voices.js"

const CACHE_TTL_MS = 5 * 60 * 1000
const PAGE_SIZE = 100
/** At most this many pages (100 voices each) are read: an account's own voices, not a library. */
export const ACCOUNT_VOICES_MAX_PAGES = 5

interface RawAccountVoice {
  voice_id: string
  name: string
  preview_url?: string | null
  category?: string
  description?: string | null
  labels?: Record<string, string> | null
}

interface RawAccountVoicesPage {
  voices?: RawAccountVoice[]
  has_more?: boolean
  next_page_token?: string | null
}

let cached: { key: string; voices: readonly ElevenLabsVoice[]; at: number } | null = null
let inflight: { key: string; promise: Promise<readonly ElevenLabsVoice[]> } | null = null

/** True when the key's own account voices are listed here (see `ELEVENLABS_ACCOUNT_VOICES`). */
export function accountVoicesEnabled(): boolean {
  if (!config.ELEVENLABS_API_KEY) return false
  const mode = config.ELEVENLABS_ACCOUNT_VOICES
  if (mode === "on") return true
  if (mode === "off") return false
  return !isCloud()
}

function toVoice(v: RawAccountVoice): ElevenLabsVoice {
  const labels = v.labels ?? {}
  return {
    voice_id: v.voice_id,
    name: v.name,
    preview_url: v.preview_url ?? "",
    gender: labels.gender ?? "",
    accent: labels.accent ?? "",
    age: labels.age ?? "",
    description: labels.description ?? v.description ?? "",
    use_case: labels.use_case ?? "",
    category: v.category ?? "",
  }
}

async function fetchAccountVoices(key: string): Promise<ElevenLabsVoice[]> {
  const voices: ElevenLabsVoice[] = []
  let token: string | undefined
  for (let page = 0; page < ACCOUNT_VOICES_MAX_PAGES; page++) {
    const qs = new URLSearchParams({ page_size: String(PAGE_SIZE) })
    if (token) qs.set("next_page_token", token)
    // Through the egress funnel like every provider call; a catalog read, no
    // billing model, so it takes no concurrency slot.
    const res = await providerFetch(
      { provider: "elevenlabs", operation: "voices.account", modelKey: null, body: undefined, dimensions: {} },
      `${ELEVENLABS_BASE_URL}/v2/voices?${qs.toString()}`,
      { headers: { "xi-api-key": key, Accept: "application/json" } },
    )
    if (!res.ok) throw new Error(`ElevenLabs API error: ${res.status}`)
    const data = (await res.json()) as RawAccountVoicesPage
    // The account's premade voices are the catalog `GET /v1/voices` already lists.
    voices.push(...(data.voices ?? []).filter((v) => v.category !== "premade").map(toVoice))
    if (!data.has_more || !data.next_page_token) break
    token = data.next_page_token
  }
  return voices
}

/** The key's own account voices, or none where they are not listed (`accountVoicesEnabled`) or could not be read. */
export async function getAccountVoices(): Promise<readonly ElevenLabsVoice[]> {
  if (!accountVoicesEnabled()) return []
  const key = config.ELEVENLABS_API_KEY

  if (cached && cached.key === key && Date.now() - cached.at < CACHE_TTL_MS) return cached.voices
  if (inflight && inflight.key === key) return inflight.promise

  const promise = fetchAccountVoices(key)
    .then((voices) => {
      cached = { key, voices, at: Date.now() }
      return voices as readonly ElevenLabsVoice[]
    })
    .catch((err: unknown) => {
      console.error("[voices/account] could not read the account's voices:", (err as Error).message)
      return [] as readonly ElevenLabsVoice[]
    })
    .finally(() => {
      if (inflight?.promise === promise) inflight = null
    })
  inflight = { key, promise }
  return promise
}
