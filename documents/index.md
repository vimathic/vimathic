---
title: Overview
order: 0
description: VIMATHIC is a browser-based mathematical music visualizer that turns audio into real-time visualizations driven by 192 canonical mathematical formulas, 38 GPU shaders, and 54 colour schemes.
---

# VIMATHIC — Mathematical Music Visualizer

VIMATHIC is a browser-based mathematical music visualizer — a playground where real mathematics moves to your music. It runs entirely in a modern web browser, with no installation, no accounts, and no plugins. You load audio — a music file, the microphone, a browser tab, or system output — and the visualizer reacts in real time using 192 mathematical formulas, 38 GPU shaders, and 54 colour schemes.

## What it does

The visualizer takes any audio source and decomposes it into bass and treble bands, twenty-four Bark bands of spectral hearing that different regions of the body answer to (the Spectrum Rings layer, on by default), plus beat detection. Bass and treble drive geometric deformation through canonical mathematical functions — Bessel functions, theta sums, fractals, reaction-diffusion equations, and others — rather than from pre-rendered animations. The beat detector runs in the background: its BPM feeds the Camera Programmer and the beat-synced GIF recorder, while its direct effect on the default visualisation is intentionally muted.

- **192 CPU formulas** across 12 mathematical domains (fractals, special functions, probability, linear algebra, trigonometry, complex analysis, Fourier series, differential equations, integral transforms, topology, cellular automata, quantum mechanics)
- **38 GPU shaders** (audio-reactive vertex and fragment programs) running on the graphics card for real-time performance
- **54 colour schemes** ranging from cinematic to synthwave to scientific to dark, including a Night collection for dark rooms
- **Cymatics mode**, where no formula is used and the sound draws its own figure — see [Cymatics](./cymatics.md)
- **32 base 3D shapes** with three render modes (surface, wireframe, points) and five deformation modes (surface, volume, collapse, 6 sides, kaleidoscope)
- **Panel skins** — Original, Golden (ordered by the golden section) and Glass (the picture shows through), which the app opens with; the **Panel Skin** list is just above ADVANCED, and the choice stays in this browser, not in presets
- **Custom model import** — drop your own OBJ, GLTF or GLB file into the panel and the audio-reactive shader deforms your mesh in place of a built-in shape, in SURF, WIRE and PTS with all their styles, under every formula and DEFORM mode
- **MIDI controller support** for any controller that sends standard CC messages
- **Recording suite** for animated GIF (beat-synchronized loops) and high-quality WebM video
- **Live performance tools**: clip player, second-screen output, virtual camera, OBS integration

## Mathematical accuracy

Every formula is documented with its accuracy tier. 122 formulas use closed-form mathematical expressions at IEEE 754 double precision (~10⁻¹⁴). 35 use bounded numerical approximations with documented error margins (10⁻³ to 10⁻⁷) — documented per formula and measured at the factory slider positions, not as one ceiling over the whole tier, and stated in that formula's own row where it is larger, as it is for two of them. 35 are visualisation-grade — qualitatively faithful but not numerically verified for production scientific use. Reference values are cross-checked against mpmath, scipy.special, and NIST DLMF. Full per-formula breakdown and test methodology is available in the project's [Mathematical Accuracy](https://github.com/vimathic/vimathic/blob/main/MATHEMATICAL_ACCURACY.md) document on GitHub.

## Single-file deployment

The entire application — UI, renderer, audio engine, math engine, shader compiler, GIF recorder, WebM recorder, and full documentation — is bundled into four runtime files: `index.html` (~1.7 MB, the main app), a Web Worker for off-main-thread math and the plate's physics, the second-screen popup target, and the bundled intro track. The app makes no third-party requests: everything it loads after the page opens — the intro track (re-fetched each visit until you click Clear in the playlist), the math worker, the images in these pages, and the second-screen popup — comes from the same site. The offline build from GitHub runs with no network at all.

## Documentation

This documentation covers every part of VIMATHIC in detail. Pick the topic that matches what you want to do:

### Getting started

- [Quick Start](./quick-start.md) — first five minutes with VIMATHIC: load a track, watch it react, try a few hotkeys
- [Hotkeys](./hotkeys.md) — full keyboard shortcut reference, including hold-and-drag performance keys

### Audio and controllers

- [MIDI](./midi.md) — map any hardware MIDI controller to any VIMATHIC parameter using one-tap Learn mode

### Visual control

- [Camera Programmer](./camera-programmer.md) — small JavaScript DSL for scripting audio-reactive camera motion
- [Shader Editor](./shader-editor.md) — write live GLSL vertex and fragment code with audio-reactive uniforms

### Production

- [Recording](./recording.md) — export visualizations as animated GIF or WebM video
- [Presets & Clips](./presets.md) — save looks, recall them instantly, sequence them as live clips
- [Output](./output.md) — send VIMATHIC to a projector, OBS, or professional VJ software

### Support

- [Support](./support.md) — ways to support VIMATHIC: Ko-fi, and ways that aren't money

### About

- [Troubleshooting](./troubleshooting.md) — common issues and their fixes
- [Safety & Privacy](./safety.md) — how VIMATHIC handles data and a few health notes worth knowing
- [The Science](./science.md) — what published research says about fractal patterns and audiovisual stimulation
- [License](./license.md) — plain-English explanation of how VIMATHIC is licensed

## Technical details

VIMATHIC is built with Three.js for WebGL rendering, the Web Audio API for spectral analysis and beat detection, and the Web MIDI API for controller integration. The source code is on [GitHub](https://github.com/vimathic/vimathic) under the MIT License.

## Browser support

VIMATHIC targets modern browsers with WebGL 2.0 and the Web Audio API. Chrome and Edge have the fullest feature support including Web MIDI and tab audio capture. Firefox and Safari work for the core visualizer but lack Web MIDI. On mobile, Chrome on Android is the most capable platform; iOS Safari works for playback but has limitations on recording and audio capture.

---

*VIMATHIC · v1.0 (Beta) · Mathematical Music Visualizer*
