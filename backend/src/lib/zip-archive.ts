// @reads-none reads and writes only the archive and scratch files its caller names; reads no repo files
/**
 * A minimal ZIP reader over a file on disk, for an archive from OUTSIDE (a
 * provider's result package): it reads the central directory, and streams one
 * entry out through Node's own zlib. Nothing is ever held whole in memory.
 *
 * It reads exactly what such a package needs and refuses everything else by
 * name, so a hostile or damaged archive fails with a clear reason instead of
 * being half-read:
 *   - stored (0) and deflate (8) entries only; no encryption;
 *   - one disk, no ZIP64 (an archive is capped far below 4 GB by its caller);
 *   - the directory is the authority: an entry is read at the offset and with
 *     the sizes the directory states, its bytes are counted while they are
 *     written and the write stops the moment they pass the stated size, and the
 *     CRC must match (a truncated or lying entry fails).
 *
 * The caller owns the policy: which names it accepts, how many entries, how
 * many bytes (lib/model3d-archive.ts).
 *
 * And a minimal ZIP WRITER (`ZipArchiveWriter`), for the one thing that is
 * safe to hand a person out of such a package: a new archive made of the
 * entries that were read out and checked. An outside archive's own bytes are
 * never passed on: its entry headers may name other files than its directory
 * does, and it may carry bytes no entry owns, so what a person's tool unpacks
 * could differ from what was judged here.
 */
import { createReadStream, createWriteStream } from "node:fs"
import { open, rm, stat, type FileHandle } from "node:fs/promises"
import { join } from "node:path"
import { Readable, Transform } from "node:stream"
import { pipeline } from "node:stream/promises"
import zlib from "node:zlib"

/** Why an archive could not be read. `code` is stable; the message is for a log and an error line. */
export class ZipArchiveError extends Error {
  readonly code: ZipArchiveErrorCode
  constructor(code: ZipArchiveErrorCode, message: string) {
    super(message)
    this.name = "ZipArchiveError"
    this.code = code
  }
}

export type ZipArchiveErrorCode =
  | "not_a_zip"
  | "truncated"
  | "unsupported"
  | "too_many_entries"
  | "bad_entry"
  | "entry_too_large"
  | "crc_mismatch"

/** One entry, as the central directory states it. */
export interface ZipEntry {
  /** The stored name, decoded as UTF-8, exactly as written (never normalized). */
  readonly name: string
  /** 0 = stored, 8 = deflate. */
  readonly method: 0 | 8
  readonly compressedSize: number
  readonly uncompressedSize: number
  readonly crc32: number
  readonly localHeaderOffset: number
  /** The name ends in "/" (a folder entry). */
  readonly isDirectory: boolean
  /** A Unix symbolic link (its mode's file type bits). */
  readonly isSymlink: boolean
}

export interface ZipDirectory {
  readonly entries: readonly ZipEntry[]
  /** Where the central directory starts: no entry's data may reach past it. */
  readonly directoryOffset: number
}

const EOCD_SIGNATURE = 0x06054b50
const EOCD64_LOCATOR_SIGNATURE = 0x07064b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const EOCD_MIN = 22
const EOCD_MAX_COMMENT = 0xffff
const CENTRAL_FIXED = 46
const LOCAL_FIXED = 30
/** The most the central directory itself may weigh: far above any real package of a few files. */
const MAX_DIRECTORY_BYTES = 4 * 1024 * 1024
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK = 0o120000

async function readExactly(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length)
  let read = 0
  while (read < length) {
    const { bytesRead } = await file.read(buffer, read, length - read, position + read)
    if (bytesRead === 0) throw new ZipArchiveError("truncated", "The archive ends before its data does")
    read += bytesRead
  }
  return buffer
}

/**
 * Read an archive's central directory. `maxEntries` is the caller's cap: an
 * archive that states more is refused before a single entry is parsed.
 */
