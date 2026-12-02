/*
 * 🎲 Feeling Lucky (the user's idea, 2026-11-28): a whole pack of generated sounds in one go, every standard slot (5 per pad, 4 on the
 * analog pads: 54 sounds), from two choices: a Style and an amount of Effects.
 *
 * Each pad has a role (a pitch range and a length range) that every engine is held to, so a kit still plays as a kit: kicks low,
 * hats short and high, cymbals long, whatever makes them. A Style is a pool of engines per pad, with weights and settings that suit
 * that pad (Drums: mostly the drum engines; Electronic: drum engines leaning synthetic, with FM and the low-pass gate; Eclectic:
 * tuned, organic objects and plucks; Experimental: zaps, rings, combs, chips and blips; Random bag: any of the four, slot by slot,
 * and now and then anything at all). Pitched sounds are tuned to one key and scale for the whole pack, except in Experimental.
 * The pack is then fitted to the size limit: the longest sounds get shorter decays (and are made again) until the whole pack fits.
 *
 * Deterministic: the same style, effects, seed and limit give the same pack. Works in the browser (window.UnoLucky) and in Node.
 * Pure: needs the generator (js/synth.js, HitSynth: its UNO profile) and UnoFormat (js/format.js), no page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./synth.js').create(32000, { profile: 'uno' }), require('./format.js'));
  else root.UnoLucky = factory(root.HitSynth.create(32000, { profile: 'uno' }), root.UnoFormat);
})(typeof self !== 'undefined' ? self : this, function (S, F) {
  'use strict';
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  const STYLES = [
    { id: 'drums', name: 'Drums', about: 'A drum kit first: the drum generators, with now and then a plucked or struck sound on the toms, rim and cowbell.' },
    { id: 'electronic', name: 'Electronic', about: 'Drum machine sounds: smooth toms, pitch-drop kicks, metallic hats, with FM, low-pass gate plucks and the odd zap.' },
    { id: 'eclectic', name: 'Eclectic', about: 'Tuned and organic: marimbas, bars, glass, bells, plucks, low-pass gate bongos and beatbox voices in one key, around a drum kit.' },
    { id: 'experimental', name: 'Experimental', about: 'Zaps, ring modulators, combs, chip noise, random blips and robot voices, in the roles of a kit: still kicks low and hats short.' },
    { id: 'random', name: 'Random bag', about: 'Every sound picks one of the four styles, and now and then any generator at all.' },
  ];
  const EFFECTS = [
    { id: 'off', name: 'Off (dry)' }, { id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' },
  ];

  // each pad's role: the pitch (Hz) and length (the engine's Decay, ms) any engine is held to on it
  const ROLES = {
    kick1: { pitch: [38, 70], decay: [200, 600] }, kick2: { pitch: [35, 65], decay: [280, 700] },
    snare: { pitch: [150, 280], decay: [100, 350] }, clap: { pitch: [400, 1500], decay: [120, 350] },
    tom1: { pitch: [150, 300], decay: [180, 450] }, tom2: { pitch: [80, 170], decay: [200, 500] },
    rim: { pitch: [700, 3000], decay: [10, 100] }, cowbell: { pitch: [400, 1100], decay: [80, 350] },
    chh: { pitch: [1800, 3000], decay: [20, 90] }, ohh: { pitch: [1800, 3000], decay: [200, 600] },
    ride: { pitch: [900, 3000], decay: [400, 1000] }, cymbal: { pitch: [900, 3000], decay: [500, 1200] },
  };
  // when the pack is fitted to the size limit, a pad's sounds may stay this many times longer than the others (cymbals ring)
  const LENGTH_WEIGHT = { ride: 2, cymbal: 2.2, ohh: 1.5, kick2: 1.2 };
  const GROUP = { tom1: 'tom', tom2: 'tom', chh: 'hat', ohh: 'hat' }; // pads that share a pool

  // pools: [engine, weight, settings for it on this pad]. A setting is [lo, hi] (picked in ratios for log settings),
  // { pick: [...] } (one of these values) or a number.
  const pick = (...v) => ({ pick: v });
  const FM_KICK = { ratio: [0.5, 1.2], index: [1, 5], drop: [1, 3], dropTime: [10, 60], feedback: [0, 0.3] };
  const LPG_KICK = { fold: [0, 0.3], bend: [0.1, 0.5] };
  const FM_TOM = { ratio: [0.5, 2], index: [1, 5], drop: [0.3, 1.5], feedback: [0, 0.3] };
  const FM_METAL = { ratio: [2.5, 9], index: [4, 12], indexDecay: [200, 1200], feedback: [0, 0.8] };
  const FM_HAT = { ratio: [3, 11], index: [6, 15], indexDecay: [20, 300], feedback: [0.3, 1.2] };
  const FM_BELL = { ratio: [1.4, 7], index: [2, 9], drop: [0, 0.3] };
  const ZAP_KICK = { start: [150, 1200], end: [28, 55], time: [20, 120], wave: pick(0, 1) };
  const ZAP_TOM = { start: [300, 2500], end: [60, 220], time: [20, 200] };
  const ZAP_HIGH = { start: [1500, 9000], end: [300, 2000], time: [5, 40] };
  const CHIP_NOISE = { wave: pick(4, 5), sweep: [-0.5, 0.5] };
  const CHIP_TONE = { wave: pick(0, 1, 2, 3), arp: pick(0, 0, 1, 2, 3, 4) };
  const RING_NOISE = { noise: [0.55, 1], ratio: [1.2, 7] };
  const RING_HAT = { noise: [0.6, 1], ratio: [2, 9] };
  const COMB_SHORT = { burst: [1, 25], feedback: [0.6, 0.93] };
  const COMB_LOW = { burst: [1, 10], feedback: [0.85, 0.97], sweep: [-1.5, 0] };
  const BLIPS = { steps: [2, 6], rate: [12, 40], blipDecay: [20, 90] };
  const BLIPS_HIGH = { steps: [2, 4], rate: [20, 50], blipDecay: [15, 60] };
  // the formant voice as a beatboxer (consonants: 1 B, 2 D, 3 K, 4 T, 5 P, 6 Ch, 7 Ts, 8 S, 9 Sh; vowels: 0 Ooo, 1 Oh, 2 Ahh,
  // 3 Eh, 4 Eee, 5 Err, 6 Mmm): "boom" and "dum" kicks, "ka" and "cha" snares, "doh" toms, "tik" rims, whispered "ts" hats, "tsshh" cymbals
  const VOICE_KICK = { consonant: pick(1, 1, 2, 0), vowel: pick(0, 1), toVowel: 6, glide: [40, 150], drop: [0.3, 1], breath: [0, 0.15], shift: [0.6, 1] };
  const VOICE_SNARE = { consonant: pick(3, 6, 7, 4), vowel: pick(2, 3, 5), toVowel: pick(2, 3, 5), breath: [0.2, 0.7], drop: [0.2, 0.8] };
  const VOICE_TOM = { consonant: pick(2, 1, 0, 3), vowel: pick(0, 1, 2), toVowel: pick(0, 1, 6), breath: [0, 0.2] };
  const VOICE_TICK = { consonant: pick(4, 3, 5, 2), vowel: pick(4, 3, 1), toVowel: pick(4, 3, 1), breath: [0, 0.3] };
  const VOICE_HAT = { consonant: pick(7, 8, 4), vowel: pick(4, 3), toVowel: pick(4, 3), breath: [0.85, 1] };
  const VOICE_CYM = { consonant: pick(7, 9, 8), vowel: pick(3, 4), toVowel: pick(2, 3), breath: [0.9, 1] };
  const VOICE_CLAP = { consonant: pick(6, 9, 3), vowel: pick(2, 3), toVowel: pick(2, 3), breath: [0.6, 1] };
  const POOLS = {
    drums: {
      kick1: [['kick', 8, { click: [0.2, 0.6] }], ['boom', 2]], kick2: [['boom', 6], ['kick', 4]],
      snare: [['snare', 9], ['pluck', 1, { drum: [0.7, 1] }]],
      tom: [['tom', 8, { overtones: [0.3, 0.8] }], ['pluck', 1, { drum: [0.3, 0.6] }], ['modal', 1, { object: pick(1, 5) }]],
      rim: [['rim', 7], ['modal', 3, { object: 5 }]], cowbell: [['cowbell', 8], ['modal', 2, { object: 0 }]],
      ride: [['cymbal', 10]], cymbal: [['cymbal', 10]], hat: [['hat', 10, { metal: [0.2, 0.75] }]], clap: [['clap', 10]],
    },
    electronic: {
      // FM and low-pass gate kicks weighted up (the user liked them, 2026-11-28; Drums left as it is)
      kick1: [['kick', 5, { tone: [0, 0.3], sweep: [1.5, 3.5] }], ['boom', 2], ['fm', 2, FM_KICK], ['lpg', 1, LPG_KICK]],
      kick2: [['boom', 4], ['kick', 3, { sweep: [1.5, 3.5] }], ['fm', 2, FM_KICK], ['lpg', 1, LPG_KICK]],
      snare: [['snare', 6, { snappy: [0.4, 0.9] }], ['ring', 2, RING_NOISE], ['fm', 2, Object.assign({}, FM_TOM, { feedback: [0.8, 1.5] })]],
      tom: [['tom', 4, { overtones: [0, 0.25], stick: [0, 0.2] }], ['fm', 3, FM_TOM], ['lpg', 2], ['zap', 1, ZAP_TOM]],
      rim: [['rim', 5], ['fm', 3, FM_BELL], ['lpg', 2]], cowbell: [['cowbell', 6], ['fm', 3, FM_BELL], ['ring', 1, { ratio: [1.3, 3] }]],
      ride: [['cymbal', 7], ['fm', 2, FM_METAL], ['ring', 1, RING_HAT]], cymbal: [['cymbal', 7], ['fm', 2, FM_METAL], ['ring', 1, RING_HAT]],
      hat: [['hat', 7, { metal: [0.6, 1] }], ['chip', 3, CHIP_NOISE]], clap: [['clap', 8], ['comb', 2, COMB_SHORT]],
    },
    eclectic: {
      kick1: [['kick', 4], ['boom', 1], ['pluck', 1, { drum: [0.2, 0.5] }], ['lpg', 2, LPG_KICK], ['fm', 2, FM_KICK], ['voice', 1, Object.assign({ human: [0.6, 1] }, VOICE_KICK)]],
      kick2: [['boom', 3], ['fm', 3, FM_KICK], ['lpg', 2, LPG_KICK], ['modal', 1, { object: pick(1, 5) }], ['voice', 1, Object.assign({ human: [0.6, 1] }, VOICE_KICK)]],
      snare: [['snare', 4], ['pluck', 4, { drum: [0.6, 1] }], ['comb', 2, COMB_SHORT], ['voice', 2, Object.assign({ human: [0.6, 1] }, VOICE_SNARE)]],
      tom: [['modal', 4, { object: pick(1, 0, 5, 2) }], ['pluck', 3, { drum: [0, 0.4] }], ['lpg', 3], ['voice', 2, Object.assign({ human: [0.6, 1] }, VOICE_TOM)]],
      rim: [['modal', 5, { object: pick(5, 2) }], ['lpg', 3], ['pluck', 2, { drum: [0, 0.3] }], ['voice', 2, Object.assign({ human: [0.6, 1] }, VOICE_TICK)]],
      cowbell: [['modal', 4, { object: pick(3, 0) }], ['fm', 4, FM_BELL], ['chip', 2, { wave: pick(0, 1, 2) }], ['voice', 1, Object.assign({ human: [0.6, 1] }, VOICE_TICK)]],
      ride: [['cymbal', 4], ['modal', 3, { object: pick(3, 4) }], ['fm', 3, FM_METAL], ['voice', 1, Object.assign({ human: [0.6, 1] }, VOICE_CYM)]], cymbal: [['cymbal', 6], ['modal', 2, { object: 4 }], ['fm', 2, FM_METAL], ['voice', 1, Object.assign({ human: [0.6, 1] }, VOICE_CYM)]],
      hat: [['hat', 6], ['chip', 2, CHIP_NOISE], ['comb', 2, COMB_SHORT], ['voice', 2, Object.assign({ human: [0.6, 1] }, VOICE_HAT)]], clap: [['clap', 6], ['pluck', 2, { drum: [0.85, 1] }], ['comb', 2, COMB_SHORT], ['voice', 2, Object.assign({ human: [0.6, 1] }, VOICE_CLAP)]],
    },
    experimental: {
      kick1: [['kick', 2], ['fm', 4, FM_KICK], ['lpg', 2, Object.assign({}, LPG_KICK, { fold: [0.2, 0.8] })], ['zap', 2, ZAP_KICK], ['ring', 2, { drop: [0.5, 1.5], ratio: [0.3, 1.5] }], ['voice', 2, Object.assign({ human: [0, 0.5] }, VOICE_KICK)]],
      kick2: [['boom', 2], ['zap', 3, ZAP_KICK], ['fm', 3, FM_KICK], ['lpg', 2, Object.assign({}, LPG_KICK, { fold: [0.2, 0.8] })], ['comb', 2, COMB_LOW], ['voice', 2, Object.assign({ human: [0, 0.5] }, VOICE_KICK)]],
      snare: [['snare', 2], ['ring', 3, RING_NOISE], ['comb', 3, COMB_SHORT], ['pluck', 2, { drum: [0.7, 1] }], ['voice', 3, Object.assign({ human: [0, 0.5] }, VOICE_SNARE)]],
      tom: [['zap', 3, ZAP_TOM], ['ring', 2], ['lpg', 2, { fold: [0.3, 1] }], ['blips', 2, BLIPS], ['fm', 1, FM_TOM], ['voice', 2, Object.assign({ human: [0, 0.5] }, VOICE_TOM)]],
      rim: [['blips', 3, BLIPS_HIGH], ['chip', 3, CHIP_TONE], ['comb', 2, COMB_SHORT], ['fm', 2, FM_BELL], ['voice', 2, Object.assign({ human: [0, 0.5] }, VOICE_TICK)]],
      cowbell: [['ring', 4, { ratio: [1.3, 7] }], ['chip', 3, CHIP_TONE], ['blips', 3, BLIPS], ['voice', 2, Object.assign({ human: [0, 0.5] }, VOICE_TICK)]],
      ride: [['fm', 4, FM_METAL], ['ring', 3, RING_HAT], ['modal', 3, { object: pick(3, 4) }], ['voice', 1, Object.assign({ human: [0, 0.5] }, VOICE_CYM)]], cymbal: [['cymbal', 3], ['ring', 3, RING_HAT], ['comb', 2, { burst: [50, 300], feedback: [0.8, 0.97] }], ['fm', 2, FM_METAL], ['voice', 1, Object.assign({ human: [0, 0.5] }, VOICE_CYM)]],
      hat: [['chip', 5, CHIP_NOISE], ['hat', 3, { spread: [0.5, 2] }], ['comb', 2, COMB_SHORT], ['fm', 2, FM_HAT], ['voice', 2, Object.assign({ human: [0, 0.5] }, VOICE_HAT)]],
      clap: [['clap', 3], ['comb', 4, COMB_SHORT], ['chip', 3, CHIP_NOISE], ['voice', 3, Object.assign({ human: [0, 0.5] }, VOICE_CLAP)]],
    },
  };
  // "anything at all" in the Random bag: any engine that can play the pad's role (reaches its pitches; one without a pitch, as a
  // hat or clap, only on the higher pads; and can be as short as the role: not the metal cymbal on a closed hat). Not zap: it needs
  // settings made for the pad.
  const ANY = padId => S.ENGINES.filter(e => {
    const p = e.params.find(q => q.id === 'pitch'), d = e.params.find(q => q.id === 'decay'), r = ROLES[padId].pitch;
    return e.id !== 'zap' && (p ? p.min <= r[1] && p.max >= r[0] : r[0] >= 400) && (!d || d.min <= ROLES[padId].decay[1]);
  }).map(e => [e.id, 1]);

  // scales for tuning a pack (semitones above the key)
  const SCALES = [[0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 3, 5, 7, 9, 10], [0, 1, 3, 5, 7, 8, 10], [0, 2, 4, 6, 7, 9, 11]];
  function snap(f, key, scale) {
    const m = 69 + 12 * Math.log2(f / 440);
    let best = m, dist = Infinity;
    for (let o = Math.floor(m / 12) - 1; o <= Math.floor(m / 12) + 1; o++) for (const s of scale) { const c = o * 12 + key + s; if (Math.abs(c - m) < dist) { dist = Math.abs(c - m); best = c; } }
    return 440 * Math.pow(2, (best - 69) / 12);
  }

  const choose = (r, pool) => { let t = r() * pool.reduce((a, p) => a + p[1], 0); for (const p of pool) if ((t -= p[1]) < 0) return p; return pool[pool.length - 1]; };
  const between = (r, p, lo, hi) => (p && p.log && lo > 0 ? lo * Math.pow(hi / lo, r()) : lo + (hi - lo) * r());
  const DECAYS = ['decay', 'bodyDecay', 'noiseDecay', 'tailDecay', 'blipDecay'];

  /** one sound's settings: the engine, its settings and effects, and the seed it renders with */
  function planSound(r, padId, style, effects, tune) {
    const own = S.PAD_DEFAULTS[padId].engine;
    let st = style;
    if (style === 'random') st = ['drums', 'electronic', 'eclectic', 'experimental'][Math.floor(r() * 4)];
    const pool = style === 'random' && r() < 0.15 ? ANY(padId) : POOLS[st][GROUP[padId] || padId];
    const [engine, , set] = choose(r, pool);
    const e = S.engineById(engine), seed = Math.floor(r() * 4294967296), role = ROLES[padId];
    const params = S.roll(engine, S.defaultsFor(padId, engine).params, null, Math.floor(r() * 4294967296), padId);
    const param = id => e.params.find(p => p.id === id);
    if (engine !== own && param('pitch')) params.pitch = S.clampParam(param('pitch'), between(r, param('pitch'), role.pitch[0], role.pitch[1]));
    if (param('decay')) params.decay = S.clampParam(param('decay'), between(r, param('decay'), role.decay[0], role.decay[1]));
    for (const [id, v] of Object.entries(set || {})) {
      const p = param(id); if (!p) continue;
      params[id] = S.clampParam(p, typeof v === 'number' ? v : v.pick ? v.pick[Math.floor(r() * v.pick.length)] : between(r, p, v[0], v[1]));
    }
    // tuned to the pack's key, except the experimental sounds
    if (st !== 'experimental' && tune) for (const p of e.params) if (p.note) params[p.id] = S.clampParam(p, snap(params[p.id], tune.key, tune.scale));
    return { engine, params, fx: planFx(r, effects, st), seed, style: st };
  }
  /** effects for one sound: none, or some of overdrive, crusher and room, more and stronger with each level */
  function planFx(r, level, style) {
    const fx = S.fxDefaults();
    const L = { off: null, low: [0.35, 0.15, 0.2], medium: [0.5, 0.35, 0.35], high: [0.7, 0.6, 0.5] }[level];
    if (!L) return fx;
    const crushChance = L[1] * (style === 'drums' ? 0.5 : style === 'experimental' ? 1.5 : 1);
    const lv = { low: 0, medium: 1, high: 2 }[level];
    if (r() < L[0]) fx.drive = [[0.05, 0.3], [0.1, 0.55], [0.3, 0.9]][lv].reduce((a, b) => a + (b - a) * r());
    if (r() < crushChance) {
      const which = r();
      if (which < 0.6) fx.bits = Math.round([[8, 10], [5, 9], [2, 7]][lv].reduce((a, b) => a + (b - a) * r()));
      if (which > 0.4) { const [lo, hi] = [[12000, 24000], [6000, 18000], [1500, 10000]][lv]; fx.rate = lo * Math.pow(hi / lo, r()); }
    }
    if (r() < L[2]) {
      fx.room = [[0.05, 0.2], [0.1, 0.35], [0.2, 0.6]][lv].reduce((a, b) => a + (b - a) * r());
      fx.roomSize = 0.2 + 0.6 * r();
      const [lo, hi] = [[80, 200], [100, 350], [150, 500]][lv]; fx.roomTime = lo * Math.pow(hi / lo, r());
    }
    return fx;
  }

  /** the plan for a whole pack: 12 pads of sounds (5, or 4 on the analog pads) */
  function plan({ style = 'drums', effects = 'off', seed = 1 } = {}) {
    if (!POOLS[style] && style !== 'random') throw new Error('Unknown style: ' + style);
    const r = rng(seed);
    const tune = { key: Math.floor(r() * 12), scale: SCALES[Math.floor(r() * SCALES.length)] };
    return F.PADS.map((pad, pi) => Array.from({ length: F.STANDARD_COUNTS[pi] }, () => Object.assign(planSound(r, pad.id, style, effects, tune), { w: LENGTH_WEIGHT[pad.id] || 1 })));
  }

  /** a sound with every Decay (and the room's decay) times k: how the pack is fitted to the size limit */
  function shorter(sound, k) {
    const e = S.engineById(sound.engine), params = Object.assign({}, sound.params), fx = Object.assign({}, sound.fx);
    for (const p of e.params) if (DECAYS.includes(p.id)) params[p.id] = S.clampParam(p, params[p.id] * k);
    if (fx.room > 0) fx.roomTime = S.clampParam(S.FX.find(p => p.id === 'roomTime'), fx.roomTime * k);
    if (sound.engine === 'blips') params.steps = S.clampParam(e.params.find(p => p.id === 'steps'), Math.max(1, Math.floor(params.steps * k)));
    return Object.assign({}, sound, { params, fx });
  }

  // the longest each pad's decays may grow to when a pack has room to spare (ms): closed hats stay closed, rims and claps snappy; the
  // ringing pads take most of the room (the unit's Decay can shorten any sound as it plays)
  const GROW_CEIL = { chh: 200, rim: 250, clap: 700, snare: 900, cowbell: 900, tom1: 1400, tom2: 1600, kick1: 1500, kick2: 1800, ohh: 1600, ride: 2048, cymbal: 2048 };
  /** a planned sound with every Decay (and the room's decay) times k (k >= 1), each held to its pad's ceiling and never below where it was */
  function longer(sound, k, padId) {
    const e = S.engineById(sound.engine), params = Object.assign({}, sound.params), fx = Object.assign({}, sound.fx), ceil = GROW_CEIL[padId] || 2048;
    for (const p of e.params) if (DECAYS.includes(p.id)) params[p.id] = S.clampParam(p, Math.max(sound.params[p.id], Math.min(sound.params[p.id] * k, ceil)));
    if (fx.room > 0) fx.roomTime = S.clampParam(S.FX.find(p => p.id === 'roomTime'), Math.max(sound.fx.roomTime, Math.min(sound.fx.roomTime * k, ceil)));
    return Object.assign({}, sound, { params, fx });
  }
  const FILL = { target: 0.92, lo: 0.88, hi: 0.95 }; // the share of the size limit a pack aims at, and the band that is near enough

  /**
   * Make the pack: plan it, render every sound and fit them in `limit` bytes (the library's size limit). Sizes are the sounds as the
   * pack will hold them: lengthOf(samples) (the page passes its own trim), or their whole length.
   * - Grow, when the pack is well under the limit (below 88 %): every sound's decays times one factor k, each held to its pad's ceiling
   *   (GROW_CEIL), rendered again and measured, k searched (up to 5 rounds) to land at about 92 %; the best round under the limit is kept.
   * - Shrink, while the pack is too big: the sounds longer than the length they would have to be cut to get shorter decays and are made
   *   again (up to 4 rounds); any still too long after that are cut with a fade.
   * Returns { pads: [[{ engine, params, fx, seed, style, w, src }]], key, scale, shortened, cut, grown (k), fill (0-1) }.
   * onProgress(done, total) is awaited after each sound, so a page can show progress and stay responsive.
   */
  async function make({ style = 'drums', effects = 'off', seed = 1, limit = 782948, onProgress, lengthOf } = {}) {
    const pads = plan({ style, effects, seed });
    const all = pads.flat(), total = all.length;
    pads.forEach((sounds, pi) => sounds.forEach(s => { s.pad = F.PADS[pi].id; }));
    const budget = Math.floor((limit - F.librarySize(all.map(() => 0)) - total - 8) * 2 / 3); // frames (12 bits each, 2 frames in 3 bytes)
    let done = 0;
    const keyOf = s => JSON.stringify([s.params, s.fx]);
    const renderOne = async s => {
      s.src = S.render(s.engine, s.params, s.seed, s.fx); s.len = lengthOf ? lengthOf(s.src) : s.src.length; s.key = keyOf(s);
      done++; if (onProgress) await onProgress(done, total);
    };
    for (const s of all) await renderOne(s);
    const used = () => all.reduce((a, s) => a + s.len, 0);

    // grow: the planned sounds, longer by k, made again where they changed
    let grown = 1;
    if (used() < FILL.lo * budget) {
      const planned = all.map(s => ({ engine: s.engine, params: s.params, fx: s.fx }));
      const tryK = async k => {
        for (let i = 0; i < all.length; i++) {
          const n = longer(planned[i], k, all[i].pad); Object.assign(all[i], { params: n.params, fx: n.fx });
          if (keyOf(all[i]) !== all[i].key) await renderOne(all[i]);
        }
        return used();
      };
      let lo = { k: 1, t: used() }, hi = null, best = lo, k = Math.min(16, FILL.target * budget / lo.t);
      for (let round = 0; round < 5; round++) {
        const t = await tryK(k);
        if (t <= budget && t > best.t) best = { k, t };
        if (t >= FILL.lo * budget && t <= FILL.hi * budget) break;
        if (t < FILL.lo * budget) { if (t < lo.t * 1.01 && !hi) break; lo = { k, t }; } else hi = { k, t }; // nothing grows any more (all at their ceilings): stop
        // the next k: in proportion while nothing has overshot, then between the two (in ratios)
        const next = hi ? Math.exp(Math.log(lo.k) + (Math.log(hi.k) - Math.log(lo.k)) * Math.min(0.9, Math.max(0.1, (FILL.target * budget - lo.t) / (hi.t - lo.t))))
          : Math.min(64, k * FILL.target * budget / t);
        if (Math.abs(next / k - 1) < 0.01) break;
        k = next;
      }
      if (best.k !== k || used() > budget) await tryK(best.k); // back to the best round under the limit
      grown = best.k;
    }

    // shrink: while the pack is too big
    const cap = () => { // the longest a sound can be (times its pad's weight) so that all fit
      if (used() <= budget) return Infinity;
      let lo = 0, hi = S.MAX_FRAMES;
      while (hi - lo > 1) { const c = (lo + hi) >> 1; if (all.reduce((a, s) => a + Math.min(s.len, Math.floor(c * s.w)), 0) <= budget) lo = c; else hi = c; }
      return lo;
    };
    const shortened = new Set();
    for (let round = 0; round < 4; round++) {
      const c = cap(); if (c === Infinity) break;
      const long = all.filter(s => s.len > Math.floor(c * s.w));
      for (const s of long) { const n = shorter(s, Math.max(0.2, Math.floor(c * s.w) / s.len * 0.97)); Object.assign(s, { params: n.params, fx: n.fx }); shortened.add(s); }
      for (const s of long) await renderOne(s);
    }
    let cut = 0;
    const c = cap();
    if (c !== Infinity) for (const s of all) if (s.len > Math.floor(c * s.w)) { // the last resort: cut with a fade
      const m = Math.floor(c * s.w), x = s.src.slice(0, m), n = Math.min(m, Math.round(0.08 * S.RATE));
      for (let i = 0; i < n; i++) x[m - n + i] *= 0.5 + 0.5 * Math.cos(Math.PI * (i + 1) / n);
      s.src = x; s.len = lengthOf ? lengthOf(x) : x.length; s.cut = true; cut++;
    }
    for (const s of all) { delete s.key; delete s.len; delete s.pad; }
    const fill = F.librarySize(all.map(s => lengthOf ? lengthOf(s.src) : s.src.length)) / limit;
    const NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'], SCALE = ['minor pentatonic', 'major pentatonic', 'dorian', 'phrygian', 'lydian'];
    const tune = rng(seed); const key = Math.floor(tune() * 12), scale = Math.floor(tune() * SCALES.length);
    return { pads, key: NOTE[key], scale: SCALE[scale], shortened: shortened.size, cut, grown, fill };
  }

  return { STYLES, EFFECTS, ROLES, POOLS, GROW_CEIL, plan, make, shorter, longer, snap };
});
