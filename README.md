# Circuit Tracks simulator

An unofficial software simulator of the Novation Circuit Tracks groovebox, built so that an AI agent (Claude) can compose music through MCP commands instead of looking at a screen, and so that a person can open the same instrument in a web page, press play, and hear it. It exports seamless loops and full songs.

**Not affiliated with, endorsed by or connected to Novation or Focusrite.** "Circuit Tracks" is their product; this is an independent fan project. No Novation sounds, samples or firmware are included: every built-in sound is synthesized by this code.

**Try it in your browser:** https://circuit-tracks-sim.bblu.workers.dev/ (nothing to install; projects stay in your browser).

![The simulator playing "first-light"](docs/first-light.jpg)

## Use it

```bash
npm run sim
```

Then open http://localhost:4180. Click once in the page to enable audio, press **▶** (or Space). No install step: there are no dependencies. FLAC export and loudness measurement need `ffmpeg` on the PATH.

Claude controls it through the MCP server `circuit-sim`. `.mcp.json` in this folder registers it for Claude Code; elsewhere, add `node /path/to/mcp.mjs` as a stdio MCP server. Restart the Claude session once to load it. The MCP server starts the daemon by itself. Whatever Claude changes shows up in the open page immediately.

```bash
npm test
```

## Web demo (no install)

```bash
npm run build:web
```

This writes a static site to `dist/`: the same page, with the command host running inside the browser instead of in the daemon (`ui/transport-web.js`). There is no server code, so any static host works. The working copy, the 64 project slots and saved projects stay in the visitor's browser (localStorage); nothing is sent anywhere.

The demo leaves out what needs Node: the MCP server, FLAC export (WAV export works, rendered in the page), and pack and sample import. Preview it with `python3 -m http.server -d dist 8788`.

To publish on Cloudflare Pages from GitHub: create a Pages project connected to this repository, with build command `npm run build:web` and output directory `dist`. Every push to `main` then deploys, and pull requests get preview URLs. Or deploy once from your machine: `npx wrangler pages deploy dist`.

## How it is built

One engine, three entry points. The same code produces what you hear in the page and what is written to a file.

| Part | Role |
|---|---|
| `core/model.js` | Project state and every edit command |
| `core/sequencer.js` | State → timed events (6 ticks per step, swing, probability, rate, direction, chains, scenes) |
| `core/panel.js` | Hardware front panel: button / pad / knob events → edits, and the LED picture per view |
| `dsp/` | Synth voices, synthesized drum kit, delay, reverb, side chain, master filter, compressor |
| `core/host.js` | Every command and the panel state, with storage passed in (files in the daemon, localStorage in the web demo) |
| `daemon.mjs` | Runs the host on Node, serves the page, HTTP API on 127.0.0.1; adds the commands that need Node (render, packs, samples) |
| `mcp.mjs` | MCP server (stdio), a thin client of the daemon |
| `render.mjs` | Offline render to WAV / FLAC with measurements (the render itself is `dsp/offline.js`) |
| `ui/` | The web panel and its AudioWorklet; `ui/transport.js` is how the page reaches the host |

## MCP tools

`get_state`, `list_sounds`, `describe_patch`, `import_pack`, `import_sample`, `remove_pack`, `list_projects`, `new_project`, `set_project`, `set_pattern`, `set_step`, `set_automation`, `set_track`, `set_fx`, `set_sidechain`, `set_master`, `set_chain`, `copy_pattern`, `scene`, `press`, `get_grid`, `transport`, `focus_bar`, `render`, `save_project`, `load_project`, `batch`.

- Compose with `set_pattern` (drums: `"x---x---x---x---"`; synths: `steps:[{step, notes:["A2","C3"], gate, vel}]`) and `batch`.
- `press` operates the panel like the hardware (`["drum1","pad:17","pad:1","hold:shift","gate","release:shift"]`).
- `render` returns the file path plus peak, integrated loudness, band balance, each track's share of the energy, and a loop-seam check, so a result can be judged without listening. `lufs: -20` normalises the file to −20 LUFS integrated (one constant gain, no limiting).