export async function readZipDirectory(file: FileHandle, fileSize: number, opts: { readonly maxEntries: number }): Promise<ZipDirectory> {
  if (fileSize < EOCD_MIN) throw new ZipArchiveError("not_a_zip", "The file is not a ZIP archive")
  const tailLength = Math.min(fileSize, EOCD_MIN + EOCD_MAX_COMMENT)
  const tailStart = fileSize - tailLength
  const tail = await readExactly(file, tailStart, tailLength)
  // The end record is the LAST one whose comment runs exactly to the end of the file.
  let eocd = -1
  for (let i = tail.length - EOCD_MIN; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIGNATURE && i + EOCD_MIN + tail.readUInt16LE(i + 20) === tail.length) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipArchiveError("not_a_zip", "The file is not a ZIP archive (no end record)")
  if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === EOCD64_LOCATOR_SIGNATURE) {
    throw new ZipArchiveError("unsupported", "ZIP64 archives are not supported")
  }
  const diskNumber = tail.readUInt16LE(eocd + 4)
  const directoryDisk = tail.readUInt16LE(eocd + 6)
  const entriesOnDisk = tail.readUInt16LE(eocd + 8)
  const entryCount = tail.readUInt16LE(eocd + 10)
  const directorySize = tail.readUInt32LE(eocd + 12)
  const directoryOffset = tail.readUInt32LE(eocd + 16)
  if (diskNumber !== 0 || directoryDisk !== 0 || entriesOnDisk !== entryCount) {
    throw new ZipArchiveError("unsupported", "Multi-part ZIP archives are not supported")
  }
  if (entryCount === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw new ZipArchiveError("unsupported", "ZIP64 archives are not supported")
  }
  if (entryCount > opts.maxEntries) {
    throw new ZipArchiveError("too_many_entries", `The archive holds ${entryCount} entries; at most ${opts.maxEntries} are accepted`)
  }
  const eocdPosition = tailStart + eocd
  if (directorySize > MAX_DIRECTORY_BYTES || directoryOffset + directorySize > eocdPosition) {
    throw new ZipArchiveError("truncated", "The archive's directory does not fit inside the file")
  }
  const directory = await readExactly(file, directoryOffset, directorySize)
  const entries: ZipEntry[] = []
  let at = 0
  for (let n = 0; n < entryCount; n++) {
    if (at + CENTRAL_FIXED > directory.length || directory.readUInt32LE(at) !== CENTRAL_SIGNATURE) {
      throw new ZipArchiveError("truncated", "The archive's directory is damaged")
    }
    const madeBy = directory.readUInt16LE(at + 4)
    const flags = directory.readUInt16LE(at + 8)
    const method = directory.readUInt16LE(at + 10)
    const crc32 = directory.readUInt32LE(at + 16)
    const compressedSize = directory.readUInt32LE(at + 20)
    const uncompressedSize = directory.readUInt32LE(at + 24)
    const nameLength = directory.readUInt16LE(at + 28)
    const extraLength = directory.readUInt16LE(at + 30)
    const commentLength = directory.readUInt16LE(at + 32)
    const diskStart = directory.readUInt16LE(at + 34)
    const externalAttributes = directory.readUInt32LE(at + 38)
    const localHeaderOffset = directory.readUInt32LE(at + 42)
    const end = at + CENTRAL_FIXED + nameLength + extraLength + commentLength
    if (end > directory.length) throw new ZipArchiveError("truncated", "The archive's directory is damaged")
    const name = directory.subarray(at + CENTRAL_FIXED, at + CENTRAL_FIXED + nameLength).toString("utf8")
    if ((flags & 0x1) !== 0) throw new ZipArchiveError("unsupported", `The archive entry "${printable(name)}" is encrypted`)
    if (method !== 0 && method !== 8) throw new ZipArchiveError("unsupported", `The archive entry "${printable(name)}" uses a compression method that is not supported`)
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff || diskStart !== 0) {
      throw new ZipArchiveError("unsupported", "ZIP64 archives are not supported")
    }
    if (method === 0 && compressedSize !== uncompressedSize) {
      throw new ZipArchiveError("bad_entry", `The archive entry "${printable(name)}" states two different sizes for stored data`)
    }
    if (localHeaderOffset + LOCAL_FIXED + compressedSize > directoryOffset) {
      throw new ZipArchiveError("bad_entry", `The archive entry "${printable(name)}" does not fit inside the archive`)
    }
    const unixMode = madeBy >>> 8 === 3 ? externalAttributes >>> 16 : 0
    entries.push({
      name,
      method,
      compressedSize,
      uncompressedSize,
      crc32,
      localHeaderOffset,
      isDirectory: name.endsWith("/"),
      isSymlink: (unixMode & UNIX_FILE_TYPE_MASK) === UNIX_SYMLINK,
    })
    at = end
  }
  return { entries, directoryOffset }
}

