# UNO Drum Sound Pack Builder: changes

The version is in the title bar. Each release moves it on by 0.1.

## 0.4
Released Dec 2, 2026

### The same generator as Hit Foundry
The sound generator is now Hit Foundry's, made for the UNO Drum (32 kHz, 2 seconds at most, 12 bits), so both get every improvement. A sound made with the same settings comes out exactly as before. New with it:
- **Envelope**: the first effect, in yellow. Attack, Curve and Hold shape the front of any sound. A new hat starts softened a little at the front, the voice never at once; 🎲 Roll gives the Envelope a new shape too.
- **Metal hat**: Metal type (six squares, or the many partials of a real cymbal), Darken (the top fades first) and Air (an airy hiss under the ring). Brightness goes down to 300 Hz and Resonance up to 12.
- **Metal cymbal**: Noise length (a burst of noise at the strike, the metal ringing on), Darken and Metal type. Ride and Cymbal start from new sounds: a short, tight ride, and a long, darkening cymbal.
- **Pinged resonator**: rim shots and side-sticks. Material (rim, wood, shell, hoop), Contact, Damp, Crack length and tone, Snares, Bounce and Bounce time; Pitch down to 150 Hz.
- **Two-square bell**: Upper tone; Interval up to 2.4 and Tone down to 300 Hz. 🎲 Roll keeps cowbells sounding like cowbells (Tone follows Pitch).
- **Extra tweaks**: Cut and Top on the metal hat and cymbal, below the other settings in violet. They start off and 🎲 Roll never changes them, so they have no lock. Roll tries the other new settings now and then.
- **A shorter list**: four groups (Drums, FM, Modelled, Modular / FX), with Chip voice and Formant voice under Modular / FX.
- **Help**: the list of generators and effects is made from the generator, so it always matches it.

### Formant voice
A new generator, under Modular / FX: formant synthesis, as speech synthesisers use. One syllable, as a beatboxer makes it: "boom" and "dum" kicks, "ka" and "cha" snares, "doh" toms, whispered "ts" hats, or a sung "Ooo". Choose a consonant (B, D, K, T, P, Ch, Ts, S, Sh, H), a vowel and the vowel it glides to (Ooo, Oh, Ahh, Eh, Eee, Err, Mmm), the pitch, and anything from a soft, wobbly human to a hard, steady robot. Feeling Lucky uses it in Eclectic (human) and Experimental (robot).

### Feeling Lucky fills the pack
A lucky pack now fills about 92 % of the size limit or more (it was often 60 to 70 %). It measured the sounds before the slots trim their silent tails, so it made them shorter than it needed to; now it measures them as the slots hold them. With room to spare, it makes every sound's decay longer, more on the ringing pads (cymbals, ride, open hat, kicks, toms) than on the short ones (a closed hat stays at 200 ms or less); the unit's Decay can still shorten any of them as it plays. The log says how full the pack is.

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
