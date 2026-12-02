// Tests for js/synth.js (the sound generator). Run: node --test test/synth.test.js
const test = require('node:test');
const assert = require('node:assert');
const H = require('../js/synth.js'), S = H.create(32000, { profile: 'uno' }); // the shared generator's UNO profile
const F = require('../js/format.js');

const PADS = F.PADS.map(p => p.id);
// the share of a sound's energy in a band (Hz), from a plain DFT over its first 4096 samples
function bandShare(x, lo, hi) {
  const n = Math.min(4096, x.length);
  let inBand = 0, all = 0;
  for (let k = 1; k < n / 2; k++) {
    let re = 0, im = 0; const w = 2 * Math.PI * k / n;
    for (let i = 0; i < n; i++) { re += x[i] * Math.cos(w * i); im -= x[i] * Math.sin(w * i); }
    const e = re * re + im * im, f = k * S.RATE / n;
    all += e; if (f >= lo && f < hi) inBand += e;
  }
  return inBand / all;
}

test('every pad has a starting sound, and every engine is offered on every pad, its own first', () => {
  for (const id of PADS) {
    const d = S.defaultsFor(id), list = S.enginesFor(id).map(e => e.id);
    assert.ok(S.engineById(d.engine), id);
    assert.strictEqual(list[0], d.engine, id);
    assert.deepStrictEqual([...list].sort(), S.ENGINES.map(e => e.id).sort(), id);
    for (const p of S.engineById(d.engine).params) assert.ok(d.params[p.id] >= p.min && d.params[p.id] <= p.max, id + ' ' + p.id);
  }
  for (const e of S.ENGINES) {
    assert.ok(!/\d{3}|\b(TR|CR|DR|LinnDrum|Roland|Korg|Yamaha|Simmons)\b/i.test(e.name + ' ' + e.about), 'no product names: ' + e.name);
    for (const p of e.params) { assert.ok(p.min < p.max && p.def >= p.min && p.def <= p.max, e.id + ' ' + p.id); if (p.roll) assert.ok(p.roll[0] >= p.min && p.roll[1] <= p.max && p.roll[0] < p.roll[1], e.id + ' ' + p.id + ' roll'); }
  }
});

test('every engine on every pad: a sound that fits the unit (1 to 65535 frames, finite, peak -1 dB, not silent), the same every time', () => {
  for (const id of PADS) for (const e of S.enginesFor(id)) {
    const d = S.defaultsFor(id, e.id), a = S.render(d.engine, d.params, 42), b = S.render(d.engine, d.params, 42), c = S.render(d.engine, d.params, 43);
    const at = id + ' ' + e.id;
    assert.ok(a.length >= 32 && a.length <= S.MAX_FRAMES, at + ' length ' + a.length);
    let peak = 0, sq = 0; for (const v of a) { assert.ok(Number.isFinite(v), at); peak = Math.max(peak, Math.abs(v)); sq += v * v; }
    assert.ok(Math.abs(peak - 0.891) < 0.001, at + ' peak ' + peak);
    assert.ok(Math.sqrt(sq / a.length) > 0.005, at + ' not silent');
    assert.deepStrictEqual(a, b, at + ' same seed, same sound');
    if (/hat|cymbal|snare|clap|kick|tom|rim/.test(e.id)) assert.ok(a.some((v, i) => v !== c[i]) || a.length !== c.length, at + ' another seed changes the noise');
  }
});

