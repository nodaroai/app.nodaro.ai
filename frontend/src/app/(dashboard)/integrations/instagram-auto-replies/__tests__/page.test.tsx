/**
 * The Instagram auto-replies page, against a mocked server: it lists the
 * account's rules, a new rule posts the body the server takes, a toggle
 * patches `active`, the dry run shows what would be sent, the plan limit is
 * said in words, the linked Facebook Page row and the "Where" choice, and
 * with the feature off the page says so and asks nothing else.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { useLocaleStore } from "@/lib/locale-store"
import { en } from "@/lib/i18n/en"
import type { AutoReplyAccount, AutoReplyRule, AutoReplyStatus } from "@/lib/instagram-autoreply-api"
import { axeViolations } from "@/test/axe"

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "u1" } }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import InstagramAutoRepliesPage from "../page"

const CONN = "00000000-0000-4000-8000-0000000000a1"

const STATUS_ON: AutoReplyStatus = {
  enabled: true,
  mode: "on",
  allowance: { monthlyDms: 1000, accounts: 1, rules: 5 },
  usage: { dmsThisMonth: 12, periodStart: "2026-12-01T00:00:00Z" },
  paused: false,
}

const RULE: AutoReplyRule = {
  id: "rule-1",
  connectionId: CONN,
  name: "Price question",
  channel: "instagram",
  trigger: "comment",
  keywords: ["price", "cost"],
  matchMode: "contains",
  mediaIds: [],
  publicReply: "Sent you a DM!",
  dmText: "Hi! The price is on our site.",
  dmButton: { title: "Shop", url: "https://shop.example.com" },
  active: true,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
}

interface Call {
  readonly url: string
  readonly method: string
  readonly body: unknown
}

const ACCOUNT: AutoReplyAccount = {
  connectionId: CONN,
  igUserId: "1789",
  username: "shop.example",
  avatarUrl: null,
  reconnectNeeded: false,
  facebookPage: null,
}

let status: AutoReplyStatus = STATUS_ON
let account: AutoReplyAccount = ACCOUNT
let rules: AutoReplyRule[] = [RULE]
let createResponse: { status: number; body: unknown } | null = null
const calls: Call[] = []

function json(code: number, body: unknown) {
  return { ok: code >= 200 && code < 300, status: code, json: async () => body }
}

const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const method = init?.method ?? "GET"
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
  calls.push({ url, method, body })
  const path = url.split("?")[0]
  if (path === "/v1/instagram/autoreply/status") return json(200, status)
  if (path === "/v1/instagram/autoreply/accounts") {
    return json(200, { accounts: [account] })
  }
  if (path === "/v1/social/auth-url") return json(200, { url: "https://www.facebook.com/dialog/oauth?config_id=pages" })
  if (path === "/v1/instagram/autoreply/rules" && method === "GET") return json(200, { rules })
  if (path === "/v1/instagram/autoreply/rules" && method === "POST") {
    if (createResponse) return json(createResponse.status, createResponse.body)
    return json(200, { rule: { ...RULE, ...(body as object), id: "rule-2" } })
  }
  if (path.startsWith("/v1/instagram/autoreply/rules/") && path.endsWith("/test")) {
    return json(200, {
      matched: true,
      reason: null,
      would: { publicReply: "Sent you a DM!", dm: { text: "Hi! The price is on our site.", button: { title: "Shop", url: "https://shop.example.com" } } },
    })
  }
  if (path.startsWith("/v1/instagram/autoreply/rules/") && method === "PATCH") {
    return json(200, { rule: { ...RULE, ...(body as object) } })
  }
  if (path === "/v1/instagram/autoreply/sends") {
    return json(200, {
      sends: [
        {
          id: "s1",
          ruleId: "rule-1",
          connectionId: CONN,
          kind: "private_reply",
          status: "sent",
          reason: null,
          recipientUsername: "dana",
          commentId: "c1",
          createdAt: "2026-12-02T09:00:00Z",
        },
      ],
    })
  }
  if (path === "/v1/instagram/autoreply/stats") {
    return json(200, {
      periodStart: "2026-12-01T00:00:00Z",
      dmsSent: 12,
      publicReplies: 4,
      failed: 1,
      skipped: 0,
      allowance: 1000,
      remaining: 988,
      paused: false,
      byRule: [{ ruleId: "rule-1", name: "Price question", sent: 12 }],
    })
  }
  return json(404, { error: { code: "not_found", message: "Not found" } })
})

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/integrations/instagram-auto-replies"]}>
        <InstagramAutoRepliesPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  useLocaleStore.setState({ locale: "en", dir: "ltr" })
  status = STATUS_ON
  account = ACCOUNT
  rules = [RULE]
  createResponse = null
  calls.length = 0
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("Instagram auto-replies page", () => {
  it("lists the account's rules with what they listen for and the month's usage", async () => {
    renderPage()
    expect(await screen.findByRole("switch", { name: "Rule on: Price question" })).toBeInTheDocument()
    expect(screen.getByText("Keywords: price, cost")).toBeInTheDocument()
    expect(screen.getByText("Sent this month: 12")).toBeInTheDocument()
    expect(await screen.findByText("Messages sent: 12 of 1,000")).toBeInTheDocument()
    expect(screen.getByRole("switch", { name: "Rule on: Price question" })).toBeChecked()
    expect(screen.getByText(en["igAuto.howComment"])).toBeInTheDocument()
    expect(screen.getByText(en["igAuto.howDm"])).toBeInTheDocument()
    expect(await screen.findByText("@dana")).toBeInTheDocument()
    expect(calls.some((c) => c.url === `/v1/instagram/autoreply/rules?connectionId=${CONN}`)).toBe(true)
  })

  it("creates a rule with the body the server takes", async () => {
    renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    fireEvent.click(screen.getByRole("button", { name: "New rule" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "  Link please " } })
    fireEvent.change(within(dialog).getByLabelText("Keywords"), { target: { value: "link, LINK , info, link" } })
    fireEvent.click(within(dialog).getByLabelText("Exactly a keyword"))
    fireEvent.change(within(dialog).getByLabelText("Public reply under the comment (optional)"), {
      target: { value: "Check your DMs" },
    })
    fireEvent.change(within(dialog).getByLabelText("Private message"), { target: { value: "Here is the link" } })
    fireEvent.click(within(dialog).getByRole("switch", { name: "Add a link button" }))
    fireEvent.change(within(dialog).getByLabelText("Button text"), { target: { value: "Open" } })
    fireEvent.change(within(dialog).getByLabelText("Button link (https)"), { target: { value: "https://example.com/x" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }))

    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/v1/instagram/autoreply/rules")).toBe(true))
    const post = calls.find((c) => c.method === "POST" && c.url === "/v1/instagram/autoreply/rules")
    expect(post?.body).toEqual({
      connectionId: CONN,
      name: "Link please",
      channel: "instagram",
      trigger: "comment",
      keywords: ["link", "LINK", "info"],
      matchMode: "exact",
      mediaIds: [],
      publicReply: "Check your DMs",
      dmText: "Here is the link",
      dmButton: { title: "Open", url: "https://example.com/x" },
      active: true,
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("a message rule sends no comment-only fields, and the form refuses an http button link", async () => {
    renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    fireEvent.click(screen.getByRole("button", { name: "New rule" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByLabelText("Messages sent to me"))
    expect(within(dialog).queryByLabelText("Public reply under the comment (optional)")).not.toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "DM hello" } })
    fireEvent.change(within(dialog).getByLabelText("Private message"), { target: { value: "Thanks for writing!" } })
    fireEvent.click(within(dialog).getByRole("switch", { name: "Add a link button" }))
    fireEvent.change(within(dialog).getByLabelText("Button text"), { target: { value: "Open" } })
    fireEvent.change(within(dialog).getByLabelText("Button link (https)"), { target: { value: "http://example.com" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }))
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(en["igAuto.errButton"])
    expect(calls.some((c) => c.method === "POST")).toBe(false)

    fireEvent.click(within(dialog).getByRole("switch", { name: "Add a link button" }))
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true))
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({
      trigger: "dm",
      mediaIds: [],
      publicReply: null,
      dmButton: null,
    })
  })

  it("says the plan's limit in words when the server refuses a new rule", async () => {
    createResponse = { status: 403, body: { error: { code: "plan_limit", message: "Rule limit reached" } } }
    renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    fireEvent.click(screen.getByRole("button", { name: "New rule" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Another" } })
    fireEvent.change(within(dialog).getByLabelText("Private message"), { target: { value: "Hello" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }))
    expect(await within(dialog).findByText(en["igAuto.planLimit"])).toBeInTheDocument()
  })

  it("turns a rule off with a PATCH of active only", async () => {
    renderPage()
    fireEvent.click(await screen.findByRole("switch", { name: "Rule on: Price question" }))
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true))
    const patch = calls.find((c) => c.method === "PATCH")
    expect(patch?.url).toBe("/v1/instagram/autoreply/rules/rule-1")
    expect(patch?.body).toEqual({ active: false })
  })

  it("the try box shows what would be sent, without sending", async () => {
    renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    fireEvent.change(screen.getByLabelText("Comment or message"), { target: { value: "what is the price?" } })
    fireEvent.click(screen.getByRole("button", { name: "Try" }))
    expect(await screen.findByText("Match. This would be sent:")).toBeInTheDocument()
    expect(screen.getByText("Button: Shop")).toBeInTheDocument()
    const test = calls.find((c) => c.url.endsWith("/test"))
    expect(test?.url).toBe("/v1/instagram/autoreply/rules/rule-1/test")
    expect(test?.body).toEqual({ text: "what is the price?" })
  })

  it("shows the empty state when the account has no rules", async () => {
    rules = []
    renderPage()
    expect(await screen.findByText(en["igAuto.noRules"])).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Try" })).not.toBeInTheDocument()
  })

  it("shows one @ before a stored name that already has it", async () => {
    account = { ...ACCOUNT, username: "@shop.example" }
    renderPage()
    expect(await screen.findByText("@shop.example")).toBeInTheDocument()
    expect(screen.queryByText("@@shop.example")).not.toBeInTheDocument()
  })

  it("offers no Facebook Page row where the Page connect is not offered", async () => {
    renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    expect(screen.queryByTestId("facebook-page-row")).not.toBeInTheDocument()
  })

  it("offers to connect the Facebook Page, opening the Pages login", async () => {
    status = { ...STATUS_ON, pagesAvailable: true }
    const open = vi.fn((_url: string, _name: string, _features: string): Window | null => null)
    vi.stubGlobal("open", open)
    renderPage()
    const row = await screen.findByTestId("facebook-page-row")
    expect(within(row).getByText(en["igAuto.fbNotConnected"])).toBeInTheDocument()
    expect(within(row).getByText(en["igAuto.fbHint"])).toBeInTheDocument()
    fireEvent.click(within(row).getByRole("button", { name: "Connect Facebook Page" }))
    await waitFor(() => expect(open).toHaveBeenCalled())
    expect(calls.some((c) => c.url === "/v1/social/auth-url?platform=instagram-standalone&variant=pages")).toBe(true)
    expect(open.mock.calls[0]?.[0]).toBe("https://www.facebook.com/dialog/oauth?config_id=pages")
  })

  it("keeps the Facebook choice off until the Page is connected", async () => {
    status = { ...STATUS_ON, pagesAvailable: true }
    renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    fireEvent.click(screen.getByRole("button", { name: "New rule" }))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("radio", { name: "Instagram" })).toBeChecked()
    expect(within(dialog).getByRole("radio", { name: "Facebook Page" })).toBeDisabled()
  })

  it("with the Page connected, shows it and saves a rule that answers on Facebook", async () => {
    status = { ...STATUS_ON, pagesAvailable: true }
    account = { ...ACCOUNT, facebookPage: { pageId: "555", name: "Shop Page", reconnectNeeded: false } }
    renderPage()
    const row = await screen.findByTestId("facebook-page-row")
    expect(within(row).getByText("Shop Page · Connected")).toBeInTheDocument()
    expect(within(row).queryByRole("button")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "New rule" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByRole("radio", { name: "Facebook Page" }))
    expect(within(dialog).getByText(en["igAuto.howCommentFacebook"])).toBeInTheDocument()
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "FB price" } })
    fireEvent.change(within(dialog).getByLabelText("Private message"), { target: { value: "Prices inside" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }))
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true))
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ channel: "facebook", name: "FB price" })
  })

  it("with the feature off, says it is not available and asks for nothing else", async () => {
    status = { ...STATUS_ON, enabled: false, mode: "off" }
    renderPage()
    expect(await screen.findByText(en["igAuto.unavailable"])).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "New rule" })).not.toBeInTheDocument()
    expect(calls.map((c) => c.url)).toEqual(["/v1/instagram/autoreply/status"])
  })

  it("has no accessibility violations", async () => {
    const { container } = renderPage()
    await screen.findByRole("switch", { name: "Rule on: Price question" })
    await screen.findByText("@dana")
    expect(await axeViolations(container)).toEqual([])
  })

  it("has no accessibility violations with the Facebook Page row and the rule form open", async () => {
    status = { ...STATUS_ON, pagesAvailable: true }
    renderPage()
    await screen.findByTestId("facebook-page-row")
    fireEvent.click(screen.getByRole("button", { name: "New rule" }))
    const dialog = await screen.findByRole("dialog")
    expect(await axeViolations(dialog)).toEqual([])
  })
})
