/**
 * The client core: configuration, auth, the request transport and the
 * account-identity calls — everything a resource needs, and none of the
 * resources themselves.
 *
 * {@link NodaroClient} (`createClient`) extends it with every resource. An app
 * that uses only a few resources can extend it with just those, so it loads
 * (and its tests depend on) only the resource modules it actually uses:
 *
 *   class AppClient extends NodaroClientCore {
 *     readonly jobs = new JobsResource(this)
 *     readonly nodes = new NodesResource(this) // needs `jobs` on the same client
 *   }
 *
 * A resource that calls another one through the client says so in its
 * constructor type (`NodesResource` takes a core that also has `jobs`), so a
 * client missing it fails to compile rather than at run time.
 */
import { readBinaryResponse } from "./binary-response.js"
import { canReportUploadProgress, xhrFetch, type UploadProgressListener } from "./xhr-transport.js"
import {
  DEFAULT_UPLOAD_ANSWER_TIMEOUT_MS,
  DEFAULT_UPLOAD_STALL_TIMEOUT_MS,
  sendCountedBody,
  UploadClock,
} from "./upload-transport.js"
import { JobTimeoutError, NotFoundError, throwFromResponse } from "./errors.js"
import {
  firstCopyInProgress,
  givenKey,
  IDEMPOTENCY_HEADER,
  KEY_PROOF_PATH,
  KEY_PROOF_RETRY_MS,
  KEY_PROOF_WAIT_MS,
  KEYED_RESEND_WAIT_MS,
  needsKeyProof,
  newIdempotencyKey,
  takesDefaultKey,
  withKey,
} from "./idempotency.js"
import { repeatOf, RESULT_READ_WAIT_MS, type JobState } from "./result-routes.js"
import { DEFAULT_TIMEOUT_MS, routeTimeLimitMs } from "./route-time-limits.js"
import { TOKEN_REJECTED_WAIT_MS, type Auth } from "./auth.js"
import { abortableSleep } from "./upload-key.js"
import type { DeveloperAppKind, DeveloperAppScope } from "./resources/developer-apps.js"
import { WORKSPACE_HEADER, type MeOrganizations } from "@nodaro/shared/organizations"

/** Replaced at build time by tsup `define` from package.json. The fallback
 *  keeps `tsx`/vitest runs of the source working, where no define applies. */
declare const __SDK_VERSION__: string | undefined
const SDK_VERSION = typeof __SDK_VERSION__ === "string" ? __SDK_VERSION__ : "0.0.0-dev"

/**
 * Identifies the calling package to the backend, which records it as the job's
 * provenance (`jobs.source` / `source_detail`) so an operator can tell a CLI
 * run from an SDK integration from a browser session.
 *
 * Only `sdk/…` and `cli/…` are honoured server-side; anything else is ignored
 * rather than trusted, since this is an unauthenticated header.
 */
export const CLIENT_HEADER = "X-Nodaro-Client"

/**
 * In a browser the header is redundant AND a liability, so it is not sent.
 *
 * Redundant: the browser already sends `Origin`, which names the actual product
 * (`studio.nodaro.ai`) rather than merely the library it used — and the backend
 * deliberately prefers Origin over this header, so a browser-sent value is
 * discarded on arrival.
 *
 * A liability: `X-Nodaro-Client` is not a CORS-safelisted request header, so a
 * browser sending it requires an exact match in the server's
 * `Access-Control-Allow-Headers`. Any deployment whose backend predates that
 * allowlist entry would fail the PREFLIGHT — breaking every API call from the
 * app, not just its provenance. Self-hosted and lagging deployments make that a
 * real risk, and nothing in a browser app would reveal the cause.
 *
 * An EXPLICIT `clientLabel` is always sent regardless: a caller that names
 * itself has opted in deliberately, and that intent outranks this default.
 */
const isBrowser = (): boolean => typeof window !== "undefined" && typeof window.document !== "undefined"