## Exported loops are seamless

`render` plays the whole cycle twice and keeps the second pass, so reverb and delay tails and held notes wrap around. Because LFOs, noise and probability are free-running, the third pass is not sample-identical to the second; the first 8 ms are therefore cross-faded from the continuation (weighted to keep the level constant), which makes the wrap point continuous in every case without softening the first hit.

## What is and is not the real device

Behaviour (panel, views, LED colours, sequencer) follows the official User Guide v3 and Programmer's Reference v3.

**The built-in sound is not the factory sound.** The built-in patches and the 64 built-in drum sounds are our own; nothing from Novation is in the repository. 34 patches are authored (17 mono basses/leads, 17 poly keys/pads); the remaining slots repeat them. Factory or other sounds can be added locally by importing a pack (see "Sound packs"); the parameter curves used to decode its patches are estimates.

### Calibrated against hardware recordings

Measured from two videos of a real unit being played, and asserted in `tests/dsp.test.mjs`:

| Item | Measured on hardware | In the simulator |
|---|---|---|
| Kick, sample 0 | body 60.9 Hz, sweep time constant 6.5 ms, −20 dB at 110 ms | same pitch model |
| Kick, sample 16 | 48.2 + 5007·e^(−t/4.72 ms) + 259·e^(−t/33.5 ms) Hz, flat body ~185 ms | same pitch model |
| Bass, patch 5 "Tight Bass" | saw-like, steep low-pass near 800 Hz falling ~0.7 octave, decay ~50 ms | same |
| 16th ping-pong delay | first echo right, −4.7 dB per left/right pair | −4.6 dB |
| Master filter | about 24 dB/octave, little resonance | 24 dB/octave |
| Ping-pong direction | both end steps repeat | same |
| Scene change | a track whose pattern chain is unchanged keeps running | same |

Not measurable from those videos, so still our own choice: reverb decay times, side-chain preset depths, macro curves, hats and snares (never heard alone), chorus and distortion character.

The first tutorial video (a motion-graphics manual) has synthesized audio, not a recording of the device. It is used only as the acceptance case for sequencer behaviour (`tests/core.test.mjs`, `tests/panel.test.mjs`).

### Design decisions where the manual is silent

- New project scale: Natural Minor.
- Pad 25 at octave 0 is C3 for root C (48 + root). Bass patches default the keyboard one octave down.
- Out-of-scale notes sound as the nearest scale note, trying upward first.
- Scales with fewer than 7 notes simply continue upward across the 8 pads.
- Default gate of a manually entered note: 1 step.
- Swing: even-numbered steps sit at swing % of the two-step span (67 → +47 ms at 108 BPM).
- Drum decay macro: 1 = full length. Drum EQ macro: below centre a low-pass, above centre a high-pass.
- Default reverb / delay preset: Large Room / 16th.

### Not simulated

Packs, microSD, Setup view, external MIDI and audio inputs, long-press momentary views and Rec punch-in, pulsing LEDs, automation of Mixer levels/pans and FX sends, recording from Preset View, Side Chain page 2 (audio inputs).

Known differences left open: a note added to a tied step shares the step's tie (on the device it does not inherit it); which MIDI note the manual's "middle C" default octave means is unresolved (pad 25 is C3 at octave 0 here).

## Simulator additions (not on the device)

The goal is making finished music, so a few things go beyond the hardware. Everything else follows the device.

