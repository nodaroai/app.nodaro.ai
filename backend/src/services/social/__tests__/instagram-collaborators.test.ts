/** Whom an Instagram post invites: read the same way by the editor, the calendar and the publish routes. */
import { instagramCollaborators, instagramUsername, socialCalendarPostSettings } from "@nodaro/render-rules"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { calendarPayload } from "../calendar-plan.js"
import { postSettingsFields } from "../post-settings.js"

const schema = z.object(postSettingsFields)

describe("Instagram collaborators", () => {
  it.each([["@Dana.Cafe ", "dana.cafe"], ["studio_noam", "studio_noam"], ["two words", null], ["https://instagram.com/x", null], ["", null], [7, null]])("reads %j as %j", (raw, name) => {
    expect(instagramUsername(raw)).toBe(name)
  })

  it("keeps each once, up to three", () => {
    expect(instagramCollaborators(["a", "@A", "b", "no good", "c", "d"])).toEqual(["a", "b", "c"])
    expect(instagramCollaborators("a")).toEqual([])
  })

  it("are cleaned by the routes, which refuse a fourth or a name that cannot be one", () => {
    expect(schema.parse({ collaborators: ["@Dana", "dana"] })).toEqual({ collaborators: ["dana"] })
    // An empty list is kept: it takes back the invitations of a saved post.
    expect(schema.parse({ collaborators: [] })).toEqual({ collaborators: [] })
    expect(schema.safeParse({ collaborators: ["a", "b", "c", "d"] }).success).toBe(false)
    expect(schema.safeParse({ collaborators: ["not a name"] }).success).toBe(false)
  })

  it("reach only an Instagram account's post on the calendar", () => {
    const settings = socialCalendarPostSettings({ collaborators: ["@Dana"] })
    expect(settings).toEqual({ collaborators: ["dana"] })
    expect(calendarPayload("instagram", "hi", settings)).toEqual({ caption: "hi", aiGenerated: true, collaborators: ["dana"] })
    for (const platform of ["facebook", "x", "youtube", "linkedin", "instagram-standalone"]) {
      expect(calendarPayload(platform, "hi", settings)).not.toHaveProperty("collaborators")
    }
  })
})

describe("a paid promotion on the calendar", () => {
  it("is disclosed on YouTube and X, and left out elsewhere", () => {
    const settings = socialCalendarPostSettings({ paidPromotion: true })
    for (const platform of ["youtube", "x"]) expect(calendarPayload(platform, "hi", settings)).toMatchObject({ paidPromotion: true })
    for (const platform of ["instagram", "instagram-standalone", "facebook", "linkedin", "tiktok"]) {
      expect(calendarPayload(platform, "hi", settings)).not.toHaveProperty("paidPromotion")
    }
  })
})