export interface ClientOptions {
  /** Backend base URL, e.g. "https://nodaro.example.com" or empty string for same-origin. */
  baseUrl: string
  /** Auth provider. Use StaticTokenAuth, supabaseAuth, or CallbackAuth. */
  auth: Auth
  /** Optional fetch override (for tests or custom transports). */
  fetch?: typeof fetch
  /**
   * Request timeout in ms, counted from the start of the request, for every
   * call. Default 60s, except for the calls whose server-side work may take
   * longer: those wait their own limit (see the SDK reference's "Time
   * limits"). Set it to hold every call, those included, to one limit. A
   * `timeoutMs` passed to a single call wins over both.
   *
   * A request that carries a file (`uploads.upload`, `uploads.uploadLarge`,
   * `uploads.uploadJson` and every other multipart call) is not held to it by
   * default: it is cut only when its bytes stop moving
   * ({@link uploadStallTimeoutMs}), and the server then has
   * {@link uploadAnswerTimeoutMs} to answer. Setting `timeoutMs` yourself
   * keeps such a request to it as before: a limit from the start (restarted
   * by the bytes going up when you pass an upload's `onProgress` in a
   * browser).
   */
  timeoutMs?: number
  /**
   * An upload is cut when none of its bytes have been sent for this long, in
   * ms. Default 60s. Applies to every request that carries a file, unless
   * `timeoutMs` is set (see {@link timeoutMs}); a part of a large upload
   * (`uploads.uploadLarge`) that stalls is tried again.
   */
  uploadStallTimeoutMs?: number
  /**
   * How long the server has to answer once the last byte of an upload is sent,
   * in ms. Default 5 minutes: a large video may be remuxed, converted and
   * thumbnailed before the answer. Also the wait for `uploads.uploadLarge`'s
   * final step, which does that work on the stored file.
   */
  uploadAnswerTimeoutMs?: number
  /**
   * Overrides the `X-Nodaro-Client` label. Defaults to `sdk/<version>`.
   *
   * Exists for `@nodaro/cli`, which is a wrapper AROUND this SDK: without an
   * override every CLI invocation would be recorded as an SDK call and the two
   * surfaces could never be told apart.
   */
  clientLabel?: string
  /**
   * The workspace every request acts in — sent as `X-Nodaro-Workspace`.
   *
   * It selects which workspace a LIST reads from and where a CREATE lands.
   * It never authorizes: reading, updating, deleting or running an
   * identified object is decided by that object's own workspace, so a
   * forgotten header cannot hide work and a forged one cannot reach anyone
   * else's. Omit it to work in the caller's personal space.
   *
   * Prefer {@link NodaroClient.withWorkspace} for anything short-lived — one
   * client per workspace, no shared mutable selection to get wrong.
   */
  workspaceId?: string
}

interface RequestOptions {
  body?: unknown
  query?: Record<string, string | number | boolean | undefined>
  /**
   * Extra headers. A `POST` without an `Idempotency-Key` here is given one of
   * its own, so a request that reaches the server twice starts one job: see
   * `idempotency.ts`.
   */
  headers?: Record<string, string>
  signal?: AbortSignal
  /**
   * This request's timeout in ms, in place of the client's `timeoutMs`. Like
   * the client's own when set explicitly, it holds a body-carrying request to
   * a limit from the start.
   */
  timeoutMs?: number
  /**
   * Times this request as an upload (the stall limit while its body goes up,
   * then the answer allowance) though its body is JSON: for a large document.
   * A `FormData` body is always timed so.
   */
  upload?: boolean
  /**
   * Called with the request body's bytes sent so far and its total size (0
   * when the runtime cannot tell) as the body goes up. `fetch` cannot report
   * that, so where `XMLHttpRequest` exists (a browser) the request is sent
   * with it instead: the same URL, method, headers, body, abort and typed
   * errors, but a `fetch` given to the client is not called for it. Where
   * `XMLHttpRequest` is missing (Node), it is never called. How the request is
   * timed is the same with or without it; see {@link ClientOptions.timeoutMs}.
   */
  onUploadProgress?: UploadProgressListener
}

