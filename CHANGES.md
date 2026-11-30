# UNO Drum Sound Pack Builder: changes

The version is in the title bar. Each release moves it on by 0.1.

## 0.4

### Formant voice
A new generator in a new Voice group: formant synthesis, as speech synthesisers use. One syllable, as a beatboxer makes it: "boom" and "dum" kicks, "ka" and "cha" snares, "doh" toms, whispered "ts" hats, or a sung "Ooo". Choose a consonant (B, D, K, T, P, Ch, Ts, S, Sh, H), a vowel and the vowel it glides to (Ooo, Oh, Ahh, Eh, Eee, Err, Mmm), the pitch, and anything from a soft, wobbly human to a hard, steady robot. Feeling Lucky uses it in Eclectic (human) and Experimental (robot).

### More FM and low-pass gate kicks
Feeling Lucky picks FM and low-pass gate kicks more often in Electronic, Eclectic and Experimental. Drums is unchanged.

## 0.3
Released Nov 28, 2026

### Sound generator
Make new sounds instead of importing them: press ✨ on any slot. Each pad starts with a generator that suits it: pitch-drop and ringing kicks, a tone-and-noise snare, membrane toms, metallic hats and cymbals, a two-square cowbell, a pinged rim and a multi-burst clap. Any generator can be used on any pad. Shape the sound with sliders, 🎲 Roll for new ideas, 🔒 lock the settings you like, and see what each sound costs in memory before you put it in the slot.

### Character engines
Nine more generators for sounds beyond the drum kit, grouped in the list: FM percussion (bells, metal, clangs), a chip voice (8-bit pulses, triangle and noise, sweeps and arpeggios), a struck object (metal bar, marimba, glass, bell, plate, wood block), a plucked string or drum, a low-pass gate pluck with a wavefolder, laser zaps and risers, a ring modulator, random blips and a comb robot. Pitches show their nearest note, so tuned and melodic sounds are easy to line up.

### 🎲 Feeling Lucky
A whole pack of generated sounds in one go: 54 sounds, one in every standard slot, fitted inside the size limit. Choose a Style (Drums, Electronic, Eclectic, Experimental or Random bag) and how much Effects (Off, Low, Medium, High). The sounds keep to their pads' roles (kicks low, hats short, cymbals long), and pitched sounds share one key and scale. Any sound can then be changed with ✨.

### Tidier sound rows
Long names now use the full width of the row, and the four buttons are all the same size. Clear (✕) is red, as in the UNO Drum Editor. The length and size line fits on one line again.

### New and edited marks
A sound put into an empty slot is marked “new” in green. A sound from the opened pack that you changed, replaced or cleared is marked “edited” in orange. Untouched sounds no longer say “original”. The marks start again when you start a new pack, open one, or read the samples from the unit.

### Unsaved changes warning
The browser now asks before you leave or reload the page, or close the tab, when the pack has changes that have not been exported as a .dfu. It always asks while the unit is being flashed or read. New only asks to confirm when there is something to lose.

### Yellow pad warnings
The warning under a pad with more or fewer sounds than official packs is now yellow, as warnings are in the UNO Drum Editor.

### Change history in the Help
The end of the Help now lists what changed in each version, newest first.

### Effects
After any generator: overdrive for warmth, a bit crusher (fewer bits and a lower sample rate, down to 1 bit and 300 Hz) and a small room with a short tail. Each effect has its own title and slider colour. 🎲 Roll leaves the effects alone, and the slot keeps them with the sound's other settings.

## 0.2
Released Nov 26, 2026

### Firmware check
The tool works with UNO Drum firmware 1.0.3, the version it was tested with. Update mode and flashing unlock only after the unit has reported firmware 1.0.3. With any other version, the status line says so in red and the next steps stay locked.

### Sticky header
The header stays at the top of the screen when you scroll down the page.

### One UNO in the title
The logo is now the first word of the title, which reads “UNO Drum Sound Pack Builder 0.2”, with the version number.

### A simpler header
The line of text under the title has gone. The header now looks the same as the UNO Drum Editor's: the same logo, height and buttons.

## 0.1
Released Nov 8, 2026

### Initial release
Online sound pack builder for the IK Multimedia UNO Drum. Needs to use Chrome or Edge browser so it can use WebMIDI, but other than that, nothing to download or install. Can load existing sound packs (.dfu files) and export the sounds to WAV. Create New packs or Open existing ones. Supports more than 5 samples per pad (see Help for limitations on the actual UNO Drum when using more than 9 samples on a pad) and flash directly to the device over USB MIDI. Has basic sample editing capabilities including Gain, Normalise, Trim Silence, Fade Out and Reverse. Light and Dark modes. Embedded Log panel. 12-bit dithering to prevent gritty artifacts in long tails. Doesn't change ANYTHING on the UNO Drum except the sample data, so KITS, PATTERNS, SONGS and SETTINGS are not affected.
