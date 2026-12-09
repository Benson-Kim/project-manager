import { deflateRawSync } from "node:zlib";

/**
 * A ZIP writer, written here rather than taken from a package (ADR-0014). A `.docx` file is a ZIP
 * of XML parts, and the only compression Word needs is DEFLATE, which `node:zlib` already does.
 *
 * Entries are written in the order they are added, each with a local header, and the central
 * directory follows at the end. Every archive path is a constant from `package.ts`, never a string
 * a person typed, so nothing here has to defend against a path that climbs out of the archive.
 */

/** One file inside the archive. */
export interface ZipEntry {
  /** The path inside the archive, e.g. `word/document.xml`. Forward slashes, no leading slash. */
  path: string;
  /** The file's bytes. */
  data: Buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

/** CRC-32 of a buffer, the checksum every ZIP entry carries. */
export function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Stored (0) when deflating does not pay, deflated (8) when it does. */
const STORED = 0;
const DEFLATED = 8;

/**
 * A fixed timestamp, so the same report exports byte-for-byte the same file twice. The MS-DOS
 * date format a ZIP carries starts at 1980; this is 1980-01-01 00:00:00.
 */
const DOS_TIME = 0;
const DOS_DATE = 0x0021;

interface PreparedEntry {
  path: Buffer;
  method: number;
  crc: number;
  compressed: Buffer;
  uncompressedSize: number;
  offset: number;
}

function localHeader(entry: PreparedEntry): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4); // version needed
  header.writeUInt16LE(0x0800, 6); // UTF-8 names
  header.writeUInt16LE(entry.method, 8);
  header.writeUInt16LE(DOS_TIME, 10);
  header.writeUInt16LE(DOS_DATE, 12);
  header.writeUInt32LE(entry.crc, 14);
  header.writeUInt32LE(entry.compressed.length, 18);
  header.writeUInt32LE(entry.uncompressedSize, 22);
  header.writeUInt16LE(entry.path.length, 26);
  header.writeUInt16LE(0, 28); // no extra field
  return header;
}

function centralHeader(entry: PreparedEntry): Buffer {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(20, 4); // version made by
  header.writeUInt16LE(20, 6); // version needed
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(entry.method, 10);
  header.writeUInt16LE(DOS_TIME, 12);
  header.writeUInt16LE(DOS_DATE, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.compressed.length, 20);
  header.writeUInt32LE(entry.uncompressedSize, 24);
  header.writeUInt16LE(entry.path.length, 28);
  header.writeUInt16LE(0, 30); // extra
  header.writeUInt16LE(0, 32); // comment
  header.writeUInt16LE(0, 34); // disk
  header.writeUInt16LE(0, 36); // internal attributes
  header.writeUInt32LE(0, 38); // external attributes
  header.writeUInt32LE(entry.offset, 42);
  return header;
}

/** Build a ZIP archive from entries, in the order given. */
export function buildZip(entries: readonly ZipEntry[]): Buffer {
  const prepared: PreparedEntry[] = [];
  const parts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const path = Buffer.from(entry.path, "utf8");
    const deflated = deflateRawSync(entry.data, { level: 9 });
    const useDeflate = deflated.length < entry.data.length;
    const item: PreparedEntry = {
      path,
      method: useDeflate ? DEFLATED : STORED,
      crc: crc32(entry.data),
      compressed: useDeflate ? deflated : entry.data,
      uncompressedSize: entry.data.length,
      offset,
    };
    const header = localHeader(item);
    parts.push(header, path, item.compressed);
    offset += header.length + path.length + item.compressed.length;
    prepared.push(item);
  }

  const directoryOffset = offset;
  let directorySize = 0;
  for (const item of prepared) {
    const header = centralHeader(item);
    parts.push(header, item.path);
    directorySize += header.length + item.path.length;
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); // this disk
  end.writeUInt16LE(0, 6); // disk with the directory
  end.writeUInt16LE(prepared.length, 8);
  end.writeUInt16LE(prepared.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(directoryOffset, 16);
  end.writeUInt16LE(0, 20); // no comment
  parts.push(end);

  return Buffer.concat(parts);
}
