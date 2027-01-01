import { createHmac, timingSafeEqual } from "node:crypto"
import type { FastifyInstance } from "fastify"
import { appBaseUrl } from "../lib/deployment-urls.js"
import { sendInternalError } from "../lib/http-errors.js"
import { supabase } from "../lib/supabase.js"
import { configuredMetaAppSecrets, isMetaBackedProvider } from "../services/social/meta-apps.js"
import { META_USER_IDS_KEY } from "../services/social/meta-user-ids.js"
import { PROVIDERS } from "../services/social/providers/registry.js"

/**
 * Meta's privacy plumbing: the Data Deletion Request callback (required to pass
 * App Review) and the Deauthorize callback (fired when a user removes the app
 * from their Facebook settings).
 *
 * Both are server-to-server POSTs from Meta carrying a `signed_request` and no
 * session of ours, so they are PUBLIC routes — the HMAC over our app secret IS
 * the authentication, exactly like the Stripe webhook's signature.
 */

/**
 * Platforms served by our Meta apps, DERIVED from the registry instead of a
 * hardcoded ["facebook", "instagram"]: a Meta-backed provider added later is
 * covered by these callbacks the day it is registered.
 */
function metaPlatformIds(): string[] {
  return Object.values(PROVIDERS).filter(isMetaBackedProvider).map((p) => p.id)
}

/**
 * Verify against EVERY Meta app secret this deployment has configured. Meta
 * signs with whichever app the user authorized, and Facebook Login and
 * Instagram Login are separate apps with separate secrets — checking only one
 * would silently drop half the deletion requests.
 */
function verifyWithAnyMetaApp(signed: string): { metaUserId: string; appSecret: string } | null {
  for (const appSecret of configuredMetaAppSecrets()) {
    const parsed = parseSignedRequest(signed, appSecret)
    if (parsed) return { metaUserId: parsed.metaUserId, appSecret }
  }
  return null
}

function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64")
}

