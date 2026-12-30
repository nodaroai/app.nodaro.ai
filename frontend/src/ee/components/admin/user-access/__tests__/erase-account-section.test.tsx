/**
 * "Delete account permanently…" in Access & risk: the preview first, the
 * account's email typed out, then the server's result. Nothing is sent but
 * the preview until the admin types and presses; a refusal is shown with
 * every reason the server gave; the labels follow the page's language switch.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

const h = vi.hoisted(() => ({ getAuthHeaders: vi.fn(async () => ({ Authorization: "Bearer t" })) }))
vi.mock("@/lib/api", () => ({ getAuthHeaders: h.getAuthHeaders }))
vi.mock("@/lib/edition", async (orig) => ({
  ...(await orig<typeof import("@/lib/edition")>()),
  hasAdmin: () => true,
}))

import { __forgetLanguage } from "@/ee/components/admin/numbers/language"
import { EraseAccountSection } from "../erase-account-section"

const USER_ID = "00000000-0000-4000-8000-0000000000b2"
const EMAIL = "person@example.test"
const URL = `/v1/admin/users/${USER_ID}/erasure`

const PREVIEW = {
  userId: USER_ID,
  state: "ready",
  confirmWith: "email",
  refusals: [],
  database: [
    { column: "public.jobs.user_id", rows: 12, error: null, plan: { kind: "cascade" } },
    { column: "public.credit_transactions.user_id", rows: 3, error: null, plan: { kind: "unlinked", reason: "Kept without the link to the account." } },
  ],
  storage: { folders: 9, files: 40, editorFiles: 2, keptShared: 1 },
  thirdParties: { loopsConfigured: true, stripeCustomerId: "cus_1", everPaid: true, socialConnections: 0, trainedModels: 1, providerVoices: 0, visitorIds: 2 },
  manualSteps: ["Microsoft Clarity keeps session recordings keyed by the account id."],
}

const RESULT = {
  userId: USER_ID,
  status: "erased",
  refusals: [],
  done: ["Deleted 40 stored file(s) and 2 video-editor file(s)."],
  kept: ["They paid: their payment records stay as tax law requires."],
  problems: [],
  manualSteps: PREVIEW.manualSteps,
}

type Reply = { status?: number; body: unknown }
let routes: Record<string, () => Reply> = {}
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const key = `${init?.method ?? "GET"} ${url}`
  const route = routes[key]
  if (!route) throw new Error(`unexpected fetch: ${key}`)
  const reply = route()
  const status = reply.status ?? 200
  return { ok: status < 400, status, json: async () => reply.body } as unknown as Response
})
const sent = (method: string) => fetchMock.mock.calls.filter(([url, init]) => url === URL && (init?.method ?? "GET") === method)

function renderSection() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <EraseAccountSection userId={USER_ID} email={EMAIL} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  __forgetLanguage("en")
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  routes = {
    [`GET ${URL}`]: () => ({ body: { data: PREVIEW } }),
    [`POST ${URL}`]: () => ({ body: { data: RESULT } }),
  }
})

describe("EraseAccountSection", () => {
  it("reads nothing until opened, then shows the preview", async () => {
    renderSection()
    expect(fetchMock).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: /delete account permanently/i }))
    expect(await screen.findByText(/public\.jobs\.user_id · 12/)).toBeInTheDocument()
    expect(screen.getByText(/public\.credit_transactions\.user_id · 3/)).toBeInTheDocument()
    expect(screen.getByText(/tax law requires/)).toBeInTheDocument()
    expect(screen.getByText(/Microsoft Clarity/)).toBeInTheDocument()
    expect(sent("POST")).toHaveLength(0)
  })

  it("erases only after the email is typed, and shows the result", async () => {
    renderSection()
    await userEvent.click(screen.getByRole("button", { name: /delete account permanently/i }))
    const press = await screen.findByRole("button", { name: /^delete permanently$/i })
    expect(press).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/type the account's email/i), EMAIL)
    await userEvent.click(press)
    expect(await screen.findByText(/everything it held are deleted/i)).toBeInTheDocument()
    expect(screen.getByText(/Deleted 40 stored file/)).toBeInTheDocument()
    expect(JSON.parse(sent("POST")[0]![1]!.body as string)).toEqual({ confirm: EMAIL })
    expect(screen.getByRole("link", { name: /back to users/i })).toHaveAttribute("href", "/admin/users")
  })

  it("shows every reason of a refusal, and the columns it names", async () => {
    routes[`POST ${URL}`] = () => ({
      status: 409,
      body: {
        error: { code: "legal_hold", message: "held" },
        data: { ...RESULT, status: "refused", refusals: [{ code: "legal_hold", message: "held" }, { code: "blocked_by_rows", message: "rows", columns: ["public.organizations.owner_user_id"] }] },
      },
    })
    renderSection()
    await userEvent.click(screen.getByRole("button", { name: /delete account permanently/i }))
    await userEvent.type(await screen.findByLabelText(/type the account's email/i), EMAIL)
    await userEvent.click(screen.getByRole("button", { name: /^delete permanently$/i }))
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(/evidence of a complaint/)
    expect(alert).toHaveTextContent("public.organizations.owner_user_id")
  })

  it("offers no erase for a refused account", async () => {
    routes[`GET ${URL}`] = () => ({ body: { data: { ...PREVIEW, state: "refused", refusals: [{ code: "target_is_admin", message: "admin" }] } } })
    renderSection()
    await userEvent.click(screen.getByRole("button", { name: /delete account permanently/i }))
    expect(await screen.findByText(/Admins cannot be deleted/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^delete permanently$/i })).toBeNull()
  })

  it("speaks Hebrew when the page does", async () => {
    __forgetLanguage("he")
    renderSection()
    await userEvent.click(screen.getByRole("button", { name: "מחיקת החשבון לצמיתות…" }))
    expect(await screen.findByLabelText("הקלידו את כתובת המייל של החשבון לאישור")).toBeInTheDocument()
  })
})