/** A name made safe for a log or an error line: control characters out, cut short. */
function printable(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, "?").slice(0, 80)
}

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 of `chunk`, continuing from `crc`: Node's own where it has one (22.2+), else a table. */
function crc32(chunk: Buffer, crc: number): number {
  const native = (zlib as unknown as { crc32?: (data: Buffer, value?: number) => number }).crc32
  if (typeof native === "function") return native(chunk, crc)
  let c = (crc ^ 0xffffffff) >>> 0
  for (let i = 0; i < chunk.length; i++) c = (CRC_TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8)) >>> 0
  return (c ^ 0xffffffff) >>> 0
}

const READ_CHUNK = 64 * 1024

/**
 * An entry's packed bytes as a stream, read by position from the caller's open
 * file. Never a file stream of its own: destroying one closes the descriptor,
 * which belongs to the caller.
 */
function entrySource(file: FileHandle, start: number, length: number, name: string): Readable {
  let position = start
  const end = start + length
  return new Readable({
    read() {
      const want = Math.min(READ_CHUNK, end - position)
      if (want <= 0) {
        this.push(null)
        return
      }
      const buffer = Buffer.allocUnsafe(want)
      file.read(buffer, 0, want, position).then(
        ({ bytesRead }) => {
          if (bytesRead === 0) {
            this.destroy(new ZipArchiveError("truncated", `The archive ends inside the entry "${printable(name)}"`))
            return
          }
          position += bytesRead
          this.push(buffer.subarray(0, bytesRead))
        },
        (err: unknown) => this.destroy(err instanceof Error ? err : new Error(String(err))),
      )
    },
  })
}

/**
 * Stream one entry's bytes into `destPath` (created, never appended to).
 * Stops with `entry_too_large` the moment the entry gives more bytes than the
 * directory states — so a bomb is cut at its stated size, which the caller
 * capped — and fails on fewer (`truncated`) or on a wrong checksum
 * (`crc_mismatch`). `signal` ends it early. Resolves with the bytes written.
 */
export async function extractZipEntry(
  file: FileHandle,
  archive: ZipDirectory,
  entry: ZipEntry,
  destPath: string,
  opts: { readonly signal?: AbortSignal } = {},
): Promise<number> {
  if (entry.isDirectory || entry.isSymlink) throw new ZipArchiveError("bad_entry", `The archive entry "${printable(entry.name)}" is not a file`)
  const header = await readExactly(file, entry.localHeaderOffset, LOCAL_FIXED)
  if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) throw new ZipArchiveError("bad_entry", `The archive entry "${printable(entry.name)}" has no header where the directory points`)
  const dataStart = entry.localHeaderOffset + LOCAL_FIXED + header.readUInt16LE(26) + header.readUInt16LE(28)
  if (dataStart + entry.compressedSize > archive.directoryOffset) {
    throw new ZipArchiveError("bad_entry", `The archive entry "${printable(entry.name)}" does not fit inside the archive`)
  }
  let written = 0
  let checksum = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      written += chunk.length
      if (written > entry.uncompressedSize) {
        done(new ZipArchiveError("entry_too_large", `The archive entry "${printable(entry.name)}" is larger than the archive states`))
        return
      }
      checksum = crc32(chunk, checksum)
      done(null, chunk)
    },
  })
  const out = createWriteStream(destPath, { flags: "wx" })
  if (entry.compressedSize === 0) {
    // Nothing to read: an empty file (a zero-length read range would read the whole file).
    await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())))
  } else {
    const source = entrySource(file, dataStart, entry.compressedSize, entry.name)
    try {
      if (entry.method === 8) await pipeline(source, zlib.createInflateRaw(), counter, out, { signal: opts.signal })
      else await pipeline(source, counter, out, { signal: opts.signal })
    } catch (err) {
      if (err instanceof ZipArchiveError) throw err
      if ((err as { name?: string }).name === "AbortError") throw err
      // zlib's own errors (a damaged or cut-short deflate stream).
      throw new ZipArchiveError("truncated", `The archive entry "${printable(entry.name)}" is damaged (${err instanceof Error ? err.message : String(err)})`)
    }
  }
  if (written !== entry.uncompressedSize) throw new ZipArchiveError("truncated", `The archive entry "${printable(entry.name)}" is shorter than the archive states`)
  if (checksum >>> 0 !== entry.crc32 >>> 0) throw new ZipArchiveError("crc_mismatch", `The archive entry "${printable(entry.name)}" failed its checksum`)
  return written
}

