#!/usr/bin/env node
/*
 * unopack - command-line companion to the web app (replaces decode_sound_packs.py).
 *
 *   node tools/unopack.js info    <pack.dfu|library.bin>
 *   node tools/unopack.js extract <pack.dfu|library.bin> <outDir>
 *   node tools/unopack.js build   <dir-with-pack.json | dir-of-wavs> <out.dfu> [options]
 *   node tools/unopack.js todfu   <library.bin> <out.dfu> [--pid 0x0049]
 *
 * build options:
 *   --pid 0x0049|0x0048   USB PID written in the .dfu suffix (default 0x0049 = works with dfu-util)
 *   --normalize <dB>      normalise each imported sample to this peak (default -3, "off" to disable)
 *   --no-trim             keep leading/trailing silence
 *   --no-dither           plain rounding to 12 bit
 *   --limit <bytes>       size limit (default 782948, max 786432)
 *   --exact-counts        don't pad missing slots with silence (pads may end up with 0 samples!)
 *
 * A build directory contains either pack.json (as written by `extract` or the web app's WAV export)
 * or files named like the web export (07-kick1-2.wav) or mungewell's tool (sample-07-1.wav).
 */
const fs = require('fs');
const path = require('path');
const F = require('../js/format.js');
const { UnoAudio: A } = require('../js/audio.js');

function die(msg) { console.error('error: ' + msg); process.exit(1); }
const args = process.argv.slice(2);
const flag = (name, def) => { const i = args.indexOf(name); if (i < 0) return def; const v = args[i + 1]; args.splice(i, 2); return v; };
const bool = name => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };

// ------------------------------------------------------------ WAV reading + resampling
function readWav(file) {
  const b = fs.readFileSync(file);
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw new Error(file + ': not a RIFF/WAVE file');
  let fmt = null, data = null;
  for (let o = 12; o + 8 <= b.length;) {
    const id = b.toString('latin1', o, o + 4), len = b.readUInt32LE(o + 4);
    if (id === 'fmt ') fmt = { tag: b.readUInt16LE(o + 8), ch: b.readUInt16LE(o + 10), rate: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22), sub: len >= 40 ? b.readUInt16LE(o + 32) : 0 };
    if (id === 'data') data = b.subarray(o + 8, Math.min(b.length, o + 8 + len));
    o += 8 + len + (len & 1);
  }
  if (!fmt || !data) throw new Error(file + ': missing fmt or data chunk');
  const tag = fmt.tag === 0xFFFE ? fmt.sub : fmt.tag, bps = fmt.bits / 8, frames = Math.floor(data.length / (bps * fmt.ch));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let c = 0; c < fmt.ch; c++) {
      const o = (i * fmt.ch + c) * bps;
      let v;
      if (tag === 3) v = bps === 4 ? data.readFloatLE(o) : data.readDoubleLE(o);
      else if (bps === 1) v = (data[o] - 128) / 128;
      else if (bps === 2) v = data.readInt16LE(o) / 32768;
      else if (bps === 3) v = data.readIntLE(o, 3) / 8388608;
      else if (bps === 4) v = data.readInt32LE(o) / 2147483648;
      else throw new Error(file + ': unsupported sample size ' + fmt.bits);
      sum += v;
    }
    mono[i] = sum / fmt.ch;
  }
  return { data: mono, rate: fmt.rate, channels: fmt.ch, bits: fmt.bits };
}

/** Windowed-sinc (Blackman) resampler. */
function resample(x, from, to) {
  if (from === to) return x;
  const ratio = to / from, n = Math.floor(x.length * ratio), out = new Float32Array(n);
  const fc = Math.min(1, ratio) * 0.95, half = 32;
  for (let i = 0; i < n; i++) {
    const t = i / ratio, c = Math.floor(t);
    let acc = 0, norm = 0;
    for (let k = c - half + 1; k <= c + half; k++) {
      const d = t - k, w = 0.42 + 0.5 * Math.cos(Math.PI * d / half) + 0.08 * Math.cos(2 * Math.PI * d / half);
      if (Math.abs(d) >= half) continue;
      const s = d === 0 ? fc : Math.sin(Math.PI * fc * d) / (Math.PI * d);
      const tap = s * w; norm += tap;
      if (k >= 0 && k < x.length) acc += x[k] * tap;
    }
    out[i] = norm ? acc / norm : 0; // normalise taps -> unity DC gain
  }
  return out;
}

