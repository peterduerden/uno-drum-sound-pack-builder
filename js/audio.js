/*
 * Audio import / processing for UNO Drum samples (browser).
 * Decoding + resampling is done by the browser (OfflineAudioContext at 32 kHz), so any
 * format the browser understands works: WAV, AIFF, FLAC, MP3, OGG, M4A...
 */
(function (root) {
  'use strict';
  const RATE = 32000;
  const MAX_FRAMES = 0xFFFF;
  const dbToGain = db => Math.pow(10, db / 20);

  /** Decode an audio file (File/Blob/ArrayBuffer) to mono Float32Array at 32 kHz. */
  async function decodeToMono32k(input) {
    const ab = input instanceof ArrayBuffer ? input : await input.arrayBuffer();
    const Ctx = root.OfflineAudioContext || root.webkitOfflineAudioContext;
    const ctx = new Ctx(1, 1, RATE);
    const buf = await new Promise((resolve, reject) => {
      const p = ctx.decodeAudioData(ab.slice(0), resolve, reject);
      if (p && p.then) p.then(resolve, reject);
    });
    const n = buf.length, ch = buf.numberOfChannels;
    const mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / ch; }
    return { data: mono, channels: ch, duration: buf.duration };
  }

  const peakOf = x => { let p = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > p) p = a; } return p; };

  /**
   * Apply processing to a 32 kHz mono float signal.
   * settings: { reverse, gainDb, normalize (bool), normalizeDb, trimStart, trimEnd, trimDb, maxSeconds, fadeOutMs }
   * Returns { data: Float32Array, truncated: bool, clipped: bool }
   */
  function processSignal(src, s) {
    let x = Float32Array.from(src);
    if (s.reverse) x.reverse();
    let g = dbToGain(s.gainDb || 0);
    if (s.normalize) { const p = peakOf(x); if (p > 0) g = dbToGain(s.normalizeDb) / p * dbToGain(s.gainDb || 0); }
    if (g !== 1) for (let i = 0; i < x.length; i++) x[i] *= g;

    const thr = dbToGain(s.trimDb !== undefined ? s.trimDb : -60);
    let start = 0, end = x.length;
    if (s.trimStart) { while (start < end && Math.abs(x[start]) < thr) start++; start = Math.max(0, start - 16); }
    if (s.trimEnd) { while (end > start && Math.abs(x[end - 1]) < thr) end--; end = Math.min(x.length, end + 64); }
    const trimmedEnd = end < x.length;
    const limit = Math.min(MAX_FRAMES, Math.max(1, Math.round((s.maxSeconds || MAX_FRAMES / RATE) * RATE)));
    let truncated = false;
    if (end - start > limit) { end = start + limit; truncated = true; }
    x = x.slice(start, end);
    if (!x.length) x = new Float32Array(1);

    // Fade-out: always when we cut the sample short; the user setting otherwise. Short fade on trimmed tails.
    let fadeMs = s.fadeOutMs || 0;
    if (truncated && fadeMs < 10) fadeMs = 10;
    if (!fadeMs && trimmedEnd) fadeMs = 2;
    const fadeN = Math.min(x.length, Math.round(fadeMs * RATE / 1000));
    for (let i = 0; i < fadeN; i++) { const k = x.length - fadeN + i; const t = 1 - (i + 1) / fadeN; x[k] *= t * t; }
    return { data: x, truncated, clipped: peakOf(x) > 1.0001 };
  }

  /** Small deterministic PRNG so the same settings always render the same bytes. */
  function mulberry32(seed) {
    return function () { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /** Quantise float (-1..1) to signed 12-bit (-2048..2047), with optional TPDF dither. */
  function quantize12(x, dither, seed = 12345) {
    const out = new Int16Array(x.length);
    const rnd = mulberry32(seed);
    for (let i = 0; i < x.length; i++) {
      let v = x[i] * 2048;
      if (dither) v += rnd() - rnd();
      v = Math.round(v);
      out[i] = v > 2047 ? 2047 : v < -2048 ? -2048 : v;
    }
    return out;
  }

  const int12ToFloat = f => { const o = new Float32Array(f.length); for (let i = 0; i < f.length; i++) o[i] = f[i] / 2048; return o; };

  /** 16-bit mono WAV of 12-bit frames (exact: value << 4). */
  function encodeWav(frames12, rate = RATE) {
    const n = frames12.length, out = new Uint8Array(44 + n * 2), dv = new DataView(out.buffer);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    w(36, 'data'); dv.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, frames12[i] * 16, true);
    return out;
  }

  // ------------------------------------------------------------ playback
  let ctx = null, current = null;
  function audioContext() {
    if (!ctx) ctx = new (root.AudioContext || root.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  /** Play 12-bit frames at 32 kHz. Returns a stop() function; onEnd fires when playback finishes. */
  function play(frames12, onEnd) {
    stop();
    const c = audioContext();
    const buf = c.createBuffer(1, Math.max(1, frames12.length), RATE);
    buf.getChannelData(0).set(int12ToFloat(frames12));
    const src = c.createBufferSource();
    src.buffer = buf; src.connect(c.destination);
    src.onended = () => { if (current === src) current = null; if (onEnd) onEnd(); };
    src.start();
    current = src;
    return stop;
  }
  function stop() { if (current) { try { current.stop(); } catch (e) { /* already stopped */ } current = null; } }

  // ------------------------------------------------------------ drawing
  function drawWaveform(canvas, frames, opts = {}) {
    const dpr = root.devicePixelRatio || 1;
    const w = canvas.clientWidth || 200, h = canvas.clientHeight || 32;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(canvas);
    g.fillStyle = opts.color || css.getPropertyValue('--wave').trim() || '#3b82f6';
    const n = frames.length, scale = opts.scale || 2048, mid = h / 2;
    if (n <= 1) { g.fillRect(0, mid, w, 1); return; }
    // width proportional to duration relative to opts.fullFrames (so short samples look short)
    const full = opts.fullFrames || n;
    const drawW = Math.max(2, Math.min(w, w * n / full));
    for (let px = 0; px < drawW; px++) {
      const a = Math.floor(px * n / drawW), b = Math.max(a + 1, Math.floor((px + 1) * n / drawW));
      let lo = 0, hi = 0;
      for (let i = a; i < b; i++) { const v = frames[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
      const y1 = mid - (hi / scale) * mid, y2 = mid - (lo / scale) * mid;
      g.fillRect(px, y1, 1, Math.max(1, y2 - y1));
    }
  }

  root.UnoAudio = { RATE, MAX_FRAMES, decodeToMono32k, processSignal, quantize12, int12ToFloat, encodeWav, play, stop, drawWaveform, peakOf, dbToGain };
})(typeof self !== 'undefined' ? self : this);
