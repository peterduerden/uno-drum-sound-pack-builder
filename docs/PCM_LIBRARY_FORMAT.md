# UNO Drum PCM sample library: file format

How the UNO Drum's custom sample data is stored, and how it is wrapped in a `.dfu` file. This is what
[js/format.js](../js/format.js) implements. Everything here was checked against all the official packs I had
(factory, STG Soundlabs, DMX Krew, Anthology 1 to 9 and X): parsing and re-building each one reproduces the library
byte for byte. Packs made by the older Python tool were checked sample for sample instead, because that tool pads
and fills spare bits differently.

All multi-byte values are little-endian.

## 1. Layers

```
.dfu file  =  DfuSe container (prefix + target + element + suffix)
                 └─ element data, flashed at 0x08040000 = the "PCM library"
                      └─ header, sample table, packed 12-bit sample data, padding, CRC
```

The device keeps its samples in a 786,432-byte (6 × 128 KB) flash region at `0x08040000`. The `.dfu` file simply
carries an image of that region. Kits and patterns are stored elsewhere and are not touched when samples are
replaced.

## 2. The PCM library

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | Reserved, always `0` |
| 4 | 4 | Total length of the library in bytes, **including** the final CRC. A multiple of 4. |
| 8 | 12 | Sample count for each pad (one byte each), in the pad order below |
| 20 | 8 × N | Sample table, N = sum of the 12 counts |
| 20 + 8N | … | Sample data, back to back, in table order |
| … | 0 to 3 | Padding with `0x00` up to a 4-byte boundary |
| length − 4 | 4 | CRC-32/MPEG-2 of all preceding bytes |

### Pad order

The counts, and the samples in the table, follow this order. It is also the physical layout of the pads (top row,
then bottom row):

| Index | Pad | Official count |
|---|---|---|
| 0 | Tom 1 | 5 |
| 1 | Tom 2 | 5 |
| 2 | Rim | 5 |
| 3 | Cowbell | 5 |
| 4 | Ride | 5 |
| 5 | Cymbal | 5 |
| 6 | Kick 1 | 4 |
| 7 | Kick 2 | 4 |
| 8 | Snare | 4 |
| 9 | Closed Hat | 4 |
| 10 | Open Hat | 4 |
| 11 | Clap | 4 |

Official packs hold 54 samples. On the bottom-row pads the first sound slot ("An") is the analog voice, so the
library holds the sounds numbered 2 to 5. On the top-row pads it holds sounds 1 to 5. Anthology and DMX Krew
release notes confirm that sound 1 stays the original factory sound.

### Sample table entry (8 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | 2 | Frames (sample count), 0 to 65,535. At 32 kHz the maximum is 2.048 s. |
| 2 | 2 | Sample rate. `32000` (`0x7D00`) in every pack seen. |
| 4 | 4 | Tag: ASCII `SMP` followed by `0x00` |

The data for a sample takes `ceil(frames × 3 / 2)` bytes. The data starts right after the table and follows the
table order, with no gaps or alignment between samples.

### 12-bit sample encoding

Samples are **signed 12-bit** (−2048 to 2047), two per three bytes. For each pair, read three bytes
`b0 b1 b2` as a little-endian 24-bit word:

```
W  = b0 | b1 << 8 | b2 << 16
s0 = sign_extend_12(W & 0xFFF)
s1 = sign_extend_12(W >> 12)
```

An odd final sample uses two bytes; its unused upper nibble is `0`.

### CRC

CRC-32/MPEG-2: polynomial `0x04C11DB7`, initial value `0xFFFFFFFF`, no bit reflection, no final XOR. It covers
bytes `0` to `length − 5`, and the result is stored in the last four bytes. (Check value for `"123456789"` is
`0x0376E6E7`.)

### Sizes

| Item | Value |
|---|---|
| Region size | 786,432 bytes |
| Largest official pack | 782,948 bytes (Anthology 8). Not a known hard limit; the whole region is probably usable, but this is untested on hardware. |
| Fixed overhead | 20 bytes + 8 bytes per sample + 4 bytes CRC |
| Cost of audio | 1.5 bytes per sample frame, so about 48 KB per second |
| Typical factory pack | 604,324 bytes, 12.58 s of audio |

## 3. The `.dfu` container (DfuSe)

IK's files are standard DfuSe files, apparently made with ST's DFU file tool.

| Part | Size | Content |
|---|---|---|
| Prefix | 11 | `DfuSe`, version `1`, image size (= file size − 16), target count `1` |
| Target prefix | 274 | `Target`, alternate setting `1`, named flag `1`, name field (255 bytes), target size, element count `1` |
| Element header | 8 | Address `0x08040000`, size of the library |
| Element data | N | The PCM library from section 2 |
| Suffix | 16 | bcdDevice `0x0003`, product ID, vendor ID, bcdDFU `0x011A`, `UFD`, length `16`, CRC |

- The target name is `PCM Library ` (with a trailing space). Anything after its terminating zero is leftover memory
  in IK's files: some contain the file paths of the machine that built them. This tool writes only zeros there, or an
  optional `UDW1:` marker followed by the pack name, which it reads back when you reopen the file.
- The suffix CRC is the standard (zlib) CRC-32 of everything before it **without** the final inversion.
- IK's suffix says vendor `0x1963`, product `0x0048`. The device in update mode shows up as `1963:0049`. IK's
  installer ignores the mismatch; `dfu-util` checks it, so the tool offers `0049` as an export option.
- Vendor IDs are inconsistent between IK packs (`1963` mostly; Anthology 4 and 5 say `1968`; STG says `0483`).
  Nothing in this tool depends on them.

## 4. Differences from the older Python tool

The `uno-drum-utils` Python scripts use a different arrangement of the nibbles within each 3-byte group and make up
for it by reading and writing WAV samples big-endian. The effect is that only the top 8 bits of each sample survive,
and the low 4 bits are scrambled: about 8.5 LSB RMS error, around 32 dB signal-to-noise. In practice the samples
sound like 8-bit audio with noise. The layout in section 2 reproduces the factory samples exactly, so packs made
with this tool have the full 12-bit resolution. Packs made by the old tool play fine, and can be opened here (the
data is read with the correct layout, so they will sound slightly different from how the old tool displayed them).

## 5. Things not known

- Whether the device uses the per-sample rate field (all known packs say 32000).
- Whether the full 786,432-byte region can be used, and the exact limit on sample count per pad.
- What the device does with pads that have more or fewer samples than the standard number. mungewell reports it
  works, with the display showing blanks above 9.
- The reserved first word. It is `0` in every pack.
