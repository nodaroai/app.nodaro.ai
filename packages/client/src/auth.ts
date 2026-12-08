/**
 * Auth provides the token used for `Authorization: Bearer <token>` on each request.
 * Implementations:
 *   - StaticTokenAuth — fixed string (server-side, OAuth access token, API token)
 *   - CallbackAuth    — caller-supplied async function (BYO logic)
 *   - supabaseAuth    — pulls JWT from a Supabase client live (browser frontends)
 */
export interface Auth {
  /** Returns the current Bearer token, or null if not authenticated. */
  getToken(): Promise<string | null>
  /**
   * Optional. The client calls it when the platform answered 401 to a request
   * that carried `token`, before the `UnauthorizedError` is thrown (and waits
   * for it, {@link TOKEN_REJECTED_WAIT_MS} at most). An implementation that
   * can tell a session that ended from any other refusal drops the session
   * here, so the app shows signed out instead of sending the same dead token
   * again. It must not throw. `supabaseAuth` implements it.
   */
  tokenRejected?(token: string): Promise<void>
}

/** The longest a request waits on {@link Auth.tokenRejected} before its 401 is thrown. */
export const TOKEN_REJECTED_WAIT_MS = 5_000

export class StaticTokenAuth implements Auth {
  constructor(private token: string) {}
  async getToken() {
    return this.token
  }
}

export class CallbackAuth implements Auth {
  constructor(private fn: () => string | null | Promise<string | null>) {}
  async getToken() {
    return this.fn()
  }
}

interface SupabaseLikeClient {
  auth: {
    getSession(): Promise<{ data: { session: { access_token: string } | null } }>
    /** Asks the auth server who the stored session is. Absent on a client that cannot ask: nothing is confirmed then. */
    getUser?(): Promise<{ error?: unknown } | null | undefined>
    signOut?(options: { scope: "local" }): Promise<unknown>
  }
}

/**
 * The auth server's answers that mean the stored session can never work
 * again: its row is gone (signed out from another product or device, ended by
 * an admin) or its account is. Anything else (a network failure, a rate
 * limit, a server error) says nothing about the session, which is kept.
 */
const ENDED_SESSION_CODES: ReadonlySet<string> = new Set(["session_not_found", "user_not_found"])

function sessionEnded(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const { name, code } = error as { name?: unknown; code?: unknown }
  return name === "AuthSessionMissingError" || (typeof code === "string" && ENDED_SESSION_CODES.has(code))
}

/**
 * After the platform refused `token`: asks the auth server whether the stored
 * session still exists and, when it does not, removes it from this browser
 * only (`scope: "local"`: never another account's or another device's
 * session), which tells every `onAuthStateChange` listener `SIGNED_OUT`.
 *
 * Nothing is asked when the stored session is no longer the refused one (it
 * was refreshed, replaced or removed meanwhile: the next request carries the
 * new one). Resolves when done and never throws.
 */
export async function confirmSupabaseSession(supabase: SupabaseLikeClient, token: string): Promise<void> {
  try {
    const { getUser, signOut } = supabase.auth
    if (!getUser) return
    const { data } = await supabase.auth.getSession()
    if (data.session?.access_token !== token) return
    const answer = await getUser.call(supabase.auth)
    // auth-js removes a session the server no longer has by itself; an older
    // one, and an account that is gone, leave it stored.
    if (sessionEnded(answer?.error)) await signOut?.call(supabase.auth, { scope: "local" })
  } catch {
    // The check could not run; the session is kept and the 401 stands.
  }
}

/**
 * Pulls a JWT from a Supabase v2 client. Caller supplies their own supabase.
 *
 * A token the platform refuses is confirmed with the auth server, once per
 * token ({@link confirmSupabaseSession}): a session that ended elsewhere signs
 * this browser out instead of failing every request until a manual sign-out.
 */
export function supabaseAuth(supabase: SupabaseLikeClient): Auth {
  let checked: { readonly token: string; readonly done: Promise<void> } | undefined
  return {
    async getToken() {
      const { data } = await supabase.auth.getSession()
      return data.session?.access_token ?? null
    },
    tokenRejected(token) {
      if (checked?.token !== token) checked = { token, done: confirmSupabaseSession(supabase, token) }
      return checked.done
    },
  }
}
