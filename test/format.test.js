// Round-trip tests against real sound packs.
// Run: node --test test/        (packs are looked for in UNO_PACKS_DIR, default ../uno-drum-utils-v0.2.0)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const F = require('../js/format.js');

const PACKS_DIR = process.env.UNO_PACKS_DIR || path.join(__dirname, '..', '..', 'uno-drum-utils-v0.2.0');
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const all = fs.existsSync(PACKS_DIR) ? walk(PACKS_DIR).filter(f => f.toLowerCase().endsWith('.dfu')) : [];
// Packs built by IK's own tool (have the leaked-path junk or are the factory/anthology sets)
const isOfficial = f => /Anthology|STG_Soundlabs_lib|DMX_Krew_lib|Uno_Drum_lib\.dfu|UNO_Factory_Sound_Content/.test(f);
const broken = f => /[\\/]uno_drum\.dfu$/.test(f); // user's 2024 hand-assembled experiment (known bad CRC)

test('12-bit pack/unpack round-trips every value', () => {
  const vals = new Int16Array(4097);
  for (let i = 0; i < 4096; i++) vals[i] = i - 2048;
  vals[4096] = 1234; // odd count exercises the half-group tail
  assert.deepStrictEqual(F.unpack12(F.pack12(vals), vals.length), vals);
});

test('CRC reference values', () => {
  const s = Uint8Array.from(Buffer.from('123456789'));
  assert.strictEqual(F.crc32mpeg2(s), 0x0376E6E7); // CRC-32/MPEG-2 check value
  assert.strictEqual(F.crc32(s), 0xCBF43926);      // CRC-32 check value
});

test('found sound packs to test against', () => {
  assert.ok(all.length > 0, 'no .dfu files found under ' + PACKS_DIR);
});

for (const file of all.filter(f => !broken(f))) {
  const rel = path.relative(PACKS_DIR, file);
  test('round-trip ' + rel, () => {
    const bytes = new Uint8Array(fs.readFileSync(file));
    const pack = F.openPack(bytes);
    assert.ok(pack.crc.ok, 'library CRC');
    assert.ok(pack.dfu.crcOk, 'dfu CRC');
    const rebuilt = F.buildLibrary(pack.pads);
    const original = pack.dfu.images[0].elements[0].data;
    if (isOfficial(file)) {
      // IK-built packs: library must be byte-identical
      assert.strictEqual(rebuilt.length, original.length, 'length');
      assert.ok(Buffer.from(rebuilt).equals(Buffer.from(original)), 'library bytes identical');
      // and the container identical too, apart from the junk IK leaves after the target name
      // (IK typed the suffix IDs by hand: most say 1963, Anthology 4/5 say 1968, STG says ST's 0483)
      const dfu = F.buildDfu(rebuilt, { vid: pack.dfu.suffix.vid, pid: pack.dfu.suffix.pid, bcdDevice: pack.dfu.suffix.bcdDevice, name: pack.dfu.images[0].name });
      const a = Buffer.from(dfu), b = Buffer.from(bytes);
      assert.strictEqual(a.length, b.length);
      assert.ok(a.subarray(0, 22).equals(b.subarray(0, 22)) && a.subarray(277, a.length - 4).equals(b.subarray(277, b.length - 4)), 'dfu framing identical');
    } else {
      // mungewell-built packs: same audio, but his tool zero-fills to a fixed size and leaves junk in spare nibbles
      const again = F.parseLibrary(rebuilt);
      assert.deepStrictEqual(again.counts, pack.counts);
      again.pads.forEach((pad, i) => pad.forEach((s, j) => assert.deepStrictEqual(s.frames, pack.pads[i][j].frames)));
    }
  });
}

test('built DFU re-opens with valid CRCs and requested USB IDs', () => {
  const pads = F.STANDARD_COUNTS.map(c => Array.from({ length: c }, (_, k) => ({ frames: Int16Array.from({ length: 1000 + k }, (_, i) => Math.round(2000 * Math.sin(i / 7))) })));
  const lib = F.buildLibrary(pads);
  const dfu = F.buildDfu(lib, { pid: 0x0049 });
  const back = F.openPack(dfu);
  assert.ok(back.crc.ok && back.dfu.crcOk);
  assert.strictEqual(back.dfu.suffix.pid, 0x0049);
  assert.strictEqual(back.dfu.suffix.vid, 0x1963);
  assert.strictEqual(back.dfu.images[0].alt, 1);
  assert.strictEqual(back.dfu.images[0].elements[0].address, 0x08040000);
  assert.strictEqual(lib.length, F.librarySize(pads.flat().map(s => s.frames.length)));
});

test('size limits are enforced', () => {
  const big = F.STANDARD_COUNTS.map(c => Array.from({ length: c }, () => ({ frames: new Int16Array(65535) })));
  assert.throws(() => F.buildLibrary(big), /limit/);
  assert.throws(() => F.buildLibrary(F.STANDARD_COUNTS.map(() => [{ frames: new Int16Array(65536) }])), /longer/);
});

test('factory library is recognised by fingerprint; edited or wrong files are not', () => {
  const lib = (f) => F.libraryBytes(new Uint8Array(fs.readFileSync(f)));
  // Third-party installers also ship a file called Uno_Drum_lib.dfu; only IK's own is the factory library.
  const factory = all.filter(f => /UNO_Factory_Sound_Content|Factory Sound Content Installer|[\\/]dfu[\\/]Uno_Drum_lib\.dfu$/.test(f));
  assert.ok(factory.length > 0, 'factory pack not found');
  for (const f of factory) assert.ok(F.isFactoryLibrary(lib(f)), f);
  for (const f of all.filter(f => /Anthology|STG_Soundlabs_lib|DMX_Krew_lib/.test(path.basename(f)))) assert.ok(!F.isFactoryLibrary(lib(f)), f);
  const edited = Uint8Array.from(lib(factory[0]));
  edited[1000] ^= 1;
  assert.ok(!F.isFactoryLibrary(edited), 'one flipped bit must not match');
  assert.ok(!F.isFactoryLibrary(edited.subarray(0, edited.length - 4)), 'truncated must not match');
});

test('libraryBytes accepts .dfu and raw libraries and rejects other files', () => {
  const pads = F.STANDARD_COUNTS.map(c => Array.from({ length: c }, () => ({ frames: new Int16Array(100) })));
  const raw = F.buildLibrary(pads);
  assert.deepStrictEqual(F.libraryBytes(F.buildDfu(raw)), raw);
  assert.deepStrictEqual(F.libraryBytes(raw), raw);
  assert.throws(() => F.libraryBytes(new Uint8Array(100)));
});