// ------------------------------------------------------------ commands
function open(file) {
  const pack = F.openPack(new Uint8Array(fs.readFileSync(file)));
  for (const w of pack.warnings) console.warn('warning: ' + w);
  return pack;
}

function cmdInfo(file) {
  const p = open(file);
  const frames = p.pads.flat().map(s => s.frames.length);
  console.log(path.basename(file) + ': ' + p.source.toUpperCase() + ', library ' + p.length + ' bytes (' + (100 * p.length / F.REGION_SIZE).toFixed(1) + '% of flash region)' +
    ', ' + frames.length + ' samples, ' + (frames.reduce((a, b) => a + b, 0) / F.SAMPLE_RATE).toFixed(3) + ' s, library CRC ' + (p.crc.ok ? 'OK' : 'BAD'));
  if (p.dfu) console.log('  DFU: alt ' + p.dfu.images[0].alt + ' "' + p.dfu.images[0].name + '", suffix ' + p.dfu.suffix.vid.toString(16) + ':' + p.dfu.suffix.pid.toString(16).padStart(4, '0') + ', file CRC ' + (p.dfu.crcOk ? 'OK' : 'BAD') + (p.dfu.images[0].meta ? ', name "' + p.dfu.images[0].meta + '"' : ''));
  p.pads.forEach((pad, pi) => {
    const peak = s => Math.max(...Array.from(s.frames, Math.abs));
    console.log('  ' + String(pi + 1).padStart(2) + ' ' + F.PADS[pi].name.padEnd(11) + (F.PADS[pi].analog ? ' An ' : '    ') +
      pad.map((s, si) => F.slotLabel(pi, si) + ':' + (s.frames.length / F.SAMPLE_RATE).toFixed(3) + 's@' + (20 * Math.log10(Math.max(1, peak(s)) / 2048)).toFixed(1) + 'dB').join('  '));
  });
}

function cmdExtract(file, outDir) {
  const p = open(file);
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) die(outDir + ' exists and is not empty');
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = { name: path.basename(file).replace(/\.\w+$/, ''), sampleRate: F.SAMPLE_RATE, pads: [] };
  p.pads.forEach((pad, pi) => {
    const entry = { pad: pi + 1, id: F.PADS[pi].id, name: F.PADS[pi].name, analog: F.PADS[pi].analog, samples: [] };
    pad.forEach((s, si) => {
      const fname = String(pi + 1).padStart(2, '0') + '-' + F.PADS[pi].id + '-' + F.slotLabel(pi, si) + '.wav';
      fs.writeFileSync(path.join(outDir, fname), A.encodeWav(s.frames));
      entry.samples.push({ file: fname, label: F.slotLabel(pi, si), frames: s.frames.length });
    });
    manifest.pads.push(entry);
  });
  fs.writeFileSync(path.join(outDir, 'pack.json'), JSON.stringify(manifest, null, 2));
  console.log('Extracted ' + p.pads.flat().length + ' samples (exact 12-bit values, stored as 16-bit WAV) to ' + outDir);
}

function loadSample(file, opts) {
  const w = readWav(file);
  // Exact pass-through for files that are already UNO-ready (32 kHz mono 16-bit with 12-bit values, e.g. from `extract`)
  if (w.rate === F.SAMPLE_RATE && w.channels === 1 && w.bits === 16) {
    const ints = Int16Array.from(w.data, v => Math.round(v * 32768));
    if (ints.every(v => (v & 15) === 0)) return { frames: Int16Array.from(ints, v => v >> 4), exact: true };
  }
  const x = resample(w.data, w.rate, F.SAMPLE_RATE);
  const r = A.processSignal(x, { normalize: opts.normalizeDb !== null, normalizeDb: opts.normalizeDb ?? -3, trimStart: opts.trim, trimEnd: opts.trim, trimDb: -60, maxSeconds: 2.048 });
  if (r.truncated) console.warn('note: ' + path.basename(file) + ' cut to 2.048 s');
  return { frames: A.quantize12(r.data, opts.dither, 1 + file.length), exact: false };
}

