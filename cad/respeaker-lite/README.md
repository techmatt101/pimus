# ReSpeaker Lite desk stand

![The stand: a slim black slab with a white dotted face, leaning back in a low black plinth](images/assembled.png)

The stand is a slim slab, 114 × 40 × 14.5 mm, that leans back 20° in a low plinth. The board sits in the middle of the slab, so the two microphones and the light are centred on the face. It comes in three parts:

- The **face** is white and carries the board.
- The **back** is black. A thin rim, 1.6 mm, frames the face, and it rolls over in one curve from the face's edge to the slab's sides.
- The **plinth** is black, 91 × 30 × 9 mm. The slab stands in a slot across it. The lip in front of the slot rises only to the black rim under the face, so the plinth runs on into the rim and none of the white face is hidden.

The plinth is narrower than the slab, so the slab seems to float over its ends.

Every outline is curvature-continuous (G2), not circular: the corners of the slab and its face seen from the front, the plinth's corners seen from above, the slab's rolled front edge and the plinth's rolled top edge. Each is a quintic Bezier that eases out of the straight side from zero curvature, so no edge has a visible point where a radius begins. The only exceptions are the edges that lie on the print bed, which are 45° chamfers because a rounded edge there sags. There are no screws you can see.

![The stand from straight in front](images/front.png)

## The face

The face is a halftone in dots: 567 dots on a 2.63 mm hexagonal grid over its whole surface. Along one line they swell from 1.0 mm to 1.95 mm. That line is flat in from each end and makes two cycles of a sound wave between the microphones. The grid is spaced so that each microphone sits under a dot. The seven dots over each microphone go through, at 1.45 mm. They open into a small chamber, sealed by a ring that stands on the board round the microphone. The wave's own dots, the 88 that are 1.45 mm or bigger, go through as well, so the wave shows dark against the white. The few nearest each ring stay blind, so that no hole breaks into a chamber's seal. The other dots are 0.6 mm deep.

The board's buttons and lights are enclosed. The buttons sit in shallow pockets behind the face, which nothing reaches. The mute light only comes on from the board's own mute button, and the USB firmware leaves the WS2812 dark (see [docs/respeaker-lite.md](../../docs/respeaker-lite.md)). Neither shows through, so the face has nothing on it but the pattern.

## Print

Open the [Bambu Studio project](models/respeaker-lite.3mf). It has three parts:

- The [face](models/face.stl), printed front down.
- The [back](models/back.stl), printed on its back.
- The [plinth](models/plinth.stl), printed standing up.

The saved settings are for **Bambu PLA Matte** on an A1: a 0.4 mm nozzle, 0.20 mm layers, four wall loops, 15% gyroid infill and supports off. The plate sliced in **1 h 37 min and 41.0 g**, with no warnings and no support toolpaths. Print the face in **white** and the back and plinth in **black**, either as separate runs or with each part assigned its own filament on an AMS.

The face's front is its bed side, so it takes on the plate's finish. A smooth plate gives the matte PLA an even satin face; a textured plate grains it. Before printing, check the first layer in the slicer's preview: the smallest dots are 1.0 mm, and every dot should show as a hole. An earlier print at 0.85 mm lost the small blind dots on the first layer, while the bigger wave holes came out. If a profile change closes them up, raise `DOT_SMALL` in `case.py`; above about 1.2 mm, widen `PITCH` with it so the plastic between the biggest dots stays over 0.6 mm.

No part needs supports. Every overhang in the three prints is 45° or less, from the bed or from a layer below:
- The tongue and tooth on the face.
- The lip, the window and the stop ribs in the back.
- The slot in the plinth, which leans at 20°, and the two ribs across its floor.
- The grooves in the back's bottom, whose ends slope at 45°.

## Assemble

You need the UGREEN right-angle USB-A to USB-C cable, or any right-angle cable whose head fits (see below). There are no screws.

1. Lay the face on its front. Put the ReSpeaker Lite on the two standoffs, microphones towards the face, so that the pin on each goes up through one of its two mounting holes. The holes are not symmetrical, so it fits only one way round, with the USB-C socket at the end that has room beside it.
2. Find the cable's opening: a low window, 19.8 × 7.2 mm, in the back's back wall at one end. Pass the USB-C plug in through it from outside, lying flat: the head goes first with the cable trailing behind it, and the metal plug points along the window, towards the middle of the slab. Carry on through the back and out of its open front.
3. Plug the cable in so that its head lies flat beside the end of the board, and the cable leaves the head **downwards**, towards the bottom edge of the face. A USB-C plug goes in either way up, so turn it over if the cable points up. Bend the cable back, away from the face, just below the head, and draw the slack back out through the opening.
4. Tilt the face's bottom edge out and hook its top edge in under the lip along the inside of the back's top. Swing the bottom shut until the tooth clicks into the window in the bottom wall.
5. Stand the slab in the plinth's slot, face forwards. The cable hangs off behind, past the end of the plinth.

To open the slab, lift it out of the plinth. Push the tooth forwards through the window in the slab's bottom, using a small screwdriver. The strip of wall in front of the window bows out, the face's bottom swings out, and the face unhooks at the top.