test('the sounds are where they belong: kicks low, hats and cymbals high, the decay sets the length', () => {
  const d = id => S.defaultsFor(id), r = id => S.render(d(id).engine, d(id).params, 7);
  assert.ok(bandShare(r('kick1'), 20, 200) > 0.7, 'kick 1 mostly below 200 Hz');
  assert.ok(bandShare(r('kick2'), 20, 200) > 0.7, 'kick 2 mostly below 200 Hz');
  assert.ok(bandShare(r('chh'), 4000, 16000) > 0.7, 'closed hat mostly above 4 kHz');
  assert.ok(bandShare(r('cymbal'), 3000, 16000) > 0.6, 'cymbal mostly above 3 kHz');
  assert.ok(bandShare(r('tom2'), 60, 400) > 0.6, 'tom 2 mostly 60-400 Hz');
  assert.ok(r('ohh').length > 4 * r('chh').length, 'the open hat rings much longer than the closed one');
  const long = S.render('cymbal', { decay: 2048 }, 1);
  assert.strictEqual(long.length, S.MAX_FRAMES, 'a cymbal longer than 2.048 s is cut at the limit');
  assert.ok(Math.abs(long[long.length - 1]) < 0.01, 'and faded out, not stopped dead');
});

test('the 128 kHz -> 32 kHz filter keeps 1-12 kHz and removes what 32 kHz cannot hold (above 16 kHz, at least 70 dB down)', () => {
  const tone = f => { const x = new Float64Array(S.FS / 10); for (let i = 0; i < x.length; i++) x[i] = Math.sin(2 * Math.PI * f * i / S.FS); return x; };
  const rms = y => { let s = 0, n = 0; for (let i = 500; i < y.length - 500; i++) { s += y[i] * y[i]; n++; } return Math.sqrt(s / n) * Math.SQRT2; };
  for (const f of [1000, 5000, 12000]) assert.ok(Math.abs(rms(S.decimate(tone(f))) - 1) < 0.01, f + ' Hz passes');
  for (const f of [16500, 20000, 40000]) assert.ok(rms(S.decimate(tone(f))) < Math.pow(10, -70 / 20), f + ' Hz removed: ' + rms(S.decimate(tone(f))));
});

test('roll: locked settings stay, the others move inside their ranges, the same seed rolls the same', () => {
  for (const e of S.ENGINES) {
    const d = S.defaultsFor('kick1', e.id).params, locks = new Set([e.params[0].id]);
    const a = S.roll(e.id, d, locks, 99), b = S.roll(e.id, d, locks, 99);
    assert.deepStrictEqual(a, b, e.id);
    assert.strictEqual(a[e.params[0].id], d[e.params[0].id], e.id + ' locked');
    for (const p of e.params) { assert.ok(a[p.id] >= p.min && a[p.id] <= p.max, e.id + ' ' + p.id); if (p.step === 1) assert.strictEqual(a[p.id] % 1, 0); }
  }
  const t1 = S.roll('tom', S.defaultsFor('tom1').params, null, 5, 'tom1').pitch, t2 = S.roll('tom', S.defaultsFor('tom2').params, null, 5, 'tom2').pitch;
  assert.ok(t1 >= 140 && t1 <= 260 && t2 >= 80 && t2 <= 160, 'Tom 1 rolls higher than Tom 2: ' + t1 + ' ' + t2);
});

test('settings out of range or missing are taken back into range or to the defaults', () => {
  const a = S.render('kick', { pitch: 9999, decay: -5, nonsense: 3 }, 1), b = S.render('kick', { pitch: 120, decay: 80 }, 1);
  assert.deepStrictEqual(a, b);
  assert.throws(() => S.render('nope', {}, 1));
});

