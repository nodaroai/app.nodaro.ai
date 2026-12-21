// Whose media files a connected app's save may add (`own-media.ts`): the platform's writer proof, asked once for every
// address added, read against the hosts the address rule read them against; "not theirs" and "no such file" alike; a
// failed lookup throws. And the one reader of the media a project names (`mediaAddressesOf`). The routes that ask it
// are in `routes/__tests__/editor-projects-app-own-media.test.ts`.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", async () => ({
  supabase: (await import("../../../routes/__tests__/editor-projects-media-owners.js")).supabaseWithMediaOwners({
    from: (table: string) => {
      throw new Error(`no table ${table}`)
    },
  }),
}))

import { config } from "../../../../lib/config.js"
import { judgeUrlsForRecording } from "../../../../lib/key-ownership.js"
import { MAX_ADDED_MEDIA_FILES, refuseMediaNotTheirs } from "../own-media.js"
import { ADDRESS_REFUSALS, mediaAddressesOf, type MediaAddress } from "../project-addresses.js"
import { EditorProjectRefusal } from "../refusal.js"
import { OWNER, STRANGER, jobOf, mediaOwners, resetMediaOwners, uploadedBy } from "../../../routes/__tests__/editor-projects-media-owners.js"

const OWN = "https://media.example.com"
const RULE = { ownStorage: { publicUrl: OWN, fallbackDomain: "files.example.net" } } as const
const MY_JOB = "f0000000-0000-4000-8000-00000000a001"
const upload = (n: number) => `uploads/videos/a0000000-0000-4000-8000-${String(n).padStart(12, "0")}.mp4`

beforeEach(() => {
  resetMediaOwners()
  uploadedBy(OWNER, upload(1))
  uploadedBy(STRANGER, upload(2))
  jobOf(OWNER, MY_JOB)
})

async function refusalOf(added: MediaAddress[], rule: Parameters<typeof refuseMediaNotTheirs>[1] = RULE): Promise<EditorProjectRefusal | null> {
  try {
    await refuseMediaNotTheirs(OWNER, rule, added)
    return null
  } catch (err) {
    if (err instanceof EditorProjectRefusal) return err
    throw err
  }
}

