# BeatStep Synth

A groovebox for the **Arturia BeatStep Pro** that runs in Chrome on an Android
tablet (or phone, or any computer). Everything is synthesized, with no samples.

**Open it:** https://cristi-visan.github.io/beatstep-synth/

- **SEQ1 → Bass** (Sub, Acid, Growl, Pulse, or your own Custom synth), **SEQ2 → Melody**
  (Handpan, Glass, Pluck, Pad, Dark lead, Custom), **DRUM → Drums** (Electronic, Industrial, Organic).
- **Play** tab: a multi-touch handpan (slide a finger across notes), 16 drum
  pads and two octaves of keys, so it works without the BeatStep too.
- **Studio** tab: a sequencer. Tracks for any instrument, mute/solo/record per
  track, loop, click, count-in, swing. Record what you play on the BeatStep (its
  Play/Stop and clock can drive the song), or step-enter notes. Edit everything
  in the piano roll: draw, move, resize, velocity, copy/paste, duplicate,
  quantize, transpose, undo. Export MIDI or WAV, import MIDI, save projects.
- **Sound** tab, **Basic**: four controls per voice (Tone, Shape, Character,
  Space), master Volume, Reverb, tempo-synced Delay and Drive, handpan scale and root.
- **Sound** tab, **Advanced**: a custom subtractive synth for Bass and Melody
  (2 oscillators, sub, noise, filter with key tracking, filter and amp ADSR,
  vibrato LFO, glide). On every instrument: multimode filter with its own
  envelope and LFO, rhythmic gate, drive/wavefold/bitcrush, chorus/flanger/phaser,
  3-band EQ, compressor, pan, volume, sends. Per-pad tune, decay, level, pan and
  mute. Master EQ, bus compressor, reverb size/damping/pre-delay, delay time and
  feedback. Save your own sounds. The BeatStep's 16 knobs can drive the page.
- **Visualizer** tab: Rings, Nebula, Ridges, Spectrogram, Spectrum, Scope,
  Vector and Notes views, four colour themes, sensitivity, full screen.
- **Setup** tab: connect the BeatStep over USB, teach it your knobs and pads once
  (CNTRL mode), MIDI channels, keep-screen-on, install.

## Install on a tablet

1. Open the link in **Chrome** on the tablet.
2. Chrome menu (⋮) → **Add to home screen** / **Install app**.
3. It opens full screen and works offline.

Connect the BeatStep Pro with a USB-C OTG adapter. If it doesn't power up, use a
powered USB hub. Use wired/USB headphones or the speakers: Bluetooth adds delay.

## Development

Plain HTML/CSS/JS in `src/`, no build step. `synth-engine.js` and `visualizer.js`
are shared with BeatStep Bridge (the Windows app): copy them across when they change.
`app.js` is the core, `advanced.js` the Advanced sound page, `studio.js` the
sequencer and `midifile.js` reads and writes MIDI files.

```
python -m http.server -d src 8000        # then open http://localhost:8000
python tools/smoke.py                    # headless tablet + phone check (Playwright)
python tools/make_icons.py               # regenerate icons
```

Every push to `main` deploys to GitHub Pages.