test('Drive rises smoothly from 0 (a little drive changes the sound a little) and never keeps the tail from dying away (the user\'s test, 2026-11-28)', () => {
  const squareness = x => { const n = Math.round(0.1 * S.RATE); let sq = 0; for (let i = 0; i < n; i++) sq += x[i] * x[i]; return Math.sqrt(sq / n) / 0.891; };
  for (const id of ['boom', 'kick', 'snare']) {
    const at = d => S.render(id, Object.assign({}, S.defaultsFor('kick1', id).params, { drive: d }), 3);
    const steps = [0, 0.002, 0.05, 0.25, 0.5, 0.75, 1].map(d => squareness(at(d)));
    assert.ok(steps[1] - steps[0] < 0.005 && steps[2] - steps[0] < 0.03, id + ': the first steps of Drive are gentle ' + steps.map(v => v.toFixed(3)));
    for (let i = 1; i < steps.length; i++) assert.ok(steps[i] >= steps[i - 1] - 1e-6, id + ': more drive, more saturation ' + steps.map(v => v.toFixed(3)));
    for (const d of [0.002, 0.5, 1]) {
      const x = at(d), tail = Math.max(...Array.from(x.subarray(x.length - 160), Math.abs));
      assert.ok(tail < 0.01 && Math.abs(x[x.length - 1]) < 1e-3, id + ' drive ' + d + ': the tail dies away (last 5 ms peak ' + tail + ') and ends on zero');
    }
  }
});

test('the character engines: grouped, named choices in whole steps, pitches with note names', () => {
  assert.deepStrictEqual(S.GROUPS, ['Drums', 'FM', 'Modelled', 'Modular / FX']); // as in Hit Foundry (2026-12-02): the chip and the voice under Modular / FX
  for (const g of S.GROUPS) assert.ok(S.ENGINES.some(e => e.group === g), g);
  assert.strictEqual(S.ENGINES.length, 19);
  for (const e of S.ENGINES) for (const p of e.params) if (p.labels) { assert.strictEqual(p.labels.length, p.max - p.min + 1, e.id + ' ' + p.id); assert.strictEqual(p.step, 1); }
  assert.deepStrictEqual(S.noteName(440), { name: 'A4', cents: 0 });
  assert.strictEqual(S.noteName(261.63).name, 'C4');
  assert.strictEqual(S.noteName(55).name, 'A1');
  // every named choice of every engine renders
  for (const e of S.ENGINES) for (const p of e.params.filter(q => q.labels)) for (let v = p.min; v <= p.max; v++) {
    const x = S.render(e.id, { [p.id]: v }, 2);
    assert.ok(x.length > 32 && x.every(Number.isFinite) && x.some(y => Math.abs(y) > 0.5), e.id + ' ' + p.id + ' = ' + p.labels[v - p.min]);
  }
  // blips: the same seed, the same notes; another seed, other notes
  assert.deepStrictEqual(S.render('blips', {}, 1), S.render('blips', {}, 1));
  assert.notDeepStrictEqual(S.render('blips', {}, 1), S.render('blips', {}, 2));
});

test('effects: off by default (the same sound), the crusher holds samples and cuts the bits, the room lengthens the sound', () => {
  const plain = S.render('tom', {}, 4);
  assert.deepStrictEqual(S.render('tom', {}, 4, S.fxDefaults()), plain, 'all effects at their defaults change nothing');
  assert.ok(!S.fxOn(S.fxDefaults()) && S.fxOn({ bits: 8 }) && S.fxOn({ room: 0.1 }) && S.fxOn({ rate: 8000 }) && S.fxOn({ drive: 0.2 }));
  const bits = S.render('tom', {}, 4, { bits: 2 });
  assert.ok(new Set(Array.from(bits, v => v.toFixed(5))).size <= 5, '2 bits: at most 5 levels');
  const held = S.render('tom', {}, 4, { rate: 1000 });
  let runs = 0; for (let i = 1; i < held.length; i++) if (held[i] !== held[i - 1]) runs++;
  assert.ok(Math.abs(held.length / (runs + 1) - 32) < 1, '1 kHz: each sample held 32 times at 32 kHz (' + (held.length / (runs + 1)).toFixed(2) + ')');
  const wet = S.render('tom', {}, 4, { room: 0.5, roomTime: 300 });
  assert.ok(Math.abs(wet.length - plain.length - 0.3 * S.RATE) < 2, 'the room adds its decay to the length: ' + (wet.length - plain.length));
  const warm = S.render('tom', {}, 4, { drive: 0.7 });
  assert.ok(warm.length === plain.length && warm.some((v, i) => Math.abs(v - plain[i]) > 0.05), 'overdrive changes the sound');
  const longRoom = S.render('cymbal', { decay: 2048 }, 1, { room: 1, roomTime: 800 });
  assert.ok(longRoom.length === S.MAX_FRAMES && Math.abs(longRoom[longRoom.length - 1]) < 1e-3, 'never longer than 2.048 s, and still ends on zero');
});

