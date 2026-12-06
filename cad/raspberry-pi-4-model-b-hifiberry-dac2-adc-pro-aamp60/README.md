# Raspberry Pi 4 Model B + HiFiBerry DAC2 ADC Pro + AAmp60

![Assembled enclosure showing the stepped speaker deck, round vents and the lid flush with the port panel](images/assembled.png)

The **port carrier** combines the connector panel, speaker wall and deck over the USB and Ethernet sockets. Its two lower tabs enter the tub at an angle. Rocking it upright snaps a tooth at the top of its speaker wall into a window in the rear wall. The **clip lid** is a flat plate. It comes off independently, using two hooks on the speaker side and a tooth that snaps into a slot on the microSD side. No catch has a moving part: the teeth are rigid and the tub’s walls are the springs.

The lower body has a 93.2 × 65.6 mm footprint, with 4.8 mm from each long PCB edge to the outside of the case. The port panel sits 3.8 mm behind its two corner posts. The USB-end post rises flush with the top of the deck, so that corner has one flat top, and the deck sits behind the post. The microSD-end post stops at a flat ledge at 29.4 mm. Above it the front of the case is the panel itself, so the lid meets it flush and overhangs nothing. At the microSD end the panel widens over the post to where the corner starts to round, and laps in front of the tub’s corner block.

