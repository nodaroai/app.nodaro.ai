import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { randomBytes } from "node:crypto"
import { supabase } from "../lib/supabase.js"
import { config } from "../lib/config.js"
import { clientNetworkHash, rateLimitAddressKey, type AddressedRequest } from "../lib/client-address.js"
import { ALL_SCOPES, SCOPES_WITHOUT_CONSENT } from "../lib/scopes.js"
import { hashSecret } from "./developer-apps.js"
import { sendInternalError } from "../lib/http-errors.js"
import { registrationClosedByClientList } from "../lib/mcp-listed-clients.js"
import { MCP_CLIENT_PRODUCTS } from "@nodaro/render-rules"

/**
 * What `MCP_DYNAMIC_REGISTRATION=allowlist` admits when the operator lists no
 * names (`MCP_DCR_ALLOWLIST` unset): every client the MCP client table names,
 * and the names the list held before the table, so no client it admitted then
 * is refused now. The default mode is `open`, which admits any name.
 */
export const DEFAULT_DCR_ALLOWLIST: readonly string[] = [
  ...new Set([
    ...MCP_CLIENT_PRODUCTS.flatMap((product) => product.clientNames),
    "OpenAI",
    "Gemini",
    "Gemini CLI",
    "MCP Inspector",
    "mcp-inspector",
  ]),
]

/** A name as the allowlist compares it: whole, case-insensitive, a trailing "(…)" dropped. */
function allowlistKey(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase()
}

/**
 * Whether allowlist mode admits this `client_name`. Claude Code registers as
 * "Claude Code (<the server's name>)", so the name is compared without its
 * trailing "(…)": an exact compare refused it whenever the mode was on.
 */
export function onDcrAllowlist(clientName: string, listed: readonly string[]): boolean {
  const allowed = listed.length > 0 ? listed : DEFAULT_DCR_ALLOWLIST
  const key = allowlistKey(clientName)
  return key.length > 0 && allowed.some((name) => allowlistKey(name) === key)
}

const SECRET_TTL_DAYS = 90
const CLIENT_ID_PREFIX = "ndr_dcr_"

// Abuse mitigations for unauthenticated DCR (RFC 7591 endpoint is public by design):
// - Per-network rate limit: 60 req/min via @fastify/rate-limit (registered in
//   app.ts), configured per-route below via the `config.rateLimit` option. It
//   was 10 while every caller was keyed on one of a few shared proxy addresses;
//   with real client addresses, connector platforms (Claude.ai, ChatGPT)
//   register every one of their users from a handful of egress addresses. The
//   key is the ADDRESS, never the Authorization header: the global keyer
//   buckets any request that carries one by that header, and this public route
//   accepts any garbage there — a fresh header per request was a fresh bucket.
// - Open-registration cap: max N unconsumed registrations per identity in
//   the last 24 h (rejected with 429 once exceeded). "Consumed" = the row's
//   owner_user_id was set at first consent (oauth.ts). The IDENTITY differs
//   by kind, and that difference matters:
//     * dynamic_mcp — (client_name + overlapping redirect_uris), as before.
//     * community_instance — the CALLER (its hashed network, `callerKeyHash`). Every
//       default self-hosted install registers as "Nodaro instance
//       (localhost:3000)" with the same callback URL, so a name-keyed cap was
//       ONE bucket shared by every install in the world: five people clicking
//       Connect in a day and the sixth got 429 (#708, release check 10).
//   Storage exhaustion is bounded by this cap plus the stale-row sweep
//   (lib/oauth-dcr-sweep.ts).
const OPEN_REGISTRATIONS_CAP = 5
const OPEN_REGISTRATIONS_CAP_PER_CALLER = 10
const OPEN_REGISTRATION_LOOKBACK_MS = 24 * 60 * 60 * 1000

/**
 * The caller's network as a stored identity — the community-instance cap, the
 * SSO limit and the free-grant signals all key on it. The address comes from
 * `lib/client-address.ts` (the one derivation every reader shares) and is
 * hashed there: an address is personal data and these rows outlive the request.
 *
 * `unknownScope` decides what an address nobody knows becomes: unique to that
 * scope (a free-grant signal must never match another account on it) or, when
 * absent, one shared bucket (a cap is still a cap).
 */
export function callerKeyHash(req: AddressedRequest, opts: { unknownScope?: string } = {}): string {
  return clientNetworkHash(req, opts)
}

