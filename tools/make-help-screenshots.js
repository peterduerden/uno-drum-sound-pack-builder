// Regenerates the screenshots used by the in-app Help (img/help/*.png), in light and dark themes.
// It loads a synthetic demo kit (made here from sine waves and noise, so no one's samples appear in the images),
// drives the real page in headless Chrome/Edge via the DevTools protocol, and captures each section.
// Usage: node tools/make-help-screenshots.js        (BROWSER=path to override the browser)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('../js/format.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'img', 'help');
const HTTP_PORT = 8766, CDP_PORT = 9334;
const BROWSERS = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
const browserPath = process.env.BROWSER || BROWSERS.find(p => fs.existsSync(p));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- synthetic demo kit ------------------------------------------------------------------------------
function rng(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; }; }
function synth(kind, k, seed) {
  const R = 32000, rnd = rng(seed);
  const spec = {
    tom: { dur: 0.20 + 0.03 * k, f0: 220 - 18 * k, f1: 95 - 6 * k, decay: 9, noise: 0.05 },
    kick: { dur: 0.20 + 0.02 * k, f0: 130 - 6 * k, f1: 48, decay: 10, noise: 0.03 },
    rim: { dur: 0.05 + 0.01 * k, f0: 900 + 80 * k, f1: 600, decay: 60, noise: 0.5 },
    cowbell: { dur: 0.20 + 0.02 * k, f0: 560 + 30 * k, f1: 555 + 30 * k, decay: 14, noise: 0.02, f2: 845 + 40 * k },
    snare: { dur: 0.20 + 0.02 * k, f0: 190, f1: 170, decay: 14, noise: 0.8 },
    hat: { dur: 0.06 + 0.04 * k, f0: 0, f1: 0, decay: 38 - 4 * k, noise: 1 },
    ohat: { dur: 0.18 + 0.03 * k, f0: 0, f1: 0, decay: 12, noise: 1 },
    cym: { dur: 0.30 + 0.04 * k, f0: 0, f1: 0, decay: 6, noise: 1 },
    clap: { dur: 0.22, f0: 0, f1: 0, decay: 16, noise: 1, bursts: 3 },
  }[kind];
  const n = Math.round(spec.dur * R), out = new Int16Array(n);
  let phase = 0, phase2 = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / R, p = i / n;
    let env = Math.exp(-spec.decay * t);
    if (spec.bursts) env *= 0.5 + 0.5 * Math.abs(Math.sin(Math.PI * Math.min(1, t * 70)));
    const f = spec.f0 + (spec.f1 - spec.f0) * Math.min(1, p * 3);
    phase += 2 * Math.PI * f / R; phase2 += 2 * Math.PI * (spec.f2 || 0) / R;
    const hp = rnd(); const hiss = hp - lp; lp += 0.3 * (hp - lp); // crude high-pass noise
    const tone = spec.f0 ? Math.sin(phase) + (spec.f2 ? 0.7 * Math.sin(phase2) : 0) : 0;
    const v = (spec.f0 ? tone * (1 - spec.noise * 0.5) : 0) + spec.noise * hiss;
    out[i] = Math.max(-2048, Math.min(2047, Math.round(1500 * v * env)));
  }
  return out;
}
function demoDfu() {
  const kinds = ['tom', 'tom', 'rim', 'cowbell', 'cym', 'cym', 'kick', 'kick', 'snare', 'hat', 'ohat', 'clap'];
  const pads = F.STANDARD_COUNTS.map((count, pi) => Array.from({ length: count }, (_, k) => ({ frames: synth(kinds[pi], k, 1000 * pi + k + 1) })));
  return F.buildDfu(F.buildLibrary(pads), { meta: 'Demo kit' });
}

// Writes width/height (PNG pixels / 1.5, the capture scale) on the <img> tags so the Help layout does not jump as images load.
function updateImageSizes() {
  const file = path.join(ROOT, 'index.html');
  let n = 0;
  const html = fs.readFileSync(file, 'utf8').replace(/<img class="(help-(?:light|dark))" data-src="(img\/help\/[\w-]+\.png)"(?: width="\d+" height="\d+")? alt=/g, (m, cls, src) => {
    const b = fs.readFileSync(path.join(ROOT, src));
    n++;
    return '<img class="' + cls + '" data-src="' + src + '" width="' + Math.round(b.readUInt32BE(16) / 1.5) + '" height="' + Math.round(b.readUInt32BE(20) / 1.5) + '" alt=';
  });
  fs.writeFileSync(file, html);
  console.log('updated width/height on', n, 'images in index.html');
}

