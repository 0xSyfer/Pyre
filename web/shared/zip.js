// Minimal ZIP / ZIP64 reader over a Blob (browser File, or Node's fs.openAsBlob).
// Reads only the central directory and the entries asked for — a 7 GB archive with
// gigabytes of media opens instantly because the media bytes are never touched.

const SIG_EOCD = 0x06054b50, SIG_Z64_LOC = 0x07064b50, SIG_Z64_EOCD = 0x06064b50, SIG_CD = 0x02014b50, SIG_LOCAL = 0x04034b50;

async function view(blob, start, end) {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

export async function openZip(blob) {
  const size = blob.size;
  const tailLen = Math.min(size, 65536 + 22);
  const tail = await view(blob, size - tailLen, size);
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
  if (eocd < 0) throw new Error('This file is not a valid ZIP.');
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  const loc = eocd - 20;
  if (loc >= 0 && tail.getUint32(loc, true) === SIG_Z64_LOC) {
    const z64 = Number(tail.getBigUint64(loc + 8, true));
    const z = await view(blob, z64, z64 + 56);
    if (z.getUint32(0, true) !== SIG_Z64_EOCD) throw new Error('Corrupt ZIP64 record.');
    count = Number(z.getBigUint64(32, true));
    cdSize = Number(z.getBigUint64(40, true));
    cdOffset = Number(z.getBigUint64(48, true));
  }
  const cd = await view(blob, cdOffset, cdOffset + cdSize);
  const dec = new TextDecoder();
  const entries = new Map();
  let p = 0;
  for (let k = 0; k < count && p + 46 <= cd.byteLength; k++) {
    if (cd.getUint32(p, true) !== SIG_CD) break;
    const method = cd.getUint16(p + 10, true);
    let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true);
    const nlen = cd.getUint16(p + 28, true), xlen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
    let lho = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    let x = p + 46 + nlen; const xend = x + xlen;
    while (x + 4 <= xend) {
      const id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (lho === 0xffffffff) { lho = Number(cd.getBigUint64(q, true)); q += 8; }
      }
      x += 4 + len;
    }
    entries.set(name.replace(/\/{2,}/g, '/'), { name, method, csize, usize, lho });
    p = xend + clen;
  }

  /** Decompressed text of one entry. onBytes(read, total) reports compressed bytes consumed. */
  async function text(name, onBytes) {
    const e = entries.get(name);
    if (!e) return null;
    const h = await view(blob, e.lho, e.lho + 30);
    if (h.getUint32(0, true) !== SIG_LOCAL) throw new Error('Corrupt ZIP entry: ' + name);
    const start = e.lho + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    let stream = blob.slice(start, start + e.csize).stream();
    if (onBytes) {
      let read = 0;
      stream = stream.pipeThrough(new TransformStream({ transform(chunk, c) { read += chunk.byteLength; onBytes(read, e.csize); c.enqueue(chunk); } }));
    }
    if (e.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
    else if (e.method !== 0) throw new Error(`Unsupported compression (${e.method}) for ${name}`);
    return new Response(stream).text();
  }
  return { entries, text };
}