/** A fixed timestamp (1980-01-01 00:00): the same files always make the same archive. */
const DOS_TIME = 0
const DOS_DATE = (0 << 9) | (1 << 5) | 1
/** Names are UTF-8 (general-purpose bit 11). No other flag is ever set: no encryption, no trailing size record. */
const FLAG_UTF8 = 0x0800
const VERSION_NEEDED = 20
/** Made on Unix, so the mode below is read. */
const VERSION_MADE_BY = (3 << 8) | VERSION_NEEDED
const UNIX_REGULAR_FILE = 0o100644
const UNIX_FOLDER = 0o040755
const DOS_FOLDER_ATTRIBUTE = 0x10
const UINT32_MAX = 0xffffffff

/**
 * A name this writer will put in an archive: relative, forward slashes, no
 * empty, `.` or `..` part, no drive, no backslash, no control character. The
 * caller's allow-list decides which names it wants; this is the floor under it.
 */
function assertWritableName(name: string, folder: boolean): void {
  const body = folder && name.endsWith("/") ? name.slice(0, -1) : name
  // eslint-disable-next-line no-control-regex
  const bad = name.length === 0 || (folder ? !name.endsWith("/") : name.endsWith("/")) || /[\\:\u0000-\u001f\u007f]/.test(name)
    || body.split("/").some((part) => part === "" || part === "." || part === "..")
    || Buffer.byteLength(name, "utf8") > 0xffff
  if (bad) throw new ZipArchiveError("bad_entry", `"${printable(name)}" is not a name an archive entry may have`)
}

interface WrittenEntry {
  readonly name: Buffer
  readonly method: 0 | 8
  readonly crc32: number
  readonly compressedSize: number
  readonly uncompressedSize: number
  readonly offset: number
  readonly folder: boolean
}

/**
 * Write a ZIP archive, one entry at a time, from files on disk. Nothing is
 * held whole in memory: a file is packed to a scratch file first, so its
 * header states its real sizes and checksum (no trailing size record), then
 * header and bytes are appended. Bytes that do not pack smaller are stored.
 *
 * What it writes is the plain form every tool reads the same way: the first
 * byte is the first entry's header, entries follow each other with nothing
 * between them, each entry's own header says exactly what the directory says,
 * no extra fields, no comments, and the end record closes the file.
 *
 * `maxBytes` caps the archive; passing it fails with `entry_too_large`.
 */
export class ZipArchiveWriter {
  private readonly entries: WrittenEntry[] = []
  private readonly names = new Set<string>()
  private offset = 0
  private scratch = 0
  private finished = false

  private constructor(
    private readonly out: FileHandle,
    private readonly scratchDir: string,
    private readonly maxBytes: number,
    private readonly signal: AbortSignal | undefined,
  ) {}

  /** Start a new archive at `destPath` (created, never written over). `scratchDir` is where a file is packed before it is appended. */
  static async create(destPath: string, opts: { readonly scratchDir: string; readonly maxBytes: number; readonly signal?: AbortSignal }): Promise<ZipArchiveWriter> {
    return new ZipArchiveWriter(await open(destPath, "wx"), opts.scratchDir, Math.min(opts.maxBytes, UINT32_MAX), opts.signal)
  }

  private claim(name: string, folder: boolean): Buffer {
    if (this.finished) throw new ZipArchiveError("bad_entry", "The archive is already closed")
    assertWritableName(name, folder)
    if (this.names.has(name)) throw new ZipArchiveError("bad_entry", `The archive already holds "${printable(name)}"`)
    if (this.entries.length >= 0xfffe) throw new ZipArchiveError("too_many_entries", "The archive holds too many entries")
    this.names.add(name)
    return Buffer.from(name, "utf8")
  }

  private room(bytes: number): void {
    if (this.offset + bytes > this.maxBytes) throw new ZipArchiveError("entry_too_large", "The archive would be larger than its limit")
  }

  private async append(bytes: Buffer): Promise<void> {
    this.room(bytes.length)
    let written = 0
    while (written < bytes.length) written += (await this.out.write(bytes, written, bytes.length - written, this.offset + written)).bytesWritten
    this.offset += bytes.length
  }

  private localHeader(entry: Omit<WrittenEntry, "offset">): Buffer {
    const header = Buffer.alloc(LOCAL_FIXED)
    header.writeUInt32LE(LOCAL_SIGNATURE, 0)
    header.writeUInt16LE(VERSION_NEEDED, 4)
    header.writeUInt16LE(FLAG_UTF8, 6)
    header.writeUInt16LE(entry.method, 8)
    header.writeUInt16LE(DOS_TIME, 10)
    header.writeUInt16LE(DOS_DATE, 12)
    header.writeUInt32LE(entry.crc32 >>> 0, 14)
    header.writeUInt32LE(entry.compressedSize, 18)
    header.writeUInt32LE(entry.uncompressedSize, 22)
    header.writeUInt16LE(entry.name.length, 26)
    header.writeUInt16LE(0, 28)
    return Buffer.concat([header, entry.name])
  }