- **MIDI 1 and MIDI 2 make sound.** On the device they only send notes to external gear. Here they are two more synth tracks with their own patch, macros, level, pan and sends (new projects: String Pad and Saw Lead). Side chain stays a Synth 1 / 2 feature. Projects without notes on these tracks render exactly as before.
- **Sample instrument.** A synth or MIDI track can use an imported sample as its sound source: pick it under "My samples · play as an instrument" in the sound list, or `set_track {sampler: {sample: 66, root: "F1"}}`. The sample is played at the speed that gives each note's pitch; `root` is the note at which it plays at its own speed (detected on import, shown next to the sound list, editable; the detector can lock onto a strong overtone). The filter, envelopes and effects still apply (macros: 2 attack, 3 release, 4 filter envelope, 5 filter frequency, 6 resonance, 7 distortion, 8 chorus). Limits: playing higher makes the sound shorter; one shot only, no loop points; up to 6 notes at once. If the sample is not imported, the track's patch plays and the checker says so.
- **Import sample** (see "Your own samples").
- **Bar strip.** Under the panel: 1-8, Loop, Follow. A number shows and edits that bar (pattern) on all tracks at once, using View Lock; playback carries on. Loop plays only that bar on all tracks for audition: it is an override in the page, so the project, its chains and scenes, the "edited" mark and exports are not changed. Follow releases both. Keys: Alt+1-8, Alt+L, Alt+0. MCP: `focus_bar`. A lit number has data; the underlined one is playing.

## Conformance

An independent audit read the User Guide v3 first-hand and exercised the simulator against it. It found 24 discrepancies; `tests/audit.test.mjs` has one test per item that was fixed, and `tests/coverage.test.mjs` covers the remaining panel features. One behaviour comes from a hardware recording rather than the manual (ping-pong repeats its end steps), and the moving LEDs (value bars following the playing step, sample pads and keys flashing when sequenced) were measured from video.

## Sound packs

A `.circuittrackspack` file is a zip with `index.json`, 128 patches (`patches/patch_N.syx`, 350 bytes each), 64 samples (`samples/sample_N.wav`) and projects. Import one from the sidebar ("Import pack…") or with the MCP tool `import_pack`.

- The pack is unpacked into `pack/` next to this README, which is in `.gitignore`. No pack content is stored in the repository, and the tests use made-up patches and samples.
- Built-in sounds keep their numbers (patches 0-127, samples 0-63). The pack adds patches 128-255 and samples 64-127, so projects made earlier sound the same. A new project starts on the pack's sounds when a pack is imported.
- Samples are played as they are. Patches are decoded from their bytes by `dsp/novation.js`.
- The sound picker under the panel lists patches and samples by name; `describe_patch` prints a patch in full (oscillators, filter, envelopes, mod matrix, what each macro moves).
- A project that uses pack sounds plays built-in ones in the same slots if the pack is not imported.

### Your own samples

"Import sample…" in the sidebar (MCP tool `import_sample`) puts one audio file (wav, flac, mp3, …) on a drum sample number 64-127; it is converted to 16-bit mono 44.1 kHz with ffmpeg, 30 s at most. Without a pack, a local bank "My samples" is started in `pack/` (not in git); with a pack, the sample goes into a free slot of it. A slot in use is only replaced with `replace: true`, and the replaced file is left on disk.

- Only drum tracks play samples, one sound at a time per track, as on the device. Pick the sample in the sound list under the panel, or flip it per step.
- With a samples-only bank the built-in sounds stay the default for new projects and on the sample pads; empty slots play the built-in sound of the same position.
- This is a simulator addition: the device itself cannot record or load single samples (that is done with Novation Components).

### How far the patch decoding can be trusted

