import { afterEach, describe, expect, it } from "vitest"
import { clearSignInStart, readSignInStart } from "@nodaro/sdk/supabase"
import { noteSignInCompleted, noteSignInStart } from "../sign-in-start"

/**
 * A Google sign-in begun on this app notes where it began, so the auth
 * server's site address can send a failed return back to it: this page with
 * its way back, the provider's return address, and the destination as a whole
 * address on this site. A destination that would leave the site is not kept.
 */

const here = window.location.href

afterEach(() => {
  clearSignInStart()
  window.history.replaceState({}, "", here)
})

describe("noteSignInStart", () => {
  it("keeps this page, the return address and the page's destination", () => {
    window.history.replaceState({}, "", "/login?redirect=%2Fprojects%2Fp1")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()).toMatchObject({
      login: `${window.location.origin}/login?redirect=%2Fprojects%2Fp1`,
      returnTo: `${window.location.origin}/auth/callback`,
      target: `${window.location.origin}/projects/p1`,
      retried: false,
      completed: false,
    })
  })

  it("reads ?return_to= too, and falls back to the projects", () => {
    window.history.replaceState({}, "", "/login?return_to=%2Foauth%2Fauthorize%3Fx%3D1")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()?.target).toBe(`${window.location.origin}/oauth/authorize?x=1`)
    window.history.replaceState({}, "", "/login")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()?.target).toBe(`${window.location.origin}/projects`)
  })

  it("never keeps a destination off this site", () => {
    window.history.replaceState({}, "", "/login?redirect=%2F%2Fevil.com%2Fx")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    expect(readSignInStart()?.target).toBe(`${window.location.origin}/projects`)
  })

  it("marks the start completed once the sign-in completes", () => {
    window.history.replaceState({}, "", "/login")
    noteSignInStart(`${window.location.origin}/auth/callback`)
    noteSignInCompleted()
    expect(readSignInStart()?.completed).toBe(true)
  })
})
