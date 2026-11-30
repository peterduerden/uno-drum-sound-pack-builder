/*
 * Minimal WebUSB client for ST "DfuSe" (DFU 1.1a + ST extensions) bootloaders,
 * as used by the UNO Drum update mode (USB 1963:0049).
 *
 * Protocol follows dfu-util's dfuse.c: per chunk SET_ADDRESS + DNLOAD(block 2) + GETSTATUS polling;
 * erase with the 0x41 command per sector; UPLOAD blocks >= 2 relative to the address pointer.
 */
(function (root) {
  'use strict';
  const REQ = { DETACH: 0, DNLOAD: 1, UPLOAD: 2, GETSTATUS: 3, CLRSTATUS: 4, GETSTATE: 5, ABORT: 6 };
  const ST = { appIDLE: 0, appDETACH: 1, dfuIDLE: 2, dfuDNLOAD_SYNC: 3, dfuDNBUSY: 4, dfuDNLOAD_IDLE: 5, dfuMANIFEST_SYNC: 6, dfuMANIFEST: 7, dfuMANIFEST_WAIT_RESET: 8, dfuUPLOAD_IDLE: 9, dfuERROR: 10 };
  const STATE_NAMES = Object.fromEntries(Object.entries(ST).map(([k, v]) => [v, k]));
  const STATUS_NAMES = ['OK', 'errTARGET', 'errFILE', 'errWRITE', 'errERASE', 'errCHECK_ERASED', 'errPROG', 'errVERIFY', 'errADDRESS', 'errNOTDONE', 'errFIRMWARE', 'errVENDOR', 'errUSBR', 'errPOR', 'errUNKNOWN', 'errSTALLEDPKT'];
  const CMD = { SET_ADDRESS: 0x21, ERASE: 0x41 };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  /** Parse a DfuSe interface string, e.g. "@PCM Library  /0x08040000/06*128Kg". */
  function parseLayout(str) {
    if (!str || str[0] !== '@') return null;
    const parts = str.slice(1).split('/');
    const name = parts[0].trim();
    const segments = [];
    for (let i = 1; i + 1 < parts.length; i += 2) {
      let addr = parseInt(parts[i], 16);
      const sectors = [];
      for (const spec of parts[i + 1].split(',')) {
        const m = /^\s*(\d+)\*(\d+)\s*([ KMB]?)([a-g])\s*$/.exec(spec);
        if (!m) continue;
        const mult = m[3] === 'K' ? 1024 : m[3] === 'M' ? 1048576 : 1;
        const count = +m[1], size = +m[2] * mult, mode = m[4].charCodeAt(0) - 0x60;
        for (let k = 0; k < count; k++) { sectors.push({ start: addr, size, readable: !!(mode & 1), erasable: !!(mode & 2), writable: !!(mode & 4) }); addr += size; }
      }
      segments.push({ start: sectors.length ? sectors[0].start : addr, end: addr, sectors });
    }
    return { name, segments, start: segments.length ? segments[0].start : 0, end: segments.length ? segments[segments.length - 1].end : 0 };
  }

  class DfuSeDevice {
    constructor(usbDevice) {
      this.device = usbDevice;
      this.interfaceNumber = null;
      this.alts = [];          // [{alt, name, layout}]
      this.transferSize = 1024;
      this.currentAlt = null;
      this.log = () => {};
    }

    /**
     * Ask the browser for a device. By default only the UNO Drum *bootloader* (IK 1963:0049, shown on the
     * unit as "UPd") is offered: the normal-mode UNO Drum is held by the operating system's audio/MIDI
     * driver and cannot be opened by the browser ("Access denied").
     */
    static async request(filters) {
      const d = await navigator.usb.requestDevice({ filters: filters || [{ vendorId: 0x1963, productId: 0x0049 }] });
      return new DfuSeDevice(d);
    }

    get label() { return (this.device.productName || 'USB device') + ' [' + hex4(this.device.vendorId) + ':' + hex4(this.device.productId) + ']'; }

    async open() {
      const d = this.device;
      await d.open();
      if (!d.configuration) await d.selectConfiguration(1);
      // Interface/alt names from the raw configuration descriptor (robust across platforms)
      const descs = await this._readConfigDescriptors().catch(() => null);
      const dfuIfaces = [];
      for (const intf of d.configuration.interfaces) for (const a of intf.alternates)
        if (a.interfaceClass === 0xFE && a.interfaceSubclass === 0x01) dfuIfaces.push({ intf: intf.interfaceNumber, alt: a.alternateSetting, name: a.interfaceName });
      if (!dfuIfaces.length) throw new Error('No DFU interface found - is the UNO Drum in update ("UPd") mode?');
      this.interfaceNumber = dfuIfaces[0].intf;
      if (descs) {
        if (descs.transferSize) this.transferSize = descs.transferSize;
        for (const di of dfuIfaces) {
          const dsc = descs.interfaces.find(x => x.number === di.intf && x.alt === di.alt);
          if (!di.name && dsc && dsc.iInterface) di.name = await this._readString(dsc.iInterface).catch(() => null);
        }
      }
      this.alts = dfuIfaces.filter(x => x.intf === this.interfaceNumber).map(x => ({ alt: x.alt, name: x.name || '', layout: parseLayout(x.name || '') }));
      await d.claimInterface(this.interfaceNumber);
      return this.alts;
    }

    async close() { try { await this.device.close(); } catch (e) { /* ignore */ } }

    // ----- descriptors
    async _readConfigDescriptors() {
      const head = await this.device.controlTransferIn({ requestType: 'standard', recipient: 'device', request: 6, value: 0x0200, index: 0 }, 9);
      const total = head.data.getUint16(2, true);
      const r = await this.device.controlTransferIn({ requestType: 'standard', recipient: 'device', request: 6, value: 0x0200, index: 0 }, total);
      const v = r.data, res = { interfaces: [], transferSize: 0 };
      for (let o = 0; o + 2 <= v.byteLength;) {
        const len = v.getUint8(o), type = v.getUint8(o + 1);
        if (!len) break;
        if (type === 4) res.interfaces.push({ number: v.getUint8(o + 2), alt: v.getUint8(o + 3), cls: v.getUint8(o + 5), sub: v.getUint8(o + 6), iInterface: v.getUint8(o + 8) });
        if (type === 0x21 && len >= 7) { res.transferSize = v.getUint16(o + 5, true); res.attributes = v.getUint8(o + 2); }
        o += len;
      }
      return res;
    }
    async _readString(index) {
      const r = await this.device.controlTransferIn({ requestType: 'standard', recipient: 'device', request: 6, value: 0x0300 | index, index: 0x0409 }, 255);
      const v = r.data, n = v.getUint8(0);
      let s = '';
      for (let i = 2; i + 1 < n; i += 2) s += String.fromCharCode(v.getUint16(i, true));
      return s;
    }

    // ----- raw DFU requests
    _setup(request, value) { return { requestType: 'class', recipient: 'interface', request, value, index: this.interfaceNumber }; }
    async _out(request, value, data) {
      const r = await this.device.controlTransferOut(this._setup(request, value), data);
      if (r.status !== 'ok') throw new Error('DFU request ' + request + ' failed: ' + r.status);
      return r.bytesWritten;
    }
    async _in(request, value, length) {
      const r = await this.device.controlTransferIn(this._setup(request, value), length);
      if (r.status !== 'ok') throw new Error('DFU request ' + request + ' failed: ' + r.status);
      return r.data;
    }
    async getStatus() {
      const v = await this._in(REQ.GETSTATUS, 0, 6);
      return { status: v.getUint8(0), pollTimeout: v.getUint8(1) | (v.getUint8(2) << 8) | (v.getUint8(3) << 16), state: v.getUint8(4) };
    }
    clearStatus() { return this._out(REQ.CLRSTATUS, 0); }
    abort() { return this._out(REQ.ABORT, 0); }

    async selectAlt(alt) {
      if (this.currentAlt === alt) return;
      await this.device.selectAlternateInterface(this.interfaceNumber, alt);
      this.currentAlt = alt;
    }

    /** Bring the device to dfuIDLE from any recoverable state. */
    async ensureIdle() {
      for (let i = 0; i < 4; i++) {
        const s = await this.getStatus();
        if (s.state === ST.dfuIDLE) return s;
        if (s.state === ST.dfuERROR) await this.clearStatus();
        else if (s.state === ST.dfuDNLOAD_IDLE || s.state === ST.dfuUPLOAD_IDLE) await this.abort();
        else await sleep(Math.max(10, s.pollTimeout));
      }
      const s = await this.getStatus();
      if (s.state !== ST.dfuIDLE) throw new Error('Device stuck in state ' + STATE_NAMES[s.state]);
      return s;
    }

    /** Poll GETSTATUS until the download/command completes. */
    async _waitDownload(what, timeoutMs = 20000) {
      const t0 = Date.now();
      for (;;) {
        const s = await this.getStatus();
        if (s.status !== 0) {
          await this.clearStatus().catch(() => {});
          throw new Error(what + ' failed: ' + (STATUS_NAMES[s.status] || 'status ' + s.status) + ' (state ' + STATE_NAMES[s.state] + ')');
        }
        if (s.state === ST.dfuDNLOAD_IDLE || s.state === ST.dfuIDLE) return s;
        if (s.state !== ST.dfuDNBUSY && s.state !== ST.dfuDNLOAD_SYNC) throw new Error(what + ': unexpected state ' + STATE_NAMES[s.state]);
        if (Date.now() - t0 > timeoutMs) throw new Error(what + ' timed out');
        await sleep(Math.max(1, s.pollTimeout));
      }
    }

    async _command(cmd, address, what) {
      const b = new Uint8Array(5);
      b[0] = cmd; new DataView(b.buffer).setUint32(1, address >>> 0, true);
      await this._out(REQ.DNLOAD, 0, b);
      return this._waitDownload(what + ' 0x' + (address >>> 0).toString(16));
    }

    altInfo(alt) { return this.alts.find(a => a.alt === alt); }
    findAlt(re) { return this.alts.find(a => re.test(a.name)); }

    /** Write `data` at `address` using alternate setting `alt` (erasing the sectors it touches). */
    async write(alt, address, data, onProgress = () => {}) {
      const info = this.altInfo(alt);
      if (!info || !info.layout) throw new Error('Unknown memory layout for alt ' + alt);
      const end = address + data.length;
      const sectors = info.layout.segments.flatMap(s => s.sectors).filter(s => s.start < end && s.start + s.size > address);
      const covered = sectors.reduce((a, s) => a + Math.max(0, Math.min(end, s.start + s.size) - Math.max(address, s.start)), 0);
      if (covered < data.length) throw new Error('Data does not fit in the "' + info.layout.name + '" region');
      if (sectors.some(s => !s.erasable || !s.writable)) throw new Error('Region is not erasable/writable');
      await this.selectAlt(alt);
      await this.ensureIdle();
      const total = sectors.length + Math.ceil(data.length / this.transferSize);
      let done = 0;
      for (const s of sectors) {
        onProgress({ phase: 'erase', done, total, address: s.start });
        await this._command(CMD.ERASE, s.start, 'Erase sector');
        done++;
      }
      for (let off = 0; off < data.length; off += this.transferSize) {
        const chunk = data.subarray(off, Math.min(data.length, off + this.transferSize));
        await this._command(CMD.SET_ADDRESS, address + off, 'Set address');
        await this._out(REQ.DNLOAD, 2, chunk);
        await this._waitDownload('Write at 0x' + (address + off).toString(16));
        done++;
        onProgress({ phase: 'write', done, total, address: address + off });
      }
      await this.abort().catch(() => {});
      onProgress({ phase: 'done', done: total, total });
    }

    /** Read `length` bytes from `address` using alternate setting `alt`. */
    async read(alt, address, length, onProgress = () => {}) {
      await this.selectAlt(alt);
      await this.ensureIdle();
      await this._command(CMD.SET_ADDRESS, address, 'Set address');
      await this.abort();
      const out = new Uint8Array(length);
      let got = 0, block = 2;
      while (got < length) {
        const want = Math.min(this.transferSize, length - got);
        const v = await this._in(REQ.UPLOAD, block++, want);
        const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        out.set(bytes.subarray(0, Math.min(bytes.length, length - got)), got);
        got += bytes.length;
        onProgress({ phase: 'read', done: got, total: length });
        if (bytes.length < want) break; // short packet = end of readable memory
      }
      await this.abort().catch(() => {});
      return out.subarray(0, Math.min(got, length));
    }
  }

  const hex4 = n => n.toString(16).padStart(4, '0');
  root.DfuSe = { DfuSeDevice, parseLayout, STATE_NAMES, STATUS_NAMES, supported: () => !!(root.navigator && root.navigator.usb) };
})(typeof self !== 'undefined' ? self : this);
