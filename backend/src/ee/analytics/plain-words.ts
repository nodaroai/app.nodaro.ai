import { createHmac } from "node:crypto"
import { config } from "../../lib/config.js"

/**
 * What came in an address, made safe to pass on. A campaign's tags are whatever
 * somebody put in a link: an address, a number to call, a sentence, an
 * instruction to whoever reads it. Only a short plain word goes on as it is to an
 * admin's own screens, and outside them only known ones (tag-words.ts). A page's
 * path is no better, and no word: a name somebody gave an organization or an app,
 * and an address, are left out of it, and outside the admin's own screens it is
 * told by the words our own pages are made of (own-pages.ts).
 */

const PLAIN = /^[a-z0-9][a-z0-9._+-]{0,39}$/i
/** A tag of digits alone is a year or a number of a post; more of them is somebody's number, however they are parted. */
const SHORT_NUMBER = /^\d{1,5}$/
const LONG_NUMBER = /\d{6}/
const MAX_DIGITS = 6
/** More than this is a sentence. */
const MAX_PARTS = 4
const HIDDEN = /^other(-[0-9a-f]{6,8})?$/
export const OTHER = "other"

/** Whether what digits it has may be a campaign's, and not somebody's number or a machine's address. */
const isNoNumber = (value: string): boolean => (/[a-z]/i.test(value) ? !LONG_NUMBER.test(value) && value.replace(/\D/g, "").length <= MAX_DIGITS : SHORT_NUMBER.test(value))

export const isPlainWord = (value: string): boolean => PLAIN.test(value) && isNoNumber(value) && value.split(/[._+-]+/).filter((part) => part !== "").length <= MAX_PARTS

/** A tag as it may be passed on: as it is when it is one plain word. */
export const plainWord = (value: string): string => (isPlainWord(value) ? value : OTHER)

/** Whether a source's tag is one that was not passed on. */
export const isHiddenTag = (tag: string): boolean => HIDDEN.test(tag)

/** With a secret of ours: whoever reads the letters cannot try tags until one gives the same. */
export const hidden = (value: string, letters = 6): string => `${OTHER}-${createHmac("sha256", config.INTERNAL_ORCHESTRATOR_SECRET).update(value).digest("hex").slice(0, letters)}`

/** A source's key ("paid-social:spring-sale") as it may be passed on. Two tags that may not be stay two sources. */
export function safeSource(key: string): string {
  const at = key.indexOf(":")
  if (at < 0) return plainWord(key)
  const tag = key.slice(at + 1)
  return `${plainWord(key.slice(0, at))}:${isPlainWord(tag) || isHiddenTag(tag) ? tag : hidden(tag)}`
}

/** Addresses whose next part is a name somebody gave (an organization's, an app's). Migration 874 does the same. */
const NAMED = /^\/(org|app)\/[^/]+/i

/** A part of an address longer than this is no page's own. Migration 874 says the same. */
const LONGEST_PART = 60
const isNobodys = (part: string): boolean => !part.includes("@") && !part.includes("%40") && part.length <= LONGEST_PART

/** A page's path without a name somebody gave (`/org/:name/members`), an address, or what is too long to be a page's own. */
export const withoutNames = (path: string): string =>
  path
    .replace(NAMED, "/$1/:name")
    .split("/")
    .map((part) => (isNobodys(part) ? part : ":id"))
    .join("/")
