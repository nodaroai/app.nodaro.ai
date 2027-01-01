import { describe, it, expect, vi, beforeEach } from "vitest"

const graph = vi.hoisted(() => ({ listManagedPages: vi.fn(), subscribePageWebhooks: vi.fn() }))
const pageStore = vi.hoisted(() => ({ savePage: vi.fn() }))
const store = vi.hoisted(() => ({ ownedConnections: vi.fn(), recordMetaUserIds: vi.fn() }))
const unified = vi.hoisted(() => ({ fetchLoginUserIds: vi.fn() }))
const ready = vi.hoisted(() => ({ value: true }))

vi.mock("../page-graph.js", () => graph)
vi.mock("../page-store.js", () => pageStore)
vi.mock("../store.js", () => store)
vi.mock("../../social/platforms/instagram-unified.js", () => unified)
vi.mock("../../../lib/autoreply-facebook-column.js", () => ({ autoreplyFacebookReady: () => ready.value }))

import { connectFacebookPages, NO_PAGE_SHARED_MSG } from "../pages-connect.js"
import { facebookPagesLogin } from "../../social/providers/instagram-standalone-pages.js"

const NOW = Date.UTC(2026, 11, 30)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Date, "now").mockReturnValue(NOW)
  ready.value = true
  store.ownedConnections.mockResolvedValue([
    { id: "conn-1", platform_user_id: "ig-1" },
    { id: "conn-2", platform_user_id: "ig-2" },
  ])
  graph.subscribePageWebhooks.mockResolvedValue(undefined)
  unified.fetchLoginUserIds.mockResolvedValue([])
  store.recordMetaUserIds.mockResolvedValue(undefined)
})

describe("connectFacebookPages", () => {
  it("links each shared Page to the connected account it carries, and subscribes it", async () => {
    graph.listManagedPages.mockResolvedValue([
      { id: "p1", name: "Shop", accessToken: "pt1", instagramId: "ig-1" },
      { id: "p9", name: "Other", accessToken: "pt9", instagramId: "ig-elsewhere" },
    ])
    expect(await connectFacebookPages("user-1", { accessToken: "sys", expiresIn: 3600 })).toEqual({ label: "Shop" })
    expect(pageStore.savePage).toHaveBeenCalledTimes(1)
    expect(pageStore.savePage).toHaveBeenCalledWith({
      userId: "user-1", connectionId: "conn-1", pageId: "p1", pageName: "Shop", instagramAccountId: "ig-1", pageToken: "pt1",
      expiresAt: new Date(NOW + 3_600_000),
    })
    expect(graph.subscribePageWebhooks).toHaveBeenCalledWith("p1", "pt1")
  })

  it("says so when no Page was shared", async () => {
    graph.listManagedPages.mockResolvedValue([])
    await expect(connectFacebookPages("user-1", { accessToken: "sys" })).rejects.toThrow(NO_PAGE_SHARED_MSG)
  })

  it("names the shared Pages when none carries an account connected here", async () => {
    graph.listManagedPages.mockResolvedValue([{ id: "p9", name: "Other", accessToken: "pt9" }])
    await expect(connectFacebookPages("user-1", { accessToken: "sys" })).rejects.toThrow(/Other.*Connect the Instagram account first/)
    expect(pageStore.savePage).not.toHaveBeenCalled()
  })

  it("keeps the Page but says so when its subscription is refused", async () => {
    graph.listManagedPages.mockResolvedValue([{ id: "p1", name: "Shop", accessToken: "pt1", instagramId: "ig-1" }])
    graph.subscribePageWebhooks.mockRejectedValue(new Error("Requires pages_manage_metadata"))
    await expect(connectFacebookPages("user-1", { accessToken: "sys" })).rejects.toThrow(/Connected Shop, but: Shop: Requires pages_manage_metadata/)
    expect(pageStore.savePage).toHaveBeenCalled()
  })

  it("does not save a Page Meta gave no token for", async () => {
    graph.listManagedPages.mockResolvedValue([{ id: "p1", name: "Shop", instagramId: "ig-1" }])
    await expect(connectFacebookPages("user-1", { accessToken: "sys" })).rejects.toThrow(/did not give Nodaro access/)
    expect(pageStore.savePage).not.toHaveBeenCalled()
  })

  it("keeps the person this login names with each account a Page was linked to", async () => {
    graph.listManagedPages.mockResolvedValue([
      { id: "p1", name: "Shop", accessToken: "pt1", instagramId: "ig-1" },
      { id: "p2", name: "Brand", accessToken: "pt2", instagramId: "ig-2" },
    ])
    unified.fetchLoginUserIds.mockResolvedValue(["person-asid-7"])
    await connectFacebookPages("user-1", { accessToken: "sys" })
    expect(unified.fetchLoginUserIds).toHaveBeenCalledWith("sys")
    expect(store.recordMetaUserIds).toHaveBeenCalledWith("user-1", "conn-1", ["person-asid-7"])
    expect(store.recordMetaUserIds).toHaveBeenCalledWith("user-1", "conn-2", ["person-asid-7"])
  })

  it("never fails the Page connect over keeping the person", async () => {
    graph.listManagedPages.mockResolvedValue([{ id: "p1", name: "Shop", accessToken: "pt1", instagramId: "ig-1" }])
    unified.fetchLoginUserIds.mockResolvedValue(["person-asid-7"])
    store.recordMetaUserIds.mockRejectedValue(new Error("db down"))
    expect(await connectFacebookPages("user-1", { accessToken: "sys" })).toEqual({ label: "Shop" })
  })

  it("writes nothing when the login names no one", async () => {
    graph.listManagedPages.mockResolvedValue([{ id: "p1", name: "Shop", accessToken: "pt1", instagramId: "ig-1" }])
    await connectFacebookPages("user-1", { accessToken: "sys" })
    expect(store.recordMetaUserIds).not.toHaveBeenCalled()
  })

  it("refuses until the migration is in the database", async () => {
    ready.value = false
    await expect(connectFacebookPages("user-1", { accessToken: "sys" })).rejects.toThrow(/not available yet/)
    expect(graph.listManagedPages).not.toHaveBeenCalled()
  })
})

describe("facebookPagesLogin", () => {
  it("uses the Pages login configuration", () => {
    process.env.NODARO_CHAT_PAGES_CONFIG_ID = "pages-cfg"
    expect(facebookPagesLogin.configId()).toBe("pages-cfg")
    delete process.env.NODARO_CHAT_PAGES_CONFIG_ID
    expect(facebookPagesLogin.configId()).toBeUndefined()
    expect(facebookPagesLogin.requiredEnv).toEqual(["NODARO_CHAT_PAGES_CONFIG_ID"])
  })
})