function hmacEqual(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Verify and parse Meta's `signed_request`. Returns null on ANY problem —
 * malformed, bad signature, unexpected algorithm, or no user id — so a caller
 * can never accidentally act on unverified input.
 */
export function parseSignedRequest(signed: string, appSecret: string): { metaUserId: string } | null {
  const dot = signed.indexOf(".")
  if (dot <= 0) return null
  const sigPart = signed.slice(0, dot)
  const payloadPart = signed.slice(dot + 1)
  if (!payloadPart) return null

  const expected = createHmac("sha256", appSecret).update(payloadPart).digest()
  if (!hmacEqual(base64UrlDecode(sigPart), expected)) return null

  try {
    const payload = JSON.parse(base64UrlDecode(payloadPart).toString("utf8")) as {
      algorithm?: string
      user_id?: string
    }
    // Meta signs these with HMAC-SHA256; anything else is an algorithm downgrade.
    if (payload.algorithm && payload.algorithm.toUpperCase() !== "HMAC-SHA256") return null
    if (!payload.user_id) return null
    return { metaUserId: payload.user_id }
  } catch {
    return null
  }
}

/**
 * What a deletion request found: "deleted" when at least one connection was
 * removed, "none" when nothing stored here matched the person. Meta's contract
 * wants a status URL and a code either way; the code says which, so the status
 * page never claims a deletion that did not happen.
 */
export type DeletionOutcome = "deleted" | "none"

const OUTCOME_TAG: Readonly<Record<DeletionOutcome, string>> = { deleted: "d", none: "n" }

/**
 * The confirmation code Meta shows the user. Self-verifying (HMAC over the Meta
 * user id, issue time and outcome) so the status endpoint can validate it
 * without a new table: deletion runs synchronously BEFORE we mint a code, so
 * any code we issued describes a request that already completed.
 */
export function issueConfirmationCode(
  metaUserId: string,
  appSecret: string,
  issuedAtMs: number,
  outcome: DeletionOutcome = "deleted",
): string {
  const body = `${metaUserId}.${issuedAtMs}.${OUTCOME_TAG[outcome]}`
  const sig = createHmac("sha256", appSecret).update(body).digest("hex").slice(0, 24)
  return `${Buffer.from(body, "utf8").toString("base64url")}.${sig}`
}

/**
 * The outcome a code we issued records, or null when the code is not ours.
 * A code minted before the outcome was recorded (two parts) reads as "deleted".
 */
export function confirmationOutcome(code: string, appSecret: string): DeletionOutcome | null {
  const dot = code.lastIndexOf(".")
  if (dot <= 0) return null
  const body = Buffer.from(code.slice(0, dot), "base64url").toString("utf8")
  const expected = createHmac("sha256", appSecret).update(body).digest("hex").slice(0, 24)
  if (!hmacEqual(Buffer.from(code.slice(dot + 1), "utf8"), Buffer.from(expected, "utf8"))) return null
  const parts = body.split(".")
  return parts.length >= 3 && parts[parts.length - 1] === OUTCOME_TAG.none ? "none" : "deleted"
}

export function verifyConfirmationCode(code: string, appSecret: string): boolean {
  return confirmationOutcome(code, appSecret) !== null
}

/** Nodaro Chat's providers: backed by its own Meta app (NODARO_CHAT_APP_ID). */
function nodaroChatPlatformIds(): string[] {
  return Object.values(PROVIDERS)
    .filter((p) => p.requiredEnv.includes("NODARO_CHAT_APP_ID"))
    .map((p) => p.id)
}

type DeleteResult = { data: Array<{ id: string }> | null; error: { message: string } | null }

/**
 * Drop every Meta connection belonging to this Meta user, whichever of our
 * Meta apps signed the request. The person is found three ways, each a
 * separate delete so one id never has to be spliced into a filter string:
 *
 *   1. `root_internal_id`: the Facebook user id behind a Facebook-chained login
 *      (meta-accounts.ts::fetchRootId), the same app-scoped id Meta signs in.
 *      For Nodaro Chat it holds the business's system user instead, so:
 *   2. `metadata.meta_user_ids`: the user ids a Nodaro Chat login's token named
 *      (services/social/meta-user-ids.ts), kept at connect time.
 *   3. `platform_user_id` of a Nodaro Chat connection: the Instagram account
 *      itself, for a person who signed in with Instagram and whose request
 *      names that account. For the Facebook-chained providers this column holds
 *      a Page or IG-business id and is NOT matched.
 *
 * Deleting the connection removes its auto-reply rules, sends, events and
 * linked Facebook Page (ON DELETE CASCADE). Returns how many were removed.
 */
async function deleteMetaConnections(metaUserId: string): Promise<number> {
  const platforms = metaPlatformIds()
  const chatPlatforms = nodaroChatPlatformIds().filter((id) => platforms.includes(id))
  const table = () => supabase.from("social_connections")

  const results: DeleteResult[] = [
    await table().delete().eq("root_internal_id", metaUserId).in("platform", platforms).select("id"),
    await table().delete().contains("metadata", { [META_USER_IDS_KEY]: [metaUserId] }).in("platform", platforms).select("id"),
  ]
  if (chatPlatforms.length > 0) {
    results.push(await table().delete().eq("platform_user_id", metaUserId).in("platform", chatPlatforms).select("id"))
  }

  const failed = results.find((r) => r.error)
  if (failed?.error) throw new Error(`social_connections delete failed: ${failed.error.message}`)
  return new Set(results.flatMap((r) => (r.data ?? []).map((row) => row.id))).size
}

function readSignedRequest(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null
  const value = (body as { signed_request?: unknown }).signed_request
  return typeof value === "string" && value.length > 0 ? value : null
}

const STATUS_MESSAGES: Readonly<Record<DeletionOutcome | "unknown", string>> = {
  deleted: "Your Facebook and Instagram connections have been deleted from Nodaro.",
  none: "Your deletion request was received. Nodaro held no Facebook or Instagram connection for this account, so there was nothing to delete.",
  unknown: "We could not find a deletion request matching this confirmation code.",
}

function statusPage(state: DeletionOutcome | "unknown"): string {
  const message = STATUS_MESSAGES[state]
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Data deletion status - Nodaro</title></head>
<body style="font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem;line-height:1.6">
<h1 style="font-size:1.25rem">Data deletion status</h1>
<p>${message}</p>
<p style="color:#666;font-size:.875rem">Questions? Contact support via nodaro.ai.</p>
</body></html>`
}

export async function metaCallbackRoutes(app: FastifyInstance) {
  // POST /v1/social/meta/data-deletion — Meta's "Data Deletion Request" callback.
  app.post("/v1/social/meta/data-deletion", async (req, reply) => {
    if (configuredMetaAppSecrets().length === 0) {
      return reply.status(503).send({ error: { code: "provider_not_configured" } })
    }

    const signed = readSignedRequest(req.body)
    const parsed = signed ? verifyWithAnyMetaApp(signed) : null
    if (!parsed) {
      return reply.status(400).send({ error: { code: "invalid_signed_request" } })
    }

    try {
      const deleted = await deleteMetaConnections(parsed.metaUserId)
      const outcome: DeletionOutcome = deleted > 0 ? "deleted" : "none"
      if (outcome === "none") {
        req.log.warn({ deleted }, "[meta] data deletion request matched no connection")
      } else {
        req.log.info({ deleted }, "[meta] data deletion request fulfilled")
      }

      // Mint the code only AFTER the delete succeeds, so a code always means
      // the request was handled; it records whether anything was deleted.
      const code = issueConfirmationCode(parsed.metaUserId, parsed.appSecret, Date.now(), outcome)
      return {
        url: `${appBaseUrl()}/v1/social/meta/data-deletion/status?code=${encodeURIComponent(code)}`,
        confirmation_code: code,
      }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to process the deletion request")
    }
  })

  // POST /v1/social/meta/deauthorize — fired when a user removes the app in
  // their Facebook settings. Same signature scheme; we treat it as a deletion
  // because a revoked login leaves the stored tokens dead anyway.
  app.post("/v1/social/meta/deauthorize", async (req, reply) => {
    if (configuredMetaAppSecrets().length === 0) {
      return reply.status(503).send({ error: { code: "provider_not_configured" } })
    }

    const signed = readSignedRequest(req.body)
    const parsed = signed ? verifyWithAnyMetaApp(signed) : null
    if (!parsed) {
      return reply.status(400).send({ error: { code: "invalid_signed_request" } })
    }

    try {
      const deleted = await deleteMetaConnections(parsed.metaUserId)
      req.log.info({ deleted }, "[meta] deauthorize callback fulfilled")
      return { success: true }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to process the deauthorization")
    }
  })

  // GET /v1/social/meta/data-deletion/status?code=... — the human-readable page
  // Meta links the user to. Public by design: the code is the capability.
  app.get("/v1/social/meta/data-deletion/status", async (req, reply) => {
    const { code } = req.query as { code?: string }
    const outcome = code
      ? (configuredMetaAppSecrets()
          .map((s) => confirmationOutcome(code, s))
          .find((o): o is DeletionOutcome => o !== null) ?? null)
      : null
    return reply
      .status(outcome ? 200 : 404)
      .type("text/html; charset=utf-8")
      .send(statusPage(outcome ?? "unknown"))
  })
}