  /** Add a folder entry (`name` ends in "/"). */
  async addFolder(name: string): Promise<void> {
    const entry = { name: this.claim(name, true), method: 0 as const, crc32: 0, compressedSize: 0, uncompressedSize: 0, folder: true }
    const offset = this.offset
    await this.append(this.localHeader(entry))
    this.entries.push({ ...entry, offset })
  }

  /** Add the file at `sourcePath` under `name`. */
  async addFile(name: string, sourcePath: string): Promise<void> {
    const nameBytes = this.claim(name, false)
    const packedPath = join(this.scratchDir, `zip-pack-${process.pid}-${this.scratch++}`)
    try {
      let size = 0
      let checksum = 0
      const counter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length
          checksum = crc32(chunk, checksum)
          done(null, chunk)
        },
      })
      await pipeline(createReadStream(sourcePath), counter, zlib.createDeflateRaw(), createWriteStream(packedPath, { flags: "wx" }), { signal: this.signal })
      const packedSize = (await stat(packedPath)).size
      const deflated = packedSize < size
      const entry = { name: nameBytes, method: deflated ? (8 as const) : (0 as const), crc32: checksum, compressedSize: deflated ? packedSize : size, uncompressedSize: size, folder: false }
      if (size > UINT32_MAX) throw new ZipArchiveError("entry_too_large", `"${printable(name)}" is too large for the archive`)
      this.room(LOCAL_FIXED + nameBytes.length + entry.compressedSize)
      const offset = this.offset
      await this.append(this.localHeader(entry))
      let copied = 0
      let copiedChecksum = 0
      for await (const chunk of createReadStream(deflated ? packedPath : sourcePath, { signal: this.signal }) as AsyncIterable<Buffer>) {
        copied += chunk.length
        if (copied > entry.compressedSize) break
        if (!deflated) copiedChecksum = crc32(chunk, copiedChecksum)
        await this.append(chunk)
      }
      // The source must not have changed between the two reads: the header already states what was measured.
      if (copied !== entry.compressedSize || (!deflated && copiedChecksum >>> 0 !== checksum >>> 0)) {
        throw new ZipArchiveError("bad_entry", `"${printable(name)}" changed while it was being written`)
      }
      this.entries.push({ ...entry, offset })
    } finally {
      await rm(packedPath, { force: true })
    }
  }

  /** Write the directory and the end record. Resolves with the archive's size. */
  async finish(): Promise<number> {
    if (this.finished) throw new ZipArchiveError("bad_entry", "The archive is already closed")
    const directoryOffset = this.offset
    const records: Buffer[] = []
    for (const entry of this.entries) {
      const record = Buffer.alloc(CENTRAL_FIXED)
      record.writeUInt32LE(CENTRAL_SIGNATURE, 0)
      record.writeUInt16LE(VERSION_MADE_BY, 4)
      record.writeUInt16LE(VERSION_NEEDED, 6)
      record.writeUInt16LE(FLAG_UTF8, 8)
      record.writeUInt16LE(entry.method, 10)
      record.writeUInt16LE(DOS_TIME, 12)
      record.writeUInt16LE(DOS_DATE, 14)
      record.writeUInt32LE(entry.crc32 >>> 0, 16)
      record.writeUInt32LE(entry.compressedSize, 20)
      record.writeUInt32LE(entry.uncompressedSize, 24)
      record.writeUInt16LE(entry.name.length, 28)
      record.writeUInt32LE((((entry.folder ? UNIX_FOLDER : UNIX_REGULAR_FILE) << 16) | (entry.folder ? DOS_FOLDER_ATTRIBUTE : 0)) >>> 0, 38)
      record.writeUInt32LE(entry.offset, 42)
      records.push(record, entry.name)
    }
    const directory = Buffer.concat(records)
    const end = Buffer.alloc(EOCD_MIN)
    end.writeUInt32LE(EOCD_SIGNATURE, 0)
    end.writeUInt16LE(this.entries.length, 8)
    end.writeUInt16LE(this.entries.length, 10)
    end.writeUInt32LE(directory.length, 12)
    end.writeUInt32LE(directoryOffset, 16)
    await this.append(Buffer.concat([directory, end]))
    this.finished = true
    return this.offset
  }

  /** Close the file. Safe to call after a failure and more than once. */
  async close(): Promise<void> {
    await this.out.close().catch(() => {})
  }
}