// IMPORTANT: this schema must NOT be `.strict()`. RFC 7591 §2 requires the
// registration endpoint to IGNORE unrecognized client metadata, and real MCP
// clients (Claude.ai, Cursor, ChatGPT, …) send extra fields we don't model —
// `application_type`, `software_id`, `software_version`, `jwks`, etc. Zod's
// default object behavior strips unknown keys, which is exactly the
// spec-mandated "ignore" semantics. A `.strict()` here 400s the whole request
// and breaks DCR for every such client ("Couldn't register with Nodaro's
// sign-in service"). The route only ever reads the whitelisted fields below,
// so dropping the extras is safe. Regression test:
// __tests__/oauth-register.test.ts "ignores unknown RFC 7591 metadata fields".
const registerBody = z.object({
  client_name: z.string().min(1).max(100),
  redirect_uris: z.array(z.string().url()).min(1).max(10),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  scope: z.string().optional(),
  token_endpoint_auth_method: z.string().optional(),
  client_uri: z.string().url().optional(),
  logo_uri: z.string().url().optional(),
  policy_uri: z.string().url().optional(),
  tos_uri: z.string().url().optional(),
  contacts: z.array(z.string().email()).optional(),
  /** RFC 7591 software identifier. `"nodaro-community"` marks a self-hosted
   *  community instance registering for cloud-connect (Phase 4a) — routed to
   *  kind=community_instance behind COMMUNITY_CONNECT_ENABLED. */
  software_id: z.string().max(100).optional(),
})

const COMMUNITY_SOFTWARE_ID = "nodaro-community"

function genClientId(): string {
  return CLIENT_ID_PREFIX + randomBytes(16).toString("hex")
}

function genClientSecret(): string {
  return randomBytes(32).toString("hex")
}

function parseScope(scope?: string): string[] {
  // A client that names no scope is registered for every scope but the
  // consent-only ones (lib/scopes.ts): it asks for those by name.
  if (!scope) return [...SCOPES_WITHOUT_CONSENT]
  const requested = scope.split(/\s+/).filter(Boolean)
  const filtered = requested.filter((s) => (ALL_SCOPES as readonly string[]).includes(s))
  // DCR clients (Claude.ai, etc.) often declare legacy OAuth scopes like
  // "openid profile email" that don't intersect Nodaro's surface. Falling back
  // to [] would make the DB row's scopes_requested empty, then every later
  // authorize call fails with invalid_scope. Treat "no recognized scopes" as
  // naming none — the consent UI is the actual gate.
  return filtered.length > 0 ? filtered : [...SCOPES_WITHOUT_CONSENT]
}

async function countOpenRegistrations(clientName: string, redirectUris: string[], kind: string): Promise<number> {
  const cutoff = new Date(Date.now() - OPEN_REGISTRATION_LOOKBACK_MS).toISOString()
  // Open = same kind + same name + overlapping redirect URIs + no consummated
  // authorization yet. "No authorization" = owner_user_id IS NULL (set during
  // the first OAuth consent step, for MCP clients and community instances).
  const { count, error } = await supabase
    .from("developer_apps")
    .select("id", { count: "exact", head: true })
    .eq("kind", kind)
    .eq("name", clientName)
    .is("owner_user_id", null)
    .gte("created_at", cutoff)
    .overlaps("redirect_uris", redirectUris)
  if (error) {
    return 0
  }
  return count ?? 0
}

/** Community instances: open registrations from the same caller in the window. */
async function countOpenRegistrationsByCaller(ipHash: string): Promise<number> {
  const cutoff = new Date(Date.now() - OPEN_REGISTRATION_LOOKBACK_MS).toISOString()
  const { count, error } = await supabase
    .from("developer_apps")
    .select("id", { count: "exact", head: true })
    .eq("kind", "community_instance")
    .eq("registered_ip_hash", ipHash)
    .is("owner_user_id", null)
    .gte("created_at", cutoff)
  if (error) {
    return 0
  }
  return count ?? 0
}

