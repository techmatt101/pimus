# ReSpeaker XVF3800 tabletop puck

![White face with a curved frosted light ring and oak-effect base](images/oak.png)

**110 × 16.6 mm before feet.** This screwless case fits the 100 mm Seeed XVF3800 USB microphone array without XIAO or speaker. A 4 mm flat light ring curves down the 2.4 mm rise to the microphone shoulder. The diffuser holds the centre in place.

[H2S lid](models/centre-h2s.3mf) · [H2S shoulder](models/shoulder-h2s.3mf) · [H2S base](models/base-h2s.3mf) · [Complete A1 plate](models/respeaker-xvf3800-complete.3mf) · [STEP assembly](models/respeaker-xvf3800.step) · [All-white finish](images/white.png)

The case has passed digital fit and slice checks. Physical fit, button travel, acoustic performance and light uniformity remain untested. The images are renders.

## Microphones

![Section through the curved diffuser and an adjacent microphone](images/section.png)

Four 3 mm bores pass straight through the 2.4 mm shoulder. Each has a 0.4 mm recess for a soft silicone washer. The nominal compressed seal height is 0.8 mm, giving a 3.2 mm path from the room to the PCB.

The underside microphones listen through holes in the board. Sound enters from above, through the shoulder and silicone seals. The base stays closed. The section shows the microphone packages schematically. The geometry follows the drilled axes in [Seeed's board model](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/3d/respeaker_mic_array_xvf3800_1_with-xiao-0820.stp).

The short, constant-width inlets follow [Infineon's acoustic design guidance, sections 2 and 3](https://www.mouser.com/pdfDocs/Infineon-AN557_MEMS_microphone_mechanical_and_acoustical_implementation-AN-v01_01-EN.pdf). The raised centre may change how sound reaches the far-side microphones at shallow angles. The seals, clip fit and actual audio performance still need a physical comparison.

## Rear connectors

![Rounded USB-C opening and circular AUX opening below the shoulder](images/rear.png)

The base wraps over both sockets. Each opening extends 0.55 mm past the socket face so the plug can seat fully. The AUX opening follows the jack's 20° angle. Both straight plugs fit together in the model.

| Opening | Plug body checked | Minimum clearance to case |
| --- | --- | --- |
| USB-C, 13.8 × 7.8 mm | [USB-IF Table B-1](https://www.usb.org/sites/default/files/USB%20Type-C_Compliance%20Document_rev_2_0.pdf#page=52), 12.35 × 6.5 mm with square corners | 0.33 mm |
| Same USB-C opening | 13 × 7 mm with 1.5 mm corner radii | 0.40 mm |
| 3.5 mm AUX, 10 mm diameter | 9 mm diameter barrel | 0.50 mm |

These are nominal clearances before printing. For oversized or right-angle plugs, check the first 2 mm of the housing behind the plug tip against the opening. Test both cables in the base before clipping on the shoulder.

## Side buttons and mute indicator

![Flush white mute button with raised microphone symbol](images/mute.png)

With the ring up and the USB socket towards you, **mute is on the left** and **reset is on the right**. See [Seeed's mute photo](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/mute.jpg) and [underside view](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/pinout.jpg). The 14 × 7 mm mute pad follows the side wall with a raised microphone symbol. The [5 mm reset cap](images/reset.png) sits 0.8 mm below the surface to reduce accidental presses. The centre lid prints with a smooth, closed top. Its underside keeps the tapered seat for an [optional mute light](images/muted.png).

The two plungers differ in length by 1.35 mm. Each has a nominal 0.2 mm gap to its switch. Fingers on the underside of the shoulder stop travel at 0.5 mm. This allows 0.3 mm of switch movement, an **unverified prototype allowance**. The board model gives the unpressed positions only. The switch provides the return force. A little free movement is expected.

## Choose what to print

For the smooth top, **reprint only the centre lid**. The [H2S lid plate](models/centre-h2s.3mf) takes 21 min and 11.18 g. Print it face down as supplied. The 1.9 mm drill guide ends 0.60 mm below the surface, leaving three 0.20 mm layers intact. The STEP assembly shows this closed version.

For a tighter diffuser fit, reprint the shoulder. The four hook stems are 1.20 mm thick. The 87.70 mm opening leaves 0.10 mm per side at the diffuser neck. Two small stops inside one flange gap limit rotation to about 0.4° each way with the ring centred. Check the fit before assembly as print tolerances can take up this clearance.

The [H2S shoulder plate](models/shoulder-h2s.3mf) takes 21 min and 5.71 g. The [H2S base plate](models/base-h2s.3mf) with enclosed rear openings takes 50 min and 28.63 g. All three H2S plates use Generic PLA, a 0.4 mm nozzle, 0.20 mm layers and two walls without supports.

The [complete A1 plate](models/respeaker-xvf3800-complete.3mf) includes six case parts and the optional light pipe. Skip the light pipe if leaving the lid closed. The single-material reference slice takes 1 h 39 min and 59.75 g. Use the matching base, shoulder and centre together. Older prints lack the button guides, travel stops and light pipe seat.

| Filament | Parts |
| --- | --- |
| White PLA | [Centre](models/centre.stl), [shoulder](models/shoulder.stl), [mute button](models/mute.stl) |
| Oak-effect or white PLA | [Base](models/base.stl), [reset button](models/reset.stl) |
| Transparent PLA | [Diffuser](models/diffuser.stl), [optional mute light pipe](models/indicator.stl) |

The complete plate uses the Bambu A1 PLA Matte profile, 0.4 mm nozzle, 0.20 mm layers and four walls. No supports. Keep the supplied orientations. Select objects by material and change the filament preset before slicing each group. The light pipe prints on its small flat tip. Use a small brim if needed and trim it before fitting.

Print the diffuser flat side down on a textured plate. The roof over the LEDs is 1.6 mm thick. Lightly wet-sand the curved outside with 600-grit paper to match the top, leaving the retaining edges alone. Clean and dry before fitting. With just 3.15 mm between the LEDs and the diffuser, individual bright spots may show. The render illustrates the intended effect.

![Illustration of the illuminated curved ring](images/illuminated.png)

[Oak render](images/oak.png) · [White render](images/white.png) · [Light ring illustration](images/illuminated.png) · [Rear ports](images/rear.png)

## Assembly

![Exploded view of the base, board, centre, curved lens, seals and shoulder](images/assembly-view.png)

1. Unplug both cables. Insert the caps through the base windows **from inside**, symbol upright. The wider ears stay inside. Set the round button's ears horizontal above the two small ledges. Check that each slides freely and hold both against the outside stops. Align both sockets with the recesses inside the rear wall and lower the board straight down over the pins, LEDs up.
2. **Optional mute light.** Leave the lid closed and omit the light pipe for a smooth finish. To fit the light pipe, work on the detached lid away from the electronics. Support the outer face on flat scrap wood. From the underside, use a 1.9 mm drill bit in the tapered recess 16.2 mm from the centre towards USB. Turn it by hand through the last 0.60 mm. Clear the shavings and insert the light pipe narrow end first from below until flush.
3. Add three soft foam washers (5 mm OD × 2.8 mm ID × 1 mm thick) on the pins above the PCB. Fit the centre with the tapered recess towards USB. Place the curved diffuser over it textured side up, with the four flange gaps aligned to the microphone holes.
4. Fit four very soft closed-cell silicone washers, **5 mm OD × 3 mm ID × 1 mm thick**, into the shoulder recesses. Keep the bores clear. The design allows 0.8 mm between the seal face and the nominal 1.2 mm board. Check for even contact if your PCB is thinner.
5. Match the shoulder key to the slot opposite USB. Guide the two small stops beside one microphone into the same gap in the diffuser flange. If they catch, rotate the diffuser slightly until the shoulder sits level. Keep the buttons outwards as the two pairs of fingers slide down behind their ears. Check all four seals are centred. Press evenly until the clips engage. Stop if the board flexes or the seam stays open.
6. With power off, check both switches click and release without binding. If a cap sticks, preloads the switch or hits its stop before the click, remove it and check the print against the board. Avoid forcing the switch. Connect USB and confirm mute toggles. If fitted, check that the light pipe shows the red mute LED. Reset restarts the board.
7. Optionally fit four 8 × 1.6 mm silicone feet to the underside pockets. To reopen, unplug USB and ease the clips free with a plastic pick at the seam. Keep hold of the loose button caps when lifting the board out.

## Physical checks

Compare the bare board with the assembled puck. Keep the USB direction, desk position, speaker distance, gain and firmware fixed. Repeat the same recorded wake phrase ten times from each of four directions, both low and at standing voice height. Compare missed wakes, indicated direction, speech tone and any rattles. Check the light ring with all LEDs lit and with a moving segment.

## Rebuild

From the repository root, run `make cad CASE=cad/respeaker-xvf3800` for the checked models, technical views and plate. This replaces `models/respeaker-xvf3800.3mf` using its saved settings. The named plates above are separate exports. To check the populated board, pass the downloaded Seeed STEP path to `uv run cad/respeaker-xvf3800/case.py`. The check omits the XIAO. The [mechanical drawing](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/respeaker_xvf3800_2d_mechanical_drawing.pdf) specifies a 1.2 mm substrate. The STEP measures 1.11 mm, so the local fit checks also cover the thicker nominal board.

Run `blender -b -t 6 -P cad/respeaker-xvf3800/studio.py` after rebuilding to recreate the finish studies in Blender 5.3. The lit render uses an emissive material and illustrates the intended effect.
