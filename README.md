# BeatStep Synth

A groovebox for the **Arturia BeatStep Pro** that runs in Chrome on an Android
tablet (or phone, or any computer). Everything is synthesized, with no samples.

**Open it:** https://cristi-visan.github.io/beatstep-synth/

- **SEQ1 → Bass** (Sub, Acid, Growl, Pulse), **SEQ2 → Melody** (Handpan, Glass,
  Pluck, Pad, Dark lead), **DRUM → Drums** (Electronic, Industrial, Organic).
- **Play** tab: a multi-touch handpan (slide a finger across notes), 16 drum
  pads and two octaves of keys, so it works without the BeatStep too.
- **Sound** tab: four controls per voice (Tone, Shape, Character, Space), master
  Volume, Reverb, tempo-synced Delay and Drive, handpan scale and root.
- **Visualizer** tab: Rings, Spectrum and Scope views, full screen.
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
are shared with BeatStep Bridge (the Windows app).

```
python -m http.server -d src 8000        # then open http://localhost:8000
python tools/smoke.py                    # headless tablet + phone check (Playwright)
python tools/make_icons.py               # regenerate icons
```

Every push to `main` deploys to GitHub Pages.
