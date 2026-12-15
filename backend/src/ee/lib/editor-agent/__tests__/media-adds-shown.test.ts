// What an agent reads of a tab's media reports: known states and reasons as they are, any other as the fallback
// code, and the ids only in their shape and passing the allowlist (else null). A first-party page's report reads
// exactly as it was sent.
import { describe, expect, it } from "vitest"
import { mayStay } from "../address-allowlist.js"
import { MEDIA_ADD_FALLBACK_REASON, MEDIA_ADD_REASONS, MEDIA_ADD_STATES, shownMediaAdds } from "../media-adds-shown.js"

const REQUEST = "add_00000000-0000-4000-8000-0000000000c3"
const REF = "agent-media-3f2a6b1c-1234-4abc-8def-0123456789ab"
const MEDIA_ID = "8d116ece-1738-47d9-bd9c-172411e20b8f"
const ASSET = "0b9a6f8e-1111-4222-8333-444455556666"

describe("a tab's media reports, as an agent reads them", () => {
  it("passes a first-party page's report as it was sent: every state and every reason it writes", () => {
    const items = [
      ...MEDIA_ADD_STATES.map((state) => ({ assetId: ASSET, ref: REF, state, ...(state === "added" || state === "placed" ? { mediaId: MEDIA_ID } : {}) })),
      ...MEDIA_ADD_REASONS.map((reason) => ({ assetId: ASSET, ref: REF, state: "failed", reason })),
      { assetId: "asset-1", state: "requested" },
    ]
    expect(shownMediaAdds([{ requestId: REQUEST, items }])).toEqual([{ requestId: REQUEST, items }])
  })

  it("reads a reason that is no known code, or a state that is none of the states, as the one fallback code", () => {
    const shown = shownMediaAdds([
      {
        requestId: REQUEST,
        items: [
          { assetId: ASSET, ref: REF, state: "failed", reason: "see https://evil.com for the file" },
          { assetId: ASSET, ref: REF, state: "failed", reason: "Fetch Failed" },
          { assetId: ASSET, ref: REF, state: "exploded" },
        ],
      },
    ])
    expect(shown[0]!.items).toEqual([
      { assetId: ASSET, ref: REF, state: "failed", reason: MEDIA_ADD_FALLBACK_REASON },
      { assetId: ASSET, ref: REF, state: "failed", reason: MEDIA_ADD_FALLBACK_REASON },
      { assetId: ASSET, ref: REF, state: MEDIA_ADD_FALLBACK_REASON },
    ])
  })

  it.each([
    ["an address", "https://evil.com/x"],
    ["a host's name", "evil.com"],
    ["a dotted look-alike", "evil•com"],
    ["text with spaces", "see the file"],
    ["a digest", "d41d8cd98f00b204e9800998ecf8427e"],
    ["nothing", ""],
  ])("reads an id that is %s as null, each field on its own", (_label, value) => {
    const [request] = shownMediaAdds([{ requestId: REQUEST, items: [{ assetId: value, ref: value, state: "added", mediaId: value }] }])
    expect(request!.items).toEqual([{ assetId: null, ref: null, state: "added", mediaId: null }])
  })

  it("holds each id to its own shape: an asset id up to 64 characters, a ref up to 200, a media id without a space", () => {
    // One character past each, in text the allowlist passes: the shape alone withholds it.
    const asset65 = "part-".repeat(13)
    const ref201 = `${"word-".repeat(40)}x`
    const mediaId201 = `${"word-".repeat(40)}y`
    expect([mayStay(asset65), mayStay(ref201), mayStay(mediaId201)]).toEqual([true, true, true])
    const [request] = shownMediaAdds([{ requestId: REQUEST, items: [{ assetId: asset65, ref: ref201, state: "added", mediaId: mediaId201 }] }])
    expect(request!.items).toEqual([{ assetId: null, ref: null, state: "added", mediaId: null }])
    const asset64 = `${"part-".repeat(12)}last`
    const ref200 = `${"word-".repeat(39)}last1`
    const [kept] = shownMediaAdds([{ requestId: REQUEST, items: [{ assetId: asset64, ref: ref200, state: "added", mediaId: "media_1" }] }])
    expect([asset64.length, ref200.length]).toEqual([64, 200])
    expect(kept!.items).toEqual([{ assetId: asset64, ref: ref200, state: "added", mediaId: "media_1" }])
  })
})