export async function registerOauthRegister(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/oauth/register",
    {
      config: {
        // 60 req/min per network (see the note at the top of this file).
        // @fastify/rate-limit must be registered globally in app.ts.
        rateLimit: {
          max: 60,
          timeWindow: "1 minute",
          keyGenerator: (req: FastifyRequest) => rateLimitAddressKey(req),
        },
      },
    },
    async (req: FastifyRequest, reply) => {
      const parsed = registerBody.safeParse(req.body)
      if (!parsed.success) {
        return reply.status(400).send({
          error: {
            code: "validation_error",
            message: parsed.error.issues[0]?.message ?? "Invalid registration request",
          },
        })
      }
      const meta = parsed.data

      // Community-instance registrations ride their own flag, not the MCP
      // allowlist — an instance's client_name is its owner-chosen site name,
      // which an allowlist can never enumerate.
      const isCommunityInstance = meta.software_id === COMMUNITY_SOFTWARE_ID
      if (isCommunityInstance && !config.COMMUNITY_CONNECT_ENABLED) {
        return reply.status(403).send({
          error: {
            code: "community_connect_disabled",
            message: "Community cloud-connect is not enabled on this server.",
          },
        })
      }

      // Kill-switch: operator can disable DCR entirely without taking down /mcp.
      // A deployment that lists its MCP clients (MCP_ALLOWED_CLIENT_IDS) answers
      // exactly as `off` does, whatever MCP_DYNAMIC_REGISTRATION says: a client
      // that registers itself can never be listed, so its row could only be
      // refused at sign-in (lib/mcp-listed-clients.ts).
      if (!isCommunityInstance && (config.MCP_DYNAMIC_REGISTRATION === "off" || registrationClosedByClientList())) {
        return reply.status(403).send({
          error: {
            code: "dcr_disabled",
            message: "Dynamic client registration is disabled on this server. Contact the operator for a static client_id/client_secret.",
          },
        })
      }
      // Allowlist gate (operator-controlled set of acceptable client_names),
      // when the operator chose it: the default mode, `open`, has none.
      if (!isCommunityInstance && config.MCP_DYNAMIC_REGISTRATION === "allowlist") {
        if (!onDcrAllowlist(meta.client_name, config.MCP_DCR_ALLOWLIST_PARSED)) {
          return reply.status(403).send({
            error: {
              code: "client_not_allowed",
              message: `client_name "${meta.client_name}" is not on the dynamic registration allowlist. Set MCP_DYNAMIC_REGISTRATION=open to disable, or contact the operator.`,
            },
          })
        }
      }

      // Open-registration cap — see the note at the top of the file for why
      // the identity differs by kind.
      const ipHash = callerKeyHash(req)
      if (isCommunityInstance) {
        const openByCaller = await countOpenRegistrationsByCaller(ipHash)
        if (openByCaller >= OPEN_REGISTRATIONS_CAP_PER_CALLER) {
          return reply.status(429).send({
            error: {
              code: "too_many_open_registrations",
              message: `${openByCaller} connection attempts from this address in the last 24 hours were never completed. Finish the nodaro.ai consent flow you already started, or try again later.`,
            },
          })
        }
      } else {
        const openCount = await countOpenRegistrations(meta.client_name, meta.redirect_uris, "dynamic_mcp")
        if (openCount >= OPEN_REGISTRATIONS_CAP) {
          return reply.status(429).send({
            error: {
              code: "too_many_open_registrations",
              message: `${openCount} unconsumed registration(s) for "${meta.client_name}" with these redirect_uris already exist. Complete the OAuth consent flow on an existing one, or wait for stale rows to be cleaned up.`,
            },
          })
        }
      }

      const clientId = genClientId()
      const clientSecret = genClientSecret()
      const scopes = parseScope(meta.scope)

      const { data, error } = await supabase
        .from("developer_apps")
        .insert({
          owner_user_id: null,
          kind: isCommunityInstance ? "community_instance" : "dynamic_mcp",
          name: meta.client_name,
          description: isCommunityInstance
            ? `Self-hosted Nodaro community instance (${meta.client_name})`
            : `Dynamically registered MCP client (${meta.client_name})`,
          logo_url: meta.logo_uri ?? null,
          homepage_url: meta.client_uri ?? null,
          // Instances get CORS for their own origin (dynamic-origins consumes
          // this) so their browser UI can talk to the cloud during connect.
          allowed_origins: isCommunityInstance && meta.client_uri
            ? [new URL(meta.client_uri).origin]
            : [],
          redirect_uris: meta.redirect_uris,
          client_id: clientId,
          client_secret_hash: await hashSecret(clientSecret),
          scopes_requested: scopes,
          status: "active",
          // Who registered (hashed) — the community-instance cap counts by it.
          registered_ip_hash: ipHash,
        })
        .select("id, client_id, created_at")
        .single()

      if (error || !data) {
        req.log.error({ err: error }, "DCR insert failed")
        return sendInternalError(reply, req, error, "Failed to register client")
      }

      const issuedAtSec = Math.floor(new Date(data.created_at).getTime() / 1000)
      const expiresAtSec = issuedAtSec + SECRET_TTL_DAYS * 86400

      return reply.status(201).send({
        client_id: data.client_id,
        client_secret: clientSecret,
        client_id_issued_at: issuedAtSec,
        client_secret_expires_at: expiresAtSec,
        token_endpoint_auth_method: "client_secret_post",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        client_name: meta.client_name,
        redirect_uris: meta.redirect_uris,
        scope: scopes.join(" "),
      })
    },
  )
}
