# UNO Drum Sound Pack Builder

A browser-based tool for making custom PCM sample packs for the IK Multimedia UNO Drum. It replaces the
command-line Python scripts with drag-and-drop, per-sample editing, a live memory meter, and optional direct
flashing over USB.

Unofficial; not affiliated with IK Multimedia.

## What it does

- Opens any official or third-party `.dfu` sound pack and shows all 54 samples on the 12 pads.
- Imports audio by drag and drop: WAV, AIFF, FLAC, MP3, OGG, M4A (whatever your browser can decode).
  Any sample rate or channel count is converted to the UNO's 32 kHz mono.
- Per-sample editing: gain, normalise, trim silence, maximum length, fade-out, reverse, preview.
- Shows how much of the sample memory is used, and refuses to export a pack that is too big.
- Exports a `.dfu` file (CRC-checked before download), or all samples as WAV files plus a `pack.json`.
- Optional: flashes the pack straight to the UNO Drum from the browser (Chrome or Edge).
- Optional: restores IK's factory samples (you supply IK's own `Uno_Drum_lib.dfu`; see below).
- Built-in help: the **?** button in the top right opens a guide to every part of the page, with screenshots. Hover
  over the options and device buttons for short tips.
- Light and dark themes, based on the device (white body with orange controls; black pad area). The button in the top
  right switches between them. The choice is remembered, and the first visit follows your system setting. The twelve
  pad colours are the same in both.

Samples that you don't edit stay **bit-exact**: opening an official pack and exporting it gives back the identical
sample data. Imported audio is converted to true 12-bit with dither, which is better than the older Python script
(see [docs/PCM_LIBRARY_FORMAT.md](docs/PCM_LIBRARY_FORMAT.md)).

## Running it

