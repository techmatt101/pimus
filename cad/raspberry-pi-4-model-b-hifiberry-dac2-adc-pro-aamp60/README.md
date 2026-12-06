# Raspberry Pi 4 Model B + HiFiBerry DAC2 ADC Pro + HiFiBerry AAmp60

![Assembled case with rectangular panel, paired speaker windows and vented roof](assembled.png)

The base carries the walls, board mounts and two through-slots for the panel’s bottom tabs. The tab nearest the microSD end locates the panel, and shoulders carry it above both open slots. The slots flare on the inside for the installation angle. The wider rectangular panel fills the front opening. The frame returns to the panel face and the lower sill hides the tab pockets. The nominal perimeter clearance is about 0.22–0.34 mm. Matching grooves under the two long lid edges capture the port panel and the raised edge of the opposite wall. A 29 mm wide hook engages the lower lid at the speaker wall. A single latch snaps in at the microSD end, opposite USB and Ethernet. Both posts beside the speaker ledge follow the roof’s 5 mm corner radius. The lower top has 0.25 mm clearance at each post for sliding assembly. The assembled envelope is 93.2 × 65.6 × 57.6 mm before feet and connectors. Four M2.5 screws secure the Pi stack. The enclosure closes without screws.

The lid seam arches into the corner posts on all four sides. The rear and both ends meet the lid flush with a nominal 0.22 mm seam. The removable port panel sits inset.

## Print

Open [raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.3mf](raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.3mf) as a project in Bambu Studio or use the four oriented STLs. Print the [base](base.stl) upright, the [rectangular panel](port-panel.stl) outer face down, the [lower top](lower-top.stl) ledge down and the [upper top](upper-top.stl) roof down. The plate uses PETG for the flexible latch. The saved A1 profile uses a 0.4 mm nozzle, 0.20 mm layers, four Arachne wall loops, five top and bottom layers, and 0% sparse infill. The main walls are 1.68 mm, the tray floor and roof are 1.6 mm, and the lower ledge is 1.4 mm. The port panel is 1.6 mm with local connector rebates. The bevelled frame has a single wall with short stops at the two panel tabs. The mounting bosses and clips retain local reinforcement.

## Assemble

1. With cables disconnected and the side panel removed, lower the board stack into the base about 2 mm back from the USB and Ethernet end. Hold it just above the bosses, slide the sockets forward into their windows, then seat the Pi on the four bosses. Secure it from underneath with four low-head M2.5 × 10 mm screws into the threaded spacers. Keep the Pi-to-DAC spacers 12 mm long. If the existing spacers have integral pins, use female-threaded spacers and matching top hardware. Fit four adhesive feet at least 4 mm high.
2. **Install the panel with the Pi already mounted.** Face the flat side outward and lean the top edge about 45° toward you. Feed the two bottom tabs into their slots along the angle of the panel. With the tabs seated, swing the top edge inward over the sockets until upright. The elongated RCA openings clear the barrel tips during rotation.
3. Slide the lower top in horizontally **from the USB/Ethernet end toward the amp**. Its narrow side tongues enter the rails above the USB sockets. Push to the stops. Each rounded speaker opening exposes the wire entries of one two-pole terminal block.
4. Hold the microSD end of the upper lid about 18 mm above its seated position. Lower the speaker end first, with the lid edge about 0.65 mm past the speaker wall. Rock the microSD end down until it clicks, letting the lid move slightly toward the microSD end to engage the wide hook. The two grooves seat over the port panel and the opposite wall as the lid closes.
5. To open, disconnect power. Press the microSD-end latch inward and lift that edge. As the lid tilts, slide it slightly toward the speaker wall to free the hook, then lift it off. Slide the lower top out toward the USB end. To remove just the panel after lifting the upper top, tilt its top edge outward about 45° and lift the tabs out along that angle. The stack stays mounted.

[Angled panel installation](assembly-view.png) · [End latch preview](latch-release.png)

Upgrading from the previous PETG revision requires only the base and lower top. Reuse the upper lid and port panel. If upgrading from before the 0.64 mm speaker hook, use the matching upper lid as well.

## PETG fit and rattle

