# CAD

Printed cases for the amps' hardware. Each folder holds a `case.py` that builds the parts and checks that they fit, its pictures in `images/`, and its STLs, STEP and Bambu Studio print project in `models/`.

## Office amp

The snap-fit office amp enclosure fits a **Raspberry Pi 4 Model B**, **HiFiBerry DAC2 ADC Pro**, and **HiFiBerry AAmp60**. It is three parts: a tub, a port carrier that rocks in on two tabs and snaps into a window at the top of the rear wall, and a flat lid that hooks into the carrier and snaps into a slot at the microSD end. The lid comes off while the ports and speaker wiring stay in place. This revision has not been printed yet.

[Print and assembly guide](raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60/README.md) · [Bambu Studio print plate](raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60/models/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.3mf)

## ReSpeaker Lite desk stand

A slim slab for the **ReSpeaker Lite** microphone array, 114 × 40 × 14.5 mm, which leans back 20° in a low black plinth. Its white face carries the board and a halftone sound wave in dots. The dots over the two microphones and along the wave go through. The face hooks into a black back at the top and clicks shut at the bottom, and the plinth locks the click. A right-angle USB-C cable plugs in inside, and it bends back out within the board's height. It prints in matte PLA, with no supports and no screws. This revision has not been printed yet.

[Print and assembly guide](respeaker-lite/README.md) · [Bambu Studio print plate](respeaker-lite/models/respeaker-lite.3mf)

## ReSpeaker XVF3800 tabletop puck

A 110 × 16.6 mm puck for the **XVF3800 USB array without XIAO or speaker**. The frosted light ring curves down to a snap-on shoulder with four short microphone inlets. The base has a flush mute button and a recessed reset button. The smooth lid includes an underside drill guide for an optional mute light pipe. This revision has not been printed yet.

[Print and assembly guide](respeaker-xvf3800/README.md) · [Complete A1 plate](respeaker-xvf3800/models/respeaker-xvf3800-complete.3mf) · [H2S lid](respeaker-xvf3800/models/centre-h2s.3mf) · [H2S shoulder](respeaker-xvf3800/models/shoulder-h2s.3mf) · [H2S base](respeaker-xvf3800/models/base-h2s.3mf)

## Rebuilding

Run `make cad` to rebuild the office amp case from its `case.py`, `make cad CASE=cad/respeaker-lite` for the stand, or `make cad CASE=cad/respeaker-xvf3800` for the puck. It writes the STLs, STEP and print project in `models/`, and the pictures in `images/`. It stops if a fit check fails or the plate does not slice cleanly. [`tools/cad`](../tools/README.md#cad) has the two scripts behind it.
