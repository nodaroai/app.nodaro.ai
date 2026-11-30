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

/**
 * Where an "email me" box starts unticked, unless an administrator sets another
 * list (`welcome_email_optin_off_countries`, email-optin-config.ts): the places
 * the banner asks first, Israel, all of Canada and Australia, where a yes to
 * marketing email must be given by the person, not found ticked.
 */
export const EMAIL_OFF_DEFAULT_COUNTRIES: readonly string[] = Object.freeze([...OPT_IN, "IL", "CA", "AU"])

export type EmailDefault = "on" | "off"

/**
 * Whether the "email me" box starts ticked for this visitor. A place that is
 * not known is off whatever the list says. The list names whole countries, so
 * `region` changes nothing today (Canada is off in every province).
 */
export function emailDefaultOf(country: string | null, _region: string | null, offCountries: readonly string[]): EmailDefault {
  if (country === null) return "off"
  return offCountries.includes(country) ? "off" : "on"
}

export function consentRegionOf(country: string | null, region: string | null): ConsentRegion {
  if (country === null || OPT_IN.has(country)) return { mode: "in", recording: false }
  if (country === "IL") return { mode: "no", recording: false }
  // Quebec is asked; a Canadian visitor whose province is not known is too.
  if (country === "CA") return region !== null && region !== "QC" ? { mode: "out", recording: true } : { mode: "in", recording: false }
  if (country === "US") return { mode: "out", recording: region !== "CA" }
  return { mode: "out", recording: true }
}