You need [Node.js](https://nodejs.org) only to serve the page locally (Web MIDI and WebUSB need `http://localhost`).

```
node serve.js            # then open http://localhost:8080 in Chrome or Edge
node serve.js 8081       # use another port
```

You can also just open `index.html` by double-clicking. Building and exporting packs works that way, but the
direct-to-device features do not.

## Making a pack

1. **Start** with `New` (empty slots) or `Open pack…` (for example IK's `Uno_Drum_lib.dfu`, to change a few sounds).
2. **Drop audio** onto a slot to fill it, or onto a pad card to fill that pad's empty slots in order.
   Click a slot to edit it.
3. Keep an eye on the **Memory** bar. The default limit is 782,948 bytes, the size of the largest official pack.
4. **Export .dfu**. Name the pack in the box at the top first.

Pad layout (matches the hardware): top row Tom 1, Tom 2, Rim, Cowbell, Ride, Cymbal; bottom row Kick 1, Kick 2,
Snare, Closed Hat, Open Hat, Clap. Every pad holds 5 sounds. On the six bottom-row pads, sound 1 is the analog
voice ("An"), so the pack holds sounds 2 to 5 for those pads (4 samples) and 1 to 5 for the top row (5 samples).
That gives 54 samples in an official pack.

Sample limits: 12-bit, 32 kHz, mono, at most 2.048 s per sample.

### Options

| Option | Meaning |
|---|---|
| Normalise | Scales each imported sample so its peak hits the chosen level. The factory pack sits around −3 dBFS. |
| Trim silence | Removes leading and trailing silence below −60 dB (with a few samples of margin). |
| Dither to 12-bit | Adds a little noise before rounding to 12 bits, which avoids harsh low-level distortion. Leave on. |
| Size limit | 782,948 bytes is proven on real units. The whole region is 786,432 bytes but is untested. |
| .dfu USB ID | `1963:0049` works with dfu-util. `1963:0048` is what IK ships; IK's own installer accepts either. |

## Getting the pack onto the UNO Drum

**Safest: IK's own installer.** Copy your exported file next to IK's *UNO Drum Sound Content Installer*, rename it
to `Uno_Drum_lib.dfu`, and run the installer. This is the method IK supports.

**From the browser (Chrome or Edge).** Plug the UNO Drum in over USB and switch it on, then in the Device panel:

1. *Connect UNO Drum (MIDI)*. Allow MIDI with SysEx. The firmware version appears when it answers.
2. *Enter update mode*. The display shows `UPd` (U, P and a lowercase d on the 7-segment display).
3. *Connect bootloader (USB)*. Choose the `1963:0049` device in the browser prompt.
4. *Read samples from device*: saves your current samples as a `.dfu` backup. Do this first.
5. *Flash pack to UNO Drum*. The tool only writes to the sample region (`PCM Library`, 6 × 128 KB sectors at
   `0x08040000`), then reads it back and compares. Power-cycle the UNO Drum afterwards.

**Restore factory samples.** With the bootloader connected (steps 2 and 3), click *Restore factory samples…* and choose IK's
`Uno_Drum_lib.dfu` (or `UNO_Factory_Sound_Content.dfu`), or a backup you made from a unit that still had the factory
samples. The tool only accepts a file whose sample library is exactly IK's factory library (604,324 bytes, CRC
`0x6A7C0C07`); any other file is refused and its size and CRC are shown. It then flashes and verifies the same way as
step 5. IK's samples are not included in this tool, which is why you supply the file. Only the sample region is
written, so kits, patterns and settings are unchanged.

If the flash is interrupted, the old samples may be partly erased. Re-flash a known-good pack, such as IK's factory
`Uno_Drum_lib.dfu`, before using the unit.

**With dfu-util.** Export with USB ID `1963:0049`, put the unit in update mode, then:

```
dfu-util -d 1963:0049 -a 1 -D mypack.dfu
```

(`-a 1` is the `PCM Library` region.)

### Honest status of direct flashing

The packs and the file format are verified against every official pack I had, and the page is tested end to end in a
headless browser. Direct USB flashing has been tried on one real unit (firmware 1.0.3, Windows 11, Chrome):

| Step | Result |
|---|---|
| Web MIDI connect and version query | Worked. The reply was `01.03 ##.## ##.##`, shown exactly as the device sent it. |
| Update mode over SysEx | Worked. The display showed `UPd`. |
| Connect to the bootloader over WebUSB | Worked with no driver setup. It listed as "UNO Drum Bootloader" `1963:0049`. |
| Read the sample region (backup) | Worked. The 604,324-byte result was byte-identical to IK's factory `Uno_Drum_lib.dfu`. |
| Write the backup back (erase, write, verify) | Worked in 14.0 s. The read-back matched byte for byte and the unit started normally afterwards. |
| Flash a pack with one changed sound (Tom 1, sound 2) | Worked in 15.0 s. Read-back matched, and the new sound plays from the pad and inside an existing pattern after a power cycle. |
| Flash a whole different pack (STG Soundlabs, `STG_Soundlabs_lib.dfu`) | Worked. All the new sounds play. |
| More than the standard 5 sounds on one pad (Rim, built from the factory pack: 9, 11, then 15) | Worked. All 15 sounds play, by tapping the pad and from a pattern. The display only names sounds 1–9 (`__1` … `__9`); sound 10 shows `___` and sounds 11–15 all show `_1_` (`_` = nothing lit). |
| Flash and *Restore factory samples…* after the code for both was merged into one routine | Worked. |

Still to try on hardware: the larger size limit (786,432 bytes), more than 15 sounds on a pad, and extra sounds on the other pads (including the analog ones, whose sounds are numbered 2 upwards). The practical ceiling is not known. A sensible routine is: back
up the current samples, change a sound or two, flash, and listen before building a whole pack. Keep the original `.dfu`
files.

Known quirk: the firmware-version query sometimes gets no reply. It has no effect on flashing, and clicking "Connect UNO
Drum (MIDI)" again asks again. The cause is not confirmed. Two of the failures came about 2 s after the unit was
power-cycled, which may be because the unit is still starting up (the manual says it calibrates at power-on).

If the browser cannot open the bootloader (the tool shows a hint if access is denied), use IK's installer.

## Hosting it on a web site

The tool is plain HTML, CSS and JavaScript that runs in the visitor's browser, so any static web host will do. Nothing
is sent to the server, and there are no external files. Web MIDI and WebUSB only work on an `https://` address.

```
node tools/make-deploy-zip.js     # writes deploy/uno-drum-sound-pack-builder-v<version>.zip, e.g. uno-drum-sound-pack-builder-v0.1.zip
```

The zip holds only what the site needs (`index.html`, `favicon.ico`, `css/`, `js/`, `img/help/` and an optional
`.htaccess`). On cPanel hosting (for example Namecheap): create a folder such as `public_html/uno`, upload the zip into
it, use *Extract*, and open `https://your-domain/uno/`. The `.htaccess` file is hidden in File Manager unless you tick
*Show Hidden Files*. It makes browsers check for new versions of the files after each update, and has an optional
(commented out) redirect from `http://` to `https://`. After changing the page, run `node tools/make-help-screenshots.js`
if the look changed, then rebuild the zip.

Browsers other than Chrome and Edge can build and export packs, but not flash (no WebUSB).

Tested on shared cPanel hosting (Namecheap) under a sub-folder, over `https://`: the page loads, the `.htaccess` cache rule
works (the browser gets `304 Not Modified` on repeat visits), and flashing a real UNO Drum from the hosted page worked.
That host already redirects `http://` to `https://`, so the optional redirect in `.htaccess` was not needed there.

## Command-line tool

`tools/unopack.js` does the same job without a browser:

```
node tools/unopack.js info    pack.dfu                  # sizes, CRCs, per-sample lengths and peak levels
node tools/unopack.js extract pack.dfu outdir           # 16-bit WAVs (exact 12-bit values) + pack.json
node tools/unopack.js build   outdir mypack.dfu         # WAVs (any rate) back into a .dfu
node tools/unopack.js todfu   library.bin out.dfu       # wrap a raw sample library in a .dfu
```

`build` options: `--normalize <dB|off>`, `--no-trim`, `--no-dither`, `--limit <bytes>`, `--pid 0x0049|0x0048`,
`--exact-counts`. It reads `pack.json` (written by `extract` and by the web app's WAV export), or files named like
`07-kick1-2.wav`, or the `sample-07-1.wav` naming of the older Python tool. Missing slots are filled with silence
so every pad keeps its standard number of sounds.

## Tests

```
node --test test/format.test.js     # 35 tests: round trip of every pack found next to this folder
node test/browser.e2e.js            # drives the real page in headless Chrome/Edge (54 checks)
```

The unit tests look for packs in `../uno-drum-utils-v0.2.0` (override with `UNO_PACKS_DIR`).

## Files

| Path | Purpose |
|---|---|
| `index.html`, `css/app.css` | The page |
| `js/format.js` | Sample library and `.dfu` container reader/writer (also usable from Node) |
| `js/audio.js` | Decoding, resampling, trim/normalise/fade, 12-bit quantising, WAV export, preview |
| `js/dfuse.js` | WebUSB transfer of the sample region |
| `js/midi.js` | Web MIDI: find the UNO Drum, read its version, request update mode |
| `js/synth.js` | The sound generator: a copy of Hit Foundry's, made by its `tools/sync-generator.js` (do not edit it here); the builder uses its UNO profile (32 kHz, 2.048 s, 12 bits). A test checks the copy was not edited |
| `js/lucky.js` | Feeling Lucky: plans and makes a whole pack of generated sounds |
| `js/zip.js` | Small zip writer for the WAV export |
| `js/app.js` | The user interface |
| `tools/unopack.js` | Command-line version |
| `tools/make-help-screenshots.js` | Regenerates the Help screenshots in `img/help/` (light and dark) from a synthetic demo kit |
| `img/help/` | The Help screenshots |
| `tools/make-deploy-zip.js`, `deploy/.htaccess` | Builds the upload zip for a web host |
| `tools/make-favicon.js` | Regenerates `favicon.ico` (the tool's icon: blocky UNO lettering and an orange square) |
| `serve.js` | Local web server (127.0.0.1 only) |
| `docs/` | Format specification and notes |
