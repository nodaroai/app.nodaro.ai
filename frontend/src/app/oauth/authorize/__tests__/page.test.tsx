import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

/**
 * The consent screen mints an authorization code for WHOEVER is signed in on
 * this browser. Before #663 it neither said who that was nor offered a way to
 * change it, so a self-hoster connecting an instance granted from whatever
 * session Chrome happened to hold, silently. These two contracts are the fix.
 */

const mockNavigate = vi.fn()
const mockSignOut = vi.fn().mockResolvedValue({ error: null })

vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  useSearchParams: () => [new URLSearchParams(window.location.search)],
}))

const SIGNED_IN = { id: "u1", email: "user@example.com" }
let mockAuthUser: typeof SIGNED_IN | null = SIGNED_IN

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: mockAuthUser, loading: false }),
}))

vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { signOut: mockSignOut } }),
}))

const mockAppInfo = vi.fn()
const mockAuthorize = vi.fn()

vi.mock("@/lib/api", () => ({
  getOAuthAppInfo: (...args: unknown[]) => mockAppInfo(...args),
  oauthAuthorize: (...args: unknown[]) => mockAuthorize(...args),
}))

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

// SUT imported AFTER the mocks so `vi.mock` takes effect.
import OAuthAuthorizePage from "../page"

const AUTHORIZE_PATH =
  "/oauth/authorize?client_id=cid-123&redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fv1%2Fnodaro-connect%2Fcallback&scope=jobs%3Aread&response_type=code"

const REDIRECT_URI = "http://localhost:3000/v1/nodaro-connect/callback"

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthUser = SIGNED_IN
  mockAppInfo.mockResolvedValue({ name: "Nodaro instance (localhost:3000)", kind: "user", redirectUriRegistered: true })
  window.history.replaceState({}, "", AUTHORIZE_PATH)
})

describe("OAuth consent screen — which account is granting", () => {
  it("names the signed-in account the code will be minted for", async () => {
    render(<OAuthAuthorizePage />)
    expect(await screen.findByText(/user@example\.com/)).toBeInTheDocument()
  })

  it("signs out and returns to the SAME consent URL when switching account", async () => {
    const user = userEvent.setup()
    render(<OAuthAuthorizePage />)

    await user.click(await screen.findByRole("button", { name: /use a different account/i }))

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
    // scope "local": switching accounts must not revoke the account's
    // sessions on other devices — the auth-js default is "global", which
    // does exactly that.
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" })
    // Relative return_to — the login page drops absolute URLs, which is how
    // the consent screen got lost mid community-connect on 2026-08-14.
    expect(mockNavigate).toHaveBeenCalledWith(
      `/login?return_to=${encodeURIComponent(AUTHORIZE_PATH)}`,
    )
  })

  it("still navigates to login when sign-out reports an error, rather than stranding the user", async () => {
    // auth-js reports failure by RESOLVING { error } (it does not throw),
    // and removes the local session even then — the flow must proceed.
    mockSignOut.mockResolvedValueOnce({ error: new Error("server 500") })
    const user = userEvent.setup()
    render(<OAuthAuthorizePage />)

    await user.click(await screen.findByRole("button", { name: /use a different account/i }))

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(
        `/login?return_to=${encodeURIComponent(AUTHORIZE_PATH)}`,
      ),
    )
  })

  it("still navigates to login when sign-out crashes (thrown), rather than stranding the user", async () => {
    mockSignOut.mockRejectedValueOnce(new Error("network down"))
    const user = userEvent.setup()
    render(<OAuthAuthorizePage />)

    await user.click(await screen.findByRole("button", { name: /use a different account/i }))

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(
        `/login?return_to=${encodeURIComponent(AUTHORIZE_PATH)}`,
      ),
    )
  })
})

/**
 * The Cancel button sends the browser to redirect_uri without ever reaching
 * POST /v1/oauth/authorize, which is where the Allow path checks the URI
 * against the registered list. Cancel used to trust the query string
 * verbatim: an open redirect from a Nodaro URL, and possibly worse. Now the
 * page asks the server up front and refuses to render, or navigate, for an
 * unregistered URI.
 */
