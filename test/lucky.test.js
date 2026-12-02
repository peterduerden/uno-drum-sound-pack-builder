// Tests for js/lucky.js (🎲 Feeling Lucky: a whole pack of generated sounds). Run: node --test test/lucky.test.js
const test = require('node:test');
const assert = require('node:assert');
const L = require('../js/lucky.js');
const S = require('../js/synth.js').create(32000, { profile: 'uno' });
const F = require('../js/format.js');

const LIMIT = 782948;
const STYLES = L.STYLES.map(s => s.id), EFFECTS = L.EFFECTS.map(x => x.id);

test('every style has a pool for every pad, of engines that exist, with settings they have', () => {
  for (const [style, pools] of Object.entries(L.POOLS)) for (const pad of F.PADS) {
    const pool = pools[{ tom1: 'tom', tom2: 'tom', chh: 'hat', ohh: 'hat' }[pad.id] || pad.id];
    assert.ok(pool && pool.length, style + ' ' + pad.id);
    for (const [engine, weight, set] of pool) {
      const e = S.engineById(engine);
      assert.ok(e && weight > 0, style + ' ' + pad.id + ' ' + engine);
      for (const id of Object.keys(set || {})) assert.ok(e.params.some(p => p.id === id), style + ' ' + pad.id + ' ' + engine + ' has ' + id);
    }
  }
  for (const s of L.STYLES) assert.ok(!/\d{3}|\b(TR|CR|DR|Roland|Korg|Yamaha|Linn)\b/i.test(s.name + ' ' + s.about), 'no product names: ' + s.name);
});

test('a plan: 54 sounds in the standard layout, settings in range, the same seed gives the same plan', () => {
  for (const style of STYLES) {
    const a = L.plan({ style, effects: 'medium', seed: 9 }), b = L.plan({ style, effects: 'medium', seed: 9 }), c = L.plan({ style, effects: 'medium', seed: 10 });
    assert.deepStrictEqual(a.map(p => p.length), F.STANDARD_COUNTS, style);
    assert.strictEqual(a.flat().length, 54);
    assert.deepStrictEqual(a, b, style + ' same seed');
    assert.notDeepStrictEqual(a, c, style + ' another seed');
    for (const s of a.flat()) {
      const e = S.engineById(s.engine);
      for (const p of e.params) assert.ok(s.params[p.id] >= p.min && s.params[p.id] <= p.max, style + ' ' + s.engine + ' ' + p.id + ' = ' + s.params[p.id]);
      for (const p of S.FX) assert.ok(s.fx[p.id] >= p.min && s.fx[p.id] <= p.max, style + ' fx ' + p.id);
    }
  }
});

test('effects: Off leaves every sound dry, more effects at each level', () => {
  const count = fx => L.plan({ style: 'random', effects: fx, seed: 3 }).flat().filter(s => S.fxOn(s.fx)).length;
  assert.strictEqual(count('off'), 0);
  const n = EFFECTS.slice(1).map(count);
  assert.ok(n[0] > 0 && n[0] < n[1] && n[1] < n[2], 'low < medium < high: ' + n);
});

test('the pads keep their roles: kicks low, closed hats short, cymbals longer than hats', () => {
  for (const style of STYLES) {
    const p = L.plan({ style, seed: 21 });
    const at = id => p[F.PADS.findIndex(x => x.id === id)];
    for (const s of at('kick1').concat(at('kick2'))) if (s.params.pitch != null) assert.ok(s.params.pitch <= 90, style + ' kick ' + s.engine + ' ' + s.params.pitch);
    for (const s of at('chh')) if (s.params.decay != null) assert.ok(s.params.decay <= 140, style + ' closed hat ' + s.engine + ' ' + s.params.decay);
  }
  const tuned = L.plan({ style: 'eclectic', seed: 5 }).flat().filter(s => s.style !== 'experimental');
  for (const s of tuned) for (const p of S.engineById(s.engine).params) if (p.note && s.params[p.id] > p.min && s.params[p.id] < p.max) {
    const m = 69 + 12 * Math.log2(s.params[p.id] / 440);
    assert.ok(Math.abs(m - Math.round(m)) < 1e-6, 'eclectic pitches are on notes: ' + s.engine + ' ' + s.params[p.id]);
  }
});

test('the whole pack is made and fits the size limit, for every style, with the most effects (the longest sounds)', async () => {
  for (const style of STYLES) {
    const k = await L.make({ style, effects: 'high', seed: 77, limit: LIMIT });
    const all = k.pads.flat(), size = F.librarySize(all.map(s => s.src.length));
    assert.ok(size <= LIMIT, style + ' ' + size);
    for (const s of all) {
      assert.ok(s.src.length >= 32 && s.src.length <= S.MAX_FRAMES && s.src.every(Number.isFinite), style + ' ' + s.engine);
      assert.ok(Math.abs(s.src[s.src.length - 1]) < 0.01, style + ' ' + s.engine + ' ends on zero');
      if (!s.cut) assert.deepStrictEqual(S.render(s.engine, s.params, s.seed, s.fx), s.src, style + ' ' + s.engine + ': its settings make the same sound again');
    }
  }
  const a = await L.make({ style: 'drums', seed: 4 }), b = await L.make({ style: 'drums', seed: 4 });
  assert.deepStrictEqual(a.pads.flat().map(s => s.src), b.pads.flat().map(s => s.src), 'the same seed, the same pack');
  const small = await L.make({ style: 'eclectic', seed: 4, limit: 400000 });
  assert.ok(F.librarySize(small.pads.flat().map(s => s.src.length)) <= 400000, 'a smaller limit is kept too');
});

test('a pack fills the size limit well (at least 85 %, about 92 % or more on average), measured as the page stores the sounds (trimmed)', async () => {
  const A = require('../js/audio.js').UnoAudio;
  const settings = { normalize: true, normalizeDb: -3, trimStart: true, trimEnd: true, trimDb: -60, maxSeconds: 2.048 }; // a new slot's (the page's defaults)
  const lengthOf = src => A.processSignal(src, settings).data.length, fills = [];
  for (const style of STYLES) for (const effects of ['off', 'high']) {
    const k = await L.make({ style, effects, seed: 31, limit: LIMIT, lengthOf });
    const size = F.librarySize(k.pads.flat().map(s => lengthOf(s.src)));
    assert.ok(size <= LIMIT, style + ' ' + effects + ' fits: ' + size);
    assert.ok(size / LIMIT >= 0.85 && Math.abs(k.fill - size / LIMIT) < 1e-9, style + ' ' + effects + ' fill ' + (100 * size / LIMIT).toFixed(1) + ' %');
    for (const s of k.pads[F.PADS.findIndex(p => p.id === 'chh')]) if (s.params.decay != null) assert.ok(s.params.decay <= 200, 'closed hats stay closed: ' + s.params.decay);
    fills.push(size / LIMIT);
  }
  const mean = fills.reduce((a, b) => a + b) / fills.length;
  assert.ok(mean >= 0.92, 'average fill ' + (100 * mean).toFixed(1) + ' %');
  // growing: a longer sound never gets a shorter decay, and a closed hat is held to 200 ms
  const hat = { engine: 'hat', params: Object.assign({}, S.defaultsFor('chh').params, { decay: 60 }), fx: S.fxDefaults() };
  assert.strictEqual(L.longer(hat, 10, 'chh').params.decay, 200, 'held to the ceiling');
  assert.strictEqual(L.longer(Object.assign({}, hat, { params: Object.assign({}, hat.params, { decay: 300 }) }), 2, 'chh').params.decay, 300, 'never shorter than it was');
});
