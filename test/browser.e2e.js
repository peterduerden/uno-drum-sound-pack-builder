// End-to-end test of the web UI in headless Chrome/Edge via the DevTools protocol (no dependencies).
// Usage: node test/browser.e2e.js [path-to-a-pack.dfu] [path-to-an-audio-file]
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('../js/format.js');

const ROOT = path.join(__dirname, '..');
const PACK = process.argv[2] || path.join(ROOT, '..', 'uno-drum-utils-v0.2.0', 'dfu', 'Uno_Drum_lib.dfu');
const AUDIO = process.argv[3] || path.join(ROOT, '..', 'uno-drum-utils-v0.2.0', 'wav_pack', '44100.wav');
const BROWSERS = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const browserPath = process.env.BROWSER || BROWSERS.find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, msg) => { console.log((ok ? '  ok   ' : '  FAIL ') + msg); if (!ok) failures++; };

async function main() {
  if (!browserPath) throw new Error('No Chrome/Edge found; set BROWSER=path');
  const server = spawn(process.execPath, [path.join(ROOT, 'serve.js'), '8765'], { stdio: 'ignore' });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'unodrum-e2e-'));
  const browser = spawn(browserPath, ['--headless=new', '--mute-audio', '--remote-debugging-port=9333', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--window-size=1400,1800', 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:9333/json/list')).json(); if (targets.some(t => t.type === 'page')) break; } catch (e) { /* not up yet */ } await sleep(200); }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    let id = 0; const pending = new Map(), handlers = [];
    ws.addEventListener('message', ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); }
      else handlers.forEach(h => h(m));
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };
    const errors = []; let leavePrompts = 0;
    handlers.push(m => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception ? m.params.exceptionDetails.exception.description : m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '));
      if (m.method === 'Page.javascriptDialogOpening' && m.params.type === 'beforeunload') { leavePrompts++; send('Page.handleJavaScriptDialog', { accept: true }); }
    });
    await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable');
    await send('Page.navigate', { url: 'http://localhost:8765/' });
    await sleep(1500);
    // test hooks: auto-accept dialogs, capture downloads
    await evaluate(`window.confirm = () => true; window.alert = m => console.log('ALERT: ' + m);
      window.__dl = []; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__dl.push({ name: this.download, href: this.href }); };`);
    check(errors.length === 0, 'page loads without errors ' + (errors.length ? JSON.stringify(errors) : ''));
    check(await evaluate(`document.querySelectorAll('.pad').length`) === 12, '12 pad cards rendered');
    check(await evaluate(`document.querySelectorAll('.slot:not(.analog)').length`) === 54, '54 sample slots in a new pack');

    // the header, as the UNO Drum Editor's: the logo is the h1's first word (UNO once), then the version; no line under the title;
    // sticky; the logo and the buttons the same height. A screen reader hears the h1 as one title (its accessible name).
    {
      const version = /class="version">(\d+\.\d+)</.exec(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'))[1];
      const d = await send('DOM.getDocument');
      const h1 = (await send('DOM.querySelector', { nodeId: d.root.nodeId, selector: 'header.topbar h1' })).nodeId;
      const name = ((await send('Accessibility.getPartialAXTree', { nodeId: h1, fetchRelatives: false })).nodes.find(n => n.role && n.role.value === 'heading') || {}).name;
      const h = await evaluate(`(() => { const bar = document.querySelector('header.topbar'), H = e => Math.round(e.getBoundingClientRect().height);
        return { text: bar.querySelector('h1').textContent.replace(/\\s+/g, ' '), logoIn: !!bar.querySelector('h1 .logo'), unos: (bar.textContent.match(/UNO/g) || []).length, sub: !!bar.querySelector('.sub'),
          page: document.title, sticky: getComputedStyle(bar).position, heights: [H(bar.querySelector('.logo')), H(document.getElementById('btnNew')), H(document.getElementById('btnHelp')), H(document.getElementById('packName'))], helpW: Math.round(document.getElementById('btnHelp').getBoundingClientRect().width) }; })()`);
      check(h.text === 'UNO Drum Sound Pack Builder ' + version && name && name.value === h.text && h.logoIn && h.unos === 1 && !h.sub && h.page === h.text && h.sticky === 'sticky' && h.heights.every(x => x === 32) && h.helpW === 32,
        'the header: the logo is the title\'s first word (UNO once), then the version, as one title for a screen reader; no line under it; sticky; logo, buttons and pack name 32 px high, Help square: ' + JSON.stringify({ h, name: name && name.value }));
    }

    // 1) open a real pack through the file input
    const doc = await send('DOM.getDocument');
    const q = async sel => (await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel })).nodeId;
    await send('DOM.setFileInputFiles', { nodeId: await q('#fileOpen'), files: [path.resolve(PACK)] });
    await evaluate(`document.getElementById('fileOpen').dispatchEvent(new Event('change'))`);
    await sleep(1500);
    const meter = await evaluate(`document.getElementById('meterText').textContent`);
    check(/604,324/.test(meter), 'opened ' + path.basename(PACK) + ' → meter shows library size: ' + meter.slice(0, 60) + '…');
    check(await evaluate(`[...document.querySelectorAll('.slot .meta')].filter(e => /(new|edited)/.test(e.textContent)).length`) === 0, 'all 54 samples loaded untouched: no "new" or "edited" mark');
    check(await evaluate(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`) === false, 'a pack just opened: leaving the page is not questioned');

    // 2) export unchanged pack -> must equal the original library byte-for-byte
    await evaluate(`document.getElementById('optPid').value = '72'; document.getElementById('optPid').dispatchEvent(new Event('change')); document.getElementById('btnExportDfu').click()`);
    await sleep(300);
    const grab = async i => Buffer.from(await evaluate(`fetch(window.__dl[${i}].href).then(r => r.arrayBuffer()).then(b => { const u = new Uint8Array(b); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); })`), 'base64');
    const exported = F.openPack(new Uint8Array(await grab(0)));
    const orig = F.openPack(new Uint8Array(fs.readFileSync(PACK)));
    check(exported.crc.ok && exported.dfu.crcOk, 'exported .dfu has valid CRCs');
    check(Buffer.from(exported.dfu.images[0].elements[0].data).equals(Buffer.from(orig.dfu.images[0].elements[0].data)), 'export of unmodified pack is byte-identical to the original library');

    // 3) import an audio file into Kick 1 / sound 2 via the real file chooser
    await send('Page.setInterceptFileChooserDialog', { enabled: true });
    const chooser = new Promise(r => handlers.push(m => { if (m.method === 'Page.fileChooserOpened') r(m.params); }));
    await evaluate(`document.querySelectorAll('.slot .btns button[title="Clear (make silent)"]')[30].click()`); // clear kick1 #2 first
    await sleep(200);
    { const m = await evaluate(`document.querySelectorAll('.slot:not(.analog) .meta')[30].textContent`); check(m === 'edited', 'a sound from the pack cleared with ✕ is marked edited: ' + JSON.stringify(m)); }
    check(await evaluate(`(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })()`) === true, 'after a change, the browser asks before leaving the page');
    await evaluate(`document.querySelectorAll('.slot:not(.analog) .mid')[30].click()`);
    const fc = await chooser;
    await send('DOM.setFileInputFiles', { backendNodeId: fc.backendNodeId, files: [path.resolve(AUDIO)] });
    await sleep(1500);
    const kickName = await evaluate(`document.querySelectorAll('.slot:not(.analog) .name')[30].textContent`);
    check(kickName === path.basename(AUDIO), 'audio imported into Kick 1 / 2: ' + kickName);
    const kickMeta = await evaluate(`document.querySelectorAll('.slot:not(.analog) .meta')[30].textContent`);
    check(/\d\.\d{3} s/.test(kickMeta), 'imported sample shows duration: ' + kickMeta);

    // 4) open the editor, change gain, apply
    await evaluate(`document.querySelectorAll('.slot:not(.analog) .btns button[title="Edit / settings"]')[30].click()`);
    await sleep(300);
    check(await evaluate(`document.getElementById('slotDialog').open`), 'slot editor opens');
    await evaluate(`const g = document.getElementById('dlgMax'); g.value = '0.05'; g.dispatchEvent(new Event('input'));`);
    const info = await evaluate(`document.getElementById('dlgInfo').textContent`);
    check(/0\.050 s/.test(info), 'editor re-renders with max length 0.05 s: ' + info);
    // Apply then Export in the same tick: the edit must be committed synchronously by Apply
    await evaluate(`document.getElementById('dlgApply').click(); document.getElementById('btnExportDfu').click()`);
    await sleep(300);
    const afterApply = await evaluate(`({ open: document.getElementById('slotDialog').open, meta: document.querySelectorAll('.slot:not(.analog) .meta')[30].textContent })`);
    check(!afterApply.open && /^0\.050 s/.test(afterApply.meta), 'Apply closes the editor and updates the slot: ' + JSON.stringify(afterApply));

    // 5) verify the modified pack exported right after Apply
    const mod = F.openPack(new Uint8Array(await grab(1)));
    const k = mod.pads[6][0].frames;
    check(mod.crc.ok && mod.dfu.crcOk && k.length === 1600, 'modified export valid; Kick 1 / 2 is 1600 frames (0.05 s): ' + k.length);
    check(Math.max(...Array.from(k, Math.abs)) > 1000, 'imported audio is normalised (peak ' + Math.max(...Array.from(k, Math.abs)) + ' ≈ -3 dBFS = 1450)');
    check(mod.pads[0][0].frames.length === orig.pads[0][0].frames.length && mod.pads[0][0].frames.every((v, i) => v === orig.pads[0][0].frames[i]), 'untouched samples stay bit-exact');
    check(mod.dfu.suffix.pid === 0x0048, 'USB PID option respected (0x0048)');

    // 6) WAV zip export produces a blob
    await evaluate(`document.getElementById('btnExportWav').click()`);
    await sleep(500);
    const zip = await grab(2);
    check(zip.readUInt32LE(0) === 0x04034b50 && zip.length > 600000, 'WAV zip export (' + zip.length + ' bytes)');

    // 6b) Apply must work with untouched defaults (max length 2.048 s) and gain values off the spinner step
    await evaluate(`document.querySelectorAll('.slot:not(.analog) .btns button[title="Edit / settings"]')[5].click()`); // Tom 2 / 1
    await sleep(300);
    await evaluate(`{ const g = document.getElementById('dlgGain'); g.value = '-1.3'; g.dispatchEvent(new Event('input')); document.getElementById('dlgApply').click(); }`);
    await sleep(300);
    const gainApplied = await evaluate(`({ open: document.getElementById('slotDialog').open, meta: document.querySelectorAll('.slot:not(.analog) .meta')[5].textContent })`);
    check(!gainApplied.open && /· edited$/.test(gainApplied.meta.trim()), 'Apply works with default max length and a -1.3 dB gain, and the sound from the pack is marked edited: ' + JSON.stringify(gainApplied));
    if (gainApplied.open) await evaluate(`document.getElementById('slotDialog').close()`);

    // 6c) the sound generator (✨), on Clap sound 2: the pad's own generator first, settings, 🔒 + 🎲, another generator, Put in slot,
    //     and ✨ on a generated sound opens its settings again
    const clapGen = i => `[...document.querySelectorAll('.pad')[11].querySelectorAll('.slot:not(.analog)')][${i}].querySelector('.btns button:nth-child(2)')`;
    const synUi = () => evaluate(`({ open: document.getElementById('synthDialog').open, title: document.getElementById('synTitle').textContent, engine: document.getElementById('synEngine').value,
      engines: [...document.getElementById('synEngine').options].map(o => o.value), groups: [...document.querySelectorAll('#synEngine optgroup')].map(g => g.label), names: [...document.querySelectorAll('#synParams .syn-name')].map(e => e.textContent),
      values: [...document.querySelectorAll('#synParams output')].map(e => e.textContent), info: document.getElementById('synInfo').textContent, about: document.getElementById('synAbout').textContent })`);
    await evaluate(`${clapGen(0)}.click()`); await sleep(400);
    const g0 = await synUi();
    check(g0.open && g0.title === 'Generate: Clap — sound 2' && g0.engine === 'clap' && g0.engines[0] === 'clap' && g0.engines.length === 19 && JSON.stringify(g0.groups) === JSON.stringify(['Drums', 'FM', 'Modelled', 'Modular / FX']) && g0.names.join(',') === 'Claps,Spread,Tone,Resonance,Tail,Tail decay'
      && /^\d\.\d{3} s · [\d.]+ KB for this sound · the pack would use \d+ of \d+ KB/.test(g0.info),
      'the sound generator opens on Clap sound 2 with the pad\'s own generator first (19 in all, in 4 groups), its settings, the sound\'s length and size and what the pack would use: ' + JSON.stringify(g0));
    await evaluate(`{ const r = document.getElementById('syn-tailDecay'); r.value = '900'; r.dispatchEvent(new Event('input')); }`); await sleep(200);
    const g1 = await synUi();
    check(g1.values[5] !== g0.values[5] && parseFloat(g1.info) > parseFloat(g0.info), 'moving Tail decay changes its value and makes the sound longer: ' + g0.values[5] + ' -> ' + g1.values[5] + ', ' + parseFloat(g0.info) + ' -> ' + parseFloat(g1.info) + ' s');
    await evaluate(`document.querySelector('#synParams button.lock[data-param=tone]').click(); document.getElementById('synRoll').click()`); await sleep(300);
    const g2 = await synUi();
    check(g2.values[2] === g1.values[2] && g2.values.some((v, i) => i !== 2 && v !== g1.values[i]) && await evaluate(`document.querySelector('#synParams button.lock[data-param=tone]').classList.contains('on')`),
      '🎲 Roll changes the settings but keeps the one locked with 🔒 (Tone): ' + JSON.stringify([g1.values, g2.values]));
    await evaluate(`{ const e = document.getElementById('synEngine'); e.value = 'hat'; e.dispatchEvent(new Event('change')); }`); await sleep(300);
    const g3 = await synUi();
    check(g3.engine === 'hat' && g3.names[0] === 'Decay' && /square waves/.test(g3.about), 'another generator (Metal hat) brings its own settings: ' + g3.names.join(','));
    const fxBefore = await evaluate(`({ state: document.getElementById('synFxState').textContent, off: document.getElementById('synFxOff').disabled, rows: document.querySelectorAll('#synFx output').length, kb: parseFloat(document.getElementById('synInfo').textContent) })`);
    await evaluate(`{ const r = document.getElementById('synfx-bits'); r.value = '4'; r.dispatchEvent(new Event('input')); }`); await sleep(200);
    const fxAfter = await evaluate(`({ state: document.getElementById('synFxState').textContent, off: document.getElementById('synFxOff').disabled, bits: document.getElementById('synfx-bits').nextElementSibling.textContent })`);
    check(fxBefore.state === 'off' && fxBefore.off && fxBefore.rows === 9 && fxAfter.state === 'on' && !fxAfter.off && fxAfter.bits === '4', 'Effects: nine settings (the Envelope first), off at first; Bit crusher Bits to 4 turns them on: ' + JSON.stringify([fxBefore, fxAfter]));
    await evaluate(`document.getElementById('synApply').click()`); await sleep(400);
    const slotNow = await evaluate(`(() => { const r = [...document.querySelectorAll('.pad')[11].querySelectorAll('.slot:not(.analog)')][0]; return { open: document.getElementById('synthDialog').open, name: r.querySelector('.name').textContent, meta: r.querySelector('.meta').textContent, gen: r.querySelector('.btns button:nth-child(2)').title }; })()`);
    check(!slotNow.open && slotNow.name === '✨ Metal hat' && /^\d\.\d{3} s · [\d.]+ KB · edited$/.test(slotNow.meta) && /Change this generated sound/.test(slotNow.gen) && /Generated Clap 2: Metal hat/.test(await evaluate(`document.getElementById('log').textContent`)),
      'Put in slot: the slot has the generated sound, its length and size, marked edited (the pack had a sound there), and the log says so: ' + JSON.stringify(slotNow));
    await evaluate(`${clapGen(0)}.click()`); await sleep(400);
    const g4 = await synUi();
    const fx4 = await evaluate(`({ open: document.getElementById('synFxBox').open, bits: document.getElementById('synfx-bits').nextElementSibling.textContent })`);
    check(g4.engine === 'hat' && JSON.stringify(g4.values) === JSON.stringify(g3.values) && fx4.open && fx4.bits === '4', '✨ on a generated sound opens its own generator, settings and effects again (the Effects box open): ' + JSON.stringify(fx4));
    await evaluate(`{ const r = document.getElementById('syn-decay'); r.value = '1000'; r.dispatchEvent(new Event('input')); document.getElementById('synthDialog').close(); }`); await sleep(300);
    const afterCancel = await evaluate(`[...document.querySelectorAll('.pad')[11].querySelectorAll('.slot:not(.analog)')][0].querySelector('.meta').textContent`);
    check(afterCancel === slotNow.meta, 'closing without Put in slot leaves the slot as it was');

    // 7) dropping audio on a pad card fills only its empty slots (never overwrites)
    await evaluate(`document.querySelectorAll('.slot .btns button[title="Clear (make silent)"]')[2].click()`); // clear Tom 1 / 3
    await sleep(200);
    const dropOn = (selector, index, filesJs) => evaluate(`(() => {
      const dt = new DataTransfer(); for (const f of ${filesJs}) dt.items.add(f);
      document.querySelectorAll(${JSON.stringify(selector)})[${index}].dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    })()`);
    const wavJs = name => `new File([UnoAudio.encodeWav(Int16Array.from({ length: 3200 }, (_, i) => Math.round(1500 * Math.sin(i / 5))))], '${name}', { type: 'audio/wav' })`;
    await dropOn('.pad', 0, `[${wavJs('drop-a.wav')}, ${wavJs('drop-b.wav')}]`);
    await sleep(1500);
    const tom1 = await evaluate(`[...document.querySelectorAll('.pad')[0].querySelectorAll('.slot .name')].map(e => e.textContent)`);
    check(tom1[2] === 'drop-a.wav' && tom1.filter(n => /drop-/.test(n)).length === 1, 'drop on a pad card fills only the empty slot: ' + JSON.stringify(tom1));
    check(/1 file\(s\) not imported/.test(await evaluate(`document.getElementById('log').textContent`)), 'extra dropped file is reported, not overwritten');

    // 8) dropping a .dfu on a pad card opens it exactly once
    const opened = () => evaluate(`(document.getElementById('log').textContent.match(/\\] Opened /g) || []).length`);
    const before = await opened();
    await dropOn('.pad', 1, `[new File([Uint8Array.from(atob('${fs.readFileSync(PACK).toString('base64')}'), c => c.charCodeAt(0))], 'dropped.dfu')]`);
    await sleep(1500);
    check(await opened() === before + 1, 'a .dfu dropped on a pad card is opened once (was opened twice before the fix)');
    check(await evaluate(`!document.getElementById('backupButtons')`), 'no raw memory backup buttons (samples-only tool)');

    // 9) Web MIDI: a fake UNO Drum whose browser fires several port-state events while connecting.
    //    The version query must be sent once per click, however many events arrive.
    await evaluate(`(() => {
      window.__fwText = '01.03 ##.## ##.##'; // what the fake unit answers (null: no answer)
      const reply = () => [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02, 0x00, 0x12, 0x01, ...Array.from(window.__fwText, c => c.charCodeAt(0)), 0x00, 0xF7];
      const input = { id: 'in1', name: 'UNO Drum', type: 'input', state: 'connected', connection: 'open', onmidimessage: null };
      const sent = window.__midiSent = [];
      const output = { id: 'out1', name: 'UNO Drum', type: 'output', state: 'connected', connection: 'open',
        send(b) { sent.push(Array.from(b)); if (b[6] === 0x12 && window.__fwText != null) setTimeout(() => input.onmidimessage && input.onmidimessage({ data: Uint8Array.from(reply()) }), 5); } };
      navigator.requestMIDIAccess = async () => {
        const access = { inputs: new Map([['in1', input]]), outputs: new Map([['out1', output]]), onstatechange: null };
        const fire = (ms, port) => setTimeout(() => access.onstatechange && access.onstatechange({ port }), ms);
        fire(0, input); fire(1, output); fire(60, input); // two early events and one after the reply
        return access;
      };
    })()`);
    const tClick = Date.now();
    await evaluate(`document.getElementById('btnMidi').click()`);
    let waited = 0;
    while (waited < 4000 && !/Raw reply/.test(await evaluate(`document.getElementById('log').textContent`))) { await sleep(50); waited = Date.now() - tClick; }
    console.log('  (MIDI reply logged after ' + (Date.now() - tClick) + ' ms)');
    await sleep(300); // let any duplicate queries show up
    const midiLog = await evaluate(`document.getElementById('log').textContent`);
    const askCount = await evaluate(`window.__midiSent.filter(b => b[6] === 0x12).length`);
    check(askCount === 1, 'version request sent once despite repeated port events (sent ' + askCount + ')');
    check((midiLog.match(/UNO Drum firmware version:/g) || []).length === 1 && (midiLog.match(/Raw reply \(28 bytes\)/g) || []).length === 1, 'firmware version and raw reply logged once each' + ((midiLog.match(/UNO Drum firmware version:/g) || []).length === 1 ? '' : ' | log was: ' + JSON.stringify(midiLog.split('\n').slice(-8))));
    check(/MIDI port event: input "UNO Drum" connected\/open/.test(midiLog), 'port events are logged');
    check(/firmware 01\.03 ##\.## ##\.##/.test(await evaluate(`document.getElementById('midiStatus').textContent`)), 'label shows the device reply unchanged');
    await evaluate(`document.getElementById('btnMidi').click()`);
    await sleep(300);
    check(await evaluate(`window.__midiSent.filter(b => b[6] === 0x12).length`) === 2, 'clicking the button again asks the device again');

    // 9b) firmware 1.0.3 only (the user's decision, 2026-11-27): update mode and the bootloader unlock only after the unit answers 01.03
    const fwState = () => evaluate(`({ boot: document.getElementById('btnBoot').disabled, usb: document.getElementById('btnUsb').disabled, status: document.getElementById('midiStatus').textContent,
      bad: document.getElementById('midiStatus').classList.contains('fw-bad'), boots: window.__midiSent.filter(b => b[6] === 0x11).length })`);
    const fwSettled = async () => { for (let k = 0; k < 80; k++) { const st = await fwState(); if (/firmware |did not come back/.test(st.status)) return st; await sleep(50); } return fwState(); };
    const fw103 = await fwSettled();
    check(!fw103.boot && !fw103.usb && !fw103.bad, 'firmware 01.03: Enter update mode and Connect bootloader unlock: ' + JSON.stringify(fw103));
    await evaluate(`window.__fwText = '01.02 ##.## ##.##'; document.getElementById('midiStatus').textContent = ''; document.getElementById('btnMidi').click()`);
    const fw102 = await fwSettled();
    await evaluate(`window.confirm = () => { window.__confirmed = true; return true; }; document.getElementById('btnBoot').click(); document.getElementById('btnUsb').click()`); await sleep(200);
    const fw102b = await fwState(), confirmed = await evaluate('!!window.__confirmed');
    check(fw102.boot && fw102.usb && fw102.bad && /firmware 01\.02 ##\.## ##\.## · not 1\.0\.3/.test(fw102.status) && fw102b.boots === 0 && !confirmed && /works only with UNO Drum firmware 1\.0\.3/.test(await evaluate(`document.getElementById('log').textContent`)),
      'firmware 01.02: the status says so (in red), update mode and the bootloader stay locked, and even a click sends nothing: ' + JSON.stringify(fw102));
    await evaluate(`window.__fwText = null; document.getElementById('midiStatus').textContent = ''; document.getElementById('btnMidi').click()`);
    const fwNone = await fwSettled();
    check(fwNone.boot && fwNone.usb && fwNone.bad && /did not come back/.test(fwNone.status), 'no version reply: locked too, and the status says to press Connect again: ' + JSON.stringify(fwNone));
    await evaluate(`window.__fwText = '01.03 ##.## ##.##'; window.confirm = () => true; document.getElementById('midiStatus').textContent = ''; document.getElementById('btnMidi').click()`);
    const fwBack = await fwSettled();
    check(!fwBack.boot && !fwBack.usb && !fwBack.bad, 'firmware 01.03 again: unlocked again: ' + JSON.stringify(fwBack));
    for (let i = errors.length - 1; i >= 0; i--) if (/firmware 1\.0\.3/.test(errors[i])) errors.splice(i, 1); // the refusals, expected and checked above

    // 10) WebUSB picker: only the bootloader (1963:0049) may be offered, never the normal-mode UNO Drum
    await evaluate(`(() => {
      window.__usbCalls = [];
      navigator.usb.requestDevice = async opts => { window.__usbCalls.push(opts); throw new DOMException('No device selected.', 'NotFoundError'); };
    })()`);
    await evaluate(`document.getElementById('btnUsb').click()`);
    await sleep(300);
    const usbCalls = await evaluate(`window.__usbCalls`);
    check(usbCalls.length === 1 && JSON.stringify(usbCalls[0].filters) === JSON.stringify([{ vendorId: 0x1963, productId: 0x0049 }]), 'USB picker is limited to the bootloader 1963:0049: ' + JSON.stringify(usbCalls));
    check(/put the UNO Drum into update mode first/.test(await evaluate(`document.getElementById('log').textContent`)), 'empty/cancelled picker explains that update mode is needed');
    check(await evaluate(`document.getElementById('btnFlash').disabled && document.getElementById('btnReadPcm').disabled`), 'Flash and Read stay disabled without a bootloader');

    // 10b) a normal-mode device must be refused with a clear message (not "Access denied")
    await evaluate(`navigator.usb.requestDevice = async () => ({ vendorId: 0x1963, productId: 0x0048, productName: 'UNO Drum', open: async () => { throw new Error('should not be opened'); }, close: async () => {} })`);
    await evaluate(`document.getElementById('btnUsb').click()`);
    await sleep(300);
    check(/not the UNO Drum bootloader/.test(await evaluate(`document.getElementById('log').textContent`)), 'a normal-mode UNO Drum is refused without trying to open it');
    for (let i = errors.length - 1; i >= 0; i--) if (/not the UNO Drum bootloader/.test(errors[i])) errors.splice(i, 1); // expected, already checked above

    // 11) light / dark theme toggle
    const themeNow = () => evaluate(`document.documentElement.dataset.theme`);
    const bodyBg = () => evaluate(`getComputedStyle(document.body).backgroundColor`);
    const padTopColour = () => evaluate(`getComputedStyle(document.querySelector('.pad')).borderTopColor`);
    const t0 = await themeNow(), bg0 = await bodyBg(), pad0 = await padTopColour();
    await evaluate(`document.getElementById('btnTheme').click()`);
    await sleep(200);
    const t1 = await themeNow(), bg1 = await bodyBg(), pad1 = await padTopColour();
    check((t0 === 'dark' || t0 === 'light') && t1 !== t0 && bg1 !== bg0, 'theme toggle switches ' + t0 + ' -> ' + t1 + ' and changes the page colours (' + bg0 + ' -> ' + bg1 + ')');
    check(pad0 === pad1, 'pad rainbow colours are the same in both themes (' + pad0 + ')');
    check(await evaluate(`localStorage.getItem('uno-theme')`) === t1, 'the choice is saved');
    check(/Switch to (light|dark) theme/.test(await evaluate(`document.getElementById('btnTheme').title`)), 'toggle button describes what it will do');
    // 🎲 Feeling Lucky: a whole pack of generated sounds. The pack was just opened and is untouched, so it does not ask first
    await evaluate(`window.__asked = 0; window.confirm = () => { window.__asked++; return true; }; document.getElementById('btnLucky').click()`); await sleep(200);
    const luckyOpen = await evaluate(`({ open: document.getElementById('luckyDialog').open, styles: [...document.getElementById('luckyStyle').options].map(o => o.textContent), fx: [...document.getElementById('luckyFx').options].map(o => o.textContent), about: document.getElementById('luckyAbout').textContent })`);
    check(luckyOpen.open && luckyOpen.styles.join() === 'Drums,Electronic,Eclectic,Experimental,Random bag' && luckyOpen.fx.join() === 'Off (dry),Low,Medium,High' && luckyOpen.about.length > 20,
      '🎲 Feeling Lucky opens with its five styles and four effect levels: ' + JSON.stringify(luckyOpen));
    await evaluate(`{ const s = document.getElementById('luckyStyle'); s.value = 'eclectic'; s.dispatchEvent(new Event('change')); document.getElementById('luckyFx').value = 'medium'; document.getElementById('luckyGo').click(); }`);
    const luckyWait = async () => { let lucky = null; for (let i = 0; i < 150 && !(lucky && !lucky.open); i++) { await sleep(200); lucky = await evaluate(`({ open: document.getElementById('luckyDialog').open, info: document.getElementById('luckyInfo').textContent })`); } return lucky; };
    const lucky = await luckyWait();
    const luckyPack = await evaluate(`(() => { const slots = [...document.querySelectorAll('.slot:not(.analog)')]; return { asked: window.__asked, slots: slots.length, generated: slots.filter(r => /^✨ /.test(r.querySelector('.name').textContent)).length,
      marked: slots.filter(r => /· new$/.test(r.querySelector('.meta').textContent.trim())).length, name: document.getElementById('packName').value, meter: document.getElementById('meterText').textContent,
      log: /Feeling Lucky: Eclectic, effects Medium/.test(document.getElementById('log').textContent), tail: document.getElementById('log').textContent.slice(-300), info: document.getElementById('luckyInfo').textContent, leave: (() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; })() }; })()`);
    check(!lucky.open && luckyPack.asked === 0 && luckyPack.slots === 54 && luckyPack.generated === 54 && luckyPack.marked === 54 && /^Lucky Eclectic [0-9A-F]{4}$/.test(luckyPack.name) && luckyPack.log && luckyPack.leave,
      'Roll the dice (no question: nothing to lose): 54 generated sounds, all marked new, named, logged, and leaving the page asks: ' + JSON.stringify(luckyPack));
    check(!/over/i.test(luckyPack.meter), 'the lucky pack fits the size limit: ' + luckyPack.meter.slice(0, 80));
    await evaluate(`document.querySelectorAll('.slot .btns button:nth-child(2)')[0].click()`); await sleep(300);
    check(await evaluate(`document.getElementById('synthDialog').open && /^Generate: Tom 1/.test(document.getElementById('synTitle').textContent)`), '✨ on a lucky sound opens it in the generator');
    await evaluate(`document.getElementById('synthDialog').close()`);
    // again, now over the lucky pack (not exported yet): it asks first
    await evaluate(`document.getElementById('btnLucky').click(); document.getElementById('luckyStyle').value = 'random'; document.getElementById('luckyFx').value = 'off'; document.getElementById('luckyGo').click()`);
    const lucky2 = await luckyWait(), again = await evaluate(`({ asked: window.__asked, name: document.getElementById('packName').value, fx: /effects Off \\(dry\\)/.test(document.getElementById('log').textContent) })`);
    check(!lucky2.open && again.asked === 1 && /^Lucky Random bag /.test(again.name) && again.fx, 'a second Feeling Lucky, over unsaved sounds, asks before its dialog opens: ' + JSON.stringify(again));
    await send('Page.navigate', { url: 'http://localhost:8765/' });
    await sleep(1500);
    check(leavePrompts === 1, 'reloading over the unsaved lucky pack: the browser asked "Leave site?" (' + leavePrompts + ')');
    check(await themeNow() === t1, 'the saved theme is applied again after a reload');
    // screenshots of both themes with the factory pack loaded
    const doc2 = await send('DOM.getDocument');
    const input2 = (await send('DOM.querySelector', { nodeId: doc2.root.nodeId, selector: '#fileOpen' })).nodeId;
    await send('DOM.setFileInputFiles', { nodeId: input2, files: [path.resolve(PACK)] });
    await evaluate(`document.getElementById('fileOpen').dispatchEvent(new Event('change'))`);
    await sleep(1500);
    for (const theme of ['dark', 'light']) {
      if (await themeNow() !== theme) { await evaluate(`document.getElementById('btnTheme').click()`); await sleep(400); }
      const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      fs.writeFileSync(path.join(os.tmpdir(), 'unodrum-' + theme + '.png'), Buffer.from(png.data, 'base64'));
    }
    console.log('theme screenshots: ' + path.join(os.tmpdir(), 'unodrum-dark.png') + ' and unodrum-light.png');
    // 12) favicon
    await evaluate(`window.confirm = () => true; window.alert = m => console.log('ALERT: ' + m);`); // the page was reloaded above
    const favHref = await evaluate(`document.querySelector('link[rel=icon]') && document.querySelector('link[rel=icon]').getAttribute('href')`);
    const fav = await evaluate(`fetch('favicon.ico').then(async r => ({ status: r.status, type: r.headers.get('content-type'), bytes: new Uint8Array(await r.arrayBuffer()).slice(0, 6).join(',') }))`);
    check(favHref === 'favicon.ico' && fav.status === 200 && fav.type === 'image/x-icon' && fav.bytes === '0,0,1,0,3,0', 'favicon.ico is linked and served as an ICO with 3 sizes (' + JSON.stringify(fav) + ')');

    // 13) restore factory samples: only IK's genuine factory library is accepted
    check(await evaluate(`document.getElementById('btnRestore').disabled`) === true, 'Restore factory samples is disabled until the bootloader is connected');
    const pickFor = async (p) => {
      const d = await send('DOM.getDocument');
      const id = (await send('DOM.querySelector', { nodeId: d.root.nodeId, selector: '#fileFactory' })).nodeId;
      await send('DOM.setFileInputFiles', { nodeId: id, files: [path.resolve(p)] });
      await evaluate(`document.getElementById('fileFactory').dispatchEvent(new Event('change'))`);
      await sleep(600);
      return evaluate(`document.getElementById('log').textContent`);
    };
    const notPack = await pickFor(path.join(ROOT, 'serve.js'));
    check(/is not a UNO Drum sample pack/.test(notPack), 'a file that is not a sample pack is refused');
    const otherPack = await pickFor(path.join(ROOT, '..', 'uno-drum-utils-v0.2.0', 'dfu', 'TR505.dfu'));
    check(/is a valid sample library .* but it is not the IK factory library/.test(otherPack), 'a valid but non-factory pack is refused, with its size and CRC shown');
    const factoryOk = await pickFor(PACK);
    check(/is the genuine factory sample library \(.*CRC 0x6a7c0c07\)/.test(factoryOk) && /bootloader is not connected/.test(factoryOk), 'the factory pack is recognised, then refused because no bootloader is connected');
    for (let i = errors.length - 1; i >= 0; i--) if (/not a UNO Drum sample pack|not the IK factory library|bootloader is not connected/.test(errors[i])) errors.splice(i, 1); // expected, checked above
    // 14) tooltips on the control section and Help dialog
    const visibleHelpImgs = async () => { let r; for (let i = 0; i < 20; i++) { r = await evaluate(`[...document.querySelectorAll('#helpBody img')].filter(i => i.offsetParent !== null).map(i => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 }))`); if (r.every(x => x.ok)) break; await sleep(250); } return r; };
    const tips = await evaluate(`['packName','optNormalize','optTrim','optDither','optLimit','optPid','btnMidi','btnBoot','btnUsb','btnFlash','dlgGain','dlgNormalize','dlgTrim','dlgMax','dlgFade','dlgReverse']
      .map(id => { const e = document.getElementById(id); const t = e.title || (e.closest('label') && e.closest('label').title) || ''; return [id, t.length]; })`);
    const missingTips = tips.filter(([, n]) => n < 20).map(([id]) => id);
    check(missingTips.length === 0, 'every option and device button has a tooltip' + (missingTips.length ? ' (missing: ' + missingTips.join(', ') + ')' : ''));
    check(/1963:0049/.test(await evaluate(`document.getElementById('optPid').closest('label').title`)) && /dfu-util/.test(await evaluate(`document.getElementById('optPid').closest('label').title`)), '.dfu USB ID tooltip explains 0048 vs 0049 and dfu-util');

    check(await evaluate(`document.getElementById('helpDialog').open`) === false, 'Help is closed at first');
    await evaluate(`document.getElementById('btnHelp').click()`);
    await sleep(1200);
    check(await evaluate(`document.getElementById('helpDialog').open`) === true, 'Help button opens the dialog');
    const gens = await evaluate(`({ groups: [...document.querySelectorAll('#helpGenerators h4')].map(h => h.textContent), gens: document.querySelectorAll('#helpGenerators dt').length, fx: [...document.querySelectorAll('#helpFx > dt')].length, cym: [...document.querySelectorAll('#helpGenerators dd')].find(d => /Starts on: Ride, Cymbal/.test(d.textContent)) ? 1 : 0 })`);
    check(gens.groups.join(',') === 'Drums,FM,Modelled,Modular / FX' && gens.gens === 19 && gens.fx === 4 && gens.cym === 1, 'Help lists the 19 generators in their 4 groups and the 4 effects, from the generator itself: ' + JSON.stringify(gens));
    const toc = await evaluate(`[...document.querySelectorAll('.help-toc a')].map(a => [a.textContent, !!document.getElementById(a.dataset.target)])`);
    check(toc.length === 10 && toc.every(([, ok]) => ok), 'all ' + toc.length + ' contents links point at a section (' + toc.map(t => t[0]).join(', ') + ')');
    const changes = await evaluate(`(() => { const c = document.getElementById('changesBody'); return { releases: c.querySelectorAll('h4.release').length, items: c.querySelectorAll('h5').length, first: (c.querySelector('h4.release') || {}).textContent }; })()`);
    check(changes.releases >= 3 && changes.items >= 5 && /^Version \d+\.\d+/.test(changes.first), 'the Help ends with the change history, from CHANGES.md: ' + JSON.stringify(changes));
    const imgs = await visibleHelpImgs();
    check(imgs.length === 9 && imgs.every(i => i.ok), 'the 9 screenshots for the current theme load (' + imgs.filter(i => !i.ok).map(i => i.src).join(', ') + ')');
    const nowTheme = await evaluate(`document.documentElement.dataset.theme`);
    check(imgs.every(i => i.src.endsWith('-' + nowTheme + '.png')), 'screenshots match the current theme (' + nowTheme + ')');
    await evaluate(`document.querySelector('.help-toc a[data-target=h-device]').click()`);
    await sleep(1200);
    check(await evaluate(`document.getElementById('helpBody').scrollTop`) > 200, 'a contents link scrolls to its section');
    await evaluate(`document.getElementById('helpClose').click()`);
    check(await evaluate(`document.getElementById('helpDialog').open`) === false, 'close button closes Help');
    await evaluate(`document.getElementById('btnHelp').click()`);
    await evaluate(`document.getElementById('helpDialog').click()`); // a click on the backdrop targets the dialog itself
    check(await evaluate(`document.getElementById('helpDialog').open`) === false, 'clicking outside the panel closes Help');
    await evaluate(`document.getElementById('btnHelp').click()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    check(await evaluate(`document.getElementById('helpDialog').open`) === false, 'Esc closes Help');
    await evaluate(`document.getElementById('btnTheme').click()`);
    await evaluate(`document.getElementById('btnHelp').click()`);
    await sleep(500);
    const imgs2 = await visibleHelpImgs();
    const otherTheme = await evaluate(`document.documentElement.dataset.theme`);
    check(otherTheme !== nowTheme && imgs2.length === 9 && imgs2.every(i => i.ok && i.src.endsWith('-' + otherTheme + '.png')), 'after switching theme Help shows the ' + otherTheme + ' screenshots');
    await evaluate(`document.getElementById('helpClose').click()`);
    check(errors.length === 0, 'no runtime errors during the session ' + (errors.length ? JSON.stringify(errors) : ''));
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    const shotPath = path.join(os.tmpdir(), 'unodrum-e2e.png');
    fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
    console.log('screenshot: ' + shotPath);
    ws.close();
  } finally {
    // wait for the browser (and its child processes) to exit before deleting its temporary profile
    const exited = new Promise(r => { if (browser.exitCode !== null) r(); else browser.once('exit', r); });
    browser.kill(); server.kill();
    await Promise.race([exited, sleep(5000)]);
    await sleep(500);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
    catch (e) { console.warn('note: could not delete temporary browser profile ' + profile + ' (' + e.code + ')'); }
  }
  console.log(failures ? failures + ' check(s) FAILED' : 'all browser checks passed');
  process.exit(failures ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