| Part | Status |
|---|---|
| Byte layout and meaning of every field | Official (Programmer's Reference v3, p16-22) |
| Numbering of the 71 macro destinations | Not published. Derived, then checked on the 128 patches of a factory pack: a macro points at a configured mod-matrix slot in 258 of 259 cases, and the knobs labelled Filter Frequency, Resonance and Amp Envelope move those parameters |
| Curves from 0-127 values to seconds, Hz and depths | Not published. Calibrated on one patch only ("OldChord", against a recording of a real unit: mean spectrogram error 24 dB before, 5.3 dB after on the fitted chords, 5.5 dB on held-out chords). Several constants sit at the edge of their search range and the other 127 patches are unchecked: provisional |
| Waveforms this engine lacks (PW saws, virtual sync, wavetables) | Replaced by the nearest built-in shape |
| LFO sync rates, envelope 3 delay, filter routing, Q normalise, the mid EQ band, mod destinations "env decay" | Ignored |

`.ncs` project files are not read (the format is undocumented).

## Fitting tools

- `fit.mjs <spec.json>` fits a patch to recorded notes by analysis-by-synthesis: the loss is a level-normalised distance between log-frequency spectrograms plus stereo width per band; some targets can be held out. The built-in "Fifth Keys" patch was made this way.
- A spec may list `fit: [...]` to restrict the search to named parameters. Without it the fit can reach a low error with an implausible patch (seen on a bass: band-pass + distortion + a fifth), so structure is better set from measured harmonics first.
- The built-in "Stab Bass" (patch 16) and drum sample 33 (long tuned kick) were set from measurements of a short recorded clip. The bass is two square waves, the second 22 cents flat and starting at a fixed phase offset (`o2phase`), through a resonant low-pass sitting on the fifth harmonic. The detune is what makes it tremble: in the recording the upper partials sit about 0.5 Hz per harmonic below the fundamental's multiples and each harmonic fades in and out at its own rate. A fit of nine recorded notes to this model left 5.9 dB rms error with detune and 6.5 dB without, so it is an approximation, not a match.
- `tune.mjs <project.json>` adjusts a project's mix parameters by gradient descent against stated numeric targets. It optimises those proxies, not musical quality.

## Checking a project

`node check.mjs library/<name>.json --render` (MCP tool `check_project`; also run on every `render`) looks for things that will sound wrong or not as written:

- **Timing**: the expected time of every stored step is worked out independently (step number x step length, plus the swing and micro-step rules) and compared with what the sequencer emits. An event that is not where its step puts it is an error.
- Held notes cut off by the 6-voice limit, chords on a monophonic patch, notes moved by the scale, data outside a pattern's range, tracks that have data but are muted, silent or inaudible, a side chain whose trigger never plays, pack sounds that are not imported, a master compressor or limiter that is being overdriven.

`tests/check.test.mjs` requires every library project to be free of errors. The checker exists because a timing fault (swing delaying a quarter-note track by 150 ms) was once found by ear; an independent audit then found more (a repeated full-length chord being released at once, a click on drum re-triggers, a frozen side-chain ducker, a tied note on a mono patch going silent, automation clicks, a scene chain that was not periodic). Each has a regression test in `tests/audible.test.mjs`.

Design decisions that follow from this: swing moves every second 16th note of the project grid (not each track's own step count), so slower sync rates are never swung; steps off the 16th grid (triplets, 32nds) are not swung.

## Projects

`library/` holds four original pieces made with the simulator: `first-light` (a 76-second piece arranged with a chain of seven scenes), `blue-city` and `blue-city-tuned` (slow, warm loops for focus), and `paper-lantern`. All use built-in sounds only.

The sidebar lists the read-only projects in `library/` and the ones you saved locally in `projects/` (not in git). Saving always creates a new project: a name that is already in use, in either list, is refused. The hardware-style Save button still writes to its own project slot, as on the device.

## Guide in the page

**＋ New project** at the top of the sidebar starts an empty project. The right-hand column explains the page in English or Traditional Chinese (the button next to the tabs switches; a browser set to Chinese starts in Chinese): the Guide tab describes the current view and whatever control the mouse is over; the Lessons tab has eight lessons that mark what to press and move on by themselves once the project state shows the step was done (`ui/help.js`, tested in `tests/help.test.mjs`). A notice appears while Shift, Clear or Duplicate is latched. All eight lessons were clicked through in a real browser against a second daemon (`CIRCUIT_SIM_PORT`, `CIRCUIT_SIM_DATA`) with audio disconnected.

## Mouse notes

Shift, Clear and Duplicate latch on click. Right-click a pad to keep it held (a long press), then click other pads: a held step takes notes or a sample; a held sample pad is placed on the steps you click. Holding a pad for more than half a second also counts as a long press. Hold ▼ and press ▲ to reset the octave.

## License

MIT. See `LICENSE`. The licence covers this code and the projects in `library/`; it grants nothing about Novation's names, products or sounds.
