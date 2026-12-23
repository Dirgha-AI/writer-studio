/**
 * Minimal ZIP reader for the export tests: walks local file headers written by
 * `src/services/export/zip.ts` and inflates deflated entries. Not a general
 * unzip implementation — it exists so a test can assert the archive a user
 * downloads actually contains the files the builder says it does.
 */
import { inflateRawSync } from 'node:zlib';

export interface ReadEntry {
  path: string;
  data: Buffer;
  method: number;
}

const LOCAL_SIGNATURE = 0x04034b50;

export function readZip(buffer: Buffer): ReadEntry[] {
  const entries: ReadEntry[] = [];
  let offset = 0;

  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === LOCAL_SIGNATURE) {
    const flags = buffer.readUInt16LE(offset + 6);
    if (flags & 0x08) throw new Error('data descriptor entries are not supported by this reader');
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const uncompressedSize = buffer.readUInt32LE(offset + 22);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);

    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? Buffer.from(raw) : inflateRawSync(raw);
    if (data.length !== uncompressedSize) {
      throw new Error(`size mismatch for ${buffer.subarray(nameStart, nameStart + nameLength).toString('utf8')}`);
    }

    entries.push({ path: buffer.subarray(nameStart, nameStart + nameLength).toString('utf8'), data, method });
    offset = dataStart + compressedSize;
  }

  return entries;
}