// ---- drive the page -----------------------------------------------------------------------------------
async function main() {
  if (!browserPath) throw new Error('No Chrome/Edge found; set BROWSER=path');
  fs.mkdirSync(OUT, { recursive: true });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'unodrum-help-'));
  const demoPath = path.join(work, 'Demo kit.dfu');
  fs.writeFileSync(demoPath, demoDfu());
  const server = spawn(process.execPath, [path.join(ROOT, 'serve.js'), String(HTTP_PORT)], { stdio: 'ignore' });
  const browser = spawn(browserPath, ['--headless=new', '--mute-audio', '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=' + path.join(work, 'profile'), '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 50; i++) { try { targets = await (await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list')).json(); if (targets.some(t => t.type === 'page')) break; } catch (e) { /* not up yet */ } await sleep(200); }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.addEventListener('open', r));
    let id = 0; const pending = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); } });
    const send = (method, params = {}) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text)); return r.result.value; };

    await send('Page.enable'); await send('Runtime.enable'); await send('DOM.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1500, deviceScaleFactor: 1.5, mobile: false });
    for (let i = 0; i < 50; i++) { try { await fetch('http://127.0.0.1:' + HTTP_PORT + '/'); break; } catch (e) { await sleep(100); } }
    await send('Page.navigate', { url: 'http://localhost:' + HTTP_PORT + '/' });
    await sleep(1500);
    await evaluate(`window.confirm = () => true; window.alert = () => {};`);
    const doc = await send('DOM.getDocument');
    const input = (await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#fileOpen' })).nodeId;
    await send('DOM.setFileInputFiles', { nodeId: input, files: [demoPath] });
    await evaluate(`document.getElementById('fileOpen').dispatchEvent(new Event('change'))`);
    await sleep(1500);

    const shoot = async (name, selector, index = 0) => {
      const r = await evaluate(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}]; if (!e.closest('dialog')) e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { x: b.x + scrollX, y: b.y + scrollY, w: b.width, h: b.height }; })()`);
      await sleep(150);
      const png = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 1 } });
      return Buffer.from(png.data, 'base64');
    };

    // one generated sound in Tom 1's second slot (from a fixed seed), so the pad shows a ✨ sound and its "edited" mark
    await evaluate(`document.querySelectorAll('.pad')[0].querySelectorAll('.slot .btns button')[5].click()`); await sleep(500);
    await evaluate(`(() => { const s = document.getElementById('synEngine'); s.value = 'modal'; s.dispatchEvent(new Event('change')); document.getElementById('synApply').click(); })()`); await sleep(500);

    for (const theme of ['light', 'dark']) {
      if (await evaluate(`document.documentElement.dataset.theme`) !== theme) { await evaluate(`document.getElementById('btnTheme').click()`); await sleep(500); }
      const save = async (name, selector, index) => { const buf = await shoot(name, selector, index); fs.writeFileSync(path.join(OUT, name + '-' + theme + '.png'), buf); console.log('wrote', name + '-' + theme + '.png', buf.length, 'bytes'); };
      // the top bar at a wider window, where the whole title fits beside the buttons
      await send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1500, deviceScaleFactor: 1.5, mobile: false }); await sleep(300);
      await save('topbar', 'header.topbar');
      await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 1500, deviceScaleFactor: 1.5, mobile: false }); await sleep(300);
      await save('options', 'section.options');
      await save('meter', 'section.meter-panel');
      await save('device', 'section.device');
      await save('pad', '.pad', 0);
      await save('pad-analog', '.pad', 6);
      await evaluate(`scrollTo(0, 0)`); // the open dialog is position:fixed, so page and viewport coordinates must agree
      await evaluate(`document.querySelectorAll('.pad')[0].querySelector('.slot .mid').click()`);
      await sleep(500);
      // re-open it non-modally: a modal is position:fixed in the top layer, which screenshot clips handle badly
      await evaluate(`(() => { const d = document.getElementById('slotDialog'); d.close(); d.show(); })()`);
      await sleep(300);
      await save('editor', '#slotDialog');
      await evaluate(`document.getElementById('slotDialog').close()`);
      await sleep(200);
      // the sound generator on Tom 1's first slot, with the Effects box open and a little overdrive and room
      await evaluate(`document.getElementById('synAuto').checked = false; document.querySelectorAll('.pad')[0].querySelectorAll('.slot .btns button')[1].click()`); await sleep(500);
      await evaluate(`(() => { const d = document.getElementById('synthDialog'); d.close(); d.show(); document.getElementById('synFxBox').open = true;
        for (const [id, v] of [['synfx-drive', 300], ['synfx-room', 250]]) { const r = document.getElementById(id); r.value = v; r.dispatchEvent(new Event('input')); } })()`);
      await sleep(400);
      await save('synth', '#synthDialog');
      await evaluate(`document.getElementById('synthDialog').close()`);
      await sleep(200);
      // 🎲 Feeling Lucky, set to Eclectic (opened, not rolled)
      await evaluate(`document.getElementById('btnLucky').click()`); await sleep(300);
      await evaluate(`(() => { const d = document.getElementById('luckyDialog'); d.close(); d.show(); const s = document.getElementById('luckyStyle'); s.value = 'eclectic'; s.dispatchEvent(new Event('change')); document.getElementById('luckyFx').value = 'medium'; })()`);
      await sleep(300);
      await save('lucky', '#luckyDialog');
      await evaluate(`document.getElementById('luckyDialog').close()`);
      await sleep(200);
    }
    updateImageSizes();
  } finally {
    browser.kill(); server.kill();
    await sleep(500);
    try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* profile may still be locked; the OS temp cleaner will remove it */ }
  }
}
main().catch(e => { console.error(e); process.exit(1); });
