'use strict';

const fs = require('node:fs');

// A slot holds a hash and a distance from the end of the block. Zero
// distance marks an empty slot. Only multi-block inputs need block IDs.
function grow(table, ids, mask) {
  const nextIds = ids && new Uint32Array(mask + 1);
  const next = new table.constructor(table.length * 2);
  for (let i = 0; i < table.length; i += 2) {
    if (!table[i + 1]) continue;
    let slot = table[i] & mask;
    while (next[slot * 2 + 1]) slot = (slot + 1) & mask;
    const j = slot * 2;
    next[j] = table[i];
    next[j + 1] = table[i + 1];
    if (ids) nextIds[slot] = ids[i >>> 1];
  }
  return [next, nextIds];
}

// Include LF in the comparison. A shorter or longer line cannot match.
function equal(a, start, b, distance, length) {
  if (distance < length) return false;
  const other = b.byteLength - distance;
  if (length >= 4) {
    // Overlap the last word with the previous one to avoid a byte tail.
    for (let i = 0; i < length - 4; i += 4) {
      if (a.getInt32(start + i, true) !== b.getInt32(other + i, true)) return false;
    }
    return a.getInt32(start + length - 4, true) === b.getInt32(other + length - 4, true);
  }
  for (let i = 0; i < length; ++i) {
    if (a.getUint8(start + i) !== b.getUint8(other + i)) return false;
  }
  return true;
}

function dedupe(fd, size) {
  if (size === 0) return;
  const blocks = [];
  const capacity = 1 << Math.min(19, Math.max(10, Math.ceil(Math.log2(size / 16))));
  let mask = capacity - 1;
  let table = new Uint32Array(capacity * 2);
  let ids;
  let count = 0;
  let remaining = size;
  let windowSize = 32 * 1024 * 1024;
  const maxIO = 1024 * 1024 * 1024;
  while (remaining > 0) {
    const bytes = Math.min(remaining, windowSize);
    const offset = remaining - bytes;
    const data = Buffer.allocUnsafeSlow(bytes + 4);
    // Pad the left edge so the scanner can always load a whole word.
    data.fill(10, 0, 4);
    for (let read = 0; read < bytes;) {
      const n = fs.readSync(fd, data, 4 + read, Math.min(bytes - read, maxIO), offset + read);
      if (!n) throw new Error('Unexpected end of input');
      read += n;
    }

    // Leave the incomplete first line for the next read. Grow the window
    // if even the last line does not fit.
    const first = offset === 0 ? 4 : data.indexOf(10, 4) + 1;
    if (first === data.length) {
      windowSize *= 2;
      continue;
    }
    remaining = offset + first - 4;
    // An exceptionally long line can expand a block beyond 32-bit offsets.
    if (bytes > 0xffffffff && table instanceof Uint32Array) table = new Float64Array(table);
    const view = new DataView(data.buffer);
    const block = blocks.length;
    blocks.push(view);
    if (block && !ids) ids = new Uint32Array(mask + 1);
    let end = data.length;
    let write = end;
    lines: while (end > first) {
      let start = end - 1;
      let hash = 0;
      // Big-endian loads put the rightmost byte in the low bits. Find
      // the first LF from the right while folding full words into the hash.
      for (;;) {
        const word = view.getUint32(start - 4);
        const x = word ^ 0x0a0a0a0a;
        const hits = (x - 0x01010101) & ~x & 0x80808080;
        if (hits) {
          // Only the lowest set bit is significant. Borrowing from the
          // next byte can produce additional hits above that bit.
          const bits = (31 - Math.clz32(hits & -hits)) & 24;
          start -= bits >>> 3;
          hash ^= word & ((1 << bits) - 1);
          break;
        }
        hash = Math.imul(hash ^ word, 0x9e3779b1);
        start -= 4;
      }
      const length = end - start;
      hash = Math.imul(hash ^ (hash >>> 16) ^ length, 0x85ebca6b);
      hash = (hash ^ (hash >>> 16)) >>> 0;
      let slot = hash & mask;
      while (table[slot * 2 + 1]) {
        const i = slot * 2;
        if (table[i] === hash) {
          const previous = block ? blocks[ids[slot]] : view;
          if (equal(view, start, previous, table[i + 1], length)) {
            end = start;
            continue lines;
          }
        }
        slot = (slot + 1) & mask;
      }

      // A kept line only moves right, so unread input stays intact.
      write -= length;
      if (write !== start) data.copyWithin(write, start, end);
      const i = slot * 2;
      table[i] = hash;
      table[i + 1] = data.length - write;
      if (block) ids[slot] = block;
      if (++count * 10 > mask * 7) {
        mask = mask * 2 + 1;
        [table, ids] = grow(table, ids, mask);
      }
      end = start;
    }

    // Keep offsets relative to the end so we can release unused space.
    if (write === data.length) {
      blocks.pop();
    } else if (remaining && write > bytes / 2) {
      const kept = Buffer.from(data.subarray(write));
      blocks[block] = new DataView(kept.buffer, kept.byteOffset, kept.length);
    } else {
      blocks[block] = new DataView(data.buffer, write);
    }
  }
  for (let i = blocks.length - 1; i >= 0; --i) {
    const block = blocks[i];
    for (let sent = 0; sent < block.byteLength;) {
      sent += fs.writeSync(1, block, sent, Math.min(block.byteLength - sent, maxIO));
    }
  }
}

const fd = fs.openSync(process.argv[2], 'r');
dedupe(fd, fs.fstatSync(fd).size);
fs.closeSync(fd);
