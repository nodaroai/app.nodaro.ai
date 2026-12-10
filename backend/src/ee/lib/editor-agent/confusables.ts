/**
 * The look-alike skeleton a reserved name or id is compared on, beside its
 * folded form (`shown-text.ts` `foldedName`): every character a reader takes
 * for a Latin letter becomes that letter, in the spirit of Unicode UTS #39's
 * confusable skeleton, so "Ꭺssistant" (Cherokee), "ꓠodaro" (Lisu),
 * "Ⲛodaro" (Coptic), "Nodarօ" (Armenian), "ʙ-roll" (a small capital),
 * "NODAR0", "D1rector" and "B-rolI" read as the names they imitate.
 *
 * The table is limited to characters confusable with Latin letters (the
 * Hebrew ones among them: vav, final nun, samekh, alef, yod), both cases listed (a capital and its small letter can look like two different
 * Latin letters: Greek "Η" is "h", "η" is "n"), and to the digits and the bar
 * that stand for letters. After it, "i" and "l" are one letter: "Dlrector"
 * and "Director" are one name. `__tests__/confusables.test.ts` holds that each
 * reserved name's look-alikes are caught and that real names in the editor's
 * languages are not taken for reserved ones.
 */
import { bareText } from "./shown-text.js"

/** For each Latin letter, the characters read as it. */
const READ_AS: Readonly<Record<string, string>> = {
  a: "аАαΑꓮᎪⲀⲁɑᴀ",
  b: "вВьЬΒꓐᏴⲂⲃʙ",
  c: "сСϲϹꓚᏟⲤⲥᴄ",
  d: "ԁꓒꓓᎠᴅ",
  e: "еЕεΕꓰᎬⲈⲉᴇ3",
  f: "ꓝϜꜰ",
  g: "ꓖᏀցɡɢ",
  h: "һҺнНΗꓧᎻⲎⲏհʜ",
  i: "іІιΙꓲᎥⲒⲓıɩɪ\u05D9",
  j: "јЈϳꓙᎫȷᴊ",
  k: "кКκΚꓗᏦⲔⲕᴋ",
  l: "ӏӀꓡᏞլԼʟ1|\u05D5\u05DF",
  m: "мМΜꓟᎷⲘⲙᴍ",
  n: "пηΝꓠⲚⲛոɴ",
  o: "оОοΟꓳⲞⲟօՕᴏ0\u05E1",
  p: "рРρΡꓑᏢⲢⲣքᴘ",
  q: "ԛԚզ",
  r: "гꓣᎡᏒʀ",
  s: "ѕЅꓢᏚᏕꜱ5",
  t: "тТτΤꓔᎢⲦⲧᴛ",
  u: "υμꓴսՍᴜ",
  v: "νѵѴꓦᏙᴠ",
  w: "ԝԜωꓪᎳᴡ",
  x: "хХχΧꓫⲬⲭ\u05D0",
  y: "уУүҮΥꓬᎩⲨⲩʏ",
  z: "ΖꓜᏃⲌⲍᴢ",
}

/** Each look-alike character, to the Latin letter it is read as. */
export const LATIN_LOOKALIKES: ReadonlyMap<string, string> = new Map(Object.entries(READ_AS).flatMap(([letter, chars]) => Array.from(chars, (char) => [char, letter] as [string, string])))

/** The digits of the Arabic-Indic, extended Arabic-Indic and Devanagari sets, each as its ASCII digit (then read as a letter, "0" as "o"). */
const DIGIT_SETS = [0x0660, 0x06f0, 0x0966] as const
export const DIGIT_LOOKALIKES: ReadonlyMap<string, string> = new Map(
  DIGIT_SETS.flatMap((zero) => Array.from({ length: 10 }, (_, digit) => [String.fromCodePoint(zero + digit), String(digit)] as [string, string])),
)

const latinOf = (text: string): string => Array.from(text, (char) => LATIN_LOOKALIKES.get(DIGIT_LOOKALIKES.get(char) ?? char) ?? DIGIT_LOOKALIKES.get(char) ?? char).join("")

/**
 * A name's look-alike skeleton: each look-alike as its Latin letter (as
 * written, since compatibility folding turns some into other letters — "ϲ"
 * into "σ" — then again without invisible characters and marks, before
 * lower-casing, so a capital is read by its own shape, and after it),
 * lower-cased, letters and digits only, and "i" as "l".
 */
export function skeleton(name: string): string {
  const read = latinOf(bareText(latinOf(name)))
  return latinOf(bareText(read.toLowerCase()))
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replace(/i/g, "l")
}
