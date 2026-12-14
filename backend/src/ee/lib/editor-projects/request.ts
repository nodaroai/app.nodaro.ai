import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import { ownStorageHosts } from "../../../lib/own-storage-address.js"
import { refuse } from "./errors.js"
import type { AddressRule } from "./project-addresses.js"

/** What the editor-project routes read off a request, checked the same way by every route. */

/** A browser tab's claim id: 8 to 64 of [A-Za-z0-9_-]. */
export const HOLDER_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A holder from a JSON body: 400 `invalid_holder` unless it matches `HOLDER_PATTERN`. */
export function holderOf(holder: string): string {
  if (!HOLDER_PATTERN.test(holder)) throw refuse(400, "invalid_holder")
  return holder
}

/** `:id` must be a UUID; anything else is a project that does not exist (404, never a 500). */
export const idParams = z.object({ id: z.string() })

export function projectIdOf(req: FastifyRequest): string {
  const parsed = idParams.safeParse(req.params)
  if (!parsed.success || !UUID_PATTERN.test(parsed.data.id)) throw refuse(404, "not_found")
  return parsed.data.id.toLowerCase()
}

/**
 * Whether a request is a connected app's: authenticated by an OAuth app token,
 * the one credential path that sets these marks (middleware/auth.ts sets both
 * together; either alone counts, so the reading fails closed). Read from the
 * request's authorization only, never from anything a caller sends. A
 * person's own session, their personal API key and the internal lane are not
 * apps (the internal lane never reaches these routes, `app-scopes.ts`).
 */
export const isConnectedApp = (req: Pick<FastifyRequest, "authKind" | "appAuthorization">): boolean =>
  req.authKind === "app_token" || req.appAuthorization !== undefined

/** Who the address rule (`project-addresses.ts`) holds when a save or restore makes content current. */
export type AddressRuleScope = "apps" | "everyone"

/**
 * THE switch for who the address rule holds. `apps`: only content a connected
 * app saves or restores (decided 2026-12-14); a person's own saves (the
 * editor page's, with their session or personal key) are stored as before.
 * Setting it to `everyone` holds every save and restore to the rule.
 */
export const ADDRESS_RULE_SCOPE: AddressRuleScope = "apps"

const HELD_BY_SCOPE: Readonly<Record<AddressRuleScope, (req: Pick<FastifyRequest, "authKind" | "appAuthorization">) => boolean>> = {
  apps: isConnectedApp,
  everyone: () => true,
}

/**
 * The address rule a request's save or restore is held to (this deployment's
 * own storage hosts, read now, to hand to the heavy-work thread), or null
 * when it is not held to it. Derived here, from the request's authorization,
 * and nowhere else: every route that makes content current passes it on
 * (`__tests__/editor-projects-app-addresses.test.ts` holds each of them).
 */
export function addressRuleOf(req: Pick<FastifyRequest, "authKind" | "appAuthorization">, scope: AddressRuleScope = ADDRESS_RULE_SCOPE): AddressRule {
  return HELD_BY_SCOPE[scope](req) ? { ownStorage: ownStorageHosts() } : null
}

/** The signed-in caller, or a 401 sent (and null). */
export function callerOf(req: FastifyRequest, reply: FastifyReply): string | null {
  if (req.userId) return req.userId
  void reply.status(401).send({ error: "unauthorized" })
  return null
}

/** A 400 for a body or query that does not parse. */
export function sendValidationError(reply: FastifyReply, error: z.ZodError) {
  return reply.status(400).send({ error: "validation_error", message: error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") })
}

/** A version number in a path or a query: digits only, 1 to 2147483647 (the column's range). */
export const versionNumber = z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).refine((n) => n <= 2_147_483_647)

/** A name: trimmed, 1 to 120 characters. */
export const projectName = z.string().trim().min(1).max(120)
