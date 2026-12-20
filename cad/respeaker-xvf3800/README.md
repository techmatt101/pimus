# ReSpeaker XVF3800 tabletop puck

![White face with an oak-effect base and a flush light ring](images/oak.png)

**110 mm across × 19.6 mm high before feet.** This fits the bare Seeed XVF3800 USB four-microphone board without a XIAO or speaker. The ring faces up. Four hidden clips hold the lid on, and the diffuser lifts out when the lid comes off.

[Open the Bambu Studio plate](models/respeaker-xvf3800.3mf) · [STEP assembly](models/respeaker-xvf3800.step) · [All-white finish](images/white.png)

The case has passed digital fit and slice checks. It has yet to be printed or tested for sound or light uniformity. The pictures are renders. The wood grain and illuminated ring illustrate the intended finish.

## Print

The plate uses a Bambu A1, 0.4 mm nozzle, 0.20 mm layers, four walls and a single PLA Matte preset. The reference slice for all five objects is 1 h 45 min and 67.69 g with no supports. **Print by material** using the individual STLs or selecting objects from the plate and changing the filament preset for each run. Leave each part in its supplied orientation.

| Part | Material and orientation |
| --- | --- |
| [Test strip](models/sample.stl) | Transparent PLA, flat side on a textured sheet |
| [Diffuser](models/diffuser.stl) | Same finish as the strip, visible face down |
| [Centre](models/centre.stl) and [bezel](models/bezel.stl) | Opaque matte white PLA, face down. Use plain PLA for the spring clips |
| [Base](models/base.stl) | Oak-coloured PLA or matte white, feet recesses down. For wood-filled filament use its recommended nozzle and re-slice |

Also prepare seven **soft closed-cell foam washers** 1 mm thick, 5 mm outside diameter and 2.8 mm inside diameter. Punch these from thin sheet if needed. Four seal the sound paths and three press the centre gently against the ring. Four optional 8 mm × 1.6 mm adhesive silicone feet give 0.8 mm clearance under the base.

### Try the light first

![Illustration of the illuminated ring](images/illuminated.png)

The 4 mm band is centred over the twelve LEDs on an 80 mm circle. Its underside sits 6.15 mm above them. White walls on both sides return stray light to the ring. The LED centres are about 21 mm apart along the arc, so bright spots may still show.

1. Print the strip solid. Its three steps are 1.2, 1.6 and 2.0 mm thick, from the shortest to longest section. Hold each section the same distance above an LED and compare it in daylight and a dim room.
2. If individual LEDs are too sharp, lightly wet-sand the exposed face with 600-grit paper away from the board. Wash and dry the part before fitting. Leave the bevels alone.
3. The supplied ring is 1.6 mm thick. To change thickness, set `LENS` in [case.py](case.py) to the chosen value and rebuild **all three face parts** together. Their mating edges change with the lens. Test the complete ring with all LEDs lit and with a moving segment. Check that the direction is still easy to read.

## Assembly

![Exploded view, from the bottom up, showing base, simplified board, centre, diffuser and bezel](images/assembly-view.png)

1. With USB unplugged, clean the holes and remove any first-layer lip from the mating edges. Dry-fit the three face parts before clipping anything together.
2. Lower the board LEDs up over the three pins. The USB socket goes in the wider rear opening, the headphone jack in the angled one. Check that the board rests on all three shoulders and neither side switch is pressed.
3. Place a foam washer over each pin on top of the board. Seat the white centre over them. Its small window should line up with the mute LED towards USB.
4. Drop the ring over the centre, textured side up. Its inside bevel rests on the centre. Fit the four remaining washers to the flat ends of the bezel's microphone tubes. Keep the bores clear and any adhesive on the plastic.
5. Match the wide rectangular key to the slot opposite USB. Check all four microphone holes align, then press the bezel evenly until its four tabs engage. Stop if the board bends or the seam won't close. The parts should sit nearly flush without rattling.
6. Fit the feet. Check both plugs seat fully. The design allows a 14 × 7 mm USB overmould and a 9 mm headphone plug body. The switches are recessed and accessible with a blunt plastic tip. Check mute and its indicator before use.

To reopen, unplug the board and work a thin plastic pick around the seam, gently lifting the bezel near each clip. Support the centre and ring as they come free. Avoid levering against the connectors.

![Rear view of the USB and angled headphone openings](images/rear.png)

## Sound paths

![Cross-section through an LED and an adjacent microphone](images/section.png)

The four inlets follow the **PCB sound holes** on a 66 mm square. The microphone cans sit off-centre underneath. Each path starts at a 2.4 mm throat by the gasket and flares to a 4.8 mm mouth. The seals keep the air above each port separate from the ring and the other microphones. The 7.8 mm inlet length is a compromise for the light-mixing space. Listen for changes in speech tone as well as level.

For a physical comparison, leave the USB side pointing the same way and mark the position on the desk. With the same gain, firmware, source level and distance, play the same speech from four directions before and after fitting the case. Compare recordings for muffling, ringing and differences between directions. Count wake detections over ten identical attempts per position and compare the indicated direction. Repeat with music playing. Check for blocked holes, uneven foam contact and rattles if one direction gets worse.

## Geometry and rebuilding

The [Seeed drawing](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/respeaker_xvf3800_2d_mechanical_drawing.pdf) gives a 100 × 1.2 mm circular board. The [board STEP](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/3d/respeaker_mic_array_xvf3800_1_with-xiao-0820.stp) supplies the actual drilled axes, LED positions, switches and jack angle. Its substrate measures 1.11 mm, so the local fit model also checks the thicker nominal board. Seeed's [upper shell](https://files.seeedstudio.com/wiki/respeaker_xvf3800_usb/3d/1-up.stp) provides a reference for the inlet diameter. The gasket and flare follow the acoustic path principles in the [Knowles design guide](https://www.knowles.com/docs/default-source/default-document-library/sisonic-design-guide.pdf).

From the repository root, run `make cad CASE=cad/respeaker-xvf3800` for the checked models, technical views and plate. For the optional component-by-component check, download the linked board STEP and pass its path to `uv run cad/respeaker-xvf3800/case.py`. The check excludes the XIAO assembly. The original download has SHA-256 `0e6f9d82cdf05d0bc0ebb6068e7cf0c3d48de302dc04fb1e16b8d1dad1c1c89d`.

The optional finish studies use Blender 5.3. Run `blender -b -t 6 -P cad/respeaker-xvf3800/studio.py` after rebuilding. The lit study uses an emissive surface and does not model scattering through printed PLA.
