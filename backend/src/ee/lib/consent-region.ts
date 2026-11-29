/**
 * Which privacy choices a visitor is asked for, by where they are.
 *
 *   in   nothing optional starts before a yes (the banner)
 *   no   a notice on entry; ads and recording wait for a yes
 *   out  no banner; everything can be turned off
 *
 * A place that is not known is asked, like the strictest one.
 */
export type ConsentMode = "in" | "no" | "out"

export interface ConsentRegion {
  readonly mode: ConsentMode
  /** Page recording may start without a yes; meaningful in `out` only. */
  readonly recording: boolean
}

// EU and EEA, the UK with its nearby territories, Switzerland, the EU's outermost regions, Brazil, Turkey.
const OPT_IN: ReadonlySet<string> = new Set(
  ("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO " +
    "GB GI GG JE IM CH GP GF MQ RE YT MF AX BR TR").split(" "),
)

export function consentRegionOf(country: string | null, region: string | null): ConsentRegion {
  if (country === null || OPT_IN.has(country)) return { mode: "in", recording: false }
  if (country === "IL") return { mode: "no", recording: false }
  // Quebec is asked; a Canadian visitor whose province is not known is too.
  if (country === "CA") return region !== null && region !== "QC" ? { mode: "out", recording: true } : { mode: "in", recording: false }
  if (country === "US") return { mode: "out", recording: region !== "CA" }
  return { mode: "out", recording: true }
}
