/* UNO Drum Sound Pack Builder - UI */
(function () {
  'use strict';
  const F = window.UnoFormat, A = window.UnoAudio;
  const $ = id => document.getElementById(id);
  const PAD_COLORS = ['#ff6a2b', '#ff8f3f', '#ffb454', '#e8d44d', '#9fd356', '#4cc38a', '#3fb6d3', '#4f8ef7', '#7c6cf2', '#b061e8', '#e05bb5', '#f0607a'];
  const fmtBytes = n => n.toLocaleString('en-GB') + ' B';
  const fmtSec = f => (f / F.SAMPLE_RATE).toFixed(3) + ' s';

  // ------------------------------------------------------------ state
  let seedCounter = 1;
  const state = { pads: [], packName: 'My pack', loadedFrom: null };
  const globalOpts = () => ({
    normalizeDb: $('optNormalize').value === 'off' ? null : +$('optNormalize').value,
    trim: $('optTrim').checked,
    dither: $('optDither').checked,
    limit: +$('optLimit').value,
    pid: +$('optPid').value,
  });

  const slotDefaults = () => ({ gainDb: 0, normalize: 'global', trim: 'global', maxSeconds: 2.048, fadeOutMs: 0, reverse: false }); // a new slot's settings
  function newSlot(props = {}) {
    return Object.assign({
      name: '', origin: 'empty',  // 'empty' | 'file' | 'pack' | 'synth' (made by the sound generator)
      src: null,                  // Float32Array @32k (imported audio)
      orig12: null,               // Int16Array (12-bit data loaded from a pack)
      edited: false,              // pack sample modified by the user?
      settings: slotDefaults(),
      synth: null,                // a generated sound: { engine, params, seed } (js/synth.js)
      frames: new Int16Array(1), truncated: false, seed: seedCounter++,
    }, props);
  }
  function newPack() {
    state.pads = F.STANDARD_COUNTS.map(c => ({ slots: Array.from({ length: c }, () => newSlot()), loaded: [] }));
    state.loadedFrom = null;
    markSaved();
  }
  // Unsaved changes: every change to a slot puts a new slot object in place (import, generate, edit, clear, add, remove),
  // so the slots are compared with those at the last New, Open, Read from device or Export .dfu.
  let savedSlots = [];
  function markSaved() { savedSlots = state.pads.map(p => p.slots.slice()); }
  const unsaved = () => state.pads.length !== savedSlots.length || state.pads.some((p, pi) => p.slots.length !== savedSlots[pi].length || p.slots.some((s, si) => s !== savedSlots[pi][si]));

  function effective(slot) {
    const g = globalOpts(), s = slot.settings;
    const norm = s.normalize === 'global' ? g.normalizeDb !== null : s.normalize === 'on';
    return {
      reverse: s.reverse, gainDb: s.gainDb,
      normalize: norm, normalizeDb: g.normalizeDb === null ? -3 : g.normalizeDb,
      trimStart: s.trim === 'global' ? g.trim : s.trim === 'on',
      trimEnd: s.trim === 'global' ? g.trim : s.trim === 'on',
      trimDb: -60, maxSeconds: s.maxSeconds, fadeOutMs: s.fadeOutMs,
    };
  }
  function render(slot) {
    if (slot.origin === 'empty') { slot.frames = new Int16Array(1); slot.truncated = false; return; }
    if (slot.origin === 'pack' && !slot.edited) { slot.frames = slot.orig12; slot.truncated = false; return; }
    const src = slot.src || A.int12ToFloat(slot.orig12);
    const r = A.processSignal(src, effective(slot));
    slot.frames = A.quantize12(r.data, globalOpts().dither, slot.seed);
    slot.truncated = r.truncated;
    slot.clipped = r.clipped;
  }
  const allFrames = () => state.pads.flatMap(p => p.slots.map(s => s.frames.length));
  const emptySlots = () => state.pads.flatMap((p, pi) => p.slots.map((s, si) => (s.origin === 'empty' ? F.PADS[pi].name + ' ' + F.slotLabel(pi, si) : null))).filter(Boolean);
  const emptyNote = () => { const e = emptySlots(); return e.length ? e.length + ' empty slot(s) will be silent on the device: ' + e.join(', ') : ''; };
  const packBytes = () => F.librarySize(allFrames());

  // ------------------------------------------------------------ logging / progress
  function log(msg, cls) {
    const el = $('log');
    const line = '[' + new Date().toLocaleTimeString() + '] ' + msg + '\n';
    el.textContent += line;
    el.scrollTop = el.scrollHeight;
    if (cls === 'error') console.error(msg); else console.log(msg);
  }
  function progress(frac, text) { $('progressBar').style.width = Math.round(frac * 100) + '%'; $('progressText').textContent = text || ''; }
  function fail(e, what) { log((what ? what + ': ' : '') + (e && e.message || e), 'error'); alert((what ? what + '\n\n' : '') + (e && e.message || e)); }

  // ------------------------------------------------------------ rendering UI
  function renderMeter() {
    const g = globalOpts(), used = packBytes(), limit = g.limit;
    const meter = $('meter'); meter.innerHTML = '';
    const header = 20 + 8 * allFrames().length;
    const segs = [{ bytes: header, color: '#666', label: 'header' }].concat(state.pads.map((p, i) => ({
      bytes: p.slots.reduce((a, s) => a + F.packedSize(s.frames.length), 0), color: PAD_COLORS[i], label: F.PADS[i].name,
    })));
    for (const s of segs) {
      const d = document.createElement('div');
      d.className = 'seg'; d.style.background = s.color; d.style.width = (100 * s.bytes / Math.max(limit, used)) + '%';
      d.title = s.label + ': ' + fmtBytes(s.bytes);
      meter.appendChild(d);
    }
    if (used > limit) { const o = document.createElement('div'); o.className = 'over'; meter.appendChild(o); }
    const secs = allFrames().reduce((a, b) => a + b, 0) / F.SAMPLE_RATE;
    const over = used > limit;
    $('meterText').innerHTML = (over ? '<span class="meter-text-over">OVER LIMIT by ' + fmtBytes(used - limit) + '</span> · ' : '') +
      fmtBytes(used) + ' of ' + fmtBytes(limit) + ' (' + (100 * used / limit).toFixed(1) + '%) · ' + secs.toFixed(2) + ' s of audio · ' +
      fmtBytes(Math.max(0, limit - used)) + ' free (≈' + (Math.max(0, limit - used) / 1.5 / F.SAMPLE_RATE).toFixed(2) + ' s)';
    $('meterLegend').innerHTML = segs.slice(1).map(s => '<span><i style="background:' + s.color + '"></i>' + s.label + '</span>').join('');
    $('btnExportDfu').disabled = over;
    updateDeviceButtons();
  }

  function renderPads() {
    const root = $('pads'); root.innerHTML = '';
    const longest = Math.max(1, ...state.pads.flatMap(p => p.slots.map(s => s.frames.length)));
    state.pads.forEach((pad, pi) => {
      if (pi === 0) root.appendChild(el('div', 'group-title', 'PCM pads'));
      if (pi === 6) root.appendChild(el('div', 'group-title', 'Analog + PCM pads (sound “An” is the analog circuit)'));
      const info = F.PADS[pi];
      const card = el('div', 'pad');
      card.style.borderTop = '3px solid ' + PAD_COLORS[pi];
      const head = el('div', 'pad-head');
      const bytes = pad.slots.reduce((a, s) => a + F.packedSize(s.frames.length), 0);
      head.innerHTML = '<b>' + (pi + 1) + '. ' + info.name + '</b><span class="padsize">' + pad.slots.length + ' samples · ' + (bytes / 1024).toFixed(1) + ' KB</span>';
      card.appendChild(head);
      if (info.analog) {
        const an = el('div', 'slot analog');
        an.innerHTML = '<div class="lbl">An</div><div class="mid"><div class="name">Analog voice (not part of the pack)</div></div><div></div>';
        card.appendChild(an);
      }
      pad.slots.forEach((slot, si) => card.appendChild(renderSlot(pi, si, slot, longest)));
      const std = F.STANDARD_COUNTS[pi];
      if (pad.slots.length !== std) {
        card.appendChild(el('div', 'small pad-warn', pad.slots.length > std
          ? '⚠ More sounds than official packs (' + std + '). Tested on a real unit (15 sounds on one pad): all of them play from the pad and from a pattern. The display only names sounds 1–9; 10 shows blank and 11–15 all show a lone “1”.'
          : '⚠ Fewer sounds than official packs (' + std + '). Untested: kits that select a missing sound may confuse the device.'));
      }
      const add = el('button', 'add', '+ Add sample slot');
      add.onclick = () => {
        if (pad.slots.length >= std && !confirm('Official packs have ' + std + ' samples on this pad. On a real unit, up to 15 sounds on a pad all played, but the display only names sounds 1–9 (10 shows blank, 11 and up show a lone “1”). Add one anyway?')) return;
        pad.slots.push(newSlot()); refresh();
      };
      card.appendChild(add);
      addDrop(card, files => importFiles(pi, null, files)); // dropped on the card (not a slot): fill empty slots only
      root.appendChild(card);
    });
  }

  // nothing for a sound as it came in the opened pack; "edited" when a sound that came with the pack was changed or replaced;
  // "new" for a sound put in a slot that was empty (or added) since the pack was opened or started. A sound from the pack
  // cleared with ✕ is "edited" too (the user's decision, 2026-11-28); a slot that was empty and still is has no mark.
  function slotMark(pi, si, slot) {
    const loaded = (state.pads[pi].loaded || [])[si];
    if (slot.origin === 'pack' && !slot.edited) return '';
    if (slot.origin === 'empty') return loaded ? '<span class="mark-edited">edited</span>' : '';
    return ' · ' + (loaded ? '<span class="mark-edited">edited</span>' : '<span class="mark-new">new</span>');
  }
  function renderSlot(pi, si, slot, longest) {
    const row = el('div', 'slot' + (slot.origin === 'empty' ? ' empty' : ''));
    const lbl = el('div', 'lbl', F.slotLabel(pi, si));
    const mid = el('div', 'mid');
    const name = el('div', 'name', slot.origin === 'empty' ? 'empty — drop audio here or click' : slot.name);
    name.title = slot.name;
    const cv = document.createElement('canvas'); cv.className = 'wave';
    const meta = el('div', 'meta');
    if (slot.origin === 'empty') meta.innerHTML = slotMark(pi, si, slot);
    else {
      meta.innerHTML = fmtSec(slot.frames.length) + ' · ' + (F.packedSize(slot.frames.length) / 1024).toFixed(1) + ' KB' +
        slotMark(pi, si, slot) +
        (slot.truncated ? ' · <span class="warn">cut to fit</span>' : '') +
        (slot.clipped ? ' · <span class="warn">clipping</span>' : '');
    }
    mid.append(name, cv, meta);
    mid.onclick = () => (slot.origin === 'empty' ? browseInto(pi, si) : openEditor(pi, si));
    const btns = el('div', 'btns');
    const play = el('button', '', '▶'); play.title = 'Preview (exact 12-bit / 32 kHz data)';
    play.disabled = slot.origin === 'empty';
    play.onclick = () => A.play(slot.frames);
    const edit = el('button', ''); edit.appendChild(el('span', 'mirror', '✎')); edit.title = 'Edit / settings'; edit.onclick = () => openEditor(pi, si);
    const gen = el('button', '', '✨'); gen.title = slot.synth ? 'Change this generated sound (sound generator)' : 'Generate a sound for this slot (sound generator)'; gen.onclick = () => openSynth(pi, si);
    const clr = el('button', 'del', '✕'); clr.title = 'Clear (make silent)';
    clr.disabled = slot.origin === 'empty';
    clr.onclick = () => { state.pads[pi].slots[si] = newSlot(); refresh(); };
    btns.append(play, gen, edit, clr);
    row.append(lbl, mid, btns);
    addDrop(row, files => importFiles(pi, si, files));
    requestAnimationFrame(() => A.drawWaveform(cv, slot.frames, { fullFrames: longest > 16000 ? Math.max(16000, slot.frames.length) : longest, color: slot.origin === 'empty' ? emptyWaveColor() : PAD_COLORS[pi] }));
    return row;
  }

  // ------------------------------------------------------------ theme (light / dark)
  const emptyWaveColor = () => getComputedStyle(document.documentElement).getPropertyValue('--wave-empty').trim() || '#555';
  function applyTheme(theme, save) {
    document.documentElement.setAttribute('data-theme', theme);
    if (save) { try { localStorage.setItem('uno-theme', theme); } catch (e) { /* storage blocked: keep for this visit only */ } }
    const b = $('btnTheme'); // the icon shows what a click switches TO
    b.textContent = theme === 'dark' ? '☀' : '☾';
    b.title = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    b.setAttribute('aria-label', b.title);
    if (state.pads.length) refresh(); // waveforms are canvas drawings: redraw with the new colours
  }
  $('btnTheme').onclick = () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark', true);

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
  function refresh() { renderPads(); renderMeter(); }
  function rerenderAll() { state.pads.forEach(p => p.slots.forEach(render)); refresh(); }

  // ------------------------------------------------------------ drag & drop / import
  function addDrop(target, onFiles) {
    // stopPropagation: the innermost target (slot, then pad card, then page) handles the drop exactly once
    target.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); target.classList.add('drop'); });
    target.addEventListener('dragleave', e => { e.stopPropagation(); target.classList.remove('drop'); });
    target.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation(); target.classList.remove('drop');
      const files = [...e.dataTransfer.files];
      if (files.length) onFiles(files);
    });
  }
  let browseTarget = null;
  function browseInto(pi, si) { browseTarget = [pi, si]; $('fileAudio').value = ''; $('fileAudio').click(); }
  $('fileAudio').onchange = () => { if (browseTarget && $('fileAudio').files.length) importFiles(browseTarget[0], browseTarget[1], [...$('fileAudio').files]); };

  /**
   * Import audio files into pad `pi`.
   * si = slot index: fill that slot and the following ones (replacing what is there).
   * si = null: fill only the pad's empty slots, in order (nothing is overwritten).
   */
  async function importFiles(pi, si, files) {
    if (files.length === 1 && /\.(dfu|bin)$/i.test(files[0].name)) return openPackFile(files[0]);
    const pad = state.pads[pi];
    const targets = si === null
      ? pad.slots.map((s, i) => (s.origin === 'empty' ? i : -1)).filter(i => i >= 0)
      : pad.slots.map((s, i) => i).filter(i => i >= si);
    let skipped = 0, t = 0;
    for (const f of files) {
      if (t >= targets.length) { skipped++; continue; }
      const k = targets[t];
      try {
        const dec = await A.decodeToMono32k(f);
        const slot = newSlot({ name: f.name, origin: 'file', src: dec.data });
        render(slot);
        pad.slots[k] = slot;
        log('Imported ' + f.name + ' → ' + F.PADS[pi].name + ' ' + F.slotLabel(pi, k) + ' (' + dec.duration.toFixed(3) + ' s source, ' + dec.channels + ' ch → ' + fmtSec(slot.frames.length) + ')');
        t++;
      } catch (e) { fail(e, 'Could not decode ' + f.name); }
    }
    if (skipped) {
      log(skipped + ' file(s) not imported: no ' + (si === null ? 'empty' : 'more') + ' slots on ' + F.PADS[pi].name +
        '. Drop onto a specific slot to replace it, or use “+ Add sample slot”.');
    }
    refresh();
  }

  // ------------------------------------------------------------ open / export
  $('btnOpen').onclick = () => { $('fileOpen').value = ''; $('fileOpen').click(); };
  $('fileOpen').onchange = () => { if ($('fileOpen').files[0]) openPackFile($('fileOpen').files[0]); };
  document.body.addEventListener('dragover', e => e.preventDefault());
  document.body.addEventListener('drop', e => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f && /\.(dfu|bin)$/i.test(f.name)) openPackFile(f);
  });

  async function openPackFile(file) {
    try { loadPackBytes(new Uint8Array(await file.arrayBuffer()), file.name); } catch (e) { fail(e, 'Could not open ' + file.name); }
  }
  function loadPackBytes(bytes, label) {
    const pack = F.openPack(bytes);
    const base = label.replace(/\.(dfu|bin)$/i, '');
    state.pads = pack.pads.map((samples, pi) => ({
      slots: samples.map((s, si) => newSlot({ name: base + ' ' + F.PADS[pi].id + '-' + F.slotLabel(pi, si), origin: 'pack', orig12: s.frames, frames: s.frames })),
      loaded: samples.map(() => true), // these positions held a sound when the pack was opened: changes to them show "edited"
    }));
    const meta = pack.dfu && pack.dfu.images[0].meta;
    state.packName = meta || base;
    $('packName').value = state.packName;
    state.loadedFrom = label;
    const secs = allFrames().reduce((a, b) => a + b, 0) / F.SAMPLE_RATE;
    log('Opened ' + label + ': ' + pack.counts.reduce((a, b) => a + b, 0) + ' samples (' + pack.counts.join(',') + '), ' +
      fmtBytes(pack.length) + ', ' + secs.toFixed(2) + ' s; library CRC ' + (pack.crc.ok ? 'OK' : 'BAD') +
      (pack.dfu ? '; file CRC ' + (pack.dfu.crcOk ? 'OK' : 'BAD') + '; suffix ' + hex4(pack.dfu.suffix.vid) + ':' + hex4(pack.dfu.suffix.pid) : ''));
    pack.warnings.forEach(w => log('  warning: ' + w));
    markSaved();
    refresh();
  }

  function buildLibraryBytes() {
    const g = globalOpts();
    return F.buildLibrary(state.pads.map(p => p.slots.map(s => ({ frames: s.frames }))), { maxBytes: g.limit });
  }
  const safeName = s => (s || 'pack').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'pack';
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  $('btnExportDfu').onclick = () => {
    try {
      const lib = buildLibraryBytes();
      const dfu = F.buildDfu(lib, { pid: globalOpts().pid, meta: $('packName').value });
      const check = F.openPack(dfu); // self-check before handing it out
      if (!check.crc.ok || !check.dfu.crcOk) throw new Error('internal error: built file failed its own CRC check');
      download(new Blob([dfu], { type: 'application/octet-stream' }), safeName($('packName').value) + '.dfu');
      log('Exported ' + safeName($('packName').value) + '.dfu (' + fmtBytes(dfu.length) + ', library ' + fmtBytes(lib.length) + ')');
      markSaved();
      if (emptyNote()) log('  note: ' + emptyNote());
    } catch (e) { fail(e, 'Export failed'); }
  };
  $('btnExportWav').onclick = () => {
    const files = [];
    const manifest = { name: $('packName').value, sampleRate: 32000, pads: [] };
    state.pads.forEach((p, pi) => {
      const entry = { pad: pi + 1, id: F.PADS[pi].id, name: F.PADS[pi].name, analog: F.PADS[pi].analog, samples: [] };
      p.slots.forEach((s, si) => {
        const fname = String(pi + 1).padStart(2, '0') + '-' + F.PADS[pi].id + '-' + F.slotLabel(pi, si) + '.wav';
        files.push({ name: fname, data: A.encodeWav(s.frames) });
        entry.samples.push({ file: fname, label: F.slotLabel(pi, si), frames: s.frames.length, source: s.name || null });
      });
      manifest.pads.push(entry);
    });
    files.push({ name: 'pack.json', data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
    download(UnoZip.makeZip(files, F.crc32), safeName($('packName').value) + '-wav.zip');
    log('Exported ' + (files.length - 1) + ' WAV files + pack.json');
  };
  $('btnNew').onclick = () => { if (!unsaved() || confirm('Start a new, empty pack? Unsaved changes are lost.')) { newPack(); $('packName').value = 'My pack'; refresh(); } };
  $('packName').oninput = () => { state.packName = $('packName').value; };
  for (const id of ['optNormalize', 'optTrim', 'optDither']) $(id).onchange = rerenderAll;
  for (const id of ['optLimit', 'optPid']) $(id).onchange = renderMeter;

  // ------------------------------------------------------------ slot editor
  let editing = null;
  function openEditor(pi, si) {
    const slot = state.pads[pi].slots[si];
    editing = { pi, si, draft: newSlot(Object.assign({}, slot, { settings: Object.assign({}, slot.settings) })) };
    $('dlgTitle').textContent = F.PADS[pi].name + ' — sound ' + F.slotLabel(pi, si);
    $('dlgSource').textContent = slot.origin === 'empty' ? 'Empty slot.' : 'Source: ' + slot.name + (slot.origin === 'pack' ? ' (12-bit data from the opened pack; untouched until you change a setting)' : '');
    const s = slot.settings;
    $('dlgGain').value = s.gainDb; $('dlgNormalize').value = s.normalize; $('dlgTrim').value = s.trim;
    $('dlgMax').value = s.maxSeconds; $('dlgFade').value = s.fadeOutMs; $('dlgReverse').checked = s.reverse;
    $('dlgRemove').disabled = state.pads[pi].slots.length <= 1;
    updateDraft(false);
    $('slotDialog').showModal();
  }
  function readDialog() {
    return {
      gainDb: +$('dlgGain').value || 0, normalize: $('dlgNormalize').value, trim: $('dlgTrim').value,
      maxSeconds: Math.min(2.048, Math.max(0.001, +$('dlgMax').value || 2.048)), fadeOutMs: Math.max(0, +$('dlgFade').value || 0), reverse: $('dlgReverse').checked,
    };
  }
  function updateDraft(fromInput = true) {
    const d = editing.draft;
    if (fromInput) { d.settings = readDialog(); if (d.origin === 'pack') d.edited = true; }
    render(d);
    const color = PAD_COLORS[editing.pi]; // capture now: the dialog may be closed before the frame is drawn
    requestAnimationFrame(() => A.drawWaveform($('dlgWave'), d.frames, { color }));
    $('dlgInfo').textContent = d.origin === 'empty' ? '' : fmtSec(d.frames.length) + ' · ' + fmtBytes(F.packedSize(d.frames.length)) +
      (d.truncated ? ' · cut to max length (with fade-out)' : '') + (d.clipped ? ' · WARNING: clipping, lower the gain' : '');
  }
  for (const id of ['dlgGain', 'dlgNormalize', 'dlgTrim', 'dlgMax', 'dlgFade', 'dlgReverse']) $(id).addEventListener('input', () => updateDraft());
  $('dlgPlay').onclick = () => A.play(editing.draft.frames);
  $('dlgReplace').onclick = () => { const { pi, si } = editing; $('slotDialog').close(); browseInto(pi, si); };
  $('dlgGenerate').onclick = () => { const { pi, si } = editing; $('slotDialog').close(); openSynth(pi, si); };
  $('dlgRemove').onclick = () => {
    const { pi, si } = editing;
    if (!confirm('Remove this slot? The pad will have ' + (state.pads[pi].slots.length - 1) + ' samples, and later sounds shift down by one (kits refer to sounds by number).')) return;
    state.pads[pi].slots.splice(si, 1); (state.pads[pi].loaded || []).splice(si, 1); $('slotDialog').close(); refresh();
  };
  // Commit on the Apply click itself (synchronously), not in the dialog's asynchronous 'close' event,
  // so an immediate Export/Flash always sees the edit.
  $('dlgApply').addEventListener('click', () => {
    if (!editing) return;
    const { pi, si, draft } = editing;
    if (state.pads[pi].slots[si]) { state.pads[pi].slots[si] = draft; refresh(); }
  });
  $('slotDialog').addEventListener('close', () => { A.stop(); editing = null; });

  // ------------------------------------------------------------ sound generator
  // Makes a sound with js/synth.js and puts it into a slot as if it had been imported (the slot's gain, normalise, trim and fade, and
  // the pack's dither, apply as to any sound). The slot keeps { engine, params, seed }, so ✨ on it opens the same settings again.
  const S = window.HitSynth.create(32000, { profile: 'uno' }); // the generator, shared with Hit Foundry (js/synth.js is its copy)
  const EXTRA_COLOUR = '#a78bfa'; // the Extra tweaks (settings 🎲 Roll never changes), as in Hit Foundry
  const FX_PAD_COLOUR = { shape: 'cowbell', drive: 'clap', crush: 'cymbal', room: 'kick2' }; // each effect's sliders in a pad's colour
  // The Help's lists of generators and effects, made from the generator itself, so they always match it (it is Hit Foundry's)
  (function helpGenerators() {
    const box = $('helpGenerators'), fxBox = $('helpFx'), names = id => F.PADS.filter(p => S.PAD_DEFAULTS[p.id] && S.PAD_DEFAULTS[p.id].engine === id).map(p => p.name);
    for (const g of S.GROUPS) {
      const dl = el('dl');
      for (const e of S.ENGINES.filter(x => x.group === g)) {
        const dd = el('dd', '', e.about + ' '), starts = names(e.id);
        dd.appendChild(el('span', 'muted', (starts.length ? 'Starts on: ' + starts.join(', ') + '. ' : '') + 'Settings: ' + e.params.map(p => p.name).join(', ') + '.'));
        dl.append(el('dt', '', e.name), dd);
      }
      box.append(el('h4', '', g), dl);
    }
    const words = { shape: 'yellow', drive: 'red', crush: 'green', room: 'blue' };
    for (const g of S.FX_GROUPS) {
      const dt = el('dt', '', g.name + ' '), ul = el('ul'), dd = el('dd');
      dt.appendChild(el('span', 'muted small', '(' + (words[g.id] || '') + ')'));
      for (const p of S.FX.filter(q => q.fx === g.id)) { const li = el('li'); li.append(el('b', '', p.name), ': ' + p.about + '.'); ul.appendChild(li); }
      dd.appendChild(ul); fxBox.append(dt, dd);
    }
  })();
  let synth = null; // { pi, si, engine, params, seed, locks: Set, draft }
  const sliderPos = (p, v) => Math.round(1000 * (p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : (v - p.min) / (p.max - p.min)));
  const sliderValue = (p, pos) => S.clampParam(p, p.log ? p.min * Math.pow(p.max / p.min, pos / 1000) : p.min + (p.max - p.min) * pos / 1000);
  function paramText(p, v) {
    if (p.labels) return p.labels[Math.round(v) - p.min] || String(v);
    if (p.off != null && v >= p.off) return 'off';
    if (p.unit === 'curve') return (v < 0.4 ? 'fast ' : v > 0.6 ? 'slow ' : 'even ') + v.toFixed(2);
    if (p.unit === 'Hz') { const t = v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : Math.round(v) + ' Hz'; return p.note ? t + ' · ' + S.noteName(v).name : t; }
    if (p.unit === 'ms') return v === 0 ? '0 ms' : v >= 1000 ? (v / 1000).toFixed(2) + ' s' : v < 10 ? v.toFixed(v < 1 ? 2 : 1) + ' ms' : Math.round(v) + ' ms';
    if (p.step === 1) return String(Math.round(v));
    // narrow ranges (0-1 and the like) show 3 decimals, so the smallest slider move (1/1000 of the range) shows (the user's choice, 2026-11-28)
    return v.toFixed(p.max - p.min <= 2 ? 3 : 2) + (p.unit ? ' ' + p.unit : '');
  }
  function openSynth(pi, si) {
    const slot = state.pads[pi].slots[si], padId = F.PADS[pi].id, was = slot.synth;
    const start = was ? { engine: was.engine, params: Object.assign({}, was.params) } : S.defaultsFor(padId);
    synth = { pi, si, engine: start.engine, params: start.params, fx: Object.assign(S.fxDefaults(), was ? was.fx : S.shapeFor(padId)), seed: was ? was.seed : S.newSeed(), locks: new Set() };
    $('synTitle').textContent = 'Generate: ' + F.PADS[pi].name + ' — sound ' + F.slotLabel(pi, si);
    const sel = $('synEngine'); sel.innerHTML = '';
    // grouped (Drums, FM, Modelled, Modular / FX); in Drums the pad's own generator first
    for (const g of S.GROUPS) { const og = document.createElement('optgroup'); og.label = g; for (const e of S.enginesFor(padId).filter(x => x.group === g)) og.appendChild(new Option(e.name, e.id)); sel.appendChild(og); }
    sel.value = synth.engine;
    synthParamsUi(); synthFxUi(); synthRender();
    $('synFxBox').open = S.fxOn(synth.fx); // open when the sound has effects
    $('synthDialog').showModal();
  }
  // one slider per setting: the generator's (with a 🔒 each) or the effects' (no lock: 🎲 Roll changes only the Envelope), or an Extra tweak (no lock: Roll never changes it)
  function sliderRow(box, p, values, idPrefix, withLock, fixed) {
    const name = el('label', 'syn-name', p.name), range = document.createElement('input'), out = document.createElement('output');
    range.type = 'range'; range.id = idPrefix + p.id; range.dataset.param = p.id;
    // a setting with named choices, or whole numbers only (bits, claps, notes), moves one choice or one number at a time
    const whole = p.labels || p.step === 1;
    if (whole) { range.min = p.min; range.max = p.max; range.step = 1; range.value = values[p.id]; } else { range.min = 0; range.max = 1000; range.step = 1; range.value = sliderPos(p, values[p.id]); }
    name.htmlFor = range.id; if (p.about) name.title = range.title = p.about + (fixed ? '. 🎲 Roll never changes it' : '');
    if (fixed) { range.classList.add('extra'); range.style.accentColor = EXTRA_COLOUR; }
    out.textContent = paramText(p, values[p.id]);
    range.oninput = () => { values[p.id] = whole ? +range.value : sliderValue(p, +range.value); out.textContent = paramText(p, values[p.id]); synthRender(); if (!withLock) synthFxState(); };
    range.onchange = () => { if ($('synAuto').checked) A.play(synth.draft.frames); };
    box.append(name, range, out);
    if (!withLock) { box.appendChild(el('span')); return; }
    const lock = el('button', 'lock', '🔒');
    lock.type = 'button'; lock.dataset.param = p.id;
    const lockUi = () => { const on = synth.locks.has(p.id); lock.classList.toggle('on', on); lock.title = on ? p.name + ' is locked: 🎲 Roll keeps it. Click to unlock.' : 'Lock ' + p.name + ' so 🎲 Roll keeps it'; lock.setAttribute('aria-pressed', on); };
    lock.onclick = () => { synth.locks.has(p.id) ? synth.locks.delete(p.id) : synth.locks.add(p.id); lockUi(); };
    lockUi();
    box.appendChild(lock);
  }
  function synthFxUi() {
    const box = $('synFx'); box.innerHTML = '';
    // a title per effect, and its sliders in a pad's colour: Cowbell yellow (envelope), Clap red (overdrive), Cymbal green (crusher), Kick 2 blue (room)
    const colour = FX_PAD_COLOUR;
    for (const g of S.FX_GROUPS) {
      const c = PAD_COLORS[F.PADS.findIndex(p => p.id === colour[g.id])], t = el('div', 'syn-fx-title', g.name);
      t.style.borderLeftColor = c; box.appendChild(t);
      for (const p of S.FX.filter(q => q.fx === g.id)) { sliderRow(box, p, synth.fx, 'synfx-', false); box.querySelector('#synfx-' + p.id).style.accentColor = c; }
    }
    synthFxState();
  }
  const synthFxState = () => { const on = S.fxOn(synth.fx); $('synFxOff').disabled = !on; $('synFxState').textContent = on ? 'on' : 'off'; };
  function synthParamsUi() {
    const e = S.engineById(synth.engine), box = $('synParams');
    $('synAbout').textContent = e.about;
    box.innerHTML = '';
    for (const p of e.params.filter(q => !q.noRoll)) sliderRow(box, p, synth.params, 'syn-', true);
    const fixed = e.params.filter(q => q.noRoll);
    if (!fixed.length) return;
    const head = el('div', 'extra-head'); // across the grid, so the columns stay in line
    head.append(el('h4', '', 'Extra tweaks'), el('span', 'muted small', '🎲 Roll leaves these alone'));
    box.appendChild(head);
    for (const p of fixed) sliderRow(box, p, synth.params, 'syn-', false, true);
  }
  function synthRender() {
    const { pi, si } = synth, old = state.pads[pi].slots[si], e = S.engineById(synth.engine);
    const src = S.render(synth.engine, synth.params, synth.seed, synth.fx);
    // a generated sound replaced by another keeps its own gain, trim and fade; anything else starts from the defaults
    const props = { name: '✨ ' + e.name, origin: 'synth', src, synth: { engine: synth.engine, params: Object.assign({}, synth.params), fx: Object.assign({}, synth.fx), seed: synth.seed } };
    if (old.synth) props.settings = Object.assign({}, old.settings);
    const d = synth.draft = newSlot(props);
    render(d);
    const color = PAD_COLORS[pi];
    requestAnimationFrame(() => A.drawWaveform($('synWave'), d.frames, { color }));
    const after = packBytes() - F.packedSize(old.frames.length) + F.packedSize(d.frames.length), limit = globalOpts().limit, over = after > limit;
    $('synInfo').innerHTML = fmtSec(d.frames.length) + ' · ' + (F.packedSize(d.frames.length) / 1024).toFixed(1) + ' KB for this sound · the pack would use ' +
      '<span class="' + (over ? 'warn' : '') + '">' + (after / 1024).toFixed(0) + ' of ' + (limit / 1024).toFixed(0) + ' KB' + (over ? ', over the size limit: shorten the decay, or make other sounds shorter' : '') + '</span>';
  }
  $('synEngine').onchange = () => {
    synth.engine = $('synEngine').value; synth.params = S.defaultsFor(F.PADS[synth.pi].id, synth.engine).params; synth.locks.clear();
    Object.assign(synth.fx, S.shapeFor(F.PADS[synth.pi].id, synth.engine));
    synthParamsUi(); synthFxUi(); synthRender(); if ($('synAuto').checked) A.play(synth.draft.frames);
  };
  $('synRoll').onclick = () => {
    synth.seed = S.newSeed();
    synth.params = S.roll(synth.engine, synth.params, synth.locks, synth.seed, F.PADS[synth.pi].id);
    synth.fx = S.rollShape(synth.engine, synth.params, synth.fx, null, synth.seed); // a new Envelope (attack, curve, hold) too; the other effects stay
    synthParamsUi(); synthFxUi(); synthRender(); if ($('synAuto').checked) A.play(synth.draft.frames);
  };
  $('synReset').onclick = () => {
    const d = S.defaultsFor(F.PADS[synth.pi].id, synth.engine).params;
    for (const k of Object.keys(d)) if (!synth.locks.has(k)) synth.params[k] = d[k];
    Object.assign(synth.fx, S.shapeFor(F.PADS[synth.pi].id, synth.engine));
    synthParamsUi(); synthFxUi(); synthRender(); if ($('synAuto').checked) A.play(synth.draft.frames);
  };
  $('synPlay').onclick = () => A.play(synth.draft.frames);
  $('synFxOff').onclick = () => { synth.fx = S.fxDefaults(); synthFxUi(); synthRender(); if ($('synAuto').checked) A.play(synth.draft.frames); };
  // committed on the click itself, as Apply in the sound editor is
  $('synApply').addEventListener('click', () => {
    if (!synth) return;
    const { pi, si, draft } = synth;
    state.pads[pi].slots[si] = draft;
    log('Generated ' + F.PADS[pi].name + ' ' + F.slotLabel(pi, si) + ': ' + draft.name.replace('✨ ', '') + ' (' + fmtSec(draft.frames.length) + ', ' + (F.packedSize(draft.frames.length) / 1024).toFixed(1) + ' KB)');
    refresh();
  });
  $('synthDialog').addEventListener('close', () => { A.stop(); synth = null; });

  // ------------------------------------------------------------ device: MIDI
  let midi = null, dfu = null, busy = false;
  const hex4 = n => n.toString(16).padStart(4, '0');
  // The firmware this tool works with: 1.0.3, the version reply's "01.03" (the user's decision, 2026-11-27, as in the UNO Drum Editor).
  // IK's custom sound packs may need only 1.0.2, but 1.0.3 is the only firmware this tool has been tested with. Update mode, the
  // bootloader and flashing unlock only once the unit has answered 01.03 in this visit: the bootloader cannot tell the firmware
  // version, so it is asked over MIDI before update mode (and remembered while the unit is in update mode, with no MIDI port).
  const FIRMWARE = '01.03';
  const firmwareOf = text => String(text || '').trim().split(/\s+/)[0] || '';
  let firmwareOk = false;
  const FIRMWARE_NEEDED = 'This tool works only with UNO Drum firmware 1.0.3 (version reply 01.03), the version it was tested with.';
  function updateDeviceButtons() {
    const pcm = dfu && pcmAlt();
    $('btnBoot').disabled = busy || !(midi && midi.output) || !firmwareOk;
    $('btnUsb').disabled = busy || !firmwareOk;
    $('btnFlash').disabled = busy || !pcm || packBytes() > globalOpts().limit;
    $('btnReadPcm').disabled = busy || !pcm;
    $('btnRestore').disabled = busy || !pcm;
  }
  $('btnMidi').onclick = async () => {
    if (!window.UnoMidi.supported()) return fail('This browser has no Web MIDI support. Use Chrome or Edge (or Firefox with the site permission add-on).');
    try {
      midi = midi || await new window.UnoMidi().init();
      midi.onchange = e => {
        // The browser fires these when ports open/close, including as a side effect of our own connecting.
        if (e && e.port) log('MIDI port event: ' + e.port.type + ' "' + e.port.name + '" ' + e.port.state + '/' + e.port.connection);
        pickMidi();
      };
      versionAskedFor = null; // a deliberate click always asks again
      await pickMidi();
    } catch (e) { fail(e, 'MIDI access failed'); }
  };
  let versionAskedFor = null; // output id we have already asked (or are asking) for its version
  async function pickMidi(outId) {
    const { outputs } = midi.ports();
    const sel = $('midiPort');
    sel.innerHTML = outputs.map(o => '<option value="' + o.id + '">' + o.name + '</option>').join('');
    const { output } = midi.select(outId);
    sel.hidden = outputs.length < 2 && !!output;
    if (output) sel.value = output.id;
    sel.onchange = () => pickMidi(sel.value);
    if (!output) { versionAskedFor = null; $('midiStatus').textContent = 'No UNO Drum MIDI port found. Ports: ' + (outputs.map(o => o.name).join(', ') || 'none'); updateDeviceButtons(); return; }
    if (versionAskedFor === output.id) { updateDeviceButtons(); return; } // already asked; ignore repeat port events
    versionAskedFor = output.id;
    $('midiStatus').textContent = 'Connected: ' + output.name;
    updateDeviceButtons();
    const status = $('midiStatus');
    status.classList.remove('fw-bad');
    try {
      const { text: v, raw } = await midi.firmwareInfo();
      firmwareOk = firmwareOf(v) === FIRMWARE;
      status.textContent = 'Connected: ' + output.name + ' · firmware ' + v + (firmwareOk ? '' : ' · not 1.0.3: update the unit with IK\'s firmware updater first');
      status.classList.toggle('fw-bad', !firmwareOk);
      log('UNO Drum firmware version: ' + v);
      log('Raw reply (' + raw.length + ' bytes): ' + Array.from(raw, b => b.toString(16).padStart(2, '0')).join(' '));
      if (!firmwareOk) log(FIRMWARE_NEEDED + ' This unit answered ' + (firmwareOf(v) || '(nothing)') + ', so update mode and flashing stay locked. Update the unit with IK\'s firmware updater, then press “Connect UNO Drum (MIDI)” again.', 'error');
    } catch (e) {
      firmwareOk = false;
      status.textContent = 'Connected: ' + output.name + ' · the firmware version did not come back: press Connect again';
      status.classList.add('fw-bad');
      log('Firmware version query got no reply (' + e.message + '). Click “Connect UNO Drum (MIDI)” again to retry: update mode and flashing unlock once the unit answers with firmware 1.0.3.');
    }
    updateDeviceButtons();
  }
  $('btnBoot').onclick = () => {
    if (!firmwareOk) return fail(FIRMWARE_NEEDED + ' Press “Connect UNO Drum (MIDI)” first.');
    if (!confirm('Put the UNO Drum into update mode now?\n\nThe display will show UPd. Nothing is erased yet. To leave update mode without flashing, just power-cycle the UNO Drum.')) return;
    try { midi.enterUpdateMode(); log('Sent BOOT UNO SysEx. The display should show UPd; then click “Connect bootloader (USB)”.'); $('midiStatus').textContent = 'Update mode requested.'; }
    catch (e) { fail(e, 'Could not send SysEx'); }
  };

  // ------------------------------------------------------------ device: USB DFU
  const pcmAlt = () => dfu && dfu.alts.find(a => /PCM Library/i.test(a.name) && a.layout && a.layout.start === F.REGION_ADDRESS);
  $('btnUsb').onclick = async () => {
    if (!firmwareOk) return fail(FIRMWARE_NEEDED + ' Press “Connect UNO Drum (MIDI)” first, before update mode: the bootloader cannot tell the version.');
    if (!window.DfuSe.supported()) return fail('This browser has no WebUSB support. Use Chrome or Edge on desktop, or the official installer / dfu-util instead (see README).');
    try {
      if (dfu) await dfu.close();
      dfu = null; $('deviceSummary').textContent = ''; $('usbStatus').textContent = '';
      dfu = await window.DfuSe.DfuSeDevice.request();
      if (dfu.device.productId !== 0x0049) throw new Error('That is not the UNO Drum bootloader (it is ' + dfu.label + '). Use “Enter update mode” first; the display must show UPd.');
      const alts = await dfu.open();
      log('Opened ' + dfu.label + ', DFU transfer size ' + dfu.transferSize + ' bytes');
      alts.forEach(a => log('  alt ' + a.alt + ': ' + a.name + (a.layout ? '  [' + '0x' + a.layout.start.toString(16) + '–0x' + a.layout.end.toString(16) + ', ' + ((a.layout.end - a.layout.start) / 1024) + ' KB]' : '')));
      const pcm = pcmAlt();
      $('usbStatus').textContent = pcm ? 'Bootloader ready: ' + dfu.label + ' · PCM region alt ' + pcm.alt + ' (' + ((pcm.layout.end - pcm.layout.start) / 1024) + ' KB)' : 'Connected, but no “PCM Library” region at 0x08040000 was found — refusing to flash.';
      $('deviceSummary').textContent = pcm ? '· bootloader connected' : '';
    } catch (e) {
      dfu = null;
      if (e && e.name === 'NotFoundError') {
        // Either the picker was cancelled, or its list was empty because no bootloader is present.
        log('No bootloader selected. If the picker list was empty, put the UNO Drum into update mode first (“Enter update mode”; the display shows UPd).');
        $('usbStatus').textContent = 'No bootloader selected. The unit must show UPd (use “Enter update mode”).';
      } else {
        const denied = /access|denied|security/i.test(String(e && e.message));
        fail(e, 'USB connection failed' + (denied ? ' (the bootloader was found but could not be opened: on Windows it needs the WinUSB driver; on Linux add a udev rule for 1963:0049)' : ''));
      }
    }
    updateDeviceButtons();
  };

  async function withBusy(fn) {
    busy = true; updateDeviceButtons();
    try { await fn(); } finally { busy = false; updateDeviceButtons(); }
  }

  // Erase + write + read-back verify of a finished library. Throws on failure; returns true if verified.
  async function programLibrary(pcm, lib) {
    const t0 = performance.now();
    log('Flashing ' + fmtBytes(lib.length) + ' to alt ' + pcm.alt + ' @ 0x' + F.REGION_ADDRESS.toString(16));
    await dfu.write(pcm.alt, F.REGION_ADDRESS, lib, p => {
      progress(p.done / p.total, p.phase === 'erase' ? 'Erasing sector at 0x' + p.address.toString(16) + '…' : p.phase === 'write' ? 'Writing… ' + Math.round(100 * p.done / p.total) + '%' : 'Written.');
    });
    log('Write complete in ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s. Verifying…');
    try {
      const back = await dfu.read(pcm.alt, F.REGION_ADDRESS, lib.length, p => progress(p.done / p.total, 'Verifying… ' + Math.round(100 * p.done / p.total) + '%'));
      const same = back.length === lib.length && back.every((b, i) => b === lib[i]);
      if (!same) throw new Error('read-back data differs from what was written');
      log('Verify OK: device contents match the pack byte-for-byte.');
      progress(1, 'Done and verified. Power-cycle the UNO Drum to use the new sounds.');
      return true;
    } catch (e) {
      log('Could not verify by reading back (' + e.message + '). The write itself reported success.');
      progress(1, 'Done (not verified). Power-cycle the UNO Drum to use the new sounds.');
      return false;
    }
  }
  const FLASH_FAIL_HINT = 'Flashing failed — the old samples may be partially erased. Re-flash a known-good pack (e.g. the factory Uno_Drum_lib.dfu) before using the device.';

  $('btnFlash').onclick = () => withBusy(async () => {
    const pcm = pcmAlt();
    let lib;
    try { lib = buildLibraryBytes(); } catch (e) { return fail(e, 'Cannot build pack'); }
    const regionSize = pcm.layout.end - pcm.layout.start;
    if (lib.length > regionSize) return fail('Pack (' + fmtBytes(lib.length) + ') is larger than the device region (' + fmtBytes(regionSize) + ').');
    if (!confirm('Flash "' + $('packName').value + '" (' + fmtBytes(lib.length) + ') to the UNO Drum?\n\nThis replaces ALL PCM samples on the device. Kits and patterns are not touched.\nDo not unplug the UNO Drum while flashing.\n\n' +
      (emptyNote() ? 'Note: ' + emptyNote() + '\n\n' : '') + 'Tip: use “Read samples from device” first to keep a backup.')) return;
    try {
      await programLibrary(pcm, lib);
      alert('Flashing finished. Switch the UNO Drum off and on again to load the new samples.');
    } catch (e) { progress(0, 'Failed.'); fail(e, FLASH_FAIL_HINT); }
  });

  // Restore factory samples. The user supplies the IK file (Uno_Drum_lib.dfu or UNO_Factory_Sound_Content.dfu) or a
  // backup taken from a factory unit. Only a file whose sample library is exactly the IK factory library is accepted,
  // so the wrong file cannot be flashed by mistake. The IK samples themselves are not shipped with this tool.
  $('btnRestore').onclick = () => { $('fileFactory').value = ''; $('fileFactory').click(); };
  $('fileFactory').onchange = ev => {
    const file = ev.target.files[0];
    if (!file) return;
    withBusy(async () => {
      let lib;
      try {
        lib = F.libraryBytes(new Uint8Array(await file.arrayBuffer()));
      } catch (e) { return fail(e, '“' + file.name + '” is not a UNO Drum sample pack'); }
      const hex8 = n => '0x' + n.toString(16).padStart(8, '0');
      if (!F.isFactoryLibrary(lib)) {
        const stored = new DataView(lib.buffer, lib.byteOffset, lib.byteLength).getUint32(lib.length - 4, true);
        return fail('“' + file.name + '” is a valid sample library (' + fmtBytes(lib.length) + ', CRC ' + hex8(stored) + '), but it is not the IK factory library (expected ' +
          F.FACTORY_LIBRARY.length.toLocaleString('en-US') + ' bytes, CRC ' + hex8(F.FACTORY_LIBRARY.crc) + '). Use the IK Uno_Drum_lib.dfu, or a backup taken while the factory samples were on the unit. To flash any other pack, open it and use “Flash pack to UNO Drum”.');
      }
      log('“' + file.name + '” is the genuine factory sample library (' + fmtBytes(lib.length) + ', CRC ' + hex8(F.FACTORY_LIBRARY.crc) + ').');
      const pcm = pcmAlt();
      if (!pcm) return fail('The file is fine, but the bootloader is not connected. Do steps 2 and 3 first (the display must show UPd).');
      if (!confirm('Restore the FACTORY sample library on the UNO Drum?\n\nThis replaces ALL PCM samples on the device with the originals (' + fmtBytes(lib.length) + ').\nKits, patterns and settings are not touched.\nDo not unplug the UNO Drum while flashing.\n\nTip: use “Read samples from device” first if your current samples matter.')) return;
      try {
        await programLibrary(pcm, lib);
        alert('Factory samples restored. Switch the UNO Drum off and on again to use them.');
      } catch (e) { progress(0, 'Failed.'); fail(e, FLASH_FAIL_HINT); }
    });
  };

  $('btnReadPcm').onclick = () => withBusy(async () => {
    const pcm = pcmAlt();
    try {
      const head = await dfu.read(pcm.alt, F.REGION_ADDRESS, 1024, () => {});
      const len = new DataView(head.buffer, head.byteOffset).getUint32(4, true);
      if (len < 24 || len > F.REGION_SIZE) throw new Error('The PCM region does not start with a valid library header (length field = ' + len + ').');
      const lib = await dfu.read(pcm.alt, F.REGION_ADDRESS, len, p => progress(p.done / p.total, 'Reading… ' + Math.round(100 * p.done / p.total) + '%'));
      progress(1, 'Read ' + fmtBytes(lib.length));
      const name = 'device-backup-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      download(new Blob([F.buildDfu(lib, { pid: globalOpts().pid, meta: name })]), name + '.dfu');
      log('Saved the device sample library as ' + name + '.dfu');
      if (confirm('Backup saved as ' + name + '.dfu.\n\nOpen it in the editor now (replaces the current pack)?')) loadPackBytes(lib, name + '.bin');
    } catch (e) { progress(0, ''); fail(e, 'Reading from the device failed'); }
  });

  // ------------------------------------------------------------ help
  const helpDlg = $('helpDialog');
  // Screenshots exist in a light and a dark version. Only the one for the current theme is fetched, and only when Help is opened.
  $('btnHelp').onclick = () => {
    helpDlg.showModal();
    $('helpBody').scrollTop = 0;
    window.UnoChanges.load($('changesBody')); // CHANGES.md, once
    helpDlg.querySelectorAll('img[data-src]').forEach(img => { if (img.offsetParent !== null && !img.getAttribute('src')) img.src = img.dataset.src; });
  };
  $('helpClose').onclick = () => helpDlg.close();
  helpDlg.addEventListener('click', e => { if (e.target === helpDlg) helpDlg.close(); }); // click on the backdrop
  helpDlg.querySelectorAll('.help-toc a').forEach(link => {
    link.onclick = e => { e.preventDefault(); $(link.dataset.target).scrollIntoView({ block: 'start' }); };
  });

  // the browser asks before leaving or reloading the page (or closing the tab) while there are unsaved changes, and always
  // while the unit is being flashed or read (leaving then could stop a flash halfway)
  window.addEventListener('beforeunload', e => { if (busy || unsaved()) { e.preventDefault(); e.returnValue = ''; } });

  // ------------------------------------------------------------ 🎲 Feeling Lucky: a whole pack of generated sounds (js/lucky.js)
  const LK = window.UnoLucky;
  let luckyBusy = false;
  for (const s of LK.STYLES) $('luckyStyle').appendChild(new Option(s.name, s.id));
  for (const x of LK.EFFECTS) $('luckyFx').appendChild(new Option(x.name, x.id));
  $('luckyFx').value = 'low';
  const luckyAbout = () => { $('luckyAbout').textContent = LK.STYLES.find(s => s.id === $('luckyStyle').value).about; };
  $('luckyStyle').onchange = luckyAbout;
  // as New: ask only when something would be lost, and before the dialog opens (so "Cancel" leaves you free to export first)
  $('btnLucky').onclick = () => {
    if (unsaved() && !confirm('Feeling Lucky replaces the whole pack with 54 new sounds.\n\nUnsaved changes, sounds you have added and any extra slots will be lost. Go on?')) return;
    luckyAbout(); $('luckyInfo').textContent = ''; $('luckyDialog').showModal(); };
  $('luckyDialog').addEventListener('cancel', e => { if (luckyBusy) e.preventDefault(); }); // Esc waits for the pack to be finished
  $('luckyGo').onclick = async () => {
    if (luckyBusy) return;
    const style = $('luckyStyle').value, effects = $('luckyFx').value, seed = S.newSeed(), limit = globalOpts().limit;
    luckyBusy = true; for (const id of ['luckyGo', 'luckyCancel', 'luckyStyle', 'luckyFx']) $(id).disabled = true;
    try {
      // let the page draw now and then (a message, not a timer: timers in a background or headless tab slow to one a second)
      let last = performance.now();
      const breathe = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
      // sizes as the pack will hold the sounds (the trim and normalising a new slot gets), so the pack is filled to what it really uses
      const fresh = effective({ settings: slotDefaults() }), lengthOf = src => A.processSignal(src, fresh).data.length;
      const kit = await LK.make({ style, effects, seed, limit, lengthOf, onProgress: (done, total) => {
        $('luckyInfo').textContent = done <= total ? 'Making sound ' + done + ' of ' + total + '…' : 'Fitting the pack into the size limit…';
        if (performance.now() - last < 30) return;
        last = performance.now(); return breathe();
      } });
      newPack();
      kit.pads.forEach((sounds, pi) => sounds.forEach((k, si) => {
        const e = S.engineById(k.engine), slot = newSlot({ name: '✨ ' + e.name, origin: 'synth', src: k.src, synth: { engine: k.engine, params: k.params, fx: k.fx, seed: k.seed } });
        render(slot); state.pads[pi].slots[si] = slot;
      }));
      const styleName = LK.STYLES.find(s => s.id === style).name;
      state.packName = ('Lucky ' + styleName + ' ' + (seed >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 4)).slice(0, 60);
      $('packName').value = state.packName;
      log('🎲 Feeling Lucky: ' + styleName + ', effects ' + LK.EFFECTS.find(x => x.id === effects).name + ', seed ' + seed + ': 54 sounds, pitched ones in ' + kit.key + ' ' + kit.scale +
        (kit.grown > 1.005 ? '; decays ' + kit.grown.toFixed(2) + ' × longer to fill the pack' : '') + (kit.shortened ? '; ' + kit.shortened + ' made shorter to fit the size limit' : '') + '; ' + Math.round(kit.fill * 100) + ' % of the size limit' + (kit.cut ? '; ' + kit.cut + ' cut with a fade' : ''));
      refresh();
      $('luckyDialog').close();
    } catch (e) { fail(e, 'Feeling Lucky failed'); $('luckyInfo').textContent = 'Something went wrong: ' + e.message; }
    finally { luckyBusy = false; for (const id of ['luckyGo', 'luckyCancel', 'luckyStyle', 'luckyFx']) $(id).disabled = false; }
  };

  // ------------------------------------------------------------ boot
  newPack();
  refresh();
  applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark', false); // sets the icon
  if (!window.DfuSe.supported()) $('usbStatus').textContent = 'WebUSB not available in this browser — export the .dfu and use the official installer or dfu-util.';
  if (!window.isSecureContext) log('Note: page is not a secure context; Web MIDI / WebUSB need an https:// address or http://localhost (run: node serve.js).');
  log('Ready. Drop audio files onto slots, or open an existing .dfu pack.');
})();
