---
title: Cymatics
order: 2.5
group: getting-started
description: In Cymatics mode no formula is used. The sound draws the figure itself, as a portrait in space or in sand on a Chladni plate.
---

# Cymatics: the sound draws itself

Under the playlist there is a switch. Off, it reads **Formulas**: a mathematical formula is on screen and the music moves it. On, it reads **Cymatics**: there is no formula and no shape, and the sound makes the figure. The hotkey is <kbd>M</kbd>.

There are two views. **PORTRAIT** traces the sound wave itself in space. **PLATE** is Chladni's experiment: sand on a metal plate that the notes of your track shake.

When you switch, the formula's body turns into a wound thread, the thread comes loose, and the sound takes it over. If nothing is playing, the thread waits on the body for the first sound.

## PORTRAIT: how it works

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

The method is called **delay embedding**, or phase-space reconstruction. Takens' theorem (1981) says when such a figure preserves the structure of the system behind a signal. A single instrument can come close to those conditions; a finished mix is many systems at once, so read its figure as a portrait and not as a measurement.

## PLATE: how it works

Ernst Chladni showed in the 1780s that sand on a vibrating plate gathers in figures, and that each tone has its own. In the 1960s Hans Jenny gave the study of such forms its name: *cymatics*. This view is a simulation of that experiment.

1. **The plate** is a square of aluminium, 1 mm thick and 45 cm a side unless you change it, free at its edges and shaken at one point: the centre, until you move it. Its ways of vibrating are computed from Kirchhoff's plate equation by Ritz's method. The frequencies agree with a published table (R. Porter, University of Bristol, 2017) to within 0.15%, and the first six with another (Y. Narita, Hokkaido University, 2022) to all five figures.
2. **The notes** are the strongest ones in your track, a few times a second. Their names stand above the sliders.
3. **The sand.** Each grain knows one thing: how hard the plate kicks where it lies. It hops that far in a random direction. Nothing leads it to the quiet lines, and no line is stored or drawn anywhere. The sand stays where nothing throws it out.

**What is ours.** Only the strongest note shakes the plate, unless you raise **Notes**: under a whole mix a real plate shows almost nothing, because every pitch wipes out the figure of the last. Each note shakes the plate equally hard, where on a real one some notes ring and others barely move it. The bending you see is slowed down and much enlarged; the real one is too small and too fast to see. Sand that reaches the edge turns back instead of falling off. Seen from below the metal turns to glass, or the sand would be hidden. And the plate is an ideal one: no screw holes, no uneven metal.

## Settings

In both views, **BASS**, **MIDS** and **HIGHS** choose which part of the sound is used, and three sliders set the level of each. **⟳ AUTO** changes the look by itself, every 16 bars. Size, Spin and Light work in both.

### PORTRAIT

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

The sliders:

| Slider | Hold and drag | What it does |
|---|---|---|
| Delay | <kbd>C</kbd> | How long "a moment" is. 1.00 is measured from the sound |
| Trail | <kbd>S</kbd> | How much of the past stays on screen |
| Size | <kbd>V</kbd> | Overall size |
| Thickness | <kbd>X</kbd> | Width of the line or the tube |
| Spin | <kbd>B</kbd> | How fast the figure turns |
| Light | <kbd>N</kbd> | Brightness, apart from Bloom |

**Bass Level** is on <kbd>L</kbd> and **Highs Level** on <kbd>K</kbd> or <kbd>Z</kbd>, in both views.

### PLATE

Play it by hand:

- **TOUCH**, or <kbd>T</kbd>: touch the plate with a finger or the mouse and it stands still at that point. The figure rebuilds itself around your fingertip. Up to four fingers at once. Drag the ring and you move the shaker. Beside the plate a drag still turns the camera. The plate stops spinning while TOUCH is on.
- **FRESH SAND**, or <kbd>F</kbd>: sand swept off and sprinkled again, to watch a figure being born.
- **CENTRE**: the shaker back to the middle.

| Slider | Hold and drag | What it does |
|---|---|---|
| Notes | | How many of the strongest notes shake the plate at once, 1 to 6 |
| Plate Size | <kbd>C</kbd> | A larger plate answers lower notes and draws finer figures |
| Shake | <kbd>S</kbd> | How hard the plate is driven. Gently, the figure forms slowly and stays sharp |
| Slow Wave | <kbd>U</kbd> | The bending of the plate, slowed down. 0 keeps it flat |
| Shaker Across, Shaker Along | | Where the shaker holds the plate. At the centre every figure is symmetrical; anywhere else the same note draws another one |
| Sand | | How many grains, up to 24,000 (9,000 on a phone) |
| Grain Size | <kbd>X</kbd> | |

The palette shows pitch: low notes at one end, high notes at the other.

Every slider with a key is in the MIDI list, as *Cymatics Delay* and so on. <kbd>D</kbd> steps through ready looks, <kbd>R</kbd> makes a random one. The palettes, AUTO, NIGHT, Bloom, STARS, the grid, the camera, presets, the clip player and recording work as they do with formulas.

## Things to try

- A solo voice, flute or violin, in either view. One source gives the clearest figure.
- On the plate: long notes, a slow scale, a tone generator. The sand needs about a second to find a figure.
- On the plate, with a long note: **TOUCH**, and press slowly along an edge. Then drag the shaker into a corner.
- One held chord, and then the same chord with one string out of tune.
- **Delay** moved slowly while a bass note holds.

Flashing light can be a risk for some people. See [Safety & Privacy](./safety.md).
