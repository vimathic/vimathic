---
title: Cymatics
order: 2.5
group: getting-started
description: In Cymatics mode no formula is used. The sound itself draws the figure, by a method called delay embedding.
---

# Cymatics: the sound draws itself

Under the playlist there is a switch. Off, it reads **Formulas**: a mathematical formula is on screen and the music moves it. On, it reads **Cymatics**: there is no formula and no shape. The line you see is the sound. The hotkey is <kbd>M</kbd>.

When you switch, the formula's body turns into a wound thread, the thread comes loose, and the sound takes it over. If nothing is playing, the thread waits on the body for the first sound.

## How it works

A sound wave is one number that changes in time. Take three of them: the wave **now**, the wave **a moment ago**, and the wave **two moments ago**. Three numbers make a point in space. As the music plays, the point moves and leaves a line behind it.

| You hear | You see |
|---|---|
| A steady, pure tone | An ellipse |
| Notes in a simple ratio, such as an octave or a fifth | A closed knot that repeats |
| Notes out of tune with each other | A knot that slowly turns and never closes |
| The same note on another instrument | Another figure: the overtones differ |
| Cymbals, breath, noise | A cloud |
| Silence | A point |

Nobody draws these figures in advance, and the program does not know which one it is drawing.

## What is exact and what is ours

**Exact:** the path. It is the signal itself, read point by point, and no style, material or colour bends it. **Delay** is the one control that changes the figure, because it changes which moments are compared. The axes are turned so that the figure stands upright, which changes its angle and not its form.

**Ours:** the split into bass, mids and highs; the length of "a moment"; the overall size; the colour, the material and the light. By default the moment is measured from the sound: it is the first zero of the band's autocorrelation, which for a pure tone is a quarter of its period, where the ellipse is roundest. During the second and a half of the change-over the thread is a transition effect and not a measurement.

**The name.** *Cymatics* is Hans Jenny's word, from the 1960s, for sound that makes a visible form. His experiments, and Chladni's before them, put sand or water on something that vibrates, so their patterns show the plate as well as the sound. VIMATHIC does not simulate a plate. The method here is called **delay embedding**, or phase-space reconstruction, and it comes from the study of dynamical systems. Takens' theorem (1981) says when such a figure preserves the structure of the system behind a signal. A single instrument can come close to those conditions; a finished mix is many systems at once, so read its figure as a portrait and not as a measurement.

## Settings

**Voices.** BASS (30–200 Hz), MIDS (200–2000 Hz), HIGHS (2–10 kHz, drawn as sparks) and FULL MIX. At least one is always on.

**How it is drawn.** LINE is light, TUBE is a solid wire, DOTS shows every point on its own.

| Line Style | What it does |
|---|---|
| Classic | A clean line |
| Oscilloscope | Bright where the signal is slow, as on a cathode-ray tube |
| Neon | A core and a halo |
| Light pen | Thick where the signal is slow |
| Depth fade | The far side goes dark |
| Scan | A light runs along the recording, from the past to now |
| Aurora | The palette flows along the line |
| Trails | Every frame fades slowly |

**Tube Material** is the same list as Surface Material: Metal, Matte, Glossy, Mirror, Velvet, Glass.

**Colour Shows** picks what the palette means: *Time* (from the past to now), *Loudness* or *Motion* (slow to fast).

**NESTED** puts one figure inside another, **ROW** stands them side by side. **L/R STEREO** lets the left and the right channel each draw a figure: a mono recording gives two that coincide, a wide mix gives two that differ.

| Slider | Hold and drag | What it does |
|---|---|---|
| Delay | <kbd>C</kbd> | How long "a moment" is. 1.00 is measured from the sound |
| Trail | <kbd>S</kbd> | How much of the past stays on screen |
| Size | <kbd>V</kbd> | Overall size |
| Thickness | <kbd>X</kbd> | Width of the line or the tube |
| Spin | <kbd>B</kbd> | How fast the figure turns |
| Light | <kbd>N</kbd> | Brightness, apart from Bloom |

All six are in the MIDI list as *Cymatics Delay* and so on. <kbd>D</kbd> steps through ready looks, <kbd>R</kbd> makes a random one. The palettes, AUTO, NIGHT, Bloom, STARS, the grid, the camera, presets, the clip player and recording work as they do with formulas.

## Things to try

- A solo voice, flute or violin. One source gives the clearest figure.
- One held chord, and then the same chord with one string out of tune.
- **Delay** moved slowly while a bass note holds.

Flashing light can be a risk for some people. See [Safety & Privacy](./safety.md).
