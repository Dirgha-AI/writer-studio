import { describe, it, expect } from 'vitest';

import { crc32, createZip } from '../../src/services/export/zip';
import { readZip } from './helpers/read-zip';

describe('deterministic zip', () => {
  it('round-trips entries through a real archive reader', () => {
    const zip = createZip([
      { path: 'manuscript/README.md', data: Buffer.from('# Book\n') },
      { path: 'manuscript/content/01-a.md', data: Buffer.from('# A\n') },
      { path: 'manuscript/references/csl.json', data: Buffer.from('[]\n') },
    ]);

    const entries = readZip(zip);
    expect(entries.map(e => e.path)).toEqual([
      'manuscript/README.md',
      'manuscript/content/01-a.md',
      'manuscript/references/csl.json',
    ]);
    for (const entry of entries) expect(entry.data.toString('utf8')).toMatch(/#|\[\]/);
    expect(entries.every(e => e.method === 0 || e.method === 8)).toBe(true);
  });

  it('produces identical bytes for identical input (the receipt digests it)', () => {
    const files = [
      { path: 'b.md', data: Buffer.from('same') },
      { path: 'a.md', data: Buffer.from('same') },
    ];
    expect(createZip(files).equals(createZip([...files].reverse()))).toBe(true);
  });

  it('sorts entries by path', () => {
    const zip = createZip([
      { path: 'z.md', data: Buffer.from('z') },
      { path: 'a.md', data: Buffer.from('a') },
    ]);
    expect(readZip(zip).map(e => e.path)).toEqual(['a.md', 'z.md']);
  });

  it('rejects path traversal', () => {
    expect(() => createZip([{ path: '../secret', data: Buffer.from('x') }])).toThrow(/invalid zip entry path/);
  });

  it('computes the standard CRC-32 vector', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});