describe("refuseMediaNotTheirs", () => {
  it("passes the person's own files: an upload's storing row, a job's output, their own upload folder, on either host", async () => {
    const added = [
      { id: "a", url: `${OWN}/${upload(1)}` },
      { id: "b", url: `${OWN}/videos/${MY_JOB}-2.mp4` },
      { id: "c", url: `${OWN}/uploads/image/${OWNER}/b0000000-0000-4000-8000-000000000001.png` },
      { id: "d", url: `https://files.example.net/${upload(1)}` },
    ]
    expect(await refusalOf(added)).toBeNull()
  })

  it("passes an extracted audio and a GIF conversion stored at their job's slot; refuses the same kinds under the older keys", async () => {
    expect(await refusalOf([{ id: "a", url: `${OWN}/audios/${MY_JOB}.mp3` }, { id: "b", url: `${OWN}/videos/${MY_JOB}.mp4` }])).toBeNull()
    expect(await refusalOf([{ id: "c", url: `${OWN}/audios/yt-extract-b0000000-0000-4000-8000-000000000009.mp3` }])).toMatchObject({ code: "address_not_allowed" })
    expect(await refusalOf([{ id: "d", url: `${OWN}/videos/gif2mp4/${"c".repeat(64)}.mp4` }])).toMatchObject({ code: "address_not_allowed" })
  })

  it("refuses another person's file and a file that does not exist alike, naming the entry's path", async () => {
    const theirs = await refusalOf([{ id: "m-1", url: `${OWN}/${upload(2)}` }])
    const nowhere = await refusalOf([{ id: "m-1", url: `${OWN}/${upload(3)}` }])
    expect(theirs).toMatchObject({ status: 422, code: "address_not_allowed" })
    expect(theirs?.detail).toBe(`media.m-1.assetUrl: ${ADDRESS_REFUSALS.mediaAddress}`)
    expect([nowhere?.status, nowhere?.code, nowhere?.detail]).toEqual([theirs?.status, theirs?.code, theirs?.detail])
  })

  it("names an id that is not id-shaped as <key>, never its text", async () => {
    const refused = await refusalOf([{ id: "https://planted.example", url: `${OWN}/${upload(2)}` }])
    expect(refused?.detail).toBe(`media.<key>.assetUrl: ${ADDRESS_REFUSALS.mediaAddress}`)
  })

  it("reads the addresses against the rule's hosts, not the configured ones: an address the two read differently is refused", async () => {
    const saved = config.R2_PUBLIC_URL
    config.R2_PUBLIC_URL = "https://elsewhere.example"
    try {
      expect(await refusalOf([{ id: "a", url: `${OWN}/${upload(1)}` }])).toBeNull()
      // Held to other hosts (as if the rule had read it against them): not a file of this storage here, so refused.
      expect(await refusalOf([{ id: "a", url: `${OWN}/${upload(1)}` }], { ownStorage: { publicUrl: "https://other.example", fallbackDomain: "" } })).toMatchObject({ code: "address_not_allowed" })
    } finally {
      config.R2_PUBLIC_URL = saved
    }
  })

  it("asks nothing when the save is not held or adds nothing", async () => {
    await refuseMediaNotTheirs(OWNER, null, [{ id: "a", url: `${OWN}/${upload(2)}` }])
    await refuseMediaNotTheirs(OWNER, RULE, [])
    expect(mediaOwners.reads).toEqual([])
  })

  it(`asks once for every address, in batches; past ${MAX_ADDED_MEDIA_FILES} distinct addresses it is too_complex and asks nothing`, async () => {
    const many = Array.from({ length: 250 }, (_, i) => ({ id: `m${i}`, url: `${OWN}/${upload(1)}` }))
    many.push(...Array.from({ length: 249 }, (_, i) => ({ id: `n${i}`, url: `${OWN}/${upload(1000 + i)}` })))
    // 250 distinct addresses (the same one named 251 times counts once): three batches of keys.
    const refused = await refusalOf(many)
    expect(refused?.detail?.startsWith("media.n0.assetUrl")).toBe(true)
    expect(mediaOwners.reads.filter((t) => t === "assets")).toHaveLength(3)
    mediaOwners.reads.length = 0
    const tooMany = Array.from({ length: MAX_ADDED_MEDIA_FILES + 1 }, (_, i) => ({ id: `m${i}`, url: `${OWN}/${upload(i)}` }))
    expect(await refusalOf(tooMany)).toMatchObject({ status: 422, code: "too_complex" })
    expect(await refusalOf(tooMany.slice(1))).toMatchObject({ code: "address_not_allowed" })
    mediaOwners.reads.length = 0
    expect(await refusalOf(tooMany)).toMatchObject({ code: "too_complex" })
    expect(mediaOwners.reads).toEqual([])
  })

  it("throws when the lookup fails: never a pass, never a refusal that blames the file", async () => {
    mediaOwners.failure = { message: "connection reset" }
    await expect(refuseMediaNotTheirs(OWNER, RULE, [{ id: "a", url: `${OWN}/${upload(1)}` }])).rejects.toThrow(/lookup failed/)
    await expect(refuseMediaNotTheirs(OWNER, RULE, [{ id: "a", url: `${OWN}/${upload(1)}` }])).rejects.not.toBeInstanceOf(EditorProjectRefusal)
  })
})

describe("judgeUrlsForRecording", () => {
  it("answers each url as judgeUrlForRecording does, from one judgment of every key", async () => {
    const answers = await judgeUrlsForRecording(OWNER, [`${OWN}/${upload(1)}`, `${OWN}/${upload(2)}`, "https://planted.example/x.mp4", `${OWN}/a%2Fb.mp4`], undefined, RULE.ownStorage)
    expect(Object.fromEntries(answers)).toEqual({
      [`${OWN}/${upload(1)}`]: { kind: "owned", key: upload(1), url: `${OWN}/${upload(1)}` },
      [`${OWN}/${upload(2)}`]: { kind: "refused" },
      "https://planted.example/x.mp4": { kind: "external" },
      [`${OWN}/a%2Fb.mp4`]: { kind: "refused" },
    })
    expect(mediaOwners.reads.filter((t) => t === "assets")).toHaveLength(1)
  })
})

describe("mediaAddressesOf", () => {
  it("reads the envelope's media addresses only, in the ids' order", () => {
    const doc = {
      media: { zz: { assetUrl: `${OWN}/z` }, aa: { assetUrl: `${OWN}/a` }, nn: { assetUrl: null }, dd: { deviceOnly: true }, xx: "not an entry", ll: { assetUrl: [`${OWN}/l`] } },
      projectJson: { media: { m: { assetUrl: `${OWN}/nested` } }, items: [{ src: `${OWN}/src` }] },
    }
    expect(mediaAddressesOf(doc)).toEqual([
      { id: "aa", url: `${OWN}/a` },
      { id: "zz", url: `${OWN}/z` },
    ])
  })

  it("an older project that is no envelope names none", () => {
    for (const doc of [null, "text", [], { media: [] }, { media: null }, { project: {} }]) expect(mediaAddressesOf(doc)).toEqual([])
  })
})
