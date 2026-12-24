/**
 * Upload-policy registry (B4d). The server-authoritative counterpart of the
 * advisory client-side upload moderation (G3): a deployment registers a
 * policy at its composition root and every byte-carrying ingestion lane asks
 * it BEFORE the object is written to storage. Mirrors prompt-policy.ts's
 * shape — an ordered list, content-free registry, registration at the
 * composition root (or the Stage-2 overlay loader), never from process.env
 * inside a package.
 *
 * With NO policy registered, `applyUploadPolicies` allows everything:
 * mainline ingestion is byte-identical.
 *
 * FAIL-CLOSED BY CONTRACT: once a policy IS registered, a policy that throws
 * (or times out inside its own check) DENIES the upload, loudly. A deployment
 * that registered a gate wants a gate — fail-open-on-error is exactly the
 * bypass a hostile client would engineer (stall the moderation call). A
 * deployment preferring availability over enforcement catches inside its own
 * `check` and returns `{ allow: true }` itself.
 *
 * QUOTES: a quote of a run whose input comes from an outside link asks the
 * policy too (lib/outside-input-copy.ts `inspectOutsideInput`), with
 * `quote: true` on the input, so a quote never prices a file the run would
 * refuse. A policy may treat that as a dry run and skip counting or paid
 * checks; the run asks again, unflagged, before anything is stored.
 *
 * COVERAGE (the totality half lives in __tests__/upload-policy.test.ts):
 * every lane where upload bytes flow THROUGH this backend — the multipart
 * routes (/v1/upload, /v1/upload/image, /v1/upload/audio, /v1/upload-json),
 * the token-authed proxy PUT (/v1/upload-proxy/:token), the browser
 * handoff POST (/v1/upload-page/send, or /v1/upload-page/:token), and Site Capture's stored
 * screenshots (lane "site-capture"). The MCP upload verbs mint only those two
 * token lanes (prepare_*_upload the proxy PUT; request_*_upload and the
 * upload widgets the handoff POST), so every MCP upload's bytes pass through
 * us and are policed before they are stored.
 *
 * The large-upload lane (/v1/uploads/large/*, lib/large-upload-storage.ts)
 * sends a browser's file straight to storage in presigned parts, so no policy
 * could read its bytes: while any policy is registered that lane is CLOSED
 * (409 `large_upload_unavailable`) and the client falls back to /v1/upload.
 */

export type UploadKind = "image" | "video" | "audio" | "json" | "other"

/** Which ingestion lane is asking — policies may scope by lane. */
export type UploadLane =
  | "upload"
  | "upload-image"
  | "upload-audio"
  | "upload-json"
  | "upload-proxy"
  | "upload-handoff"
  | "retained-image"
  | "retained-video"
  // Server-side import of a user-supplied media URL (streams backend→R2). Like
  // retained-*, the bytes pass through us — but a multi-GB import streams to
  // disk rather than buffering, so the policy sees metadata (not a full buffer)
  // until a streaming-policy variant exists. Also an input from an outside
  // link copied to our storage before a model sees it
  // (lib/outside-input-copy.ts: the whole file up to 25 MiB, else its head).
  | "media-import"
  // Site Capture's screenshots of a web page, stored as the user's assets
  // (lib/site-capture-store.ts) — a capture run's records, or a relayed
  // capture's images downloaded from the connected cloud.
  | "site-capture"
  // A video-editor project saved to the account (ee/routes/editor-projects-file.ts):
  // the canonical JSON text the server re-wrote from a whole save or a patched
  // one, asked before it is stored, like /v1/upload-json.
  | "editor-project"
  // Frames an agent asked of the person's open editor tab
  // (ee/lib/editor-agent/frames-store.ts): JPEGs the tab rendered, each asked
  // before it is stored briefly under editor-frames-tmp/.
  | "editor-frame"

export interface UploadCheckInput {
  readonly kind: UploadKind
  readonly lane: UploadLane
  readonly mime: string
  readonly sizeBytes: number
  /** The uploader, when the lane knows it (proxy/handoff carry it in the token). */
  readonly userId?: string
  readonly filename?: string
  /** The raw bytes — present on every core lane (all of them buffer). */
  readonly buffer?: Buffer
  /**
   * A DRY RUN: `POST /v1/quote` pricing a run whose input this is
   * (`inspectOutsideInput`). Nothing is stored and the run may never start, so
   * a policy may skip what it counts or pays for per upload (a quota, a paid
   * moderation call) and answer from its cheap checks — the run's own copy
   * asks again without this flag before anything is stored. A policy that
   * ignores it treats a quote as an upload. Absent on every real upload.
   */
  readonly quote?: true
}

export interface UploadVerdict {
  readonly allow: boolean
  /** Shown to the uploader on deny — keep it user-safe. */
  readonly reason?: string
}

export interface UploadPolicy {
  readonly id: string
  check(input: UploadCheckInput): Promise<UploadVerdict> | UploadVerdict
}

export interface UploadDecision extends UploadVerdict {
  /** The denying policy's id (deny only) — for logs, never the client. */
  readonly policyId?: string
}

/** Service callers use the same public refusal as HTTP upload routes. */
export class UploadBlockedError extends Error {
  constructor(readonly decision: UploadDecision) {
    super(decision.reason || "This upload is not allowed on this deployment")
    this.name = "UploadBlockedError"
  }
}

const policies: UploadPolicy[] = []

export function registerUploadPolicy(policy: UploadPolicy): void {
  policies.push(policy)
}

/** Test/bootstrap hook: drop all registered policies. */
export function clearUploadPolicies(): void {
  policies.length = 0
}

/** True when a deployment registered any upload policy — drives the MCP
 *  presigned→proxy lane switch. */
export function hasUploadPolicies(): boolean {
  return policies.length > 0
}

/** Ask every registered policy in order; first deny wins. No policy = allow. */
export async function applyUploadPolicies(input: UploadCheckInput): Promise<UploadDecision> {
  for (const p of policies) {
    try {
      const v = await p.check(input)
      if (!v.allow) return { allow: false, reason: v.reason, policyId: p.id }
    } catch (err) {
      console.error(`[upload-policy] policy "${p.id}" threw — denying (fail-closed):`, (err as Error).message)
      return { allow: false, reason: "Upload could not be verified", policyId: p.id }
    }
  }
  return { allow: true }
}

export function uploadKindFromMime(mime: string): UploadKind {
  if (mime.startsWith("image/")) return "image"
  if (mime.startsWith("video/")) return "video"
  if (mime.startsWith("audio/")) return "audio"
  if (mime === "application/json") return "json"
  return "other"
}

/** The uniform deny body every lane sends — one shape for the frontend. */
export function uploadBlockedBody(decision: UploadDecision): {
  error: { code: "upload_blocked"; message: string }
} {
  return {
    error: {
      code: "upload_blocked",
      message: decision.reason || "This upload is not allowed on this deployment",
    },
  }
}
