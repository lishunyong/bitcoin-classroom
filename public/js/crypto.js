/**
 * Zero-dependency universal Bitcoin cryptography module for classroom LAN simulation.
 * Works identically in browser (window.BtcCrypto) and Node.js (module.exports).
 * Implements: SHA-256, double SHA-256, RIPEMD-160, Base58Check, secp256k1 (BigInt),
 * ECDSA (deterministic RFC6979-lite nonce + low-S), Merkle Tree + SPV Proof, PoW bit check.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BtcCrypto = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ==================== Hex & Byte Utilities ====================
  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i] & 0xff;
      hex += (b < 16 ? '0' : '') + b.toString(16);
    }
    return hex;
  }

  function hexToBytes(hex) {
    const clean = String(hex || '').replace(/^0x/i, '').replace(/\s+/g, '');
    if (clean.length % 2 !== 0) {
      throw new Error('Invalid hex length');
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.substr(i * 2, 2), 16);
    }
    return out;
  }

  function utf8ToBytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str));
    }
    return new Uint8Array(Buffer.from(String(str), 'utf8'));
  }

  function concatBytes(...arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let off = 0;
    for (const a of arrays) {
      out.set(a, off);
      off += a.length;
    }
    return out;
  }

  function randomBytes(n) {
    const out = new Uint8Array(n);
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      globalThis.crypto.getRandomValues(out);
      return out;
    }
    // Node.js fallback
    try {
      // eslint-disable-next-line no-undef
      const nodeCrypto = require('crypto');
      const buf = nodeCrypto.randomBytes(n);
      out.set(buf);
      return out;
    } catch (e) {
      throw new Error('CSPRNG unavailable in current runtime');
    }
  }

  function bigIntToBytes(num, length) {
    let hex = num.toString(16);
    if (hex.length > length * 2) {
      hex = hex.slice(-length * 2);
    }
    while (hex.length < length * 2) hex = '0' + hex;
    return hexToBytes(hex);
  }

  function bytesToBigInt(bytes) {
    const hex = bytesToHex(bytes);
    return hex ? BigInt('0x' + hex) : 0n;
  }

  // ==================== SHA-256 (FIPS 180-4) ====================
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function rotr(n, x) {
    return (x >>> n) | (x << (32 - n));
  }

  function sha256Bytes(input) {
    const msg = input instanceof Uint8Array ? input : utf8ToBytes(input);
    const len = msg.length;
    const bitLen = BigInt(len) * 8n;

    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(msg);
    padded[len] = 0x80;

    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
    view.setUint32(paddedLen - 4, Number(bitLen & 0xffffffffn), false);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;

    const w = new Uint32Array(64);

    for (let i = 0; i < paddedLen; i += 64) {
      for (let t = 0; t < 16; t++) {
        w[t] = view.getUint32(i + t * 4, false);
      }
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
        const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }

      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;

      for (let t = 0; t < 64; t++) {
        const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
        const ch = (e & f) ^ ((~e) & g);
        const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
        const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;

        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }

    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, h0, false);
    outView.setUint32(4, h1, false);
    outView.setUint32(8, h2, false);
    outView.setUint32(12, h3, false);
    outView.setUint32(16, h4, false);
    outView.setUint32(20, h5, false);
    outView.setUint32(24, h6, false);
    outView.setUint32(28, h7, false);
    return out;
  }

  function sha256(input) {
    return bytesToHex(sha256Bytes(input));
  }

  function sha256dBytes(input) {
    return sha256Bytes(sha256Bytes(input));
  }

  function sha256d(input) {
    return bytesToHex(sha256dBytes(input));
  }

  // ==================== RIPEMD-160 ====================
  const RMD_RL = [
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8,
    3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12,
    1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2,
    4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13
  ];
  const RMD_RR = [
    5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12,
    6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2,
    15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13,
    8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14,
    12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11
  ];
  const RMD_SL = [
    11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8,
    7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12,
    11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5,
    11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12,
    9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6
  ];
  const RMD_SR = [
    8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6,
    9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11,
    9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5,
    15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8,
    8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11
  ];
  const RMD_KL = [0x00000000, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e];
  const RMD_KR = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0x00000000];

  function rotl(x, n) {
    return ((x << n) | (x >>> (32 - n))) >>> 0;
  }

  function rmdF(j, x, y, z) {
    if (j < 16) return x ^ y ^ z;
    if (j < 32) return (x & y) | (~x & z);
    if (j < 48) return (x | ~y) ^ z;
    if (j < 64) return (x & z) | (y & ~z);
    return x ^ (y | ~z);
  }

  function ripemd160Bytes(input) {
    const msg = input instanceof Uint8Array ? input : utf8ToBytes(input);
    const len = msg.length;
    const bitLen = BigInt(len) * 8n;

    const paddedLen = Math.ceil((len + 9) / 64) * 64;
    const padded = new Uint8Array(paddedLen);
    padded.set(msg);
    padded[len] = 0x80;

    const view = new DataView(padded.buffer);
    view.setUint32(paddedLen - 8, Number(bitLen & 0xffffffffn), true);
    view.setUint32(paddedLen - 4, Number((bitLen >> 32n) & 0xffffffffn), true);

    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;

    const x = new Uint32Array(16);

    for (let i = 0; i < paddedLen; i += 64) {
      for (let j = 0; j < 16; j++) {
        x[j] = view.getUint32(i + j * 4, true);
      }

      let al = h0, bl = h1, cl = h2, dl = h3, el = h4;
      let ar = h0, br = h1, cr = h2, dr = h3, er = h4;

      for (let j = 0; j < 80; j++) {
        const round = (j / 16) | 0;
        let tl = (al + rmdF(j, bl, cl, dl) + x[RMD_RL[j]] + RMD_KL[round]) >>> 0;
        tl = (rotl(tl, RMD_SL[j]) + el) >>> 0;
        al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = tl;

        let tr = (ar + rmdF(79 - j, br, cr, dr) + x[RMD_RR[j]] + RMD_KR[round]) >>> 0;
        tr = (rotl(tr, RMD_SR[j]) + er) >>> 0;
        ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = tr;
      }

      const t = (h1 + cl + dr) >>> 0;
      h1 = (h2 + dl + er) >>> 0;
      h2 = (h3 + el + ar) >>> 0;
      h3 = (h4 + al + br) >>> 0;
      h4 = (h0 + bl + cr) >>> 0;
      h0 = t;
    }

    const out = new Uint8Array(20);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, h0, true);
    outView.setUint32(4, h1, true);
    outView.setUint32(8, h2, true);
    outView.setUint32(12, h3, true);
    outView.setUint32(16, h4, true);
    return out;
  }

  function ripemd160(input) {
    return bytesToHex(ripemd160Bytes(input));
  }

  // ==================== Base58Check ====================
  const B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

  function base58Encode(bytes) {
    let x = bytesToBigInt(bytes);
    let out = '';
    while (x > 0n) {
      const mod = Number(x % 58n);
      out = B58_ALPHABET[mod] + out;
      x = x / 58n;
    }
    for (let i = 0; i < bytes.length && bytes[i] === 0; i++) {
      out = '1' + out;
    }
    return out || '1';
  }

  function base58CheckEncode(versionByte, payloadBytes) {
    const versioned = concatBytes(new Uint8Array([versionByte & 0xff]), payloadBytes);
    const checksum = sha256dBytes(versioned).slice(0, 4);
    return base58Encode(concatBytes(versioned, checksum));
  }

  // ==================== secp256k1 (BigInt) ====================
  const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
  const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;
  const G = { x: GX, y: GY };

  function mod(a, m = P) {
    const r = a % m;
    return r >= 0n ? r : r + m;
  }

  function modInv(a, m = P) {
    let lm = 1n, hm = 0n;
    let low = mod(a, m), high = m;
    if (low === 0n) throw new Error('Division by zero in modInv');
    while (low > 1n) {
      const ratio = high / low;
      const nm = hm - lm * ratio;
      const nnew = high - low * ratio;
      hm = lm; high = low;
      lm = nm; low = nnew;
    }
    return mod(lm, m);
  }

  function pointAdd(p1, p2) {
    if (!p1) return p2;
    if (!p2) return p1;
    if (p1.x === p2.x) {
      if (p1.y !== p2.y || p1.y === 0n) return null;
      return pointDouble(p1);
    }
    const slope = mod((p2.y - p1.y) * modInv(p2.x - p1.x, P), P);
    const x3 = mod(slope * slope - p1.x - p2.x, P);
    const y3 = mod(slope * (p1.x - x3) - p1.y, P);
    return { x: x3, y: y3 };
  }

  function pointDouble(p) {
    if (!p || p.y === 0n) return null;
    const slope = mod((3n * p.x * p.x) * modInv(2n * p.y, P), P);
    const x3 = mod(slope * slope - 2n * p.x, P);
    const y3 = mod(slope * (p.x - x3) - p.y, P);
    return { x: x3, y: y3 };
  }

  function pointMul(k, point = G) {
    let n = mod(k, N);
    if (n === 0n || !point) return null;
    let result = null;
    let addend = point;
    while (n > 0n) {
      if (n & 1n) {
        result = pointAdd(result, addend);
      }
      addend = pointDouble(addend);
      n >>= 1n;
    }
    return result;
  }

  function modPow(base, exp, m = P) {
    let result = 1n;
    let b = mod(base, m);
    let e = exp;
    while (e > 0n) {
      if (e & 1n) result = (result * b) % m;
      e >>= 1n;
      b = (b * b) % m;
    }
    return result;
  }

  function compressPublicKey(point) {
    const prefix = (point.y & 1n) === 0n ? '02' : '03';
    return prefix + point.x.toString(16).padStart(64, '0');
  }

  function decompressPublicKey(pubHex) {
    const clean = String(pubHex || '').toLowerCase();
    if (clean.length === 66 && (clean.startsWith('02') || clean.startsWith('03'))) {
      const prefix = clean.slice(0, 2);
      const x = BigInt('0x' + clean.slice(2));
      const ySq = mod(x * x * x + 7n, P);
      // Since P % 4 == 3, sqrt(a) = a^((P+1)/4) mod P
      let y = modPow(ySq, (P + 1n) / 4n, P);
      if (mod(y * y, P) !== ySq) throw new Error('Invalid compressed public key');
      const isOdd = (y & 1n) === 1n;
      if ((prefix === '03') !== isOdd) {
        y = P - y;
      }
      return { x, y };
    }
    if (clean.length === 130 && clean.startsWith('04')) {
      const x = BigInt('0x' + clean.slice(2, 66));
      const y = BigInt('0x' + clean.slice(66, 130));
      if (mod(y * y, P) !== mod(x * x * x + 7n, P)) throw new Error('Point not on secp256k1');
      return { x, y };
    }
    throw new Error('Unsupported public key format');
  }

  // ==================== Wallet Key Derivation Pipeline ====================
  function generatePrivateKey() {
    while (true) {
      const b = randomBytes(32);
      const d = bytesToBigInt(b);
      if (d >= 1n && d < N) {
        return d.toString(16).padStart(64, '0');
      }
    }
  }

  function deriveWalletFromPrivateKey(privHex) {
    const cleanPriv = String(privHex).replace(/^0x/i, '').padStart(64, '0').toLowerCase();
    const d = BigInt('0x' + cleanPriv);
    if (d < 1n || d >= N) throw new Error('Private key out of secp256k1 range');

    const point = pointMul(d, G);
    const compressedPubKey = compressPublicKey(point);
    const sha256Hash = bytesToHex(sha256Bytes(hexToBytes(compressedPubKey)));
    const hash160 = bytesToHex(ripemd160Bytes(hexToBytes(sha256Hash)));
    const address = base58CheckEncode(0x00, hexToBytes(hash160));

    return {
      privateKey: cleanPriv,
      pubKeyX: point.x.toString(16).padStart(64, '0'),
      pubKeyY: point.y.toString(16).padStart(64, '0'),
      pubKeyCompressed: compressedPubKey,
      sha256OfPubKey: sha256Hash,
      hash160,
      address
    };
  }

  function createWallet() {
    return deriveWalletFromPrivateKey(generatePrivateKey());
  }

  function pubKeyToAddress(compressedPubKeyHex) {
    const sha = sha256Bytes(hexToBytes(compressedPubKeyHex));
    const h160 = ripemd160Bytes(sha);
    return base58CheckEncode(0x00, h160);
  }

  // ==================== ECDSA Sign & Verify ====================
  function deterministicK(privHex, msgHashHex, attempt = 0) {
    const seed = utf8ToBytes(`btc-lan-k:${privHex}:${msgHashHex}:${attempt}`);
    const digest = sha256dBytes(seed);
    let k = bytesToBigInt(digest) % N;
    if (k === 0n) return deterministicK(privHex, msgHashHex, attempt + 1);
    return k;
  }

  function signMessageHash(msgHashHex, privHex) {
    const d = BigInt('0x' + String(privHex).padStart(64, '0'));
    const z = BigInt('0x' + String(msgHashHex).padStart(64, '0')) % N;
    let attempt = 0;
    while (true) {
      const k = deterministicK(privHex, msgHashHex, attempt++);
      const R = pointMul(k, G);
      const r = R.x % N;
      if (r === 0n) continue;
      let s = mod(modInv(k, N) * (z + r * d), N);
      if (s === 0n) continue;
      // Low-S normalization (BIP-62)
      if (s > N / 2n) s = N - s;
      return r.toString(16).padStart(64, '0') + s.toString(16).padStart(64, '0');
    }
  }

  function verifyMessageHash(msgHashHex, sigHex, pubKeyHex) {
    try {
      if (!sigHex || sigHex.length !== 128) return false;
      const r = BigInt('0x' + sigHex.slice(0, 64));
      const s = BigInt('0x' + sigHex.slice(64, 128));
      if (r < 1n || r >= N || s < 1n || s >= N) return false;
      const Q = decompressPublicKey(pubKeyHex);
      const z = BigInt('0x' + String(msgHashHex).padStart(64, '0')) % N;
      const w = modInv(s, N);
      const u1 = mod(z * w, N);
      const u2 = mod(r * w, N);
      const p1 = pointMul(u1, G);
      const p2 = pointMul(u2, Q);
      const Psum = pointAdd(p1, p2);
      if (!Psum) return false;
      return mod(Psum.x, N) === r;
    } catch (e) {
      return false;
    }
  }

  // ==================== Transaction Canonical Hashing ====================
  function txSigningDigest(tx) {
    const payload = {
      inputs: (tx.inputs || []).map((i) => ({
        txId: i.txId,
        vout: i.vout,
        address: i.address || ''
      })),
      outputs: (tx.outputs || []).map((o) => ({
        address: o.address,
        amount: Number(o.amount)
      })),
      timestamp: Number(tx.timestamp || 0),
      memo: tx.memo || ''
    };
    return sha256(JSON.stringify(payload));
  }

  function signTransaction(tx, wallet) {
    const digest = txSigningDigest(tx);
    const sig = signMessageHash(digest, wallet.privateKey);
    const signed = {
      ...tx,
      pubKey: wallet.pubKeyCompressed,
      signature: sig,
      signingDigest: digest
    };
    signed.txId = sha256(JSON.stringify({
      inputs: signed.inputs,
      outputs: signed.outputs,
      timestamp: signed.timestamp,
      memo: signed.memo || '',
      pubKey: signed.pubKey,
      signature: signed.signature
    }));
    return signed;
  }

  function verifyTransactionSignature(tx) {
    if (!tx) return { ok: false, reason: '交易对象为空' };
    if (tx.isCoinbase) return { ok: true, reason: 'Coinbase 挖矿奖励交易（无输入签名）' };
    if (!tx.pubKey || !tx.signature) return { ok: false, reason: '缺少公钥或数字签名' };
    let derivedAddr = '';
    try {
      derivedAddr = pubKeyToAddress(tx.pubKey);
    } catch (e) {
      return { ok: false, reason: '公钥格式非法' };
    }
    const digest = txSigningDigest(tx);
    const sigOk = verifyMessageHash(digest, tx.signature, tx.pubKey);
    if (!sigOk) {
      return { ok: false, reason: 'ECDSA 数字签名验证失败（交易字段可能已被篡改）', digest, derivedAddr };
    }
    return { ok: true, reason: 'ECDSA 签名有效且公钥匹配', digest, derivedAddr };
  }

  // ==================== Merkle Tree & SPV Proof ====================
  function buildMerkleTree(txIds) {
    const leaves = (txIds && txIds.length > 0) ? txIds.slice() : [sha256('empty-block')];
    const levels = [leaves.map((h, i) => ({ hash: h, index: i, isDuplicate: false }))];

    while (levels[levels.length - 1].length > 1) {
      const current = levels[levels.length - 1];
      const next = [];
      for (let i = 0; i < current.length; i += 2) {
        const left = current[i].hash;
        const hasRight = (i + 1) < current.length;
        const right = hasRight ? current[i + 1].hash : left;
        next.push({
          hash: sha256(left + right),
          index: i / 2,
          leftIndex: i,
          rightIndex: hasRight ? i + 1 : i,
          duplicatedRight: !hasRight
        });
      }
      levels.push(next);
    }

    const root = levels[levels.length - 1][0].hash;
    return { root, levels };
  }

  function computeMerkleRoot(txIds) {
    return buildMerkleTree(txIds).root;
  }

  function getMerkleProof(txIds, leafIndex) {
    const tree = buildMerkleTree(txIds);
    const steps = [];
    let idx = leafIndex;
    for (let lvl = 0; lvl < tree.levels.length - 1; lvl++) {
      const row = tree.levels[lvl];
      const isRight = (idx % 2) === 1;
      const siblingIdx = isRight ? idx - 1 : (idx + 1 < row.length ? idx + 1 : idx);
      const siblingHash = row[siblingIdx].hash;
      const currentHash = row[idx].hash;
      const combined = isRight ? (siblingHash + currentHash) : (currentHash + siblingHash);
      const parentHash = sha256(combined);
      steps.push({
        level: lvl,
        currentIndex: idx,
        siblingIndex: siblingIdx,
        siblingSide: isRight ? 'left' : 'right',
        currentHash,
        siblingHash,
        isDuplicate: siblingIdx === idx,
        parentHash,
        parentIndex: Math.floor(idx / 2)
      });
      idx = Math.floor(idx / 2);
    }
    return { root: tree.root, leafIndex, leafHash: tree.levels[0][leafIndex]?.hash || '', steps };
  }

  function verifyMerkleProof(leafHash, steps, expectedRoot) {
    let cur = leafHash;
    for (const s of steps) {
      cur = s.siblingSide === 'left'
        ? sha256(s.siblingHash + cur)
        : sha256(cur + s.siblingHash);
    }
    return cur === expectedRoot;
  }

  // ==================== Block Hashing & PoW (Bit-based) ====================
  function computeBlockHash(header) {
    const str = [
      header.height,
      header.prevHash,
      header.merkleRoot,
      header.timestamp,
      header.difficultyBits,
      header.nonce
    ].join('|');
    return sha256(str);
  }

  function countLeadingZeroBits(hexHash) {
    let bits = 0;
    for (let i = 0; i < hexHash.length; i++) {
      const nibble = parseInt(hexHash[i], 16);
      if (nibble === 0) {
        bits += 4;
      } else {
        if (nibble < 2) bits += 3;
        else if (nibble < 4) bits += 2;
        else if (nibble < 8) bits += 1;
        break;
      }
    }
    return bits;
  }

  function checkPowBits(hexHash, difficultyBits) {
    if (!hexHash || typeof hexHash !== 'string' || hexHash.length !== 64) return false;
    return countLeadingZeroBits(hexHash) >= Number(difficultyBits);
  }

  function formatTargetPreview(difficultyBits) {
    const fullZeroHex = Math.floor(difficultyBits / 4);
    const rem = difficultyBits % 4;
    const prefix = '0'.repeat(fullZeroHex);
    const maxNext = rem === 0 ? 'f' : (15 >> rem).toString(16);
    return prefix + (rem === 0 ? '' : `[0-${maxNext}]`) + '…';
  }

  return {
    bytesToHex,
    hexToBytes,
    utf8ToBytes,
    sha256,
    sha256d,
    ripemd160,
    base58Encode,
    base58CheckEncode,
    generatePrivateKey,
    deriveWalletFromPrivateKey,
    createWallet,
    pubKeyToAddress,
    signMessageHash,
    verifyMessageHash,
    txSigningDigest,
    signTransaction,
    verifyTransactionSignature,
    buildMerkleTree,
    computeMerkleRoot,
    getMerkleProof,
    verifyMerkleProof,
    computeBlockHash,
    countLeadingZeroBits,
    checkPowBits,
    formatTargetPreview
  };
});