- The speaker hook has 0.64 mm of horizontal overlap and 0.40 mm of vertical clearance at its flat bearing face. The two lower-top rail tongues are 0.8 mm thick and start on the print bed, giving four full layers in the supplied profile. Their leading upper and outer edges have a 0.4 mm chamfer to guide them into the rails. The rest of each tongue has 0.22 mm clearance above it.
- For a quieter fit, cut four **6 × 2 × 2 mm** pieces of soft, closed-cell, adhesive-backed silicone sponge. With the upper lid upside down, stick one to each raised flat in the two long grooves, adhesive against PETG and the 6 mm dimension along the groove. They bear on the port panel and rear wall. The hard gap is 1.35 mm at all four seats, so a 2 mm pad compresses by up to 0.65 mm as the lid closes. The pads take up play and can be replaced. The hook and latch also lock with the pads omitted. If a firm pad prevents the latch from returning fully into the window, use softer or thinner sponge.
- Across the panel width, one bottom slot has 0.18 mm clearance per side and the other has 0.43 mm. The extra travel at the second tab accommodates variation in the printed tab spacing. For scale, a 30 °C temperature difference between panel and base would change their relative 32 mm tab pitch by about 0.08 mm using the published coefficient for Filkemp 834Q PETG. Your filament and case temperatures may differ. [834Q material data, p. 2](https://www.materialpro3d.sk/user/related_files/technicaldatasheet_petg.pdf#page=2)
- On the first print, check that the latch returns fully and both ends resist a gentle lift. Repeat after the amp has warmed through during normal use and again after cooling. This checks the actual print, pad stiffness and operating temperature together.

## Port panel

The panel uses the annotated photo of the assembled stack, the Pi mechanical drawing and the registered HiFiBerry STEP model. [Pi 4 Model B mechanical drawing](https://pip-assets.raspberrypi.com/categories/559-mechanical/documents/RP-001185-MD-1-Mechanical%20Drawing.pdf) · [HiFiBerry STEP reference](https://www.hifiberry.com/wp-content/uploads/2019/07/hifiberry-dac-plus-adc-1.2.step.zip) The Pi board length and 58 mm mounting pitch set the scale for the photo. The DC housing location is a photo-derived estimate because the AAmp60 has no dimensioned mechanical drawing in the supplied references.

| Marked connector | Cutout in the assembled case |
| --- | --- |
| Pi USB-C | 10.5 × 4.8 mm rounded opening |
| Pi micro-HDMI pair | Two 8.4 × 4.7 mm openings, 13.5 mm apart |
| Pi analogue jack | 8.2 mm round opening |
| HiFiBerry 3.5 mm input | 10.2 × 7.3 mm rounded opening with room behind it for the housing |
| White and red RCA | Two 9.7 × 11.7 mm rounded slots, centred 1 mm above the previous revision. The height clears the barrel tips as the panel swings in. |
| AAmp60 DC jack | 11 × 12 mm opening, moved up 1 mm with its lid relief for a 14 mm plug body. |
| Pi USB-A stack | Faces outward through the end wall beside the other USB-A stack and Ethernet jack |

The revised hole heights follow the requested offsets for the fitted hardware. The panel swing was checked with the RCA and DC connector models shifted by those offsets.

## End ports

The flat microSD end is 4.8 mm from the Pi edge. A 24 mm-wide cutout opens to the underside so you can grip the card from below. Remove the card with the Pi shut down.

The base closes the tops of both USB openings and the Ethernet opening. Chamfered corners shorten the printed bridges, and a 0.8 mm recess gives wide plug bodies room to seat. The two narrow dividers between the sockets extend 0.8 mm farther inward. Each is 1.68 mm deep at the plug face. The three windows and exterior plug seating plane keep their fitted positions.

## Speaker access and cooling

The speaker wall, both rounded ends and the screwdriver-hole column sit **3 mm farther from the USB and Ethernet ports**. Feed the wires through the two 12.1 × 8.6 mm rounded side windows. Reach the terminal screws through holes **5, 6, 8 and 9** in the column nearest the speaker wall, counting from the removable port panel. The roof grille uses 4.3 mm round holes. The wall and floor vents use 3.2 mm-wide slots with rounded ends.

## Verification

The saved four-part plate sliced in Bambu Studio with supports off, zero support and sparse-infill toolpaths and no plate warnings. The A1 estimate was **2 h 45 min and 46.32 g PETG**. Each STL is a single watertight solid. CAD checks covered port-panel insertion, the lower lid slide, the upper lid's hook entry and seating motion, and engagement at both ends. The speaker hook also caught with a simulated 0.20 mm shift toward USB. The revised CAD provides a straight path for a 4 mm screwdriver shaft to each screw at the requested 3 mm offset. Snap release force, actual cable and tool fit and temperature need a physical print.

[STEP assembly](raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60.step) · [Editable source](case.py)

Regenerate from the repository root with `uv run cad/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60/case.py`. Reload the STLs in the print project after changing geometry.
