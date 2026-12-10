import { supabaseAuth, type Auth } from "@nodaro/sdk/core"
import { createClient as createSupabaseClient } from "./supabase"

/**
 * The SDK's session auth for the Supabase client in use now, one per client
 * (it remembers the token it last confirmed and whether a session was read).
 *
 * Every request the app sends takes its token from here: the SDK client
 * (`nodaro-client.ts`) and the plain `fetch` calls (`getAuthHeaders`,
 * `api.ts`). So both get what `supabaseAuth` does: a session that vanished
 * from storage with no event (the shared cookie removed by a sign-out on
 * another origin of the site) signs this browser out the next time a token is
 * asked for, instead of the app looking signed in while every request fails.
 */
const sessionAuths = new WeakMap<object, Auth>()
export function sessionAuth(): Auth {
  const supabase = createSupabaseClient()
  let auth = sessionAuths.get(supabase)
  if (!auth) {
    auth = supabaseAuth(supabase)
    sessionAuths.set(supabase, auth)
  }
  return auth
}

/** The token `getAuthHeaders` last put on a request: only a 401 to a request that carried it says anything about the session. */
let sentToken: string | null = null

/** The session's token for a plain `fetch`, or null for a guest. Never throws. */
export async function sessionToken(): Promise<string | null> {
  try {
    sentToken = await sessionAuth().getToken()
  } catch {
    sentToken = null
  }
  return sentToken
}

function bearerOf(input: RequestInfo | URL, init: RequestInit | undefined): string | null {
  try {
    const headers = init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined)
    const value = headers ? new Headers(headers).get("Authorization") : null
    return value?.startsWith("Bearer ") ? value.slice(7) : null
  } catch {
    return null
  }
}

let installed = false

/**
 * The one place that sees a 401 to a plain `fetch`: about 80 files build their
 * own request from `getAuthHeaders()` and never pass through the SDK client,
 * so a session that ended elsewhere (a sign-out on another device, an admin, a
 * deleted account) kept failing each of them until a manual sign-out.
 *
 * A 401 to a request that carried the session's own token (the one
 * `getAuthHeaders` last handed out: never another service's key or a request
 * with no token) is told to the SDK's session auth, which asks the auth
 * server once per token and removes a session the server no longer has from
 * this browser only. The response is returned as it came and is never held:
 * the caller's own handling of the 401 is unchanged.
 *
 * Called once, from `main.tsx`. Idempotent.
 */
export function installRefusedSessionCheck(target: { fetch: typeof fetch } = globalThis): void {
  if (installed) return
  installed = true
  const plain = target.fetch
  target.fetch = async function checked(this: unknown, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const response = await plain.call(this, input, init)
    if (response.status === 401 && sentToken && bearerOf(input, init) === sentToken) {
      void Promise.resolve(sessionAuth().tokenRejected?.(sentToken)).catch(() => undefined)
    }
    return response
  }
}

/** Test seam: forget the installed check and the token last sent. */
export function __resetRefusedSessionCheckForTests(): void {
  installed = false
  sentToken = null
}
