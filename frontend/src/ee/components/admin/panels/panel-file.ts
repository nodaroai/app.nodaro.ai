import type { PanelFileField } from "@/ee/lib/admin-panels-types"

/**
 * What a panel's file field reads. Pure, but for the read itself.
 *
 * `accept` is an HTML accept list: extensions (".csv") match the file's name,
 * media types ("text/csv") its type, and "text/*" any type under "text/". A
 * browser reports a type by its own lights (a .csv saved by a spreadsheet often
 * comes as "application/vnd.ms-excel", or as no type at all), so a media type
 * also takes a file whose extension is that type's. No list (or an empty one)
 * takes any file. The picker offers only these, but a person can still pick
 * another kind: the host checks again.
 *
 * The file is read as UTF-8, strictly: a file in another encoding (a CSV a
 * spreadsheet saved in a Windows code page, Hebrew or other) is refused with a
 * clear word instead of being sent with its letters replaced. The size that
 * counts is the size the text takes in the request (JSON-encoded UTF-8).
 */

/** The largest file read where a field does not say (or says nonsense): about the size a JSON request may carry. */
export const DEFAULT_MAX_FILE_BYTES = 1_000_000

/** The field's own limit in bytes, a whole number above 0; else the default. */
export function maxBytesOf(field: Pick<PanelFileField, "maxBytes">): number {
  const max = field.maxBytes
  return typeof max === "number" && Number.isFinite(max) && max > 0 ? Math.floor(max) : DEFAULT_MAX_FILE_BYTES
}

/** The extensions a media type is written with, for a file whose reported type is not it. */
const EXTENSIONS_OF: Readonly<Record<string, readonly string[]>> = {
  "text/csv": [".csv"],
  "text/tab-separated-values": [".tsv", ".tab"],
  "text/plain": [".txt", ".text"],
  "application/json": [".json"],
  "text/markdown": [".md", ".markdown"],
  "application/xml": [".xml"],
  "text/xml": [".xml"],
}

/** Whether `file` is of a type `accept` lists (by its name's extension when its reported type says otherwise). */
export function acceptsFile(accept: string | undefined, file: { readonly name: string; readonly type: string }): boolean {
  const kinds = (accept ?? "")
    .split(",")
    .map((kind) => kind.trim().toLowerCase())
    .filter((kind) => kind !== "")
  if (kinds.length === 0) return true
  const name = file.name.toLowerCase()
  const type = file.type.toLowerCase()
  const hasExtensionOf = (media: string): boolean => (EXTENSIONS_OF[media] ?? []).some((ext) => name.endsWith(ext))
  return kinds.some((kind) => {
    if (kind.startsWith(".")) return name.endsWith(kind)
    if (kind.endsWith("/*")) {
      const family = kind.slice(0, -1)
      return type.startsWith(family) || Object.keys(EXTENSIONS_OF).some((media) => media.startsWith(family) && hasExtensionOf(media))
    }
    return kind.includes("/") && (type === kind || hasExtensionOf(kind))
  })
}

/** How many bytes `text` takes in a JSON request body. */
export function sentBytesOf(text: string): number {
  return new TextEncoder().encode(JSON.stringify(text)).length
}

/** Why a file was not read, for the field to say. */
export type FileRefusal = "not-utf8" | "unreadable"

/** A file's text, read as strict UTF-8 (a leading byte-order mark dropped); a refusal when it is not UTF-8 or cannot be read. */
export async function readFileText(file: Blob): Promise<{ readonly text: string } | { readonly refused: FileRefusal }> {
  let bytes: ArrayBuffer
  try {
    bytes = await bytesOf(file)
  } catch {
    return { refused: "unreadable" }
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) }
  } catch {
    return { refused: "not-utf8" }
  }
}

/** A file's bytes, through the reader the browser has. */
function bytesOf(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer()
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    // Not `instanceof`: the buffer may come from another realm than this script's.
    reader.onload = () => (reader.result !== null && typeof reader.result !== "string" ? resolve(reader.result) : reject(new Error("The file could not be read")))
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read"))
    reader.readAsArrayBuffer(file)
  })
}