function cmdBuild(dir, out, opts) {
  let layout; // [[file|null]]
  const mf = path.join(dir, 'pack.json');
  if (fs.existsSync(mf)) {
    const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
    layout = Array.from({ length: 12 }, (_, i) => ((m.pads.find(p => p.pad === i + 1) || { samples: [] }).samples).map(s => path.join(dir, s.file)));
  } else {
    const files = fs.readdirSync(dir);
    layout = Array.from({ length: 12 }, (_, i) => {
      const ours = files.filter(f => new RegExp('^' + String(i + 1).padStart(2, '0') + '-[a-z0-9]+-(\\d)\\.wav$', 'i').test(f)).sort();
      const mw = files.filter(f => new RegExp('^sample-' + String(i + 1).padStart(2, '0') + '-(\\d+)\\.wav$', 'i').test(f)).sort((a, b) => +a.match(/-(\d+)\.wav$/i)[1] - +b.match(/-(\d+)\.wav$/i)[1]);
      return (ours.length ? ours : mw).map(f => path.join(dir, f));
    });
  }
  if (layout.every(p => !p.length)) die('no samples found in ' + dir);
  let exact = 0, filled = 0;
  const pads = layout.map(files => files.map(f => { const s = loadSample(f, opts); if (s.exact) exact++; return { frames: s.frames }; }));
  if (!opts.exactCounts) pads.forEach((p, i) => { while (p.length < F.STANDARD_COUNTS[i]) { p.push({ frames: new Int16Array(1) }); filled++; } });
  if (filled) console.log('Filled ' + filled + ' missing slot(s) with silence so every pad has the standard number of sounds (use --exact-counts to disable).');
  const lib = F.buildLibrary(pads, { maxBytes: opts.limit });
  const dfu = F.buildDfu(lib, { pid: opts.pid, meta: path.basename(out).replace(/\.dfu$/i, '') });
  fs.writeFileSync(out, dfu);
  console.log('Built ' + out + ': ' + pads.flat().length + ' samples (' + pads.map(p => p.length).join(',') + '), library ' + lib.length + ' bytes (' +
    (100 * lib.length / opts.limit).toFixed(1) + '% of limit), ' + exact + ' sample(s) passed through bit-exact');
  pads.forEach((p, i) => { if (p.length !== F.STANDARD_COUNTS[i]) console.warn('warning: ' + F.PADS[i].name + ' has ' + p.length + ' samples (official packs use ' + F.STANDARD_COUNTS[i] + ')'); });
}

const [cmd, a1, a2] = args;
const opts = {
  pid: parseInt(flag('--pid', '0x0049'), 16),
  normalizeDb: (v => (v === 'off' ? null : +v))(flag('--normalize', '-3')),
  limit: +flag('--limit', String(F.LARGEST_OFFICIAL)),
  trim: !bool('--no-trim'),
  dither: !bool('--no-dither'),
  exactCounts: bool('--exact-counts'),
};
try {
  if (cmd === 'info' && a1) cmdInfo(a1);
  else if (cmd === 'extract' && a1 && a2) cmdExtract(a1, a2);
  else if (cmd === 'build' && a1 && a2) cmdBuild(a1, a2, opts);
  else if (cmd === 'todfu' && a1 && a2) { const lib = new Uint8Array(fs.readFileSync(a1)); F.parseLibrary(lib); fs.writeFileSync(a2, F.buildDfu(lib, { pid: opts.pid })); console.log('Wrapped ' + a1 + ' → ' + a2); }
  else { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 22).map(l => l.replace(/^ \* ?/, '')).join('\n')); process.exit(cmd ? 1 : 0); }
} catch (e) { die(e.message); }
