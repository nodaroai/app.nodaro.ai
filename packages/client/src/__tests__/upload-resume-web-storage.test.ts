/**
 * `webStorageResume`: the Web Storage area holds only the retry key. Each item
 * is named by the prefix and a SHA-256 hex of the file's id (never the id: no
 * file name, size or content digest is written), nothing is kept where the
 * digest cannot be made, and items under the raw-id names earlier versions
 * wrote are removed when the store is made.
 */
import { afterEach, describe, expect, it, vi } from "vitest"
import { resumeIdOf, webStorageResume } from "../upload-resume.js"

/** A Web Storage area over a Map, listable like `sessionStorage`. */
function area(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial))
  return {
    items,
    get length() {
      return items.size
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  }
}

const FILE_NAME = "holiday-in-lisbon.mp4"
const file = () => new File([new Uint8Array(4096).fill(7)], FILE_NAME, { type: "video/mp4", lastModified: 1_700_000_000_000 })
const KEY = "kept-retry-key-1"

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("webStorageResume", () => {
  it("keeps the key under a digest of the file's id: no item name or value holds the file's name, size or digest", async () => {
    const id = (await resumeIdOf(file()))!
    expect(id).toContain(FILE_NAME)
    const storage = area()
    const store = webStorageResume(storage, "pre:")
    await store.save(id, KEY)
    const [[name, value]] = [...storage.items.entries()]
    expect(name).toMatch(/^pre:[0-9a-f]{64}$/)
    expect(value).toBe(KEY)
    const fingerprint = JSON.parse(id) as [string, number, number, string]
    for (const part of [FILE_NAME, String(fingerprint[1]), String(fingerprint[2]), fingerprint[3]]) {
      expect(name).not.toContain(part)
      expect(value).not.toContain(part)
    }
    expect(await store.load(id)).toBe(KEY)
    // A store made again (a reloaded page) finds it under the same name.
    expect(await webStorageResume(storage, "pre:").load(id)).toBe(KEY)
    await store.clear(id)
    expect(storage.items.size).toBe(0)
  })

  it("where the digest cannot be made, keeps nothing and finds nothing", async () => {
    const storage = area()
    vi.stubGlobal("crypto", {})
    const store = webStorageResume(storage, "p:")
    await store.save('["a.mp4",1,2,"ff"]', KEY)
    expect(storage.items.size).toBe(0)
    expect(await store.load('["a.mp4",1,2,"ff"]')).toBeNull()
  })

  it("removes the items earlier versions kept under the raw id, and leaves every other item", async () => {
    const hex = "c".repeat(64)
    const storage = area({
      [`pre:["holiday-in-lisbon.mp4",4096,1700000000000,"${hex}"]`]: KEY,
      ["pre:" + "a".repeat(64)]: KEY,
      ['pre:["not-an-id"]']: "kept",
      [`pre:["x.mp4",1,2,"short"]`]: "kept",
      [`other:["x.mp4",1,2,"${hex}"]`]: "kept",
    })
    webStorageResume(storage, "pre:")
    expect([...storage.items.keys()].sort()).toEqual(
      ['other:["x.mp4",1,2,"' + hex + '"]', "pre:" + "a".repeat(64), 'pre:["not-an-id"]', 'pre:["x.mp4",1,2,"short"]'].sort(),
    )
  })

  it("removes nothing under an empty or very short prefix", async () => {
    const hex = "c".repeat(64)
    for (const prefix of ["", "p:"]) {
      const storage = area({ [`${prefix}["a.mp4",1,2,"${hex}"]`]: "kept" })
      webStorageResume(storage, prefix)
      expect(storage.items.size).toBe(1)
    }
  })

  it("runs one file's calls in the order they were made, however long each digest takes", async () => {
    const real = globalThis.crypto.subtle
    let n = 0
    // The first digest is slow, the later ones quick: without ordering, the clear would land after the second save.
    vi.stubGlobal("crypto", {
      subtle: {
        digest: async (algo: AlgorithmIdentifier, data: BufferSource) => {
          const wait = n++ === 0 ? 60 : 0
          await new Promise((r) => setTimeout(r, wait))
          return real.digest(algo, data)
        },
      },
    })
    const storage = area()
    const store = webStorageResume(storage, "pre:")
    const order: string[] = []
    const a = Promise.resolve(store.save("id", "key-1")).then(() => order.push("save 1"))
    const b = Promise.resolve(store.clear("id")).then(() => order.push("clear"))
    const c = Promise.resolve(webStorageResume(storage, "pre:").save("id", "key-2")).then(() => order.push("save 2"))
    await Promise.all([a, b, c])
    expect(order).toEqual(["save 1", "clear", "save 2"])
    expect([...storage.items.values()]).toEqual(["key-2"])
  })

  it("an area that cannot be listed is used as it is", async () => {
    const items = new Map<string, string>()
    const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
    const store = webStorageResume(storage, "p:")
    await store.save("id", KEY)
    expect(await store.load("id")).toBe(KEY)
  })
})