describe("OAuth consent screen — redirect_uri must be registered", () => {
  it("asks the server about the exact redirect_uri from the query string", async () => {
    render(<OAuthAuthorizePage />)
    await screen.findByRole("button", { name: /allow/i })
    expect(mockAppInfo).toHaveBeenCalledWith("cid-123", REDIRECT_URI, [])
  })

  it("renders an error and no Allow/Cancel when the redirect_uri is not registered", async () => {
    mockAppInfo.mockResolvedValue({ name: "Nodaro instance (localhost:3000)", kind: "user", redirectUriRegistered: false })
    render(<OAuthAuthorizePage />)
    expect(await screen.findByText(/not registered for this app/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /allow/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull()
  })

  it("offers no redirect at all when the app could not be loaded (unknown or suspended client_id)", async () => {
    mockAppInfo.mockRejectedValue(new Error("Unknown client_id or app suspended"))
    render(<OAuthAuthorizePage />)
    expect(await screen.findByText(/unknown client_id/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /allow/i })).toBeNull()
  })

  it("keeps working against a server that does not answer the question (older backend)", async () => {
    mockAppInfo.mockResolvedValue({ name: "Nodaro instance (localhost:3000)", kind: "user" })
    render(<OAuthAuthorizePage />)
    expect(await screen.findByRole("button", { name: /allow/i })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument()
  })
})

/**
 * A deployment that lists its MCP clients (MCP_ALLOWED_CLIENT_IDS) refuses an
 * unlisted client that asks for MCP before consent. The server can only tell
 * when it sees the client's RFC 8707 `resource`, so the page forwards it on
 * both calls, and a refusal from app-info shows through the existing
 * could-not-load screen: no Allow, no Cancel, no new wording.
 */
describe("OAuth consent screen — the resource the client asks for reaches the server", () => {
  const RESOURCE = "https://mcp.example.com/mcp"

  it("forwards every resource to app-info and to the Allow call", async () => {
    window.history.replaceState({}, "", `${AUTHORIZE_PATH}&resource=${encodeURIComponent(RESOURCE)}`)
    mockAuthorize.mockResolvedValue({ code: "c", state: null, redirectUri: REDIRECT_URI })
    const user = userEvent.setup()
    render(<OAuthAuthorizePage />)
    await user.click(await screen.findByRole("button", { name: /allow/i }))
    expect(mockAppInfo).toHaveBeenCalledWith("cid-123", REDIRECT_URI, [RESOURCE])
    await waitFor(() => expect(mockAuthorize).toHaveBeenCalledTimes(1))
    expect(mockAuthorize.mock.calls[0]![0]).toMatchObject({ clientId: "cid-123", resource: RESOURCE })
  })

  it("sends no resource when the client named none", async () => {
    mockAuthorize.mockResolvedValue({ code: "c", state: null, redirectUri: REDIRECT_URI })
    const user = userEvent.setup()
    render(<OAuthAuthorizePage />)
    await user.click(await screen.findByRole("button", { name: /allow/i }))
    await waitFor(() => expect(mockAuthorize).toHaveBeenCalledTimes(1))
    expect(mockAuthorize.mock.calls[0]![0].resource).toBeUndefined()
  })

  it("a client the deployment refuses for MCP gets no consent screen", async () => {
    window.history.replaceState({}, "", `${AUTHORIZE_PATH}&resource=${encodeURIComponent(RESOURCE)}`)
    mockAppInfo.mockRejectedValue(new Error("This deployment accepts MCP connections only from the clients it has set up. Connect through the deployment's own app."))
    render(<OAuthAuthorizePage />)
    expect(await screen.findByText(/only from the clients it has set up/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /allow/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull()
  })
})

/**
 * What the person agrees to is the line the page shows. `editor:read` lets an
 * app read the editor, show itself there and point at what it reads, all
 * without changing the project; changing it is `editor:write`'s line alone.
 */
describe("OAuth consent screen — the editor permissions", () => {
  it("the editor:read line says it can read, show itself in the editor and point at what it reads", async () => {
    window.history.replaceState({}, "", AUTHORIZE_PATH.replace("scope=jobs%3Aread", "scope=editor%3Aread"))
    render(<OAuthAuthorizePage />)
    const line = await screen.findByText(/^Read your video editor projects and timeline/)
    expect(line).toHaveTextContent(/show itself in your editor/)
    expect(line).toHaveTextContent(/point at what it reads/)
    expect(line).not.toHaveTextContent(/\bedit\b/i)
  })

  it("the editor:write line still says it edits and starts paid edits the person confirms", async () => {
    window.history.replaceState({}, "", AUTHORIZE_PATH.replace("scope=jobs%3Aread", "scope=editor%3Aread%20editor%3Awrite"))
    render(<OAuthAuthorizePage />)
    expect(await screen.findByText("Edit your video editor projects and start paid edits you confirm")).toBeInTheDocument()
    expect(screen.getByText(/^Read your video editor projects and timeline/)).toBeInTheDocument()
  })
})

/**
 * The consent page is never answered inside another page's frame: a page that
 * framed it could cover it and steer a click on Allow. The proxy's
 * frame-ancestors 'none' guards only a load of this page; a framed page of ours
 * that moves here inside the app (a sign-in's redirect) loads no new document,
 * so the page checks for itself. `window.self` stands in for a frame: `top` is
 * unforgeable in the DOM, `self` is replaceable.
 */
describe("OAuth consent screen — never inside another page", () => {
  function framed(run: () => Promise<void>): () => Promise<void> {
    return async () => {
      const own = Object.getOwnPropertyDescriptor(window, "self")
      Object.defineProperty(window, "self", { configurable: true, value: {} })
      try {
        await run()
      } finally {
        if (own) Object.defineProperty(window, "self", own)
      }
    }
  }

  it("offers no Allow and no Cancel inside a frame, only a link that opens this same request on its own", framed(async () => {
    render(<OAuthAuthorizePage />)
    const open = await screen.findByRole("link", { name: /open in a new window/i })
    expect(open).toHaveAttribute("href", window.location.href)
    expect(open).toHaveAttribute("target", "_blank")
    expect(open.getAttribute("rel")).toMatch(/noopener/)
    expect(screen.queryByRole("button", { name: /allow/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull()
    expect(screen.queryByText(/user@example\.com/)).toBeNull()
    expect(mockAppInfo).not.toHaveBeenCalled()
    expect(mockAuthorize).not.toHaveBeenCalled()
  }))

  it("does not send a signed-out visitor to sign in inside the frame", framed(async () => {
    mockAuthUser = null
    render(<OAuthAuthorizePage />)
    await screen.findByRole("link", { name: /open in a new window/i })
    expect(mockNavigate).not.toHaveBeenCalled()
  }))

  it("a page of its own (a tab or a pop-up window) still shows Allow", async () => {
    render(<OAuthAuthorizePage />)
    expect(await screen.findByRole("button", { name: /allow/i })).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /open in a new window/i })).toBeNull()
  })
})
