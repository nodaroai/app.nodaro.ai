// A test-only ZIP writer: builds an archive in memory, entry by entry, and lets
// a test state things a real writer never would (a size the data does not
// have, a wrong checksum, a hostile name, a symbolic link) so the reader's
// refusals can be proven. Reads no file.
import zlib from "node:zlib"

export interface ZipFixtureEntry {
  readonly name: string
  readonly data: Buffer
  /** 8 (deflate, the default) or 0 (stored). */
  readonly method?: 0 | 8
  /** The method number written in the headers, when it should differ from how the data is really packed. */
  readonly methodOverride?: number
  /** General-purpose flags (bit 0 = encrypted). */
  readonly flags?: number
  /** A Unix mode for the entry (0o120777 = a symbolic link). */
  readonly unixMode?: number
  /** The sizes the headers state, when they should differ from the data's. */
  readonly statedUncompressedSize?: number
  readonly statedCompressedSize?: number
  /** The compressed bytes written, when they should differ from deflate(data). */
  readonly rawCompressed?: Buffer
  readonly crcOverride?: number
  /** The name the entry's OWN header states, when it should differ from the directory's. */
  readonly localName?: string
  /** Where the directory says the entry's header is, when it should lie. */
  readonly localHeaderOffsetOverride?: number
}

const TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = (TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)) >>> 0
  return (c ^ 0xffffffff) >>> 0
}

/** Build a ZIP archive holding `entries`, in order. */
export function buildZip(entries: readonly ZipFixtureEntry[], opts: { /** Bytes ahead of the first entry (a self-extracting stub, a second file). */ readonly prefix?: Buffer; /** Bytes after each entry's data that no entry owns. */ readonly gap?: Buffer } = {}): Buffer {
  const parts: Buffer[] = opts.prefix ? [opts.prefix] : []
  const central: Buffer[] = []
  let offset = opts.prefix?.length ?? 0
  for (const entry of entries) {
    const method = entry.method ?? 8
    const packed = entry.rawCompressed ?? (method === 8 ? zlib.deflateRawSync(entry.data) : entry.data)
    const name = Buffer.from(entry.name, "utf8")
    const crc = entry.crcOverride ?? crc32(entry.data)
    const statedCompressed = entry.statedCompressedSize ?? packed.length
    const statedUncompressed = entry.statedUncompressedSize ?? entry.data.length
    const writtenMethod = entry.methodOverride ?? method
    const flags = entry.flags ?? 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(writtenMethod, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(statedCompressed, 18)
    local.writeUInt32LE(statedUncompressed, 22)
    const localName = Buffer.from(entry.localName ?? entry.name, "utf8")
    local.writeUInt16LE(localName.length, 26)
    local.writeUInt16LE(0, 28)
    parts.push(local, localName, packed)
    if (opts.gap) parts.push(opts.gap)

    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50, 0)
    record.writeUInt16LE(entry.unixMode !== undefined ? (3 << 8) | 20 : 20, 4)
    record.writeUInt16LE(20, 6)
    record.writeUInt16LE(flags, 8)
    record.writeUInt16LE(writtenMethod, 10)
    record.writeUInt32LE(crc, 16)
    record.writeUInt32LE(statedCompressed, 20)
    record.writeUInt32LE(statedUncompressed, 24)
    record.writeUInt16LE(name.length, 28)
    record.writeUInt32LE(entry.unixMode !== undefined ? (entry.unixMode << 16) >>> 0 : 0, 38)
    record.writeUInt32LE(entry.localHeaderOffsetOverride ?? offset, 42)
    central.push(record, name)

    offset += local.length + localName.length + packed.length + (opts.gap?.length ?? 0)
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}
