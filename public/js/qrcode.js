/**
 * Zero-dependency QR Code SVG Generator (ISO/IEC 18004, Byte mode, EC Level L, Versions 1-6).
 * Generates crisp offline SVG QR codes for LAN classroom URLs (up to 134 ASCII/UTF-8 bytes).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BtcQRCode = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // GF(256) exp/log tables with polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const res = new Uint8Array(data.length + ecCount);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Version specs for EC Level L (single-block for V1-V5, 2-block for V6)
  // { ver, size, dataCodewords, ecPerBlock, blocks: [numData], align: [] }
  const SPECS = [
    null,
    { ver: 1, size: 21, totalData: 19, ecPerBlock: 7, blocks: [19], align: [] },
    { ver: 2, size: 25, totalData: 34, ecPerBlock: 10, blocks: [34], align: [6, 18] },
    { ver: 3, size: 29, totalData: 55, ecPerBlock: 15, blocks: [55], align: [6, 22] },
    { ver: 4, size: 33, totalData: 80, ecPerBlock: 20, blocks: [80], align: [6, 26] },
    { ver: 5, size: 37, totalData: 108, ecPerBlock: 26, blocks: [108], align: [6, 30] },
    { ver: 6, size: 41, totalData: 136, ecPerBlock: 18, blocks: [68, 68], align: [6, 34] }
  ];

  // Format info strings for EC Level L (01) + masks 0..7, precomputed BCH(15,5) ^ 0x5412
  const FORMAT_INFO_L = [
    0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976
  ];

  function toUtf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    return new Uint8Array(Buffer.from(String(str), 'utf8'));
  }

  function buildCodewords(text) {
    const data = toUtf8Bytes(text);
    let spec = null;
    for (let v = 1; v < SPECS.length; v++) {
      // byte mode overhead: 4 bits mode + 8 bits len + 4 bits terminator = 2 bytes
      if (data.length + 2 <= SPECS[v].totalData) {
        spec = SPECS[v];
        break;
      }
    }
    if (!spec) throw new Error('Text too long for QR V1-V6');

    const bits = [];
    const pushBits = (val, count) => {
      for (let i = count - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(data.length, 8);
    for (let i = 0; i < data.length; i++) pushBits(data[i], 8);

    const maxBits = spec.totalData * 8;
    const term = Math.min(4, maxBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
      codewords.push(byte);
    }

    const pads = [0xec, 0x11];
    let padIdx = 0;
    while (codewords.length < spec.totalData) {
      codewords.push(pads[padIdx & 1]);
      padIdx++;
    }

    // Split into blocks & compute RS EC
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (const blkLen of spec.blocks) {
      const blk = Uint8Array.from(codewords.slice(offset, offset + blkLen));
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, spec.ecPerBlock));
      offset += blkLen;
    }

    // Interleave data codewords
    const finalBytes = [];
    const maxDataLen = Math.max(...spec.blocks);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of dataBlocks) {
        if (i < blk.length) finalBytes.push(blk[i]);
      }
    }
    // Interleave EC codewords
    for (let i = 0; i < spec.ecPerBlock; i++) {
      for (const ec of ecBlocks) {
        finalBytes.push(ec[i]);
      }
    }

    return { spec, bytes: finalBytes };
  }

  function createMatrix(size) {
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));
    return { grid, reserved, size };
  }

  function setModule(m, r, c, val, reserve = true) {
    if (r < 0 || c < 0 || r >= m.size || c >= m.size) return;
    m.grid[r][c] = val ? 1 : 0;
    if (reserve) m.reserved[r][c] = 1;
  }

  function placeFinder(m, row, col) {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || c < 0 || r >= m.size || c >= m.size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        if (!inOuter) {
          setModule(m, r, c, 0, true);
        } else {
          const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setModule(m, r, c, (isBorder || isCenter) ? 1 : 0, true);
        }
      }
    }
  }

  function placeAlignment(m, centerR, centerC) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const isDark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setModule(m, centerR + dr, centerC + dc, isDark ? 1 : 0, true);
      }
    }
  }

  function reserveFormatAreas(m) {
    const s = m.size;
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        m.reserved[8][i] = 1;
        m.reserved[i][8] = 1;
      }
    }
    for (let i = 0; i < 8; i++) m.reserved[8][s - 1 - i] = 1;
    for (let i = 0; i < 7; i++) m.reserved[s - 1 - i][8] = 1;
    // Dark module
    setModule(m, 4 * ((s - 17) / 4) + 9, 8, 1, true);
  }

  function writeFormatInfo(m, maskIdx) {
    const bits = FORMAT_INFO_L[maskIdx];
    const s = m.size;
    const getBit = (i) => (bits >>> i) & 1;

    // Top-left copy
    for (let i = 0; i <= 5; i++) m.grid[8][i] = getBit(14 - i);
    m.grid[8][7] = getBit(8);
    m.grid[8][8] = getBit(7);
    m.grid[7][8] = getBit(6);
    for (let i = 0; i <= 5; i++) m.grid[5 - i][8] = getBit(5 - i);

    // Bottom-left & top-right copy
    for (let i = 0; i <= 6; i++) m.grid[s - 1 - i][8] = getBit(14 - i);
    for (let i = 0; i <= 7; i++) m.grid[8][s - 8 + i] = getBit(7 - i);
  }

  function maskFn(maskIdx, r, c) {
    switch (maskIdx) {
      case 0: return ((r + c) % 2) === 0;
      case 1: return (r % 2) === 0;
      case 2: return (c % 3) === 0;
      case 3: return ((r + c) % 3) === 0;
      case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
      case 7: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
      default: return false;
    }
  }

  function buildBaseMatrix(spec) {
    const m = createMatrix(spec.size);
    placeFinder(m, 0, 0);
    placeFinder(m, 0, spec.size - 7);
    placeFinder(m, spec.size - 7, 0);

    // Timing patterns
    for (let i = 8; i < spec.size - 8; i++) {
      const bit = (i % 2) === 0 ? 1 : 0;
      if (!m.reserved[6][i]) setModule(m, 6, i, bit, true);
      if (!m.reserved[i][6]) setModule(m, i, 6, bit, true);
    }

    // Alignment patterns
    if (spec.align.length >= 2) {
      for (const r of spec.align) {
        for (const c of spec.align) {
          if ((r === 6 && c === 6) || (r === 6 && c === spec.size - 7) || (r === spec.size - 7 && c === 6)) continue;
          placeAlignment(m, r, c);
        }
      }
    }

    reserveFormatAreas(m);
    return m;
  }

  function placeDataAndMask(base, bytes, maskIdx) {
    const m = {
      size: base.size,
      reserved: base.reserved,
      grid: base.grid.map((row) => Int8Array.from(row))
    };

    let bitIdx = 0;
    const totalBits = bytes.length * 8;
    let upward = true;

    for (let col = m.size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < m.size; i++) {
        const row = upward ? (m.size - 1 - i) : i;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!m.reserved[row][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              bit = (bytes[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            if (maskFn(maskIdx, row, c)) bit ^= 1;
            m.grid[row][c] = bit;
          }
        }
      }
      upward = !upward;
    }

    writeFormatInfo(m, maskIdx);
    return m;
  }

  function penaltyScore(m) {
    const s = m.size;
    let score = 0;
    // Rule 1: runs of 5+
    for (let r = 0; r < s; r++) {
      let run = 1;
      for (let c = 1; c < s; c++) {
        if (m.grid[r][c] === m.grid[r][c - 1]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < s; c++) {
      let run = 1;
      for (let r = 1; r < s; r++) {
        if (m.grid[r][c] === m.grid[r - 1][c]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < s - 1; r++) {
      for (let c = 0; c < s - 1; c++) {
        const v = m.grid[r][c];
        if (v === m.grid[r][c + 1] && v === m.grid[r + 1][c] && v === m.grid[r + 1][c + 1]) {
          score += 3;
        }
      }
    }
    return score;
  }

  function encodeMatrix(text) {
    const { spec, bytes } = buildCodewords(text);
    const base = buildBaseMatrix(spec);
    let best = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const candidate = placeDataAndMask(base, bytes, mask);
      const sc = penaltyScore(candidate);
      if (sc < bestScore) {
        bestScore = sc;
        best = candidate;
      }
    }
    return best;
  }

  function toSVG(text, opts = {}) {
    const sizePx = opts.size || 200;
    const margin = opts.margin ?? 4;
    const fg = opts.fg || '#1e1b4b';
    const bg = opts.bg || '#ffffff';
    const m = encodeMatrix(text);
    const dim = m.size + margin * 2;
    let path = '';
    for (let r = 0; r < m.size; r++) {
      for (let c = 0; c < m.size; c++) {
        if (m.grid[r][c] === 1) {
          path += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${dim}" height="${dim}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
  }

  return { encodeMatrix, toSVG };
});