/**
 * The authenticated user's canonical identity (`GET /v1/me`). A token-
 * introspection primitive: any valid bearer token (first-party Supabase JWT or
 * a developer-app OAuth token) resolves to its owner's identity. Mirrors the
 * `profiles` identity columns server-side — the route is the source of truth.
 */
export interface UserIdentity {
  /** Nodaro user id (= the Supabase auth user id). */
  readonly id: string
  readonly email: string
  /** Human-readable display name (from `profiles.full_name`); `null` if unset. */
  readonly displayName: string | null
  /** Avatar URL; `null` if unset. */
  readonly avatarUrl: string | null
  /** Subscription tier (e.g. "free", "pro"). */
  readonly tier: string
  /**
   * Whether the user holds an admin role. DESCRIPTIVE only — use it to decide
   * whether to render admin surfaces without capability-probing an admin
   * endpoint; every admin API stays enforced server-side regardless.
   */
  readonly isAdmin: boolean
}

/**
 * An app the user let into their account through OAuth (`GET
 * /v1/me/connected-apps`): a developer app, an AI assistant's MCP connector, or
 * a self-hosted install. One entry per grant still in force.
 */
export interface ConnectedApp {
  /** The grant's id — what {@link NodaroClient.revokeConnectedApp} takes. */
  readonly authorizationId: string
  /** The app's name; `null` if it has none. A `dynamic_mcp` client chose its own. */
  readonly name: string | null
  /**
   * How the app came to exist: `user` (a developer app someone registered),
   * `first_party_mcp`, `dynamic_mcp` (an MCP client that registered itself) or
   * `community_instance` (a self-hosted install).
   */
  readonly kind: DeveloperAppKind | (string & {})
  readonly homepageUrl: string | null
  /** The scopes this grant holds. */
  readonly scopes: readonly DeveloperAppScope[]
  /** When the user granted access (ISO 8601). */
  readonly connectedAt: string
  /** The latest use of any token issued under the grant; `null` if never used. */
  readonly lastUsedAt: string | null
  /**
   * `"assertion_exchange"` when the app obtained this grant through the MCP
   * assertion exchange — a deployment's own application getting tokens for
   * the user from its sign-in, with no consent screen. Absent on every grant
   * the user approved on a consent screen.
   */
  readonly grantedBy?: "assertion_exchange"
}

export class NodaroClientCore {
  readonly baseUrl: string
  readonly auth: Auth
  readonly timeoutMs: number
  /** No bytes of an upload sent for this long cuts it (ms); see {@link ClientOptions.uploadStallTimeoutMs}. */
  readonly uploadStallTimeoutMs: number
  /** The server's time to answer once an upload's last byte is sent (ms); see {@link ClientOptions.uploadAnswerTimeoutMs}. */
  readonly uploadAnswerTimeoutMs: number
  /** Whether `timeoutMs` was given (it then holds uploads to a limit from the start). */
  private readonly timeoutMsExplicit: boolean
  /** Value sent as `X-Nodaro-Client`; recorded by the backend as job provenance. */
  readonly clientLabel: string
  /** Whether to actually send it — see the note on {@link CLIENT_HEADER}. */
  private readonly sendClientHeader: boolean
  private readonly fetchOverride: typeof fetch | undefined
  /** What is known of the server taking the SDK's own key, where it must be known first (shared by `withWorkspace`). */
  private keyProof: { answer?: Promise<boolean>; expiresAt?: number } = {}

  /**
   * Resolved lazily so consumers can swap `globalThis.fetch` after the
   * client has been constructed (e.g. test mocks). Always rebound to the
   * global object — native fetch throws "Illegal invocation" when its
   * `this` is anything else.
   */
  get fetch(): typeof fetch {
    return this.fetchOverride ?? globalThis.fetch.bind(globalThis)
  }

