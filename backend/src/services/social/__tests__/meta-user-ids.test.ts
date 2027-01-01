import { describe, it, expect } from "vitest"
import { META_USER_IDS_KEY, metaUserIdsOf, withMetaUserIds } from "../meta-user-ids.js"

describe("meta user ids in connection metadata", () => {
  it("reads only string ids, whatever else the metadata holds", () => {
    expect(metaUserIdsOf(null)).toEqual([])
    expect(metaUserIdsOf([])).toEqual([])
    expect(metaUserIdsOf({ login: "unified" })).toEqual([])
    expect(metaUserIdsOf({ [META_USER_IDS_KEY]: ["a", 3, "", "b"] })).toEqual(["a", "b"])
  })

  it("adds new ids once, keeps the rest of the metadata, and never mutates", () => {
    const before = { instagram_user_id: "ig-1", [META_USER_IDS_KEY]: ["a"] }
    const after = withMetaUserIds(before, ["a", "b", "b", ""])
    expect(after).toEqual({ instagram_user_id: "ig-1", [META_USER_IDS_KEY]: ["a", "b"] })
    expect(before).toEqual({ instagram_user_id: "ig-1", [META_USER_IDS_KEY]: ["a"] })
  })

  it("returns the same object when nothing is new", () => {
    const meta = { [META_USER_IDS_KEY]: ["a"] }
    expect(withMetaUserIds(meta, ["a"])).toBe(meta)
    expect(withMetaUserIds(meta, [])).toBe(meta)
  })
})