test('formant voice: the vowels have their formants, the consonants come first, a whisper has no pitch', () => {
  // the level of the harmonics of a steady 100 Hz buzz: around a vowel's second formant they are much louder than away from it
  const level = (x, hz) => { const a = x.subarray(3200, 3200 + 16000), w = 2 * Math.PI * hz / S.RATE; let re = 0, im = 0; for (let i = 0; i < a.length; i++) { re += a[i] * Math.cos(w * i); im -= a[i] * Math.sin(w * i); } return Math.hypot(re, im); };
  const vowel = v => S.render('voice', { vowel: v, toVowel: v, pitch: 100, drop: 0, vibrato: 0, human: 0, breath: 0, decay: 2000 }, 1);
  const eee = vowel(4), ooo = vowel(0), ahh = vowel(2);
  assert.ok(level(eee, 2300) > 10 * level(ooo, 2300), 'Eee has a high second formant (2300 Hz), Ooo does not');
  assert.ok(level(ahh, 700) > 3 * level(eee, 700), 'Ahh has a high first formant (700 Hz), Eee a low one');
  // a consonant in front: S starts with hiss above 4 kHz before the voice
  const s = S.render('voice', { consonant: 8, decay: 300 }, 1), plain = S.render('voice', { consonant: 0, decay: 300 }, 1);
  assert.ok(s.length > plain.length + 0.1 * S.RATE, 'S comes before the vowel: ' + s.length + ' vs ' + plain.length);
  const hiFirst = bandShare(s.subarray(0, 4096), 4000, 16000);
  assert.ok(hiFirst > 0.6, 'the start of "S…" is mostly above 4 kHz: ' + hiFirst.toFixed(2));
  // a whisper: breath 1, no buzz at the pitch
  const whisper = S.render('voice', { breath: 1, pitch: 100, vowel: 2, toVowel: 2, drop: 0, vibrato: 0, human: 0, decay: 2000 }, 1);
  assert.ok(level(whisper, 100) * 5 < level(ahh, 100) * (Math.max(...whisper.map(Math.abs)) / Math.max(...ahh.map(Math.abs))), 'a whisper has (almost) nothing at the pitch');
});

test('js/synth.js is Hit Foundry’s generator, copied by its tools/sync-generator.js, and not edited here', () => {
  const fs = require('fs'), path = require('path'), crypto = require('crypto');
  const text = fs.readFileSync(path.join(__dirname, '..', 'js', 'synth.js'), 'utf8'), lines = text.split('\n');
  assert.match(lines[0], /^\/\/ GENERATED: a copy of Hit Foundry's js\/synth\.js/, 'the header says where it came from');
  const m = /^\/\/ sha256 of the rest of this file: ([0-9a-f]{64})$/.exec(lines[3]);
  assert.ok(m, 'the checksum line');
  const body = lines.slice(4).join('\n');
  assert.strictEqual(crypto.createHash('sha256').update(body).digest('hex'), m[1], 'not edited by hand: change Hit Foundry’s js/synth.js and run its tools/sync-generator.js');
  // beside Hit Foundry (as on the development machine): the copy is its current file
  const hf = path.join(__dirname, '..', '..', 'hit-foundry', 'js', 'synth.js');
  if (fs.existsSync(hf)) assert.strictEqual(body, fs.readFileSync(hf, 'utf8'), 'the same as Hit Foundry’s: run its tools/sync-generator.js');
});
