// Blob-like view over a file on disk (Node). fs.openAsBlob() overflows past 4 GB on Node 20,
// so Pyre's ZIP reader gets this adapter instead: { size, slice(a, b) → { arrayBuffer, stream } }.
import fs from 'node:fs';
import { Readable } from 'node:stream';

export function fileBlob(path) {
  const size = fs.statSync(path).size;
  const slice = (start = 0, end = size) => ({
    size: Math.max(0, end - start),
    async arrayBuffer() {
      const fh = await fs.promises.open(path, 'r');
      try {
        const buf = Buffer.alloc(Math.max(0, end - start));
        let off = 0;
        while (off < buf.length) { const { bytesRead } = await fh.read(buf, off, buf.length - off, start + off); if (!bytesRead) break; off += bytesRead; }
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + off);
      } finally { await fh.close(); }
    },
    stream() { return end > start ? Readable.toWeb(fs.createReadStream(path, { start, end: end - 1, highWaterMark: 1 << 20 })) : new Blob([]).stream(); },
  });
  return { size, slice };
}