The interchangeable cover on Stamos’s Pi 5 case inspired the separate snap-in roof. This case’s lid, catches and dimensions were designed for the Pi 4 audio stack. [Stamos’s Raspberry Pi 5 case](https://www.printables.com/model/742926-raspberry-pi-5-case)

## Print

Open the [three-part Bambu Studio project](models/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.3mf). It contains the [tub](models/tub.stl) floor down, the [port carrier](models/port-carrier.stl) connector face down and the [clip lid](models/clip-lid.stl) roof face down. The saved A1 PETG profile uses a 0.4 mm nozzle, 0.20 mm layers, four Arachne wall loops, 0% sparse infill and supports off. Bambu Studio estimates **2 h 41 min and 46.28 g of PETG** for the complete plate, including preparation. It sliced with no warnings or support toolpaths. The lid’s slot and the carrier’s window are bridges of 17 mm and 6.6 mm in the tub. The lid skin is 1.6 mm thick.

## Fit the hardware and carrier

1. Fit four adhesive feet at least 4 mm tall to leave the floor vents clear. With power disconnected, lower the stack about 2 mm back from the USB end, slide the sockets into their windows, then seat the Pi on the four bosses. Use four low-head M2.5 × 10 mm screws from below into the threaded spacers. The Pi-to-DAC spacer length is 12 mm.
2. With the lid off and cables unplugged, hold the carrier with the back of its deck raised and the port panel tilted about **45° outward**. Guide the two tabs at the bottom of the panel into the slots in the front sill. Keeping the tabs seated, rock the panel upright. Near the end the front of the deck rides up over the USB-end post and drops in behind it; this is tight on purpose. Press the top of the speaker wall back until its tooth snaps into the window at the top of the rear wall. Check for engagement by pulling the top of the panel gently forward.
3. Feed the speaker wires through the two rounded windows. A 4 mm screwdriver reaches the four terminal screws through holes **4, 5, 6 and 7** in the vent column nearest the speaker wall, counting from the port panel.

## Fit and release the clip lid

1. Put the two hooks toward the speaker windows. Raise the microSD end about 8 mm, position the lid roughly 1.6 mm toward the microSD end, then move it toward the speaker wall to engage both hooks.
2. Press the microSD end down firmly until its tooth snaps into the slot in the end wall. A gentle lift at each end checks that both hooks and the tooth seated.
3. To remove only the lid, disconnect power. Push a small flat screwdriver into the **slot at the microSD end**, under the tooth, and lever that end of the lid up. Slide the tilted lid about 1.6 mm toward the microSD end and lift it away. The port panel and speaker wires can stay in place.
4. To remove the carrier, take off the lid, unplug the port cables and free the speaker wires. The tooth is a lock, so the panel will not pull out on its own. Push the **top corner of the rear wall**, beside the speaker wall, back about 1.5 mm with a thumb, and tilt the top of the panel forward past it. Tilt the panel to about 45° before lifting its two bottom tabs free.

![Sections through the three catches: the carrier's tooth in the rear wall, the lid's tooth in the end wall, and one of the lid's hooks](images/snaps.png)

[Rear view with the carrier's window at the top corner of the rear wall](images/rear.png)

![Assembly showing the lid lifted and the carrier rotating on its two lower tabs](images/assembly-view.png)

## How it holds together

Every catch reaches about 1.4 mm past the edge it holds. None has a holding face that prints as a ledge over thin air, because a ledge like that sags and rounds off, and a small tooth then holds nothing. Each holding face is a 45° ramp, a bridge, or a face that prints as a wall. The teeth do not bend; a wall of the tub gives way, along its layers.

- **Carrier, top rear.** A 6 mm wide tooth on the back of the speaker wall reaches 1.5 mm into a 6.6 × 3 mm window near the free corner of the tall rear wall. The tooth is the top of the carrier’s print, so its square top face prints as a wall. The corner of the rear wall springs back 1.15 mm to let it in. This is a lock: it holds until that corner is pushed back.
- **Carrier, front.** The two tabs are plain blocks with no groove. Their slots have 0.18 mm clearance per side around the locating tab and 0.43 mm around the second tab to accommodate pitch variation, and they stop the bottom of the panel moving forwards.
- **Lid, speaker side.** Each 10 mm wide hook is a wedge that sits 1.4 mm under a 45° lintel in the speaker wall. A wedge lets go only if the lid slides back towards the microSD end, and two pegs under the lid stop that within 0.3 mm against the stiff corners of the tub.
- **Lid, microSD end.** A 16 mm wide tooth sits 1.4 mm under the strip above a 17 × 3.6 mm slot, on matching 45° ramps. The end wall bows out 1.5 mm to let it in. This is a detent: it holds against a knock or a lift by the lid, and a screwdriver in the slot brings it out. Printed 0.3 mm short, it still needs 0.9 mm of bow to come out.
- **Lid and carrier together.** A 45° lip under the lid’s front edge sits in a bevel along the top of the port panel, and a peg under the lid sits behind the microSD-end post. With the lid on, the top of the panel cannot move forwards and the carrier cannot rock out, whatever the rear tooth does.

The shapes follow the usual guidance for printed snap fits: keep the flexing member in the plane of its layers, avoid unsupported overhangs on the catch, and leave 0.2 to 0.3 mm of clearance. [Formlabs](https://formlabs.com/blog/designing-3d-printed-snap-fit-enclosures) · [Fictiv](https://www.fictiv.com/articles/how-to-design-snap-fit-components) · [Hackaday](https://hackaday.com/2022/11/11/oh-snap-3d-printing-snapping-parts-without-breakage)

The USB-end post is a squeeze fit. The sockets reach through the panel (the RCA barrels by 9 mm), so the carrier ends its swing by moving nearly straight back, and the front edge of the deck arrives level with its own underside. To pass the post it has to lift 2.15 mm, which the deck and the shell give as it goes in. A hidden 45° lead-in under the deck’s front edge rides it up over the post rather than butting into it. Once in, the deck sits behind the post, so the top of the carrier cannot come forward. The carrier prints on its port face, so the deck cannot reach forward of the panel. Behind the port face the tub rises to 0.2 mm under the deck, so no gap shows through, and the USB-end post is solid back to the board line, so nothing shows past the panel’s edge. Along the bottom, the front of the panel comes down to the sill, so no gap shows under the ports.

## Port fit and verification

The port face is **1.0 mm outside the Pi’s port-side PCB edge**, the plane the sockets seat against. The USB/Ethernet end wall is 88.4 mm from the microSD end of the Pi, with a flat outer face; the sockets sit just inside it. The rear rebates clear the connector housings while preserving the close-fitting outer face. The sill runs the full width between the two posts.

The openings come from an annotated photo of the assembled stack, the Pi mechanical drawing and the registered HiFiBerry STEP model. The Pi board length and 58 mm mounting pitch set the scale for the photo. The DC housing location is a photo-derived estimate, because the AAmp60 has no dimensioned mechanical drawing. The speaker terminal positions were corrected from a photo of the first print through its speaker windows: the two pairs sit about 2.5 mm closer together than first drawn. [Pi 4 Model B mechanical drawing](https://pip-assets.raspberrypi.com/categories/559-mechanical/documents/RP-001185-MD-1-Mechanical%20Drawing.pdf) · [HiFiBerry STEP reference](https://www.hifiberry.com/wp-content/uploads/2019/07/hifiberry-dac-plus-adc-1.2.step.zip)

| Connector | Opening |
| --- | --- |
| Pi USB-C | 10.5 × 4.8 mm rounded opening |
| Pi micro-HDMI pair | Two 8.4 × 4.7 mm openings, 13.5 mm apart |
| Pi analogue jack | 8.2 mm round opening |
| HiFiBerry 3.5 mm input | 10.2 × 7.3 mm rounded opening with room behind it for the housing |
| White and red RCA | Two 9.7 × 11.7 mm rounded slots, tall enough to clear the barrel tips as the carrier rocks in |
| AAmp60 DC jack | 11 × 12 mm opening, with room for a 14 mm plug body |
| Pi USB-A and Ethernet | Through the end wall, with chamfered tops to shorten the bridges |
| microSD | A 24 mm wide cutout open to the underside, so the card can be gripped from below. Remove it with the Pi shut down. |

`case.py` checks these on every run:

- Angled installation of the carrier past the tub, the three boards and the two RCA barrels.
- The carrier’s tooth catches, including when it is 0.3 mm short and 0.2 mm to one side, and the rear wall has to give between 1.0 and 1.8 mm for it.
- The fitted carrier cannot move towards the ports at either tab, and the panel’s wing laps the tub’s corner block.
- The deck lifts no more than 2.5 mm to pass the USB-end post, and once in, the post stops it coming forward.
- The lid’s tilt, slide and closing path past the tub, the carrier, and the DC, RCA and speaker cables.
- The end wall has to bow between 1.0 and 1.8 mm for the lid’s tooth, and at least 0.8 mm to let it out when the tooth is 0.3 mm short and the lid sits 0.2 mm away.
- The lid cannot slide back off its hooks, both hooks stay under their lintels when 0.3 mm short, the lid cannot move towards the ports, and the carrier cannot rock out under a fitted lid.
- Speaker-wire entry, 4 mm screwdriver access and room for the DC plug.

Not checked: the speaker terminal blocks, the USB and Ethernet sockets and the parts on the amplifier are not modelled. The carrier’s catch and the lid’s hooks sit above 51 mm, the height the case allows for the amplifier. The snap forces are not measured. A rough plate estimate puts the push that bows the end wall 1.4 mm at about 10 N, which would make the lid’s pull-off force 15 to 20 N; treat that as an order of magnitude. Snap feel, and retention with the amplifier warm, need a physical print. The first print was loose and rattled; this revision, with the panel’s wing, the straight posts and the plain tabs, has not been printed yet.

[STEP assembly](models/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.step) · [Editable build123d source](case.py)

Regenerate everything from the repository root with `make cad`. It runs `case.py` and its checks, redraws the pictures in `images/` with `tools/cad/render.py`, and rebuilds the print project with `tools/cad/plate.py`, which slices the plate and refuses to write a project that has warnings or needs supports. `uv run cad/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60/case.py` alone rewrites just the STLs and STEP. All of them are in `models/`.