  /** The workspace this client acts in; undefined = the personal space. */
  readonly workspaceId: string | undefined

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "")  // strip trailing slash
    this.auth = opts.auth
    this.fetchOverride = opts.fetch
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.timeoutMsExplicit = opts.timeoutMs !== undefined
    this.uploadStallTimeoutMs = opts.uploadStallTimeoutMs ?? DEFAULT_UPLOAD_STALL_TIMEOUT_MS
    this.uploadAnswerTimeoutMs = opts.uploadAnswerTimeoutMs ?? DEFAULT_UPLOAD_ANSWER_TIMEOUT_MS
    this.clientLabel = opts.clientLabel ?? `sdk/${SDK_VERSION}`
    this.workspaceId = opts.workspaceId
    // Explicit label = deliberate opt-in, always sent. The default is suppressed
    // in browsers — see the note on CLIENT_HEADER.
    this.sendClientHeader = opts.clientLabel !== undefined || !isBrowser()
  }

  /**
   * Sends a request, a `POST` with an `Idempotency-Key` of its own unless the
   * caller gave one or its route takes none (see `idempotency.ts`). An error
   * of a call that had a key carries it (`idempotencyKeyOf(err)`), so the
   * caller can make the same call again under it.
   */
  private async send<T>(
    method: string,
    path: string,
    options: RequestOptions,
    read: (res: Response) => Promise<T>,
  ): Promise<T> {
    const given = givenKey(options.body, options.headers)
    if (given !== undefined) return this.sendKeyed(method, path, options, read, given, false)
    if (!takesDefaultKey(method, path, options.body)) return this.transmit(method, path, options, read)
    // A call aborted meanwhile stops waiting at once; `transmit` then throws the caller's reason.
    if (needsKeyProof(method, path, options.body, this.baseUrl) && !(await this.serverTakesKey(options.signal))) {
      return this.transmit(method, path, options, read)
    }
    const key = newIdempotencyKey()
    return this.sendKeyed(method, path, { ...options, headers: { ...options.headers, [IDEMPOTENCY_HEADER]: key } }, read, key, true)
  }

  /**
   * Sends a call that has a key. Under a key made for this one call
   * (`ownKey`), an answer that the server is still taking in another copy of
   * it (`firstCopyInProgress`) is waited out: the call is sent again under the
   * same key, within its one time limit.
   */
  private async sendKeyed<T>(
    method: string,
    path: string,
    options: RequestOptions,
    read: (res: Response) => Promise<T>,
    key: string,
    ownKey: boolean,
  ): Promise<T> {
    const deadline = Date.now() + this.timeLimitMs(method, path, options)
    let attempt = options
    for (;;) {
      try {
        const answer = await this.transmit(method, path, attempt, read)
        return await this.resultOf(method, path, options, answer, deadline)
      } catch (err) {
        const left = deadline - Date.now() - KEYED_RESEND_WAIT_MS
        if (!ownKey || left <= 0 || !firstCopyInProgress(err)) throw key ? withKey(err, key, options.signal) : err
        await abortableSleep(KEYED_RESEND_WAIT_MS, options.signal)
        attempt = { ...options, timeoutMs: left }
      }
    }
  }

  /**
   * What a keyed call resolves to: the server's answer, except to a repeat on
   * a route that answers with its result (`repeatOf`). The server then names
   * the job the first copy started, and the call resolves to that job's
   * result, read as soon as it is there, within the call's one time limit.
   */
  private async resultOf<T>(method: string, path: string, options: RequestOptions, answer: T, deadline: number): Promise<T> {
    const repeat = repeatOf(method, path, options.body, answer)
    if (!repeat) return answer
    const { jobId } = repeat
    const { signal } = options
    const timedOut = (): JobTimeoutError =>
      new JobTimeoutError("The job of this request has no result yet", jobId, this.timeLimitMs(method, path, options))
    for (;;) {
      const left = deadline - Date.now()
      if (left <= 0) throw timedOut()
      const job = await this.transmit("GET", `/v1/jobs/${encodeURIComponent(jobId)}/status`, { signal, timeoutMs: left }, async (res) =>
        ((await res.json()) as { data: JobState }).data,
      ).catch((err: unknown) => {
        // Cut by this call's own limit, not by its caller.
        throw (err as { name?: unknown } | null)?.name === "AbortError" && !signal?.aborted ? timedOut() : err
      })
      const result = repeat.answerFrom(job)
      if (result !== undefined) return result as T
      await abortableSleep(Math.min(RESULT_READ_WAIT_MS, Math.max(0, deadline - Date.now())), signal)
    }
  }

  /**
   * Whether the server is new enough for a key it was not asked about (see
   * `needsKeyProof`): it answers {@link KEY_PROOF_PATH}, which is newer than
   * all such a key needs. Asked once per client; a "no" for want of an answer
   * is asked again after a while. Never rejects.
   */
  private serverTakesKey(signal: AbortSignal | undefined): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false)
    const proof = this.keyProof
    if (!proof.answer || (proof.expiresAt !== undefined && proof.expiresAt <= Date.now())) {
      proof.expiresAt = undefined
      const timeoutMs = Math.min(this.timeoutMs, KEY_PROOF_WAIT_MS)
      // Read as the JSON it is: a page served for any path is no answer.
      proof.answer = this.transmit("GET", KEY_PROOF_PATH, { timeoutMs }, async (res) => {
        await res.json()
        return true
      }).catch((err: unknown) => {
        if (!(err instanceof NotFoundError)) proof.expiresAt = Date.now() + KEY_PROOF_RETRY_MS
        return false
      })
    }
    const answer = proof.answer
    if (!signal) return answer
    return new Promise<boolean>((resolve) => {
      const stop = (): void => resolve(false)
      signal.addEventListener("abort", stop, { once: true })
      void answer.then((yes) => {
        signal.removeEventListener("abort", stop)
        resolve(yes)
      })
    })
  }

  /**
   * A request's time limit: one given for this call, then one given to the
   * client, then the route's own (route-time-limits.ts), then the default.
   */
  private timeLimitMs(method: string, path: string, options: RequestOptions): number {
    return options.timeoutMs ?? (this.timeoutMsExplicit ? this.timeoutMs : routeTimeLimitMs(method, path) ?? this.timeoutMs)
  }

  /**
   * The transport: build the request, send it, throw the typed error on a
   * non-2xx via {@link throwFromResponse}, then read the body via `read` — all
   * inside the abort timer, so `timeoutMs` bounds the body download too (a
   * stalled CSV stream aborts, it does not hang forever). Both the JSON path
   * ({@link request}) and the text path ({@link requestText}) go through here.
   *
   * A request that carries a file is timed by {@link UploadClock} instead
   * (see `upload-transport.ts`), unless a `timeoutMs` was set explicitly.
   */
  private async transmit<T>(
    method: string,
    path: string,
    options: RequestOptions,
    read: (res: Response) => Promise<T>,
  ): Promise<T> {
    const url = this.buildUrl(path, options.query)

    const token = await this.auth.getToken()
    // A `FormData` body is a multipart upload: let the runtime set
    // `Content-Type: multipart/form-data; boundary=…` itself (a manual JSON
    // content-type corrupts the boundary), and send the body as-is rather than
    // JSON-stringifying it. Every other body stays JSON, exactly as before.
    const isFormData =
      typeof FormData !== "undefined" && options.body instanceof FormData
    const headers: Record<string, string> = {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(this.sendClientHeader ? { [CLIENT_HEADER]: this.clientLabel } : {}),
      // Before per-request headers: a resource that needs to reach outside
      // this client's workspace says so explicitly and wins.
      ...(this.workspaceId ? { [WORKSPACE_HEADER]: this.workspaceId } : {}),
      ...(options.headers ?? {}),
    }
    if (token) headers["Authorization"] = `Bearer ${token}`

    const ac = new AbortController()
    const timeoutMs = this.timeLimitMs(method, path, options)
    // Only a limit given for this call or to the client takes a file-carrying
    // request off its upload timing.
    const explicitTimeout = options.timeoutMs !== undefined || this.timeoutMsExplicit
    const carriesUpload = isFormData || (options.upload === true && options.body !== undefined)
    const clock = carriesUpload && !explicitTimeout
      ? new UploadClock(() => ac.abort(), this.uploadStallTimeoutMs, this.uploadAnswerTimeoutMs)
      : undefined
    let timeoutId = clock ? undefined : setTimeout(() => ac.abort(), timeoutMs)
    const abort = () => ac.abort(options.signal?.reason)
    options.signal?.addEventListener("abort", abort, { once: true })
    if (options.signal?.aborted) abort()

    try {
      ac.signal.throwIfAborted()
      const init = {
        method,
        headers,
        body:
          options.body === undefined
            ? undefined
            : isFormData
              ? (options.body as FormData)
              : JSON.stringify(options.body),
        signal: ac.signal,
      }
      const onUploadProgress = options.onUploadProgress
      const res = clock
        ? await sendCountedBody(
            { url, method, headers, body: init.body!, signal: ac.signal },
            {
              clock,
              fetch: this.fetch,
              ownFetch: this.fetchOverride === undefined,
              stream: true,
              answerMs: this.uploadAnswerTimeoutMs,
              ...(onUploadProgress ? { onProgress: onUploadProgress } : {}),
            },
          )
        : onUploadProgress && canReportUploadProgress()
        ? await xhrFetch(url, init, (loaded, total) => {
            // Bytes are moving: the timeout starts again from them.
            clearTimeout(timeoutId)
            timeoutId = setTimeout(() => ac.abort(), timeoutMs)
            onUploadProgress(loaded, total)
          })
        : await this.fetch(url, init)

      if (!res.ok) {
        if (res.status === 401 && token) await this.tokenRejected(token)
        let errBody: Record<string, unknown> = {}
        try {
          errBody = await res.json() as Record<string, unknown>
        } catch {
          // Empty/non-JSON body — fall through with empty errBody
        }
        throwFromResponse(res.status, errBody, res.headers)
      }

      return await read(res)
    } finally {
      clock?.stop()
      clearTimeout(timeoutId)
      options.signal?.removeEventListener("abort", abort)
    }
  }

  /**
   * A 401 to a request that carried `token`: the auth provider is told
   * ({@link Auth.tokenRejected}) and waited for, briefly, so a session that
   * ended is already dropped when the caller sees the `UnauthorizedError`.
   * Never throws and never outlasts {@link TOKEN_REJECTED_WAIT_MS}.
   */
  private async tokenRejected(token: string): Promise<void> {
    if (!this.auth.tokenRejected) return
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        this.auth.tokenRejected(token),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, TOKEN_REJECTED_WAIT_MS)
        }),
      ])
    } catch {
      // The provider's own failure changes nothing about the 401.
    } finally {
      clearTimeout(timer)
    }
  }

  /** Authenticated, bounded binary reads through the normal timeout/error transport. */
  async requestBytes(method: string, path: string, options: RequestOptions & { maxBytes: number }): Promise<ArrayBuffer> {
    if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1) throw new Error("maxBytes must be a positive integer")
    return this.send(method, path, options, (response) => readBinaryResponse(response, options.maxBytes))
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    return this.send(method, path, options, async (res) =>
      // 204 No Content
      res.status === 204 ? (undefined as T) : ((await res.json()) as T),
    )
  }

  /**
   * Like {@link request}, for endpoints that answer text (CSV exports). Errors
   * are still the JSON envelope and throw the same typed errors, and the read is
   * bounded by the same timeout as the request.
   */
  async requestText(method: string, path: string, options: RequestOptions = {}): Promise<string> {
    return this.send(method, path, options, (res) => res.text())
  }

  /**
   * `GET /v1/me` → the authenticated user's identity (see {@link UserIdentity}).
   * Unwraps the `{ data }` envelope. Throws `UnauthorizedError` (401) when the
   * token is missing/invalid, and the SDK's other typed errors as usual.
   *
   * On an instance with organizations it also carries what the caller belongs
   * to. THREE states, and collapsing them is wrong in a way users feel: the
   * organization fields ABSENT means this instance has no organizations at
   * all; present and empty means the account belongs to none; and
   * `organizationsUnavailable` means the lookup failed — keep whatever
   * selection you already had rather than concluding the person was removed
   * from everything.
   */
  async me(): Promise<UserIdentity & MeOrganizations> {
    const res = await this.request<{ data: UserIdentity & MeOrganizations }>("GET", "/v1/me")
    return res.data
  }

  /**
   * `GET /v1/me/connected-apps` → every app with access to the signed-in
   * user's account (see {@link ConnectedApp}), newest grant first.
   *
   * **A signed-in browser session only.** The route answers a Supabase
   * session token (`supabaseAuth(…)`, `createSharedSupabaseClient`, or a
   * `StaticTokenAuth` holding one) and refuses every other credential with
   * `UnauthorizedError` ("Sign in required"): an app token or an API key must
   * not list the grants it lives under. Build your "Connected apps" settings
   * screen on this; a server-side integration cannot call it.
   */
  async connectedApps(): Promise<ConnectedApp[]> {
    const res = await this.request<{ apps: ConnectedApp[] }>("GET", "/v1/me/connected-apps")
    return res.apps
  }

  /**
   * `POST /v1/me/connected-apps/:authorizationId/revoke` — ends an app's
   * access: the grant and every token issued under it, at once (the app's next
   * call is a 401). Resolves when done.
   *
   * A signed-in browser session only, like {@link connectedApps}. Throws
   * `NotFoundError` when the grant is not the user's or is already revoked.
   */
  async revokeConnectedApp(authorizationId: string): Promise<void> {
    await this.request("POST", `/v1/me/connected-apps/${encodeURIComponent(authorizationId)}/revoke`)
  }

  /**
   * `POST /v1/me/account/erase` — deletes the signed-in user's account and
   * everything in it, for good; it cannot be undone. `confirm` must be exactly
   * `"DELETE"`. A live subscription is cancelled first, without proration.
   *
   * A signed-in browser session only, like {@link connectedApps}: an API key,
   * an app token or an MCP session gets `UnauthorizedError`, so no
   * integration or AI agent can delete the account it acts for. Throws
   * `NodaroError`: 400 `confirmation_mismatch` for another `confirm`, 409 for
   * an administrator account or one that must stay for now (contact support),
   * 503 `erase_stopped` when it could not finish (call it again).
   * A second call resolves with `already_erased`.
   */
  async deleteMyAccount(input: { confirm: "DELETE" }): Promise<{ status: "erased" | "erased_with_problems" | "already_erased" }> {
    const res = await this.request<{ data: { status: "erased" | "erased_with_problems" | "already_erased" } }>("POST", "/v1/me/account/erase", { body: { confirm: input.confirm } })
    return res.data
  }

  private buildUrl(path: string, query?: Record<string, string | number | boolean | undefined>): string {
    const base = this.baseUrl || (typeof window !== "undefined" ? window.location.origin : "http://placeholder")
    const url = new URL(path, base)
    // If baseUrl was empty, strip the placeholder origin
    const fullUrl = this.baseUrl ? url.toString() : url.pathname + url.search
    if (query) {
      const u = new URL(this.baseUrl ? fullUrl : fullUrl, base)
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) u.searchParams.set(k, String(v))
      }
      return this.baseUrl ? u.toString() : u.pathname + u.search
    }
    return fullUrl
  }
}