![The slab lifted from the plinth, and the face drawn out of the back with the board, the plug and the cable behind it](images/assembly-view.png)

![Sections: the tongue and the click at the centre, a microphone chamber on the right, and the plug and the cable on the left](images/sections.png)

[Rear view, with the cable leaving past the end of the plinth](images/rear.png)

## How it holds together

At the top, a tongue runs along the face's top edge and sits under a lip in the back's top wall. Both are 45° and overlap 0.8 mm, so the top of the face cannot come forwards. The face swings shut about that edge.

At the bottom, a ridge under the board carries a rigid tooth. The tooth is 50 mm wide, reaches 1.4 mm, and drops into a window through the back's bottom wall. Both of its faces are 45° ramps, and so is the edge of the window it holds against, so it is a detent.

The spring is the strip of bottom wall in front of the window. It is 54 mm long and bows out along its length to let the tooth by. This follows the office amp case's rules:
- The teeth are rigid, and a long piece of the shell is the spring.
- The strip bends along its print layers, never across them.
- No holding face is a ledge.

Two ribs inside the bottom wall, one on each side of the window, are what the face shuts against.

The plinth then makes it permanent. Standing in the slot, the strip rests on the plinth's floor and cannot bow, so the face cannot come out until the slab is lifted out.

Two ribs across the plinth's slot, 33 mm either side of the middle, drop into grooves in the slab's bottom, so the slab cannot slide along the slot or twist in it. They are outside the strip, which has to rest on the floor.

The board needs no screws. A pin on each standoff goes through one of its holes and locates it, and closing the face holds it there.

The plinth holds the slab by its weight alone. Its centre of mass is 16 mm behind the front of the 29.5 mm plinth, so the stand does not tip back when the cable pulls on it.

## The cable

The head of a right-angle plug has no published size, so the case leaves room for an allowance and not for a measurement. The allowance:
- A head **12.5 mm** out from the socket and **6.4 mm** thick.
- The head reaches 5.8 mm above the plug's axis and 17.5 mm below it, with 2 mm rounded corners.
- Then 2 mm of straight cable and a bend of 6 mm radius, which brings a 4.5 mm cable round to leave through the back.

The cable leaves by an opening in the back wall, sized so that the head and its metal plug pass through it lying flat, with 0.4 mm to spare. Its sill is as high as the stop ribs inside, so the plug runs straight through the slab and out of the front. It sits low, mostly behind the plinth.

All of that is within the board's height. Measure your cable's head before printing, and change `HEAD_DEPTH`, `HEAD_THICKNESS`, `HEAD_BELOW` and `BEND` in `case.py` if it differs. The checks then say whether it still fits.

## The board

The board's outline, its rounded corners and its two M2 holes come from Seeed's [ReSpeaker Lite v1.1 STEP model](https://files.seeedstudio.com/wiki/respeakerv3/ReSpeakerLitev1.1.step). So do the positions and heights of its microphones, buttons, LEDs, USB-C socket, 3.5 mm jack, speaker connector and chips. `case.py` keeps that model's coordinates, so each part can be checked against it. Seeed's FAQ says to check the revision printed on your board, because the model is for v1.1.

The plug's head needs room beside one end of the board. The other end is given the same room, so that the board, and with it the microphones and the light, sits in the middle of the slab.

There is no room for a XIAO ESP32-S3. The USB firmware does not use one. The jack and the speaker connector are enclosed, since the Pi plays through the amp and never through the array.

## What `case.py` checks

- **Parts.** All three are single valid solids.
- **Clearance.** The board, the plug head and the cable clear the face and the back when shut. The slab and the cable clear the plinth. With the face off, the plug passes in through the cable's opening, lying flat, and on out of the front without touching the back.
- **Assembly.** The face swings in about its tongue from 12° open without touching the back, and so do the board and the plug. The one exception is the tooth passing the strip, which has to bow between 1.1 and 1.7 mm. It bows 1.40.
- **Holding.** Shut, the face cannot pull out 0.6 mm, push in 0.3 mm, slide 0.35 mm up or down, or move 0.4 mm sideways without hitting the back. In the plinth, the strip cannot bow, and the slab cannot slide 0.3 mm along the slot.
- **The dots.**
  - Every dot over a microphone goes through, seven over each.
  - The wave's holes keep 0.3 mm clear of each microphone's ring and 0.4 mm clear of the standoffs.
  - No dot breaks into a button pocket.
- **Walls and floor.** The rims round the top corners stay 1.6 mm thick. The plinth's floor under the slot is at least 1.8 mm.
- **Balance.** The stand's centre of mass is at least 8 mm inside the plinth, front and back.

Not checked:
- The click's force and feel.
- How the dots and the chamber colour the microphones' response.
- Whether the smallest dots survive your first layer.
- Whether your cable's head matches the allowance.

They need a print. An earlier revision has been printed; this one has not.

[STEP assembly](models/respeaker-lite.step) · [Editable build123d source](case.py)

Regenerate everything from the repository root with `make cad CASE=cad/respeaker-lite`. `uv run cad/respeaker-lite/case.py` alone rewrites just the STLs and the STEP.
