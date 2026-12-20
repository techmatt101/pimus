# ReSpeaker XVF3800 tabletop puck

![White face with a curved frosted light ring and oak-effect base](images/oak.png)

**110 × 16.6 mm before feet.** This screwless case fits the 100 mm Seeed XVF3800 USB microphone array without XIAO or speaker. A 4 mm flat light ring curves down the 2.4 mm rise to the microphone shoulder. The diffuser holds the centre in place.

[Bambu Studio plate](models/respeaker-xvf3800.3mf) · [STEP assembly](models/respeaker-xvf3800.step) · [All-white finish](images/white.png)

The case has passed digital fit and slice checks. Physical fit, button travel, acoustic performance and light uniformity remain untested. The images are renders.

## Microphones

![Section through the curved diffuser and an adjacent microphone](images/section.png)

Four 3 mm bores pass straight through the 2.4 mm shoulder. Each has a 0.4 mm recess for a soft silicone washer. The nominal compressed seal height is 0.8 mm, giving a 3.2 mm path from the room to the PCB.

The underside microphones listen through holes in the board. Sound enters from above, through the shoulder and silicone seals. The base stays closed. The section shows the microphone packages schematically. The geometry follows the drilled axes in [Seeed's board model](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/3d/respeaker_mic_array_xvf3800_1_with-xiao-0820.stp).

The short, constant-width inlets follow [Infineon's acoustic design guidance, sections 2 and 3](https://www.mouser.com/pdfDocs/Infineon-AN557_MEMS_microphone_mechanical_and_acoustical_implementation-AN-v01_01-EN.pdf). The raised centre may change how sound reaches the far-side microphones at shallow angles. The seals, clip fit and actual audio performance still need a physical comparison.

## Side buttons and mute indicator

![Flush white mute button with raised microphone symbol](images/mute.png)

With the ring up and the USB socket towards you, **mute is on the left** and **reset is on the right**. See [Seeed's mute photo](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/mute.jpg) and [underside view](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/pinout.jpg). The 14 × 7 mm mute pad follows the side wall with a raised microphone symbol. The [5 mm reset cap](images/reset.png) sits 0.8 mm below the surface to reduce accidental presses. The [small flush window](images/muted.png) carries the dedicated red LED to the top.

The two plungers differ in length by 1.35 mm. Each has a nominal 0.2 mm gap to its switch. Fingers on the underside of the shoulder stop travel at 0.5 mm. This allows 0.3 mm of switch movement, an **unverified prototype allowance**. The board model gives the unpressed positions only. The switch provides the return force. A little free movement is expected.

## Choose what to print

The [complete plate](models/respeaker-xvf3800.3mf) includes seven parts. The single-material reference slice takes 1 h 36 min and 59.19 g. Use the matching base, shoulder and centre together. Older prints lack the button guides, travel stops and light pipe seat.

| Filament | Parts |
| --- | --- |
| White PLA | [Centre](models/centre.stl), [shoulder](models/shoulder.stl), [mute button](models/mute.stl) |
| Oak-effect or white PLA | [Base](models/base.stl), [reset button](models/reset.stl) |
| Transparent PLA | [Diffuser](models/diffuser.stl), [mute light pipe](models/indicator.stl) |

The plate uses the Bambu A1 PLA Matte profile, 0.4 mm nozzle, 0.20 mm layers and four walls. No supports. Keep the supplied orientations. Select objects by material and change the filament preset before slicing each group. The light pipe prints on its small flat tip. Use a small brim if needed and trim it before fitting.

Print the diffuser flat side down on a textured plate. The roof over the LEDs is 1.6 mm thick. Lightly wet-sand the curved outside with 600-grit paper to match the top, leaving the retaining edges alone. Clean and dry before fitting. With just 3.15 mm between the LEDs and the diffuser, individual bright spots may show. The render illustrates the intended effect.

![Illustration of the illuminated curved ring](images/illuminated.png)

[Oak render](images/oak.png) · [White render](images/white.png) · [Light ring illustration](images/illuminated.png) · [Rear ports](images/rear.png)

## Assembly

![Exploded view of the base, board, centre, curved lens, seals and shoulder](images/assembly-view.png)

1. Unplug USB. Insert the caps through the base windows **from inside**, symbol upright. The wider ears stay inside. Set the round button's ears horizontal above the two small ledges. Check that each slides freely and hold both against the outside stops while lowering the board LEDs up over the pins.
2. Press the light pipe narrow end first into the underside of the centre until flush. The taper sets the depth and three small ribs grip the bore. Fit it before putting the centre on the board. If loose, remove it and correct the fit before use.
3. Add three soft foam washers (5 mm OD × 2.8 mm ID × 1 mm thick) on the pins above the PCB. Fit the centre with the indicator towards USB. Place the curved diffuser over it textured side up, with the four flange gaps aligned to the microphone holes.
4. Fit four very soft closed-cell silicone washers, **5 mm OD × 3 mm ID × 1 mm thick**, into the shoulder recesses. Keep the bores clear. The design allows 0.8 mm between the seal face and the nominal 1.2 mm board. Check for even contact if your PCB is thinner.
5. Match the shoulder key to the slot opposite USB. Keep the buttons outwards as the two pairs of fingers slide down behind their ears. Check all four seals are centred. Press evenly until the clips engage. Stop if the board flexes or the seam stays open.
6. With power off, check both switches click and release without binding. If a cap sticks, preloads the switch or hits its stop before the click, remove it and check the print against the board. Avoid forcing the switch. Connect USB and confirm mute toggles and the indicator follows. Reset restarts the board.
7. Optionally fit four 8 × 1.6 mm silicone feet to the underside pockets. To reopen, unplug USB and ease the clips free with a plastic pick at the seam. Keep hold of the loose button caps when lifting the board out.

## Physical checks

Compare the bare board with the assembled puck. Keep the USB direction, desk position, speaker distance, gain and firmware fixed. Repeat the same recorded wake phrase ten times from each of four directions, both low and at standing voice height. Compare missed wakes, indicated direction, speech tone and any rattles. Check the light ring with all LEDs lit and with a moving segment.

## Rebuild

From the repository root, run `make cad CASE=cad/respeaker-xvf3800` for the checked models, technical views and plate. To check the populated board, pass the downloaded Seeed STEP path to `uv run cad/respeaker-xvf3800/case.py`. The check omits the XIAO. The [mechanical drawing](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/respeaker_xvf3800_2d_mechanical_drawing.pdf) specifies a 1.2 mm substrate. The STEP measures 1.11 mm, so the local fit checks also cover the thicker nominal board.

Run `blender -b -t 6 -P cad/respeaker-xvf3800/studio.py` after rebuilding to recreate the finish studies in Blender 5.3. The lit render uses an emissive material and illustrates the intended effect.
