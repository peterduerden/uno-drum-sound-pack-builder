/*
 * WebMIDI helpers for the UNO Drum (SysEx header F0 00 21 1A 02 02 ...).
 */
(function (root) {
  'use strict';
  const HDR = [0xF0, 0x00, 0x21, 0x1A, 0x02, 0x02];
  const BOOT = HDR.concat([0x11, 0x00], Array.from('BOOT UNO', c => c.charCodeAt(0)), [0x00, 0xF7]); // = UNO_Drum_Update_Mode.syx
  const GET_VERSION = HDR.concat([0x12, 0xF7]);

  class UnoMidi {
    constructor() { this.access = null; this.input = null; this.output = null; this.listeners = new Set(); this.onchange = null; }

    static supported() { return !!(root.navigator && root.navigator.requestMIDIAccess); }

    async init() {
      this.access = await navigator.requestMIDIAccess({ sysex: true });
      this.access.onstatechange = e => { if (this.onchange) this.onchange(e); };
      return this;
    }
    ports() {
      const ins = [...this.access.inputs.values()], outs = [...this.access.outputs.values()];
      return { inputs: ins, outputs: outs };
    }
    /** Pick the UNO Drum ports automatically (or by explicit output id). */
    select(outputId) {
      const { inputs, outputs } = this.ports();
      const isUno = p => /uno\s*drum/i.test(p.name || '');
      this.output = outputs.find(p => p.id === outputId) || outputs.find(isUno) || null;
      const want = this.output ? (this.output.name || '').replace(/\s*\d+$/, '') : null;
      this.input = inputs.find(p => isUno(p) && (!want || (p.name || '').startsWith(want))) || inputs.find(isUno) || null;
      if (this.input) this.input.onmidimessage = e => { for (const l of this.listeners) l(e.data); };
      return { input: this.input, output: this.output };
    }
    send(bytes) { if (!this.output) throw new Error('No UNO Drum MIDI output selected'); this.output.send(bytes); }

    /** Send a SysEx and wait for a reply whose command byte (after the 00) matches. */
    request(bytes, replyCmd, timeoutMs = 1500) {
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { this.listeners.delete(fn); reject(new Error('No reply from UNO Drum')); }, timeoutMs);
        const fn = data => {
          if (data[0] === 0xF0 && HDR.every((b, i) => data[i] === b) && data[6] === 0x00 && data[7] === replyCmd) {
            clearTimeout(t); this.listeners.delete(fn); resolve(data);
          }
        };
        this.listeners.add(fn);
        this.send(bytes);
      });
    }
    /**
     * Firmware version reply. Returns { text, raw }:
     *   text = the ASCII string after the 5 header bytes (up to the first 00 or F7), e.g. "01.03 ##.## ##.##"
     *   raw  = every byte of the SysEx reply as received, so nothing is hidden by the text decoding.
     */
    async firmwareInfo() {
      const r = await this.request(GET_VERSION, 0x12);
      let s = '';
      for (let i = 9; i < r.length && r[i] !== 0x00 && r[i] !== 0xF7; i++) s += String.fromCharCode(r[i]);
      return { text: s.trim(), raw: Uint8Array.from(r) };
    }
    async firmwareVersion() { return (await this.firmwareInfo()).text; }
    enterUpdateMode() { this.send(BOOT); }
  }

  root.UnoMidi = UnoMidi;
  root.UnoMidi.BOOT = BOOT;
})(typeof self !== 'undefined' ? self : this);
