import { toldPage } from "../own-pages.js"
import type { WeekSummary } from "./store.js"

/** What the recording tool counted, with its pages as they may be told: to an assistant, and to whatever asks with an admin's own key. */
export const toldRecordings = (clarity: WeekSummary["data"]["clarity"]): WeekSummary["data"]["clarity"] =>
  clarity && { ...clarity, rage: clarity.rage.map((r) => ({ ...r, page: toldPage(r.page) })) }
