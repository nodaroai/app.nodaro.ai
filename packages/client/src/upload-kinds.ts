/**
 * Which kind of file an upload is, read the way `POST /v1/upload` reads it, so
 * a file can be checked against `GET /v1/uploads/limits` before a byte is sent.
 *
 * The server resolves a file's type in this order: the declared type without
 * its parameters, lowercased; a type it takes as it is; a known other spelling
 * of one; and, only when the declared type says nothing (empty, a generic
 * binary type), the file name's extension. The kind is then the one whose
 * `mimeTypes` list (from the limits answer) holds that type. A type no kind
 * lists has no kind here: such a file is not checked before it is sent.
 *
 * The limits answer carries the server's own tables (`typeResolution`), and
 * they are used when it does. The three tables below are this SDK's copy of
 * them, for a server that does not send them (the server's tests hold them
 * equal); a kind read with the copy never refuses a file before it is sent.
 * The kinds and their types always come from the limits answer.
 */

/** Other spellings of the types the server takes, and the type each means. */
export const UPLOAD_MIME_ALIASES: Readonly<Record<string, string>> = {
  "audio/vnd.dlna.adts": "audio/aac",
  "audio/aacp": "audio/aac",
  "audio/x-aac": "audio/aac",
  "audio/m4a": "audio/mp4",
  "audio/mp4a-latm": "audio/mp4",
  "audio/x-mp4a-latm": "audio/mp4",
  "audio/mpeg3": "audio/mpeg",
  "audio/x-mpeg": "audio/mpeg",
  "audio/x-mpeg-3": "audio/mpeg",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/x-pn-wav": "audio/wav",
  "audio/vorbis": "audio/ogg",
  "audio/x-ogg": "audio/ogg",
  "audio/x-vorbis+ogg": "audio/ogg",
  "video/x-quicktime": "video/quicktime",
  "video/mov": "video/quicktime",
  "video/avi": "video/x-msvideo",
  "video/msvideo": "video/x-msvideo",
  "video/x-avi": "video/x-msvideo",
  "video/x-m4v": "video/mp4",
  "video/mpeg4": "video/mp4",
  "video/x-matroska-webm": "video/webm",
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "image/x-png": "image/png",
  "image/heic-sequence": "image/heic",
  "image/heif-sequence": "image/heif",
  "text/json": "application/json",
  "audio/x-midi": "audio/midi",
  "application/x-midi": "audio/midi",
  "application/x-pdf": "application/pdf",
}

/** Declared types that say nothing about the file: its name's extension decides. */
export const UPLOAD_UNINFORMATIVE_TYPES: ReadonlySet<string> = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
  "application/binary",
  "application/download",
  "application/force-download",
  "application/unknown",
  "*/*",
])

/** A file name's extension, and the type the server takes it as. */
export const UPLOAD_EXTENSION_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", jpe: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heic: "image/heic", heif: "image/heif",
  mp4: "video/mp4", m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime", qt: "video/quicktime",
  avi: "video/x-msvideo",
  mp3: "audio/mpeg",
  wav: "audio/wav", wave: "audio/wav",
  m4a: "audio/mp4",
  aac: "audio/aac", adts: "audio/aac",
  ogg: "audio/ogg", oga: "audio/ogg",
  weba: "audio/webm",
  flac: "audio/flac",
  json: "application/json",
  mid: "audio/midi",
  midi: "audio/midi",
  pdf: "application/pdf",
}

/** The kind's types, as the limits answer lists them (`direct.<kind>.mimeTypes`). */
export type KindTypes = Readonly<Record<string, { readonly mimeTypes: readonly string[] } | undefined>>

/** The server's own tables for reading a type (the limits answer's `typeResolution`). */
export interface TypeTables {
  readonly aliases: Readonly<Record<string, string>>
  readonly uninformative: readonly string[]
  readonly extensions: Readonly<Record<string, string>>
}

/** The tables this SDK was built with: the server's, as of this release. */
const OWN_TABLES: TypeTables = {
  aliases: UPLOAD_MIME_ALIASES,
  uninformative: [...UPLOAD_UNINFORMATIVE_TYPES],
  extensions: UPLOAD_EXTENSION_TYPES,
}

function kindOfType(type: string, kinds: KindTypes): string | undefined {
  for (const [kind, entry] of Object.entries(kinds)) {
    if (entry?.mimeTypes.includes(type)) return kind
  }
  return undefined
}

/** A table's own entry for `key`: never a name it inherits (`constructor`, `toString`, `__proto__`). */
function ownEntry(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined
}

function typeFromName(name: string | undefined, extensions: Readonly<Record<string, string>>): string | undefined {
  if (!name) return undefined
  const dot = name.lastIndexOf(".")
  if (dot < 0 || dot === name.length - 1) return undefined
  return ownEntry(extensions, name.slice(dot + 1).toLowerCase())
}

/** A file's kind, and whether it was read the server's way for certain. */
export interface UploadKindRead {
  readonly kind: string
  /**
   * True when the declared type is one `kinds` lists, or the kind was read
   * with the server's own tables. False when it took this SDK's built-in copy
   * of them (a server that does not send its own): a newer server may read
   * that file differently, so it must not be refused before it is sent.
   */
  readonly certain: boolean
}

/**
 * The kind (`image`, `audio`, `video`, `document`, or one a newer server
 * adds) a file of this declared type and name is uploaded as, or undefined
 * when none of `kinds` takes it. `server` is the server's own `typeResolution`
 * when it sent one; without it the SDK's built-in copy is used.
 */
export function uploadKindOf(
  declaredType: string | undefined,
  name: string | undefined,
  kinds: KindTypes,
  server?: TypeTables,
): UploadKindRead | undefined {
  const tables = server ?? OWN_TABLES
  const certain = server !== undefined
  const declared = (declaredType ?? "").split(";")[0]!.trim().toLowerCase()
  const direct = kindOfType(declared, kinds)
  if (direct !== undefined) return { kind: direct, certain: true }
  const read = (type: string | undefined): UploadKindRead | undefined => {
    const kind = type === undefined ? undefined : kindOfType(type, kinds)
    return kind === undefined ? undefined : { kind, certain }
  }
  const alias = ownEntry(tables.aliases, declared)
  if (alias !== undefined) return read(alias)
  if (tables.uninformative.includes(declared)) return read(typeFromName(name, tables.extensions))
  return undefined
}
