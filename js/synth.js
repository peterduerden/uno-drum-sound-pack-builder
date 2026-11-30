/*
 * Sound generator: synthesised drum sounds for the UNO Drum's PCM slots (the user's idea, 2026-11-27). Each engine is a long-published
 * synthesis method (pitch-swept oscillators, struck resonators, banks of square waves, filtered noise), named after what it does: no
 * brand or product names.
 *
 * Every sound is rendered at 4 × 32 kHz (128 kHz), so oscillators and filters behave well up to the top of the band, then low-pass
 * filtered and decimated to the unit's 32 kHz (nothing above 16 kHz can exist there). The square waves are band-limited (polyBLEP) to
 * keep aliasing down. A sound is { engine, params, seed }: the same three give the same samples, bit for bit (a seeded PRNG), so a
 * sound can be rebuilt from its settings.
 *
 * Works in the browser (window.UnoSynth) and in Node (require('./synth.js')). Pure: no Web Audio, no page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UnoSynth = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const RATE = 32000, OS = 4, FS = RATE * OS;
  const MAX_FRAMES = 0xFFFF, MAX_SECONDS = MAX_FRAMES / RATE; // the unit's longest sound: 2.048 s
  const TAU = 2 * Math.PI, LN1000 = Math.log(1000); // -60 dB

  // ------------------------------------------------------------ building blocks (all at FS)
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const newSeed = () => Math.floor(Math.random() * 4294967296);
  /** per-sample multiplier of an exponential decay that falls 60 dB in t60 seconds */
  const decayK = t60 => Math.exp(-LN1000 / Math.max(1e-4, t60 * FS));
  /** RBJ biquad: 'lp' | 'hp' | 'bp' (0 dB at the centre). Returns x => y. */
  function biquad(type, f, q) {
    const w = TAU * Math.min(Math.max(f, 5), FS * 0.45) / FS, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q);
    let b0, b1, b2;
    if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
    else { b0 = al; b1 = 0; b2 = -al; }
    const a0 = 1 + al, a1 = -2 * c / a0, a2 = (1 - al) / a0;
    b0 /= a0; b1 /= a0; b2 /= a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  }
  // polyBLEP: the correction that takes the step out of a naive square wave's edges
  const blep = (t, dt) => { if (t < dt) { t /= dt; return t + t - t * t - 1; } if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; } return 0; };
  /** a band-limited square wave at f Hz, starting at phase ph (0-1). Returns () => sample. */
  function square(f, ph = 0) {
    const dt = f / FS;
    return () => { let v = ph < 0.5 ? 1 : -1; v += blep(ph, dt); v -= blep((ph + 0.5) % 1, dt); ph += dt; if (ph >= 1) ph -= 1; return v; };
  }
  /** a two-pole resonator (a struck, ringing filter): rings at f Hz, falling 60 dB in t60 s. Returns (x, f?) => y. */
  function resonator(f, t60) {
    const r = decayK(t60);
    let y1 = 0, y2 = 0;
    return (x, fNow = f) => { const w = TAU * fNow / FS, y = 2 * r * Math.cos(w) * y1 - r * r * y2 + x * Math.sin(w); y2 = y1; y1 = y; return y; };
  }
  /**
   * Drive (0-1): soft saturation of the whole sound, applied in place AFTER the sound is brought to full scale, so it does the same at
   * any level (a struck resonator at bass pitches comes out hundreds of times louder than full scale: driven before that, any drive
   * at all was a square wave, the user's test, 2026-11-28). tanh(g·x) / tanh(g) with g = 5.6 × drive (up to +15 dB into the curve):
   * as g goes to 0 the curve becomes a straight line, so a little drive changes the sound a little; the tail, quiet again, stays clean
   * and dies away.
   */
  function drive(x, amount) {
    let peak = 0; for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (!peak) return x;
    const g = 5.6 * amount, k = 1 / peak;
    if (g < 1e-3) { for (let i = 0; i < x.length; i++) x[i] *= k; return x; }
    const out = 1 / Math.tanh(g);
    for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] * k * g) * out;
    return x;
  }
  const frames = seconds => Math.max(1, Math.ceil(Math.min(MAX_SECONDS, seconds) * FS));

  // The low-pass before decimation: windowed sinc (Blackman), cut-off 15 kHz at 128 kHz, 385 taps: flat to about 14 kHz, at least
  // 70 dB down from 16 kHz, where 32 kHz audio ends (the test checks both).
  const TAPS = 385, CUTOFF = 15000;
  const FIR = (() => {
    const h = new Float64Array(TAPS), m = (TAPS - 1) / 2, fc = CUTOFF / FS;
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const k = i - m, sinc = k === 0 ? 2 * fc : Math.sin(TAU * fc * k) / (Math.PI * k);
      const w = 0.42 - 0.5 * Math.cos(TAU * i / (TAPS - 1)) + 0.08 * Math.cos(2 * TAU * i / (TAPS - 1));
      h[i] = sinc * w; sum += h[i];
    }
    for (let i = 0; i < TAPS; i++) h[i] /= sum;
    return h;
  })();
  /** 128 kHz -> 32 kHz: the low-pass above, then every fourth sample. Returns a Float32Array. */
  function decimate(x) {
    const n = Math.ceil(x.length / OS), out = new Float32Array(n), m = (TAPS - 1) / 2;
    for (let j = 0; j < n; j++) {
      const c = j * OS; let acc = 0;
      const k0 = Math.max(0, m - c), k1 = Math.min(TAPS, x.length - c + m);
      for (let k = k0; k < k1; k++) acc += FIR[k] * x[c - m + k];
      out[j] = acc;
    }
    return out;
  }

  // ------------------------------------------------------------ the engines
  // A parameter: { id, name, min, max, def, unit, log (slider moves in ratios: pitches and times), step (shown as), roll: [lo, hi] (the
  // range 🎲 picks from; the whole range when missing), about }.
  const P = (id, name, min, max, def, unit, more = {}) => Object.assign({ id, name, min, max, def, unit }, more);
  const ENGINES = [
    { id: 'kick', name: 'Pitch-drop kick', about: 'A sine (or a rounder triangle) that drops fast from a high pitch to a low one, with a click on the front and some drive.',
      params: [P('pitch', 'Pitch', 30, 120, 50, 'Hz', { log: true, roll: [38, 75] }), P('sweep', 'Drop', 0, 4, 1.8, 'octaves', { step: 0.05, roll: [0.8, 3] }),
        P('sweepTime', 'Drop time', 5, 200, 35, 'ms', { log: true, roll: [10, 90] }), P('decay', 'Decay', 80, 2000, 550, 'ms', { log: true, roll: [250, 1200] }),
        P('tone', 'Triangle', 0, 1, 0, '', { step: 0.01, roll: [0, 0.6] }), P('click', 'Click', 0, 1, 0.35, '', { step: 0.01 }), P('drive', 'Drive', 0, 1, 0.15, '', { step: 0.01, roll: [0, 0.6] })],
      render: kick },
    { id: 'boom', name: 'Ringing kick', about: 'A resonant filter struck once: it rings at its pitch and dies away, bending down a little at the start. A long, round boom.',
      params: [P('pitch', 'Pitch', 30, 120, 52, 'Hz', { log: true, roll: [40, 70] }), P('decay', 'Decay', 100, 2000, 900, 'ms', { log: true, roll: [300, 1600] }),
        P('bend', 'Bend', 0, 1, 0.35, '', { step: 0.01 }), P('punch', 'Punch', 0, 1, 0.4, '', { step: 0.01 }), P('drive', 'Drive', 0, 1, 0.1, '', { step: 0.01, roll: [0, 0.5] })],
      render: boom },
    { id: 'snare', name: 'Tone and noise snare', about: 'Two detuned sines for the drum, band-passed noise for the wires, each with its own decay.',
      params: [P('pitch', 'Body pitch', 100, 400, 185, 'Hz', { log: true, roll: [140, 260] }), P('bodyDecay', 'Body decay', 30, 600, 140, 'ms', { log: true, roll: [60, 300] }),
        P('snappy', 'Snappy', 0, 1, 0.6, '', { step: 0.01, roll: [0.3, 0.9] }), P('noiseDecay', 'Wire decay', 40, 900, 230, 'ms', { log: true, roll: [100, 500] }),
        P('noiseTone', 'Wire tone', 1500, 12000, 5000, 'Hz', { log: true, roll: [2500, 9000] }), P('bend', 'Bend', 0, 1, 0.2, '', { step: 0.01, roll: [0, 0.5] }),
        P('drive', 'Drive', 0, 1, 0.1, '', { step: 0.01, roll: [0, 0.5] })],
      render: snare },
    { id: 'tom', name: 'Membrane tom', about: 'The partials of a round drumhead, at their real ratios, with a pitch bend and a stick noise. Overtones at 0 gives a smooth electronic tom.',
      params: [P('pitch', 'Pitch', 50, 400, 140, 'Hz', { log: true }), P('decay', 'Decay', 80, 1500, 450, 'ms', { log: true, roll: [200, 1000] }),
        P('bend', 'Bend', 0, 1, 0.3, '', { step: 0.01 }), P('overtones', 'Overtones', 0, 1, 0.4, '', { step: 0.01 }), P('stick', 'Stick', 0, 1, 0.25, '', { step: 0.01, roll: [0, 0.6] })],
      render: tom },
    { id: 'hat', name: 'Metal hat', about: 'Six square waves at unrelated pitches (a metallic clang) or noise, band-passed and high-passed, with a short (closed) or long (open) decay.',
      params: [P('decay', 'Decay', 15, 1500, 70, 'ms', { log: true }), P('tone', 'Tone', 3000, 13000, 8500, 'Hz', { log: true, roll: [5500, 11000] }),
        P('bright', 'Brightness', 2000, 11000, 6500, 'Hz', { log: true, roll: [4000, 9000] }), P('metal', 'Metal / noise', 0, 1, 0.75, '', { step: 0.01 }),
        P('spread', 'Metal pitch', 0.5, 2, 1, '×', { step: 0.01, log: true, roll: [0.7, 1.5] }), P('res', 'Resonance', 0.5, 5, 1.2, '', { step: 0.05, log: true, roll: [0.7, 2.5] })],
      render: hat },
    { id: 'cymbal', name: 'Metal cymbal', about: 'The metallic bank and noise in two bands (a lower body that dies first, a bright wash that lasts), with a bell for rides.',
      params: [P('decay', 'Decay', 200, 2048, 1600, 'ms', { log: true, roll: [700, 2048] }), P('tone', 'Tone', 3000, 12000, 7000, 'Hz', { log: true, roll: [4500, 10000] }),
        P('metal', 'Metal / noise', 0, 1, 0.6, '', { step: 0.01 }), P('body', 'Body', 0, 1, 0.4, '', { step: 0.01 }), P('bell', 'Bell', 0, 1, 0.1, '', { step: 0.01 }),
        P('bellPitch', 'Bell pitch', 300, 1600, 700, 'Hz', { log: true }), P('spread', 'Metal pitch', 0.5, 2, 1, '×', { step: 0.01, log: true, roll: [0.7, 1.5] })],
      render: cymbal },
    { id: 'cowbell', name: 'Two-square bell', about: 'Two square waves about a fifth apart, band-passed, with a fast knock and a longer ring.',
      params: [P('pitch', 'Pitch', 250, 1200, 560, 'Hz', { log: true, roll: [400, 900] }), P('interval', 'Interval', 1.1, 2, 1.48, '×', { step: 0.01, roll: [1.3, 1.7] }),
        P('decay', 'Decay', 40, 900, 280, 'ms', { log: true, roll: [120, 600] }), P('tone', 'Tone', 800, 5000, 2600, 'Hz', { log: true, roll: [1400, 4000] }),
        P('knock', 'Knock', 0, 1, 0.6, '', { step: 0.01 })],
      render: cowbell },
    { id: 'rim', name: 'Pinged resonator', about: 'A high, short ringing filter with a click: rimshot, claves, woodblock.',
      params: [P('pitch', 'Pitch', 400, 5000, 1800, 'Hz', { log: true, roll: [900, 3500] }), P('decay', 'Decay', 5, 250, 35, 'ms', { log: true, roll: [10, 120] }),
        P('body', 'Body', 0, 1, 0.4, '', { step: 0.01 }), P('click', 'Click', 0, 1, 0.5, '', { step: 0.01 })],
      render: rim },
    { id: 'clap', name: 'Multi-burst clap', about: 'Band-passed noise struck a few times a few milliseconds apart, as several hands do, then a softer tail.',
      params: [P('bursts', 'Claps', 1, 6, 4, '', { step: 1, roll: [3, 5] }), P('spread', 'Spread', 3, 30, 9, 'ms', { log: true, roll: [6, 16] }),
        P('tone', 'Tone', 500, 4000, 1200, 'Hz', { log: true, roll: [800, 2400] }), P('res', 'Resonance', 0.4, 4, 1.1, '', { step: 0.05, log: true, roll: [0.6, 2] }),
        P('tail', 'Tail', 0, 1, 0.5, '', { step: 0.01 }), P('tailDecay', 'Tail decay', 40, 900, 260, 'ms', { log: true, roll: [120, 500] })],
      render: clap },
  ];
  for (const e of ENGINES) e.group = 'Drums';

  // The character engines (the user's request, 2026-11-28): FM, chip, modelled objects and modular / FX sounds, for inventive beats
  // and percussive melodies rather than realistic drums. "note": the slider also shows the nearest note.
  const LABELS = (...l) => ({ step: 1, labels: l });
  ENGINES.push(
    { id: 'fm', group: 'FM', name: 'FM percussion', about: 'Two-operator FM: a modulator bends the carrier\'s wave, and its depth falls fast, so the hit starts bright and clangy and settles to a purer tone. High ratios give bells and metal; feedback, grit and then chaos.',
      params: [P('pitch', 'Pitch', 30, 3000, 220, 'Hz', { log: true, note: true, roll: [60, 1200] }), P('ratio', 'Ratio', 0.25, 12, 1.41, '×', { step: 0.01, log: true, roll: [0.5, 7] }),
        P('index', 'Depth', 0, 15, 6, '', { step: 0.1, roll: [1, 12] }), P('indexDecay', 'Depth decay', 3, 1500, 80, 'ms', { log: true, roll: [10, 400] }),
        P('drop', 'Drop', 0, 4, 0.5, 'octaves', { step: 0.05, roll: [0, 2] }), P('dropTime', 'Drop time', 3, 300, 25, 'ms', { log: true }),
        P('decay', 'Decay', 30, 2048, 500, 'ms', { log: true, roll: [80, 1200] }), P('feedback', 'Feedback', 0, 1.5, 0, '', { step: 0.01, roll: [0, 0.9] })],
      render: fm },
    { id: 'chip', group: 'Chip', name: 'Chip voice', about: 'The voices of 8-bit game consoles: narrow and square pulses, a stepped triangle, and shift-register noise whose short mode loops into a metallic buzz. The volume moves in 16 steps, as on the old chips; sweeps and arpeggios make blips, jumps and jingles.',
      params: [P('wave', 'Wave', 0, 5, 1, '', LABELS('Pulse 12.5 %', 'Pulse 25 %', 'Square', 'Stepped triangle', 'Noise', 'Metal noise')),
        P('pitch', 'Pitch', 30, 4000, 440, 'Hz', { log: true, note: true, roll: [80, 2000] }), P('sweep', 'Sweep', -4, 4, -1.5, 'octaves', { step: 0.05, roll: [-3, 1.5] }),
        P('sweepTime', 'Sweep time', 5, 1000, 120, 'ms', { log: true, roll: [10, 400] }), P('decay', 'Decay', 20, 2048, 300, 'ms', { log: true, roll: [60, 800] }),
        P('arp', 'Arpeggio', 0, 4, 0, '', Object.assign(LABELS('None', 'Octave', 'Major', 'Minor', 'Fifths'), { def: 0 })), P('arpSpeed', 'Arpeggio step', 15, 150, 45, 'ms', { log: true })],
      render: chip },
    { id: 'modal', group: 'Modelled', name: 'Struck object', about: 'Modal synthesis: the ringing modes of a real object, each one a resonator, struck by a mallet. Choose a metal bar, marimba, glass, bell, plate or wood block; hardness, strike position and damping shape the hit.',
      params: [P('object', 'Object', 0, 5, 1, '', LABELS('Metal bar', 'Marimba', 'Glass', 'Bell', 'Plate', 'Wood block')),
        P('pitch', 'Pitch', 50, 3000, 440, 'Hz', { log: true, note: true, roll: [110, 1500] }), P('decay', 'Decay', 30, 2048, 900, 'ms', { log: true, roll: [150, 1600] }),
        P('damping', 'Damping', 0, 1, 0.5, '', { step: 0.01 }), P('hardness', 'Hardness', 0, 1, 0.5, '', { step: 0.01 }), P('position', 'Strike position', 0.05, 0.5, 0.21, '', { step: 0.01 })],
      render: modal },
    { id: 'pluck', group: 'Modelled', name: 'Plucked string / drum', about: 'A short delay line fed back through a soft filter (the Karplus-Strong method). With Drum at 0 it is a plucked string; turned up, random sign flips in the loop make it a snare-like drum, then a burst of noise.',
      params: [P('pitch', 'Pitch', 40, 2000, 160, 'Hz', { log: true, note: true, roll: [60, 900] }), P('drum', 'Drum', 0, 1, 0.5, '', { step: 0.01 }),
        P('decay', 'Decay', 50, 2048, 600, 'ms', { log: true, roll: [150, 1500] }), P('tone', 'Brightness', 0, 1, 0.5, '', { step: 0.01 }), P('pick', 'Pick', 0, 1, 0.6, '', { step: 0.01 })],
      render: pluck },
    { id: 'lpg', group: 'Modular / FX', name: 'Low-pass gate', about: 'An oscillator through a filter and an amplifier that open and close together, as a vactrol does: a soft, woody, natural pluck (the "bongo" of West Coast synths). Fold adds harmonics with a wavefolder.',
      params: [P('pitch', 'Pitch', 30, 2000, 180, 'Hz', { log: true, note: true, roll: [60, 900] }), P('fold', 'Fold', 0, 1, 0.3, '', { step: 0.01 }),
        P('decay', 'Decay', 30, 1500, 260, 'ms', { log: true, roll: [80, 700] }), P('res', 'Resonance', 0, 0.95, 0.5, '', { step: 0.01 }),
        P('bright', 'Brightness', 0, 1, 0.6, '', { step: 0.01 }), P('bend', 'Bend', 0, 1, 0.1, '', { step: 0.01, roll: [0, 0.5] })],
      render: lpg },
    { id: 'zap', group: 'Modular / FX', name: 'Laser zap', about: 'A tone sweeping from one pitch to another in a flash: lasers and pew-pews downwards, risers upwards. The sweep can move in octaves (curved) or in hertz (straight), sine to square.',
      params: [P('start', 'Start pitch', 40, 12000, 4000, 'Hz', { log: true }), P('end', 'End pitch', 20, 12000, 80, 'Hz', { log: true }),
        P('time', 'Sweep time', 3, 1000, 80, 'ms', { log: true, roll: [10, 400] }), P('curve', 'Octaves / hertz', 0, 1, 0, '', { step: 0.01 }),
        P('wave', 'Wave', 0, 2, 0, '', LABELS('Sine', 'Triangle', 'Square')), P('decay', 'Decay', 20, 2048, 260, 'ms', { log: true, roll: [60, 800] })],
      render: zap },
    { id: 'ring', group: 'Modular / FX', name: 'Ring modulator', about: 'Two tones multiplied together: only their sum and difference are heard, so even plain pitches turn into clangs, robots and broken bells. The modulator can fade first, leaving the plain tone.',
      params: [P('pitch', 'Pitch', 30, 3000, 300, 'Hz', { log: true, note: true, roll: [60, 1200] }), P('ratio', 'Ratio', 0.1, 10, 2.37, '×', { step: 0.01, log: true, roll: [0.3, 7] }),
        P('modDecay', 'Modulator decay', 5, 2048, 220, 'ms', { log: true, roll: [20, 900] }), P('decay', 'Decay', 20, 2048, 450, 'ms', { log: true, roll: [80, 1200] }),
        P('drop', 'Drop', 0, 3, 0.3, 'octaves', { step: 0.05, roll: [0, 1.5] }), P('noise', 'Noise', 0, 1, 0, '', { step: 0.01, roll: [0, 0.5] })],
      render: ring },
    { id: 'blips', group: 'Modular / FX', name: 'Random blips', about: 'A sample-and-hold run: a few random pitches in quick succession, the bubbling computer sound of modular synths. Every roll of the dice picks new notes; Scale keeps them in tune.',
      params: [P('steps', 'Notes', 1, 16, 6, '', { step: 1, roll: [3, 10] }), P('rate', 'Speed', 4, 60, 22, 'notes/s', { log: true, roll: [8, 40] }),
        P('pitch', 'Centre pitch', 50, 3000, 600, 'Hz', { log: true, note: true, roll: [150, 1500] }), P('range', 'Range', 0, 4, 2, 'octaves', { step: 0.05, roll: [0.5, 3] }),
        P('scale', 'Scale', 0, 3, 2, '', LABELS('Any pitch', 'Semitones', 'Pentatonic', 'Octaves')), P('glide', 'Glide', 0, 1, 0.1, '', { step: 0.01, roll: [0, 0.6] }),
        P('wave', 'Wave', 0, 2, 1, '', LABELS('Sine', 'Triangle', 'Square')), P('blipDecay', 'Note decay', 10, 500, 60, 'ms', { log: true, roll: [20, 200] })],
      render: blips },
    { id: 'comb', group: 'Modular / FX', name: 'Comb robot', about: 'A burst of noise or a click into a comb filter: a very short delay fed back on itself rings at a pitch, hollow and metallic. Sweep it for flanged zaps.',
      params: [P('pitch', 'Pitch', 40, 3000, 220, 'Hz', { log: true, note: true, roll: [60, 1200] }), P('feedback', 'Feedback', 0, 0.99, 0.9, '', { step: 0.01, roll: [0.6, 0.98] }),
        P('sweep', 'Sweep', -3, 3, 0, 'octaves', { step: 0.05, roll: [-2, 2] }), P('sweepTime', 'Sweep time', 5, 1000, 150, 'ms', { log: true }),
        P('burst', 'Burst', 1, 500, 30, 'ms', { log: true, roll: [2, 150] }), P('click', 'Noise / click', 0, 1, 0.3, '', { step: 0.01 }), P('damp', 'Damping', 0, 1, 0.3, '', { step: 0.01 })],
      render: comb },
    { id: 'voice', group: 'Voice', name: 'Formant voice', about: 'Formant synthesis, as in speech synthesisers: a buzz of pulses (the vocal folds) or breath, shaped into a vowel by five resonant filters (the formants), with a consonant in front. Not words: one syllable, as a beatbox makes it: "boom", "ka", "tss", "doh", or a sung "Ooo". Human is soft and wobbly, robot a hard, steady buzz.',
      params: [P('consonant', 'Consonant', 0, 10, 0, '', LABELS('None', 'B', 'D', 'K', 'T', 'P', 'Ch', 'Ts', 'S', 'Sh', 'H')),
        P('vowel', 'Vowel', 0, 6, 2, '', LABELS('Ooo', 'Oh', 'Ahh', 'Eh', 'Eee', 'Err', 'Mmm')), P('toVowel', 'To vowel', 0, 6, 2, '', LABELS('Ooo', 'Oh', 'Ahh', 'Eh', 'Eee', 'Err', 'Mmm')),
        P('glide', 'Glide time', 10, 800, 120, 'ms', { log: true, roll: [30, 400] }),
        P('pitch', 'Pitch', 50, 800, 130, 'Hz', { log: true, note: true, roll: [70, 400] }), P('drop', 'Pitch drop', 0, 2, 0.15, 'octaves', { step: 0.01, roll: [0, 0.6] }),
        P('vibrato', 'Vibrato', 0, 1, 0.15, '', { step: 0.01, roll: [0, 0.5] }), P('human', 'Robot / human', 0, 1, 0.7, '', { step: 0.01 }),
        P('breath', 'Breath', 0, 1, 0.1, '', { step: 0.01, roll: [0, 0.5], about: 'Breath noise in the voice; at 1, a whisper (no pitch)' }),
        P('shift', 'Formant shift', 0.5, 2, 1, '×', { step: 0.01, log: true, roll: [0.7, 1.5], about: 'All formants up or down: a big, deep voice to a small one' }),
        P('decay', 'Decay', 40, 2048, 350, 'ms', { log: true, roll: [100, 800] })],
      render: voice },
  );
  for (const e of ENGINES) for (const p of e.params) if (p.id === 'pitch' && p.unit === 'Hz') p.note = true;

  // The effects, after any generator (not changed by 🎲 Roll): a warm overdrive, a bit crusher (bit depth and sample rate) and a small
  // room with a short tail (it lengthens the sound, so it costs memory).
  // the three effects, in the order they work; each setting says which one it belongs to (fx)
  const FX_GROUPS = [{ id: 'drive', name: 'Overdrive' }, { id: 'crush', name: 'Bit crusher' }, { id: 'room', name: 'Small room' }];
  const FX = [
    P('drive', 'Drive', 0, 1, 0, '', { fx: 'drive', step: 0.01, about: 'Warm saturation with even harmonics, as a warm amplifier adds' }),
    P('bits', 'Bits', 1, 12, 12, 'bits', { fx: 'crush', step: 1, about: 'Fewer bits: grit, then noise, then a buzz (12 = off, the unit\'s own depth)' }),
    P('rate', 'Rate', 300, 32000, 32000, 'Hz', { fx: 'crush', log: true, about: 'A lower sample rate held step by step: metallic, aliased crunch (32 kHz = off)' }),
    P('room', 'Mix', 0, 1, 0, '', { fx: 'room', step: 0.01, about: 'How much of the room is heard (0 = off)' }),
    P('roomSize', 'Size', 0.2, 1, 0.5, '', { fx: 'room', step: 0.01, about: 'Small and boxy to medium' }),
    P('roomTime', 'Decay', 60, 800, 220, 'ms', { fx: 'room', log: true, about: 'How long the room rings on (this adds to the sound\'s length)' }),
  ];
  const fxDefaults = () => Object.fromEntries(FX.map(p => [p.id, p.def]));
  const fxOn = fx => !!fx && ((fx.drive || 0) > 0 || (fx.bits != null && fx.bits < 12) || (fx.rate != null && fx.rate < 32000) || (fx.room || 0) > 0);
  const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  /** the nearest note to a frequency, as "A4" (A4 = 440 Hz), with how far off it is in cents */
  function noteName(f) {
    const m = 69 + 12 * Math.log2(f / 440), n = Math.round(m), cents = Math.round((m - n) * 100);
    return { name: NOTES[(n % 12 + 12) % 12] + (Math.floor(n / 12) - 1), cents };
  }
  const engineById = id => ENGINES.find(e => e.id === id) || null;

  // the sound each pad starts with (by the builder's pad ids)
  const PAD_DEFAULTS = {
    tom1: { engine: 'tom', params: { pitch: 175 } }, tom2: { engine: 'tom', params: { pitch: 115 } },
    rim: { engine: 'rim' }, cowbell: { engine: 'cowbell' },
    ride: { engine: 'cymbal', params: { decay: 1400, bell: 0.6, body: 0.25, tone: 8000, metal: 0.75 } }, cymbal: { engine: 'cymbal', params: { decay: 1900, bell: 0.05 } },
    kick1: { engine: 'kick' }, kick2: { engine: 'boom' }, snare: { engine: 'snare' },
    chh: { engine: 'hat', params: { decay: 60 } }, ohh: { engine: 'hat', params: { decay: 480, tone: 8000 } }, clap: { engine: 'clap' },
  };
  const ENGINE_ROLL = { tom1: { pitch: [140, 260] }, tom2: { pitch: [80, 160] }, chh: { decay: [25, 140] }, ohh: { decay: [250, 1100] }, ride: { bell: [0.3, 0.9], decay: [900, 2048] }, cymbal: { bell: [0, 0.3] } };

  /** the engine and settings a pad starts with; with an engine id, that engine's settings (the pad's own where it is the pad's engine) */
  function defaultsFor(padId, engineId) {
    const pd = PAD_DEFAULTS[padId] || { engine: 'kick' }, id = engineId || pd.engine, e = engineById(id);
    if (!e) throw new Error('Unknown engine: ' + id);
    const params = Object.fromEntries(e.params.map(p => [p.id, p.def]));
    if (id === pd.engine && pd.params) Object.assign(params, pd.params);
    return { engine: id, params };
  }
  /** the engines in the order a pad offers them: its own first */
  const enginesFor = padId => { const first = (PAD_DEFAULTS[padId] || {}).engine; return [...ENGINES.filter(e => e.id === first), ...ENGINES.filter(e => e.id !== first)]; };
  const clampParam = (p, v) => { v = Math.min(p.max, Math.max(p.min, +v)); return p.step === 1 ? Math.round(v) : v; };
  /** new random settings: the locked ones kept, the others picked in their roll range (in ratios for the log ones) */
  function roll(engineId, params, locks, seed, padId) {
    const e = engineById(engineId), r = rng(seed), out = Object.assign({}, params);
    const own = padId && PAD_DEFAULTS[padId] && PAD_DEFAULTS[padId].engine === engineId ? ENGINE_ROLL[padId] || {} : {};
    for (const p of e.params) {
      if (locks && locks.has(p.id)) continue;
      const [lo, hi] = own[p.id] || p.roll || [p.min, p.max], u = r();
      out[p.id] = clampParam(p, p.log ? lo * Math.pow(hi / lo, u) : lo + (hi - lo) * u);
    }
    return out;
  }

  /**
   * Render a sound: Float32Array at 32 kHz, peak at -1 dB, at most 2.048 s (longer ones get a short fade at the cut).
   * Unknown or missing settings take the engine's defaults; values are kept inside their ranges.
   */
  const takeParams = (list, given) => { const p = {}; for (const d of list) p[d.id] = clampParam(d, given && given[d.id] != null && isFinite(given[d.id]) ? given[d.id] : d.def); return p; };
  // the last n samples fade out: a cosine over 150 ms where a sound is cut at the limit, or a straight 3 ms so it always ends on zero
  const fadeEnd = (x, n, cosine) => { n = Math.min(x.length, n); for (let i = 0; i < n; i++) x[x.length - n + i] *= cosine ? 0.5 + 0.5 * Math.cos(Math.PI * (i + 1) / n) : 1 - (i + 1) / n; };
  function render(engineId, params, seed = 1, fxParams) {
    const e = engineById(engineId); if (!e) throw new Error('Unknown engine: ' + engineId);
    const p = takeParams(e.params, params), fx = takeParams(FX, fxParams);
    const x = e.render(p, rng(seed >>> 0));
    if (fx.drive > 0) warm(x, fx.drive); // at 128 kHz, so its new harmonics are filtered like the rest
    if (x.length >= frames(MAX_SECONDS)) fadeEnd(x, Math.round(0.15 * FS), true);
    fadeEnd(x, Math.round(0.003 * FS));
    let y = decimate(x).subarray(0, MAX_FRAMES);
    if (fx.bits < 12 || fx.rate < RATE) y = crush(y, fx.bits, fx.rate);
    if (fx.room > 0) { y = room(y, fx.room, fx.roomSize, fx.roomTime / 1000); if (y.length >= MAX_FRAMES) fadeEnd(y, Math.round(0.15 * RATE), true); fadeEnd(y, Math.round(0.003 * RATE)); }
    let peak = 0; for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
    if (peak > 0) { const g = 0.891 / peak; for (let i = 0; i < y.length; i++) y[i] *= g; }
    return Float32Array.from(y);
  }

  // ------------------------------------------------------------ the effects
  // warm overdrive: brought to full scale, then tanh (as Drive) plus a little of its square for even harmonics, then the DC that adds
  // taken out with a 10 Hz high-pass
  function warm(x, amount) {
    drive(x, amount);
    const hp = biquad('hp', 10, 0.7), even = 0.3 * amount;
    for (let i = 0; i < x.length; i++) x[i] = hp(x[i] + even * x[i] * x[i]);
    return x;
  }
  // bit crusher at 32 kHz: the sample rate held step by step (aliasing on purpose), then rounded to fewer bits (the sound first brought
  // to full scale, so the bits are used)
  function crush(y, bits, rate) {
    let peak = 0; for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
    const out = new Float32Array(y.length), q = Math.pow(2, bits - 1), k = peak ? 1 / peak : 1, step = rate / RATE;
    let ph = 1, held = 0;
    for (let i = 0; i < y.length; i++) {
      ph += step; if (ph >= 1) { ph -= Math.floor(ph); held = y[i] * k; }
      out[i] = bits < 12 ? Math.max(-1, Math.min(1, Math.round(held * q) / q)) : held;
    }
    return out;
  }
  // a small room at 32 kHz: four damped feedback combs in parallel and two all-passes (the Schroeder method), mixed with the dry
  // sound; the sound gets longer by the room's decay (within the 2.048 s limit)
  function room(y, mix, size, t60) {
    const n = Math.min(MAX_FRAMES, y.length + Math.round(t60 * RATE)), out = new Float32Array(n);
    const combs = [29.7, 37.1, 41.1, 43.7].map(ms => { const d = Math.max(8, Math.round(ms * size * RATE / 1000)); return { buf: new Float32Array(d), i: 0, g: Math.pow(10, -3 * d / (t60 * RATE)), lp: 0 }; });
    const aps = [5.0, 1.7].map(ms => ({ buf: new Float32Array(Math.max(4, Math.round(ms * RATE / 1000))), i: 0 }));
    for (let i = 0; i < n; i++) {
      const dry = i < y.length ? y[i] : 0;
      let wet = 0;
      for (const c of combs) { const o = c.buf[c.i]; c.lp = o * 0.7 + c.lp * 0.3; c.buf[c.i] = dry + c.lp * c.g; c.i = (c.i + 1) % c.buf.length; wet += o; }
      wet *= 0.25;
      for (const a of aps) { const o = a.buf[a.i], v = wet + o * 0.5; a.buf[a.i] = v; a.i = (a.i + 1) % a.buf.length; wet = o - v * 0.5; }
      out[i] = dry * (1 - 0.5 * mix) + wet * mix * 1.5;
    }
    return out;
  }

  // ------------------------------------------------------------ the character engines
  // -- fm: carrier sin(phase + depth × modulator), the depth and the pitch falling, the modulator fed back on itself
  function fm(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const k = decayK(p.decay / 1000), ki = decayK(p.indexDecay / 1000), top = Math.pow(2, p.drop) - 1, td = p.dropTime / 1000 / 3;
    let pc = r(), pm = r(), env = 1, ie = 1, last = 0;
    for (let i = 0; i < n; i++) {
      const t = i / FS, f = p.pitch * (1 + top * Math.exp(-t / td));
      pm = (pm + f * p.ratio / FS) % 1; pc = (pc + f / FS) % 1;
      const mod = Math.sin(TAU * pm + p.feedback * Math.PI * last); last = mod;
      x[i] = Math.sin(TAU * pc + p.index * ie * mod) * env * Math.min(1, t / 0.0004);
      env *= k; ie *= ki;
    }
    return x;
  }
  // -- chip: the waves as the old chips made them (not band-limited: their edges are part of the sound), a volume in 16 steps, a pitch
  // sweep in octaves and an arpeggio in semitones; noise from a 15-bit shift register (taps 0 and 1, or 0 and 6 for the short loop)
  const ARPS = [[0], [0, 12], [0, 4, 7, 12], [0, 3, 7, 12], [0, 7, 12, 19]];
  function chip(p, r) {
    const n = frames(p.decay / 1000 * 0.55 + 0.01), x = new Float64Array(n), k = decayK(p.decay / 1000), arp = ARPS[p.arp], wave = p.wave;
    let ph = 0, env = 1, lfsr = 1 + Math.floor(r() * 32766), clock = 0, bit = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS, step = Math.floor(t * 1000 / p.arpSpeed) % arp.length;
      const f = p.pitch * Math.pow(2, p.sweep * Math.min(1, t * 1000 / p.sweepTime) + arp[step] / 12);
      let v;
      if (wave <= 2) { ph = (ph + f / FS) % 1; v = ph < [0.125, 0.25, 0.5][wave] ? 1 : -1; }
      else if (wave === 3) { ph = (ph + f / FS) % 1; v = (Math.floor((ph < 0.5 ? ph * 2 : 2 - ph * 2) * 15.999) / 7.5) - 1; } // 16 levels
      else { clock += f * 8 / FS; while (clock >= 1) { clock--; const fb = (lfsr ^ (lfsr >> (wave === 5 ? 6 : 1))) & 1; lfsr = (lfsr >> 1) | (fb << 14); bit = lfsr & 1; } v = bit ? 1 : -1; }
      x[i] = v * Math.round(env * 15) / 15 * 0.8;
      env *= k;
    }
    return x;
  }
  // -- modal: resonators at an object's mode ratios, struck by a mallet (a short noise burst, brighter and shorter the harder it is);
  // the strike position weights the modes, damping shortens the higher ones
  const OBJECTS = [
    { ratios: [1, 2.756, 5.404, 8.933, 13.34], amps: [1, 0.7, 0.5, 0.35, 0.2], life: 1 },            // metal bar (free ends)
    { ratios: [1, 3.99, 10.65], amps: [1, 0.45, 0.2], life: 0.6 },                                    // marimba (a tuned bar)
    { ratios: [1, 2.32, 4.25, 6.63, 9.38], amps: [1, 0.6, 0.4, 0.3, 0.2], life: 1.2 },                // glass
    { ratios: [0.5, 1, 1.183, 1.506, 2, 2.514, 2.662, 3.011], amps: [0.6, 1, 0.8, 0.5, 0.6, 0.3, 0.25, 0.2], life: 1.3 }, // bell
    { ratios: [1, 1.506, 1.929, 2.357, 2.738, 3.112, 3.494], amps: [1, 0.8, 0.7, 0.6, 0.5, 0.4, 0.35], life: 0.9 },       // plate
    { ratios: [1, 2.57, 4.1, 6.3], amps: [1, 0.5, 0.3, 0.15], life: 0.12 },                           // wood block
  ];
  function modal(p, r) {
    const o = OBJECTS[p.object], t60 = Math.min(MAX_SECONDS, p.decay / 1000 * o.life), n = frames(t60 * 1.05 + 0.01), x = new Float64Array(n);
    const modes = o.ratios.map((ratio, m) => ({ f: p.pitch * ratio, a: o.amps[m] * (0.25 + Math.abs(Math.sin(Math.PI * p.position * (m + 1)))) }))
      .filter(md => md.f < 15500)
      .map(md => Object.assign(md, { res: resonator(md.f, Math.max(0.005, t60 / (1 + p.damping * 2.5 * (md.f / p.pitch - 1 > 0 ? md.f / p.pitch - 1 : 0)))) }));
    const burst = Math.round(FS * (0.0004 + (1 - p.hardness) * 0.004)), mallet = biquad('lp', 600 * Math.pow(2, p.hardness * 4.5), 0.7);
    for (let i = 0; i < n; i++) {
      const exc = mallet(i < burst ? (r() * 2 - 1) * Math.sin(Math.PI * i / burst) : 0);
      let v = 0; for (const md of modes) v += md.res(exc) * md.a;
      x[i] = v;
    }
    return x;
  }
  // -- pluck: Karplus-Strong. A delay line one period long, filled with (filtered) noise, fed back through a two-point average; for the
  // drum, the sign of the fed-back sample flips at random (with Drum = 1, half the time)
  function pluck(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n), len = Math.max(2, Math.round(FS / p.pitch - 0.5)), buf = new Float64Array(len);
    const pick = biquad('lp', 800 * Math.pow(2, p.pick * 4), 0.7);
    for (let i = 0; i < len; i++) buf[i] = pick(r() * 2 - 1);
    const g = Math.pow(10, -3 / (p.decay / 1000 * p.pitch)), s = 0.5 - 0.42 * p.tone, flip = p.drum * 0.5;
    let idx = 0, prev = 0;
    for (let i = 0; i < n; i++) {
      const cur = buf[idx], avg = ((1 - s) * cur + s * prev) * g;
      prev = cur; buf[idx] = r() < flip ? -avg : avg; idx = (idx + 1) % len;
      x[i] = cur;
    }
    return x;
  }
  // -- lpg: a folded triangle through a resonant low-pass (state-variable) whose cut-off, like the level, follows a vactrol-like
  // envelope: fast to open, slower to close, the top of the sound going first
  function lpg(p, r) {
    const n = frames(p.decay / 1000 * 1.1 + 0.01), x = new Float64Array(n), k = decayK(p.decay / 1000), top = Math.min(15000, p.pitch * Math.pow(2, 1 + p.bright * 6));
    let ph = r(), env = 0, lp = 0, bp = 0;
    const damp = 2 * (1 - p.res), fold = 1 + p.fold * 5;
    for (let i = 0; i < n; i++) {
      const t = i / FS, f = p.pitch * (1 + p.bend * Math.exp(-t / 0.03));
      ph = (ph + f / FS) % 1;
      const tri = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph, src = Math.sin(tri * fold * Math.PI / 2);
      env = t < 0.001 ? t / 0.001 : env * k;
      const fc = 30 + (top - 30) * env * env, w = 2 * Math.sin(Math.PI * Math.min(fc, FS / 7) / FS);
      lp += w * bp; const hp = src - lp - damp * bp; bp += w * hp;
      x[i] = lp * env;
    }
    return x;
  }
  // -- zap: the pitch from Start to End over the sweep time, in octaves (curve 0) or in hertz (curve 1), then held
  function zap(p, r) {
    const n = frames(Math.max(p.decay / 1000 * 1.05, 0) + 0.01), x = new Float64Array(n), k = decayK(p.decay / 1000);
    let ph = r(), env = 1, sph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / FS, u = Math.min(1, t * 1000 / p.time);
      const f = (1 - p.curve) * p.start * Math.pow(p.end / p.start, u) + p.curve * (p.start + (p.end - p.start) * u);
      ph = (ph + f / FS) % 1;
      let v;
      if (p.wave === 0) v = Math.sin(TAU * ph);
      else if (p.wave === 1) v = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph;
      else { const dt = f / FS; sph = (sph + dt) % 1; v = (sph < 0.5 ? 1 : -1) + blep(sph, dt) - blep((sph + 0.5) % 1, dt); }
      x[i] = v * env * Math.min(1, t / 0.0004);
      env *= k;
    }
    return x;
  }
  // -- ring: carrier × modulator; the modulator's share fades with its own decay, leaving the plain carrier; noise can be mixed into it
  function ring(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n), k = decayK(p.decay / 1000), km = decayK(p.modDecay / 1000), top = Math.pow(2, p.drop) - 1;
    const nlp = biquad('lp', 3000, 0.7);
    let pc = r(), pm = r(), env = 1, me = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS, f = p.pitch * (1 + top * Math.exp(-t / 0.02));
      pc = (pc + f / FS) % 1; pm = (pm + f * p.ratio / FS) % 1;
      const mod = (1 - p.noise) * Math.sin(TAU * pm) + p.noise * nlp(r() * 2 - 1) * 3;
      x[i] = Math.sin(TAU * pc) * ((1 - me) + me * mod) * env * Math.min(1, t / 0.0004);
      env *= k; me *= km;
    }
    return x;
  }
  // -- blips: random notes (from the seed) around the centre pitch, quantised to the scale, each one struck, gliding into the next
  const PENTA = [0, 2, 4, 7, 9];
  function blips(p, r) {
    const nb = Math.round(p.steps), stepT = 1 / p.rate, n = frames(nb * stepT + p.blipDecay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const notes = Array.from({ length: nb }, () => {
      let semis = (r() - 0.5) * p.range * 12;
      if (p.scale === 1) semis = Math.round(semis);
      if (p.scale === 2) { const o = Math.floor(semis / 12), s = semis - o * 12, near = PENTA.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a)); semis = o * 12 + near; }
      if (p.scale === 3) semis = Math.round(semis / 12) * 12;
      return p.pitch * Math.pow(2, semis / 12);
    });
    const kb = decayK(p.blipDecay / 1000), glideT = Math.max(1e-4, p.glide * stepT * 0.5);
    let ph = 0, f = notes[0], env = 0, cur = -1, sph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / FS, s = Math.min(nb - 1, Math.floor(t / stepT));
      if (s !== cur) { cur = s; env = 1; }
      const target = notes[s]; f += (target - f) * (1 - Math.exp(-1 / (glideT * FS)));
      ph = (ph + f / FS) % 1;
      let v;
      if (p.wave === 0) v = Math.sin(TAU * ph);
      else if (p.wave === 1) v = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph;
      else { const dt = f / FS; sph = (sph + dt) % 1; v = (sph < 0.5 ? 1 : -1) + blep(sph, dt) - blep((sph + 0.5) % 1, dt); }
      const sinceStep = t - s * stepT;
      x[i] = v * env * Math.min(1, sinceStep / 0.0005) * 0.8;
      env *= kb;
    }
    return x;
  }
  // -- comb: noise (or a click) into a delay one period long, fed back (through a little low-pass), the period swept in octaves
  function comb(p, r) {
    const ringT = Math.min(MAX_SECONDS, p.feedback > 0 ? -3 / (p.pitch * Math.log10(Math.max(1e-4, p.feedback))) : 0);
    const n = frames(p.burst / 1000 + ringT + 0.02), x = new Float64Array(n), maxLen = Math.ceil(FS / 20) + 4, buf = new Float64Array(maxLen);
    const kb = decayK(p.burst / 1000);
    let w = 0, eb = 1, lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / FS, f = Math.max(20, p.pitch * Math.pow(2, p.sweep * Math.min(1, t * 1000 / p.sweepTime))), d = Math.min(maxLen - 2, FS / f);
      const exc = (1 - p.click) * (r() * 2 - 1) * eb + p.click * (i < 3 ? 4 : 0);
      const pos = w - d, i0 = Math.floor(pos), fr = pos - i0, a = buf[((i0 % maxLen) + maxLen) % maxLen], b = buf[(((i0 + 1) % maxLen) + maxLen) % maxLen];
      const out = a + (b - a) * fr;
      lp = out * (1 - p.damp * 0.8) + lp * p.damp * 0.8;
      buf[w % maxLen] = exc + lp * p.feedback;
      w++;
      x[i] = out + exc * 0.3;
      eb *= kb;
    }
    return x;
  }

  // -- voice: formant synthesis (the source-filter model of speech). The source is a glottal pulse train (a Rosenberg pulse, its
  // derivative: soft, "human") or a band-limited saw (a hard buzz, "robot"), with breath noise; it goes through five resonators in
  // series (a cascade, as in long-published formant synthesisers: each one unity gain at 0 Hz, so the vowel's balance comes out
  // by itself). Vowels by their formant frequencies (long-published averages for adult voices); Mmm is a hum (closed lips: little
  // above the first formant). A consonant is a noise burst and/or hiss in front, filtered where that consonant's energy is, and a
  // stop also bends the formants into the vowel (from its "locus") as the mouth opens.
  const VOWELS = [ // F1-F5 (Hz), a low-pass (Hz) for the hum
    { f: [300, 870, 2240, 3300, 3750], lp: 6000 }, { f: [570, 840, 2410, 3300, 3750], lp: 6000 }, { f: [730, 1090, 2440, 3400, 3800], lp: 6000 },
    { f: [530, 1840, 2480, 3400, 3800], lp: 6000 }, { f: [270, 2290, 3010, 3500, 3900], lp: 6000 }, { f: [490, 1350, 1690, 3300, 3750], lp: 6000 },
    { f: [250, 1200, 2300, 3300, 3750], lp: 450 },
  ];
  const BANDWIDTHS = [70, 90, 130, 180, 250];
  // per consonant: burst (s, its band), hiss (s, its band), aspiration (s: breath through the formants), voiced (a voiced stop),
  // locus (the F2 a stop starts from)
  const CONSONANTS = [
    null,
    { burst: 0.006, band: [150, 900], voiced: true, locus: 800 },                                     // B
    { burst: 0.006, band: [2500, 4500], voiced: true, locus: 1800 },                                  // D
    { burst: 0.014, band: [1500, 3200], asp: 0.04, locus: 2000 },                                     // K
    { burst: 0.010, band: [3500, 7000], asp: 0.035, locus: 1800 },                                    // T
    { burst: 0.008, band: [100, 1500], asp: 0.03, locus: 800 },                                       // P
    { burst: 0.008, band: [2500, 5000], hiss: 0.07, hband: [2200, 4500], locus: 2100 },               // Ch
    { burst: 0.008, band: [3500, 7000], hiss: 0.06, hband: [5500, 10000], locus: 1800 },              // Ts
    { hiss: 0.13, hband: [4500, 10000] },                                                            // S
    { hiss: 0.13, hband: [2000, 5000] },                                                             // Sh
    { asp: 0.07 },                                                                                     // H
  ];
  function voice(p, r) {
    const c = CONSONANTS[p.consonant], v0 = VOWELS[p.vowel], v1 = VOWELS[p.toVowel];
    const pre = c ? Math.max(c.burst || 0, 0) + (c.hiss || 0) + (c.asp || 0) : 0; // the voice starts after the consonant
    const n = frames(pre + p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n), cons = new Float64Array(n);
    const h = p.human, glide = p.glide / 1000, kd = decayK(p.decay / 1000), att = 0.002 + 0.008 * h;
    // the cascade: five two-pole resonators (Klatt's form: y = A x + B y1 + C y2, A = 1 - B - C), retuned every 16 samples
    const st = BANDWIDTHS.map(() => ({ A: 0, B: 0, C: 0, y1: 0, y2: 0 }));
    const tune = (k, F, bw) => { const e = Math.exp(-Math.PI * bw / FS), q = st[k]; q.C = -e * e; q.B = 2 * e * Math.cos(TAU * Math.min(F, FS * 0.45) / FS); q.A = 1 - q.B - q.C; };
    const sharp = 1.3 - 0.6 * h; // robot: narrower formants, a ringing buzz
    let ph = r(), gPrev = 0, env = 0, wob = 0, lpY = 0, hpX = 0, hpY = 0;
    const burstF = c && c.band ? [biquad('hp', c.band[0], 0.7), biquad('lp', c.band[1], 0.7)] : null;
    const hissF = c && c.hiss ? [biquad('hp', c.hband[0], 0.8), biquad('lp', c.hband[1], 0.8)] : null;
    for (let i = 0; i < n; i++) {
      const t = i / FS, tv = t - pre; // time in the vowel
      if ((i & 15) === 0) {
        const u = Math.max(0, Math.min(1, tv / glide)), m = 1 - (1 - u) * (1 - u); // ease into the second vowel
        for (let k = 0; k < 5; k++) {
          let F = v0.f[k] * Math.pow(v1.f[k] / v0.f[k], m);
          if (c && c.locus && k < 2 && tv > -0.01) { // a stop: F1 rises from low, F2 comes from the locus, over 40 ms
            const back = Math.exp(-Math.max(0, tv) / 0.015);
            F = k === 0 ? F - (F - 200) * back : F + (c.locus - F) * back;
          }
          tune(k, F * p.shift, BANDWIDTHS[k] * sharp * (k === 0 ? 1 : p.shift));
        }
      }
      // the source: pitch with drop, vibrato (5.5 Hz) and, for a human, a slow wander
      if ((i & 255) === 0) wob += ((r() * 2 - 1) * 0.004 - wob * 0.02) * h;
      const vib = 1 + p.vibrato * 0.03 * Math.sin(TAU * 5.5 * t) * Math.min(1, Math.max(0, tv) / 0.15);
      const f0 = p.pitch * Math.pow(2, -p.drop * Math.min(1, Math.max(0, tv) / (p.decay / 1000))) * vib * (1 + wob);
      const dt = f0 / FS;
      ph += dt; if (ph >= 1) ph -= 1;
      const Tp = 0.4, Tn = 0.16, g = ph < Tp ? 0.5 * (1 - Math.cos(Math.PI * ph / Tp)) : ph < Tp + Tn ? Math.cos(Math.PI * (ph - Tp) / (2 * Tn)) : 0;
      const glottal = (g - gPrev) / dt * 0.25; gPrev = g;
      const saw = (2 * ph - 1) - blep(ph, dt);
      const noise = r() * 2 - 1;
      const voiced = h * glottal + (1 - h) * saw * 0.6;
      const b = p.breath;
      let src = (1 - b) * voiced + b * noise * (b >= 0.999 ? 1 : 0.5 + 0.5 * g);
      // the voice's envelope: on when the consonant ends (at once for a voiced stop), up in a few ms, then the decay
      const on = c && c.voiced ? t >= (c.burst || 0) * 0.5 : tv >= 0;
      if (on) { env = env < 1 && (tv < att || (c && c.voiced && t < att + 0.01)) ? Math.min(1, env + 1 / (att * FS)) : env * kd; }
      // aspiration (K, T, P, H): breath through the formants, before the voice
      let asp = 0;
      if (c && c.asp) { const a0 = (c.burst || 0), a1 = a0 + c.asp; if (t >= a0 && t < a1 + 0.01) asp = noise * 0.6 * Math.min(1, (a1 + 0.01 - t) / 0.02); }
      let y = src * env + asp;
      for (let k = 0; k < 5; k++) { const q = st[k], o = q.A * y + q.B * q.y1 + q.C * q.y2; q.y2 = q.y1; q.y1 = o; y = o; }
      // the hum's closed lips: a one-pole low-pass that moves with the vowels
      { const u = Math.max(0, Math.min(1, tv / glide)), lp = v0.lp * Math.pow(v1.lp / v0.lp, 1 - (1 - u) * (1 - u)), a = Math.exp(-TAU * lp / FS); lpY = (1 - a) * y + a * lpY; y = lpY; }
      x[i] = y;
      // the consonant's burst and hiss, made apart and mixed in at a level of their own
      let cv = 0;
      if (burstF && t < c.burst) cv += burstF[1](burstF[0](noise)) * Math.exp(-t / (c.burst * 0.4)) * 1.6;
      else if (burstF && t < c.burst + 0.01) cv += burstF[1](burstF[0](0));
      if (hissF) { const h0 = c.burst || 0, h1 = h0 + c.hiss; if (t >= h0 && t < h1 + 0.03) cv += hissF[1](hissF[0](noise)) * Math.min(1, (t - h0) / 0.008) * Math.min(1, (h1 + 0.03 - t) / 0.03); }
      cons[i] = cv;
    }
    // each part to its own level: the vowel at full scale, the consonant just under (as a beatboxer's mouth makes them)
    let pv = 0, pc = 0; for (let i = 0; i < n; i++) { pv = Math.max(pv, Math.abs(x[i])); pc = Math.max(pc, Math.abs(cons[i])); }
    const kv = pv ? 1 / pv : 0, kc = pc ? 0.8 / pc : 0;
    for (let i = 0; i < n; i++) { const y = x[i] * kv + cons[i] * kc; hpY = 0.9995 * (hpY + y - hpX); hpX = y; x[i] = hpY; } // and no DC
    return x;
  }

  // -- kick: a sine/triangle, its pitch falling exponentially from pitch × 2^sweep to pitch
  function kick(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const k = decayK(p.decay / 1000), kc = decayK(0.006), ts = p.sweepTime / 1000 / 3, top = p.pitch * Math.pow(2, p.sweep), hp = biquad('hp', 1800, 0.7);
    let ph = 0, env = 1, ce = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS, f = p.pitch + (top - p.pitch) * Math.exp(-t / ts);
      ph += f / FS; if (ph >= 1) ph -= 1;
      const sine = Math.sin(TAU * ph), tri = 1 - 4 * Math.abs(((ph + 0.25) % 1) - 0.5);
      const att = Math.min(1, t / 0.0006), click = hp(r() * 2 - 1) * ce * p.click * 1.5;
      x[i] = ((1 - p.tone) * sine + p.tone * tri) * env * att + click;
      env *= k; ce *= kc;
    }
    return drive(x, p.drive);
  }
  // -- boom: a resonator struck by a short pulse; its pitch starts a little higher and settles
  function boom(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const res = resonator(p.pitch, p.decay / 1000), pulse = Math.max(1, Math.round(FS / (p.pitch * 8))), lp = biquad('lp', 2500, 0.7), kp = decayK(0.012);
    let pe = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS, f = p.pitch * (1 + p.bend * 0.8 * Math.exp(-t / 0.025));
      const exc = (i < pulse ? 1 : 0) + lp(r() * 2 - 1) * pe * p.punch * 0.05;
      x[i] = res(exc, f);
      pe *= kp;
    }
    return drive(x, p.drive);
  }
  // -- snare: two sines (the second about 1.73 × higher, dying sooner) and noise through a high-pass and a band-pass
  function snare(p, r) {
    const len = Math.max(p.bodyDecay, p.noiseDecay) / 1000 * 1.05 + 0.01, n = frames(len), x = new Float64Array(n);
    const kb = decayK(p.bodyDecay / 1000), kb2 = decayK(p.bodyDecay / 1000 * 0.6), kn = decayK(p.noiseDecay / 1000);
    const hp = biquad('hp', 900, 0.7), bp = biquad('bp', p.noiseTone, 0.8);
    let ph1 = 0, ph2 = 0, e1 = 1, e2 = 1, en = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS, bend = 1 + p.bend * Math.exp(-t / 0.012);
      ph1 = (ph1 + p.pitch * bend / FS) % 1; ph2 = (ph2 + p.pitch * 1.73 * bend / FS) % 1;
      const body = Math.sin(TAU * ph1) * e1 + 0.55 * Math.sin(TAU * ph2) * e2, noise = bp(hp(r() * 2 - 1)) * en * 2.2;
      const att = Math.min(1, t / 0.0005);
      x[i] = att * (body * (1 - 0.55 * p.snappy) + noise * p.snappy);
      e1 *= kb; e2 *= kb2; en *= kn;
    }
    return drive(x, p.drive);
  }
  // -- tom: the modes of a circular membrane (ratios 1, 1.59, 2.14, 2.30, 2.65), the higher ones quieter and shorter
  function tom(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const ratio = [1, 1.59, 2.14, 2.3, 2.65], amp = [1, 0.5, 0.35, 0.25, 0.18], life = [1, 0.55, 0.4, 0.33, 0.28];
    const k = life.map(l => decayK(p.decay / 1000 * l)), env = [1, 1, 1, 1, 1], ph = ratio.map(() => r());
    const stick = biquad('bp', Math.min(9000, p.pitch * 12), 0.9), ks = decayK(0.018);
    let se = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS, bend = 1 + p.bend * 0.6 * Math.exp(-t / 0.04);
      let v = 0;
      for (let m = 0; m < 5; m++) { ph[m] = (ph[m] + p.pitch * ratio[m] * bend / FS) % 1; v += Math.sin(TAU * ph[m]) * env[m] * amp[m] * (m ? p.overtones : 1); env[m] *= k[m]; }
      x[i] = v * Math.min(1, t / 0.0005) + stick(r() * 2 - 1) * se * p.stick * 1.5;
      se *= ks;
    }
    return x;
  }
  // the six unrelated pitches of the metallic bank (Hz at "Metal pitch" 1): a well-known analog recipe for a clangorous, inharmonic sound
  const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];
  const metalBank = (spread, r) => { const osc = METAL.map(f => square(f * spread, r())); return () => { let v = 0; for (const o of osc) v += o(); return v / 6; }; };
  // -- hat: the bank (or noise) through a band-pass and a high-pass
  function hat(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.005), x = new Float64Array(n);
    const bank = metalBank(p.spread, r), bp = biquad('bp', p.tone, p.res), hp = biquad('hp', p.bright, 0.7), hp2 = biquad('hp', p.bright, 0.7), k = decayK(p.decay / 1000);
    let env = 1;
    for (let i = 0; i < n; i++) {
      const src = p.metal * bank() + (1 - p.metal) * (r() * 2 - 1) * 0.8;
      x[i] = hp2(hp(bp(src))) * env * Math.min(1, i / (FS * 0.0003));
      env *= k;
    }
    return x;
  }
  // -- cymbal: a lower band that dies first, a high band that lasts, and bell partials
  function cymbal(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const bank = metalBank(p.spread, r), lowBp = biquad('bp', p.tone * 0.42, 1.0), highHp = biquad('hp', p.tone, 0.7), highHp2 = biquad('hp', p.tone * 0.8, 0.7);
    const kLow = decayK(p.decay / 1000 * 0.35), kHigh = decayK(p.decay / 1000), bellRatio = [1, 2.32, 3.95, 5.37], bellAmp = [1, 0.6, 0.35, 0.2];
    const kBell = bellRatio.map((_, m) => decayK(p.decay / 1000 * (0.7 - 0.12 * m))), eb = [1, 1, 1, 1], bph = bellRatio.map(() => r());
    let el = 1, eh = 1;
    for (let i = 0; i < n; i++) {
      const src = p.metal * bank() + (1 - p.metal) * (r() * 2 - 1) * 0.8;
      let bell = 0;
      for (let m = 0; m < 4; m++) { bph[m] = (bph[m] + p.bellPitch * bellRatio[m] / FS) % 1; bell += Math.sin(TAU * bph[m]) * bellAmp[m] * eb[m]; eb[m] *= kBell[m]; }
      x[i] = (lowBp(src) * el * p.body * 1.4 + highHp2(highHp(src)) * eh + bell * p.bell * 0.12) * Math.min(1, i / (FS * 0.0008));
      el *= kLow; eh *= kHigh;
    }
    return x;
  }
  // -- cowbell: two squares a fifth (or so) apart, band-passed, a fast knock over a longer ring
  function cowbell(p, r) {
    const n = frames(p.decay / 1000 * 1.05 + 0.01), x = new Float64Array(n);
    const a = square(p.pitch, r()), b = square(p.pitch * p.interval, r()), bp = biquad('bp', p.tone, 1.6), lp = biquad('lp', p.tone * 2.2, 0.7);
    const kf = decayK(0.05), ks = decayK(p.decay / 1000);
    let ef = 1, es = 1;
    for (let i = 0; i < n; i++) {
      const env = p.knock * ef + (1 - p.knock * 0.6) * es * 0.6;
      x[i] = lp(bp((a() + b()) * 0.5)) * env * Math.min(1, i / (FS * 0.0004));
      ef *= kf; es *= ks;
    }
    return x;
  }
  // -- rim: a high resonator and a lower body one, struck together, with a noise click
  function rim(p, r) {
    const n = frames(p.decay / 1000 * 1.6 + 0.01), x = new Float64Array(n);
    const hi = resonator(p.pitch, p.decay / 1000), lo = resonator(p.pitch * 0.31, p.decay / 1000 * 1.5), hp = biquad('hp', 3000, 0.7), kc = decayK(0.004);
    let ce = 1;
    for (let i = 0; i < n; i++) {
      const imp = i < 2 ? 1 : 0;
      x[i] = hi(imp) + lo(imp) * p.body * 0.9 + hp(r() * 2 - 1) * ce * p.click * 0.6;
      ce *= kc;
    }
    return x;
  }
  // -- clap: noise bursts a few ms apart (jittered a little), each decaying fast, the last one into a longer tail
  function clap(p, r) {
    const nb = Math.round(p.bursts), sp = p.spread / 1000, starts = [0];
    for (let b = 1; b < nb; b++) starts.push(starts[b - 1] + sp * (0.85 + 0.3 * r()));
    const last = starts[nb - 1], n = frames(last + p.tailDecay / 1000 * 1.05 + 0.02), x = new Float64Array(n);
    const bp = biquad('bp', p.tone, p.res), hp = biquad('hp', 400, 0.7), burstT60 = Math.max(0.004, sp * 1.1), kt = decayK(p.tailDecay / 1000);
    let te = 1;
    for (let i = 0; i < n; i++) {
      const t = i / FS;
      let env = 0;
      for (let b = 0; b < nb; b++) { const d = t - starts[b]; if (d >= 0 && d < burstT60 * 1.5) env = Math.max(env, Math.exp(-LN1000 * d / burstT60) * (0.75 + 0.25 * (b === nb - 1))); }
      if (t >= last) { env = Math.max(env, te * (0.25 + 0.75 * p.tail) * (p.tail > 0 ? 1 : 0)); te *= kt; }
      x[i] = bp(hp(r() * 2 - 1)) * env;
    }
    return x;
  }

  const GROUPS = ['Drums', 'FM', 'Chip', 'Modelled', 'Modular / FX', 'Voice'];
  return { RATE, OS, FS, MAX_FRAMES, MAX_SECONDS, ENGINES, GROUPS, FX, FX_GROUPS, PAD_DEFAULTS, engineById, enginesFor, defaultsFor, fxDefaults, fxOn, noteName, roll, render, decimate, newSeed, clampParam };
});
