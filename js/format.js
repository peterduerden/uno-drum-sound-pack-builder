/*
 * UNO Drum PCM library + DfuSe container format.
 *
 * Works in the browser (window.UnoFormat) and in Node (require('./format.js')).
 * See docs/PCM_LIBRARY_FORMAT.md for the full specification this implements.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnoFormat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Order of pads inside the PCM library (also the kit parameter order).
  const PADS = [
    { id: 'tom1', name: 'Tom 1', analog: false },
    { id: 'tom2', name: 'Tom 2', analog: false },
    { id: 'rim', name: 'Rim', analog: false },
    { id: 'cowbell', name: 'Cowbell', analog: false },
    { id: 'ride', name: 'Ride', analog: false },
    { id: 'cymbal', name: 'Cymbal', analog: false },
    { id: 'kick1', name: 'Kick 1', analog: true },
    { id: 'kick2', name: 'Kick 2', analog: true },
    { id: 'snare', name: 'Snare', analog: true },
    { id: 'chh', name: 'Closed Hat', analog: true },
    { id: 'ohh', name: 'Open Hat', analog: true },
    { id: 'clap', name: 'Clap', analog: true },
  ];
  // Official layout: PCM-only pads have 5 samples; analog pads have "An" + 4 samples.
  const STANDARD_COUNTS = PADS.map(p => (p.analog ? 4 : 5));

  const SAMPLE_RATE = 32000;
  const MAX_FRAMES = 0xFFFF;              // u16 length field => 2.048 s at 32 kHz
  const REGION_ADDRESS = 0x08040000;      // "@PCM Library /0x08040000/06*128Kg"
  const REGION_SIZE = 6 * 128 * 1024;     // 786,432 bytes (flash sectors 6..11)
  const LARGEST_OFFICIAL = 782948;        // Anthology 8 - largest size proven on real units
  const HEADER_SIZE = 20;                 // u32 reserved, u32 length, u8[12] counts
  const ENTRY_SIZE = 8;                   // u16 frames, u16 rate, "SMP\0"
  const TAG = [0x53, 0x4D, 0x50, 0x00];   // "SMP\0"
  const USB_VID = 0x1963;                 // IK Multimedia
  const USB_PID_RUNTIME = 0x0048;         // value IK writes in its .dfu suffix
  const USB_PID_DFU = 0x0049;             // bootloader ("UPd" mode) - what dfu-util sees
  const META_PREFIX = 'UDW1:';            // marks our metadata in the target-name slack space

  // ---------------------------------------------------------------- CRCs
  const TABLE_MSB = new Uint32Array(256);
  const TABLE_LSB = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i << 24;
    for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04C11DB7 : c << 1;
    TABLE_MSB[i] = c >>> 0;
    let r = i;
    for (let k = 0; k < 8; k++) r = r & 1 ? 0xEDB88320 ^ (r >>> 1) : r >>> 1;
    TABLE_LSB[i] = r >>> 0;
  }
  /** CRC-32/MPEG-2 (poly 0x04C11DB7, init 0xFFFFFFFF, no reflection, no final xor). */
  function crc32mpeg2(bytes, crc = 0xFFFFFFFF) {
    for (let i = 0; i < bytes.length; i++) crc = (TABLE_MSB[((crc >>> 24) ^ bytes[i]) & 0xFF] ^ (crc << 8)) >>> 0;
    return crc >>> 0;
  }
  /** DFU suffix dwCRC: reflected CRC-32 (zlib) WITHOUT the final inversion. */
  function crc32dfu(bytes, crc = 0xFFFFFFFF) {
    for (let i = 0; i < bytes.length; i++) crc = TABLE_LSB[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return crc >>> 0;
  }
  /** Standard CRC-32 (zlib/zip). */
  const crc32 = bytes => (crc32dfu(bytes) ^ 0xFFFFFFFF) >>> 0;

  // ---------------------------------------------------------------- 12-bit packing
  // Two signed 12-bit samples per 3 bytes, little-endian: W = b0 | b1<<8 | b2<<16,
  // s0 = W & 0xFFF, s1 = W >>> 12. (mungewell's tool used a different, lossy layout.)
  const packedSize = frames => Math.ceil(frames * 3 / 2);

  /** Decode `frames` signed 12-bit samples (range -2048..2047) from packed bytes. */
  function unpack12(bytes, frames, offset = 0) {
    const out = new Int16Array(frames);
    for (let i = 0, j = offset; i < frames; i += 2, j += 3) {
      const a = bytes[j] | ((bytes[j + 1] & 0x0F) << 8);
      out[i] = (a << 20) >> 20;
      if (i + 1 < frames) {
        const b = (bytes[j + 1] >> 4) | (bytes[j + 2] << 4);
        out[i + 1] = (b << 20) >> 20;
      }
    }
    return out;
  }
  /** Encode signed 12-bit samples into packed bytes (spare nibble of an odd tail = 0, as IK does). */
  function pack12(samples, out = new Uint8Array(packedSize(samples.length)), offset = 0) {
    const n = samples.length;
    for (let i = 0, j = offset; i < n; i += 2, j += 3) {
      const a = samples[i] & 0xFFF;
      out[j] = a & 0xFF;
      if (i + 1 < n) {
        const b = samples[i + 1] & 0xFFF;
        out[j + 1] = (a >> 8) | ((b & 0x0F) << 4);
        out[j + 2] = b >> 4;
      } else {
        out[j + 1] = a >> 8;
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- PCM library
  /** Bytes a library with the given per-sample frame counts will occupy (incl. CRC). */
  function librarySize(frameCounts) {
    let size = HEADER_SIZE + ENTRY_SIZE * frameCounts.length;
    for (const n of frameCounts) size += packedSize(n);
    size = (size + 3) & ~3; // body padded with 0x00 to a 4-byte boundary
    return size + 4;
  }

  /**
   * Parse a raw PCM library (the bytes flashed at 0x08040000).
   * Returns { pads: [[{frames: Int16Array, rate, tagOk}]], counts, length, crc: {stored, calc, ok}, warnings }
   */
  function parseLibrary(bytes) {
    const warnings = [];
    if (bytes.length < HEADER_SIZE + 4) throw new Error('Too small to be a PCM library (' + bytes.length + ' bytes)');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const reserved = dv.getUint32(0, true);
    const length = dv.getUint32(4, true);
    if (reserved !== 0) warnings.push('Reserved header word is 0x' + reserved.toString(16) + ' (expected 0).');
    if (length > bytes.length) throw new Error('Header says ' + length + ' bytes but only ' + bytes.length + ' are present.');
    if (length < bytes.length) warnings.push('Ignoring ' + (bytes.length - length) + ' bytes after the declared library length.');
    if (length % 4) warnings.push('Library length ' + length + ' is not a multiple of 4.');
    if (length > REGION_SIZE) warnings.push('Library is larger than the 786,432-byte flash region.');
    const counts = Array.from(bytes.subarray(8, 20));
    const total = counts.reduce((a, b) => a + b, 0);
    if (counts.length !== 12) throw new Error('Bad header');
    let off = HEADER_SIZE + ENTRY_SIZE * total;
    if (off > length - 4) throw new Error('Sample table (' + total + ' entries) overruns the library.');
    const flat = [];
    for (let i = 0; i < total; i++) {
      const e = HEADER_SIZE + ENTRY_SIZE * i;
      const n = dv.getUint16(e, true);
      const rate = dv.getUint16(e + 2, true);
      const tagOk = TAG.every((t, k) => bytes[e + 4 + k] === t);
      if (!tagOk) warnings.push('Sample ' + (i + 1) + ' has an unexpected tag.');
      if (rate !== SAMPLE_RATE) warnings.push('Sample ' + (i + 1) + ' declares rate ' + rate + ' Hz (all known packs use 32000).');
      const nb = packedSize(n);
      if (off + nb > length - 4) throw new Error('Sample ' + (i + 1) + ' data overruns the library.');
      flat.push({ frames: unpack12(bytes, n, off), rate, tagOk });
      off += nb;
    }
    const stored = dv.getUint32(length - 4, true);
    const calc = crc32mpeg2(bytes.subarray(0, length - 4));
    if (stored !== calc) warnings.push('Library CRC mismatch (stored 0x' + stored.toString(16) + ', calculated 0x' + calc.toString(16) + ').');
    const pads = [];
    let k = 0;
    for (const c of counts) { pads.push(flat.slice(k, k + c)); k += c; }
    return { pads, counts, length, unused: length - 4 - off, crc: { stored, calc, ok: stored === calc }, warnings };
  }

  /**
   * Build a PCM library from 12 pads, each an array of samples ({frames: Int16Array|number[], rate?}).
   * Samples must already be 12-bit signed (-2048..2047) at 32 kHz. Empty samples become 1 silent frame.
   */
  function buildLibrary(pads, opts = {}) {
    if (!Array.isArray(pads) || pads.length !== 12) throw new Error('Need exactly 12 pads');
    const flat = [];
    for (const pad of pads) {
      if (pad.length > 255) throw new Error('A pad can hold at most 255 samples');
      for (const s of pad) {
        let frames = s.frames || s;
        if (!frames.length) frames = new Int16Array(1); // never emit zero-length samples
        if (frames.length > MAX_FRAMES) throw new Error('Sample longer than ' + MAX_FRAMES + ' frames');
        flat.push({ frames, rate: s.rate || SAMPLE_RATE });
      }
    }
    const length = librarySize(flat.map(s => s.frames.length));
    const limit = opts.maxBytes || REGION_SIZE;
    if (length > limit) throw new Error('Pack is ' + length + ' bytes; the limit is ' + limit + ' bytes.');
    const out = new Uint8Array(length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0, true);
    dv.setUint32(4, length, true);
    pads.forEach((p, i) => { out[8 + i] = p.length; });
    let off = HEADER_SIZE + ENTRY_SIZE * flat.length;
    flat.forEach((s, i) => {
      const e = HEADER_SIZE + ENTRY_SIZE * i;
      dv.setUint16(e, s.frames.length, true);
      dv.setUint16(e + 2, s.rate, true);
      out.set(TAG, e + 4);
      pack12(s.frames, out, off);
      off += packedSize(s.frames.length);
    });
    dv.setUint32(length - 4, crc32mpeg2(out.subarray(0, length - 4)), true);
    return out;
  }

  // ---------------------------------------------------------------- DfuSe container
  /** Parse a DfuSe file. Returns { images: [{alt, name, elements:[{address, data}]}], suffix, crcOk, warnings }. */
  function parseDfu(bytes) {
    const warnings = [];
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const str = (o, n) => String.fromCharCode.apply(null, bytes.subarray(o, o + n));
    if (bytes.length < 11 + 16 || str(0, 5) !== 'DfuSe') throw new Error('Not a DfuSe (.dfu) file');
    const imageSize = dv.getUint32(6, true);
    const nTargets = bytes[10];
    if (imageSize !== bytes.length - 16) warnings.push('DFUImageSize field does not match the file length.');
    const s = bytes.length - 16;
    const suffix = {
      bcdDevice: dv.getUint16(s, true), pid: dv.getUint16(s + 2, true), vid: dv.getUint16(s + 4, true),
      bcdDFU: dv.getUint16(s + 6, true), signature: str(s + 8, 3), length: bytes[s + 11], crc: dv.getUint32(s + 12, true),
    };
    if (suffix.signature !== 'UFD') warnings.push('DFU suffix signature missing.');
    const calc = crc32dfu(bytes.subarray(0, bytes.length - 4));
    const crcOk = calc === suffix.crc;
    if (!crcOk) warnings.push('DFU file CRC mismatch (file is corrupt or was edited).');
    const images = [];
    let p = 11;
    for (let t = 0; t < nTargets; t++) {
      if (str(p, 6) !== 'Target') throw new Error('Bad target prefix at ' + p);
      const alt = bytes[p + 6];
      const nameBytes = bytes.subarray(p + 11, p + 11 + 255);
      const z = nameBytes.indexOf(0);
      const name = String.fromCharCode.apply(null, nameBytes.subarray(0, z < 0 ? 255 : z));
      // Our own metadata lives after the NUL (IK's files just have uninitialised memory there)
      let meta = null;
      if (z >= 0) {
        const rest = nameBytes.subarray(z + 1);
        const z2 = rest.indexOf(0);
        const s = new TextDecoder().decode(rest.subarray(0, z2 < 0 ? rest.length : z2));
        if (s.startsWith(META_PREFIX)) meta = s.slice(META_PREFIX.length);
      }
      const nElements = dv.getUint32(p + 270, true);
      p += 274;
      const elements = [];
      for (let e = 0; e < nElements; e++) {
        const address = dv.getUint32(p, true), size = dv.getUint32(p + 4, true);
        if (p + 8 + size > s) throw new Error('Element overruns file');
        elements.push({ address, data: bytes.subarray(p + 8, p + 8 + size) });
        p += 8 + size;
      }
      images.push({ alt, name, meta, elements });
    }
    return { images, suffix, crcOk, warnings };
  }

  /** Build a single-target, single-element DfuSe file. */
  function buildDfu(data, opts = {}) {
    const address = opts.address !== undefined ? opts.address : REGION_ADDRESS;
    const alt = opts.alt !== undefined ? opts.alt : 1;
    const name = opts.name !== undefined ? opts.name : 'PCM Library ';
    const vid = opts.vid !== undefined ? opts.vid : USB_VID;
    const pid = opts.pid !== undefined ? opts.pid : USB_PID_DFU;
    const bcdDevice = opts.bcdDevice !== undefined ? opts.bcdDevice : 0x0003;
    const total = 11 + 274 + 8 + data.length + 16;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    const put = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
    put(0, 'DfuSe'); out[5] = 1; dv.setUint32(6, total - 16, true); out[10] = 1;
    put(11, 'Target'); out[17] = alt; dv.setUint32(18, 1, true); put(22, name.slice(0, 254));
    if (opts.meta) { // optional metadata (e.g. pack name) after the NUL terminator
      const m = new TextEncoder().encode(META_PREFIX + opts.meta).subarray(0, 253 - name.length);
      out.set(m, 22 + name.length + 1);
    }
    dv.setUint32(11 + 266, 8 + data.length, true); dv.setUint32(11 + 270, 1, true);
    dv.setUint32(285, address, true); dv.setUint32(289, data.length, true);
    out.set(data, 293);
    const s = total - 16;
    dv.setUint16(s, bcdDevice, true); dv.setUint16(s + 2, pid, true); dv.setUint16(s + 4, vid, true);
    dv.setUint16(s + 6, 0x011A, true); put(s + 8, 'UFD'); out[s + 11] = 16;
    dv.setUint32(s + 12, crc32dfu(out.subarray(0, total - 4)), true);
    return out;
  }

  /**
   * Open anything that might contain a PCM library: a .dfu sound pack, or a raw library dump (.bin).
   * Returns parseLibrary() output plus { source, dfu? }.
   */
  function openPack(bytes) {
    if (bytes.length >= 5 && String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) === 'DfuSe') {
      const dfu = parseDfu(bytes);
      let el = null;
      for (const img of dfu.images) for (const e of img.elements) if (e.address === REGION_ADDRESS) el = e;
      if (!el) throw new Error('This .dfu does not contain a PCM Library image (no element at 0x08040000). It may be a firmware file.');
      const lib = parseLibrary(el.data);
      lib.warnings = dfu.warnings.concat(lib.warnings);
      return Object.assign(lib, { source: 'dfu', dfu });
    }
    return Object.assign(parseLibrary(bytes), { source: 'raw' });
  }

  // Fingerprint of IK's factory sample library (UNO_Factory_Sound_Content.dfu / Uno_Drum_lib.dfu, identical content).
  // Used only to recognise the genuine factory file; the factory samples themselves are IK's and are not included here.
  const FACTORY_LIBRARY = { length: 604324, crc: 0x6A7C0C07 };

  /** True if `lib` (raw library bytes) is exactly IK's factory sample library. */
  function isFactoryLibrary(lib) {
    if (lib.length !== FACTORY_LIBRARY.length) return false;
    const stored = new DataView(lib.buffer, lib.byteOffset, lib.byteLength).getUint32(lib.length - 4, true);
    return stored === FACTORY_LIBRARY.crc && crc32mpeg2(lib.subarray(0, lib.length - 4)) === FACTORY_LIBRARY.crc;
  }

  /** Raw library bytes (what gets flashed) from a .dfu pack or a raw .bin library. Throws if it is neither. */
  function libraryBytes(bytes) {
    const pack = openPack(bytes);
    return pack.source === 'dfu' ? pack.dfu.images[0].elements.find(e => e.address === REGION_ADDRESS).data : bytes.subarray(0, pack.length);
  }

  /** Display label for a slot, matching the device: analog pads show "An" then 2..5. */
  function slotLabel(padIndex, slotIndex) {
    return PADS[padIndex].analog ? String(slotIndex + 2) : String(slotIndex + 1);
  }

  return {
    PADS, STANDARD_COUNTS, SAMPLE_RATE, MAX_FRAMES, REGION_ADDRESS, REGION_SIZE, LARGEST_OFFICIAL,
    USB_VID, USB_PID_RUNTIME, USB_PID_DFU,
    crc32, crc32mpeg2, crc32dfu, packedSize, unpack12, pack12, librarySize,
    parseLibrary, buildLibrary, parseDfu, buildDfu, openPack, slotLabel,
    FACTORY_LIBRARY, isFactoryLibrary, libraryBytes,
  };
});
