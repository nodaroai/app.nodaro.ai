import { runtimeApiUrl } from "@/lib/runtime-config"

/**
 * The app's own visitor steps, sent to `POST /v1/site/step` (the counter that
 * counts a browser once a day without knowing who it is). Fire and forget:
 * nothing waits on the answer, and nothing a failure does reaches the page.
 *
 * The site is never in the body: the server reads it from the request's
 * `Origin`.
 */

/** The steps a Nodaro site may send. */
export type SiteStepMark =
  | "visit"
  | "signin_shown"
  | "signin_tried"
  | "signin_error"
  | "signin_closed"
  | "pricing_open"
  | "service_open"
  | "service_touch"
  | "generate_blocked"
  | "resumed_run"

export interface SiteStep {
  readonly mark: SiteStepMark
  /** The service the step is about, a slug such as `create-video`. */
  readonly service?: string
  /**
   * Why a sign-in was offered (`signin_shown`, and `signin_closed` when it was
   * closed with no try), such as `app-login-page`; the way tried
   * (`signin_tried`: `google`, `password`, `sso`); the kind of error
   * (`signin_error`: `wrong-password`, `provider-refused`, `network`, `blocked`).
   */
  readonly reason?: string
  /** The page knows its visitor is signed in. */
  readonly signedIn?: boolean
}

/** The body as the contract has it: only the keys that are set, and never a site. */
function bodyOf(step: SiteStep): string {
  const body: Record<string, string | boolean> = { mark: step.mark }
  if (step.service) body.service = step.service
  if (step.reason) body.reason = step.reason
  if (typeof step.signedIn === "boolean") body.signedIn = step.signedIn
  return JSON.stringify(body)
}

/**
 * Sends one step and returns at once. Plain text and no cookie, so a signed-out
 * page sends it without the browser asking the server first; with `token` it
 * carries the session instead, and is then sent without `keepalive` (a browser
 * may refuse a keepalive request that needs to ask first).
 */
export function sendSiteStep(step: SiteStep, token?: string): void {
  try {
    const headers: Record<string, string> = { "Content-Type": "text/plain;charset=UTF-8" }
    const init: RequestInit = { method: "POST", headers, body: bodyOf(step), credentials: "omit" }
    if (token) headers.Authorization = `Bearer ${token}`
    else init.keepalive = true
    void fetch(`${runtimeApiUrl()}/v1/site/step`, init).catch(() => undefined)
  } catch {
    // A step that cannot be sent is simply not counted.
  }
}
