# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0"]
# ///
"""USB XVF3800 tabletop case. All dimensions in mm, USB towards -Y, desk below Z=0.

The board datum is (150, -80, 0) in Seeed's with-XIAO STEP. The bottom-port
MEMS cans are offset from the holes. Use the hole axes, not the package centres.
See README.md for sources and the optional full STEP interference check.
"""
from functools import cache
from itertools import combinations
from math import hypot, pi, sqrt
from pathlib import Path
import sys

from build123d import (
    Align, Axis, Box, Color, Compound, Cylinder, Face, Plane, Polygon, Polyline, Pos, Rot, ThreePointArc,
    Wire, export_step, export_stl, extrude, fillet, import_step, revolve,
)

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "models"
WHITE, OAK, FROST = "#F3F1EA", "#BD8B59", "#B4C1C3"
PCB, THICK = 9.8, 1.2
PCB_TOP = PCB + THICK
SEAM = 13.6
MICS = [(-33.019, 32.981), (32.981, 33.019), (33.019, -32.981), (-32.981, -33.019)]
MOUNTS = [(-21.354, 24.5), (21.354, 24.5), (0, -34)]
CLIPS = (28, 115, 207, 325)
BORE = 52.7
# Socket axes in Seeed's STEP, measured from the PCB underside.
USB_Z, AUX_Z = PCB - 1.815, PCB - 2.585
USB_FACE, AUX_FACE = 52.975, 53.098
JACK = Rot(0, 0, 20) * Pos(-.011, 0, 0)
CENTRED = (Align.CENTER, Align.CENTER, Align.MIN)
LAND = PCB_TOP + .8                 # one 1 mm silicone washer, compressed
DECK = LAND + 2.4                  # inlet length from seal to room
TOP = DECK + 2.4                   # height of the curved band above the shoulder
LENS = 1.6                         # thickness over the LEDs
NECK = 43.75                       # diffuser radius at the shoulder
OPENING = NECK + .10               # radial slip fit
PORT = 1.5                         # bore radius
SEAT = 2.65                        # radius of locating recess for a 5 mm washer
CATCH = BORE + .25


# Seeed STEP 311020023 switches, in board coordinates with USB at -Y.
# Work in a local frame with +X pointing outwards, then rotate mute to -X.
SWITCH_Z = 7.965
GAP, TRAVEL = .20, .50
WALL = 52.65
LIGHT = Pos(0, -16.2)
GUIDE_RADIUS = .95
LID_SKIN = .60                     # three 0.20 mm layers over the drill guide
TIPS = {"mute": 50.23, "reset": 51.58}


def disc(radius, low, high):
    return Pos(0, 0, low) * Cylinder(radius, high - low, align=CENTRED)


def block(x, y, w, d, low, high):
    return Pos(x, y, low) * Box(w, d, high - low, align=CENTRED)


def turned(*rz):
    return revolve(Plane.XZ * Polygon(*rz, align=None), axis=Axis.Z)


def radial(degrees):
    return Rot(0, 0, degrees)


def usb_profile(width, height, radius, start, end):
    blank = block(0, -(start + end) / 2, width, end - start, USB_Z - height / 2, USB_Z + height / 2)
    return fillet(blank.edges().filter_by(Axis.Y), radius)


def aux_profile(radius, start, end):
    return JACK * Pos(0, 0, AUX_Z) * Rot(90, 0, 0) * disc(radius, start, end)


def socket_path(transform, width, reach, low):
    # The plugs enter horizontally, but the sockets have to drop vertically
    # behind the bridges when the populated board is installed.
    return transform * block(0, -(48 + reach) / 2, width, reach - 48, low, TOP)


def orient(name):
    return radial(180 if name == "mute" else 0)


def across(radius, start, end):
    return Pos(0, 0, SWITCH_Z) * Rot(0, 90, 0) * disc(radius, start, end)


def pad(width, height, radius, start, end):
    blank = block((start + end) / 2, 0, end - start, width, 8 - height / 2, 8 + height / 2)
    return fillet(blank.edges().filter_by(Axis.X), radius)


@cache
def base():
    # A 45 degree underside and an internal detent with a printable upper ramp.
    tub = turned((0, 0), (51.5, 0), (54.4, 2.9), (54.8, 3.5), (55, 4.2),
                 (55, SEAM - .25), (54.75, SEAM), (BORE, SEAM),
                 (BORE, 8.35), (53.35, 7.7), (53.35, 6.5), (BORE, 5.85),
                 (BORE, 2.4), (0, 2.4))
    # Step the wall in below the PCB. The pocket stops behind the mating
    # face so it hides the interior without bottoming out the plug.
    for frame, width in ((radial(0), 16), (JACK, 12)):
        tub += (frame * block(0, -52.25, width, 3, 2.3, PCB - .45)) & disc(53.75, 2, PCB)
    tub -= usb_profile(13.8, 7.8, 1.55, USB_FACE - .55, 58)
    tub -= aux_profile(5, AUX_FACE - .55, 58)
    # Shallow rebates hide under the shoulder. Leave the outside wall
    # closed above each plug and keep clear of the socket's front edge.
    tub -= socket_path(radial(0), 9.9, USB_FACE + .45, USB_Z - 2)
    tub -= socket_path(JACK, 6.6, AUX_FACE + .45, AUX_Z - 3.15)
    # The key on the shoulder goes here. The round detent alone cannot register the mics.
    tub -= block(0, 52.7, 6.4, 2.2, 10, TOP)
    for angle in (45, 135, 225, 315):
        tub -= radial(angle) * Pos(40, 0) * disc(4.2, -1, .8)
    for x, y in MOUNTS:
        stud = turned((0, 2), (3.4, 2), (2.45, 3.4), (2.45, PCB),
                      (.9, PCB), (.9, PCB_TOP + 1.6), (.65, PCB_TOP + 1.85), (0, PCB_TOP + 1.85))
        tub += Pos(x, y) * stud
    # Flat bearing surfaces at both button windows.
    bearing = disc(54.5, 4.2, SEAM) & block(55, 0, 2 * (55 - WALL), 20, 4.2, SEAM)
    for name in TIPS:
        side = orient(name)
        tub += side * bearing
        tub -= side * block(51, 0, 2 * (WALL - 51), 20, 4.2, SEAM + 1)
        opening = pad(14.5, 7.5, 1.55, 52, 57) if name == "mute" else across(2.75, 52, 57)
        tub -= side * opening
    # Keep the round reset cap from turning its ears past the travel
    # stops. Each direction of rotation takes one ear down onto a sill.
    for sign in (-1, 1):
        tub += block(52, sign * 6, 2, 2, 2, 5.9)
    return tub


def icon():
    # A capsule, cradle and stem in the YZ plane, clipped to the curved face.
    capsule = Pos(0, 0, .5) * pad(1.5, 2.9, .72, 54, 56)
    u = across(1.95, 54, 56) - across(1.38, 53, 57)
    u = u & block(55, 0, 3, 5, 5.8, SWITCH_Z)
    for side in (-1, 1):
        u += block(55, side * 1.665, 2, .57, SWITCH_Z - .1, 8.6)
    u += block(55, 0, 2, .6, 5.5, 6.3)
    u += block(55, 0, 2, 2, 5.3, 5.8)
    return (u + capsule) & disc(55.3, 4, 12)


@cache
def button(name):
    tip = TIPS[name] + GAP
    if name == "mute":
        # Both ears stand on the bed. The ramp supports the longer plunger.
        face = pad(14, 7, 1.3, 51.55, 56) & disc(55, 4, 12)
        ears = block((51.55 + WALL) / 2, 0, WALL - 51.55, 18, 4.5, 11.5)
        nose = extrude(Plane.XZ * Polygon((51.8, 5.6), (tip, 7.0),
                       (tip, 8.95), (51.8, 8.95), align=None), amount=1.65, both=True)
        cap = face + ears + nose + icon()
    else:
        # Flat back on the bed. The shallow round face ends 0.8 mm inside the wall.
        ears = block((tip + WALL) / 2, 0, WALL - tip, 14, 6.15, 9.75)
        cap = ears + across(2.5, tip, 54.2)
    return orient(name) * cap


def stops(name):
    # The lid drops these two fingers behind the ears after the PCB is
    # seated. Removing the lid lets the buttons come out towards the centre.
    mute = name == "mute"
    limit = (51.55 if mute else TIPS[name] + GAP) - TRAVEL
    y, width = (8.3, 2) if mute else (6.1, 1.8)
    return [orient(name) * block(limit - .48, sign * y, .96, width, 5.7 if mute else 6.1, 13.8)
            for sign in (-1, 1)]


@cache
def indicator():
    # The small end prints against the bed. Three crush ribs hold the barrel
    # in the underside counterbore. The taper seats the tip flush.
    lens = turned((0, TOP), (.8, TOP), (.8, 15.8), (1.65, 14.95),
                  (1.65, 12.65), (0, 12.65))
    for angle in (0, 120, 240):
        lens += radial(angle) * Pos(1.52, 0) * disc(.26, 12.65, 14.65)
    return LIGHT * lens


@cache
def centre():
    # The rim tucks under the inner lens bevel.
    cap = turned((0, TOP), (37.8, TOP), (37.8, TOP - LENS + .95),
                 (38.75, TOP - LENS), (38.75, TOP - 2.4), (37, TOP - 2.4),
                 (37, 12.3), (35.9, 12.3), (35.9, TOP - 2.4), (0, TOP - 2.4))
    for x, y in MOUNTS:
        cap += Pos(x, y) * disc(2.7, LAND - .2, TOP - 1)
        cap -= Pos(x, y) * disc(1.2, PCB_TOP, PCB_TOP + 2.4)
    cap += LIGHT * disc(2.7, 12.6, TOP - 1)
    # Keep the tapered seat for the optional light pipe blind on the outside.
    roof = TOP - LID_SKIN
    cap -= LIGHT * turned((0, 12), (1.75, 12), (1.75, 14.85),
                          (GUIDE_RADIUS, 15.65), (GUIDE_RADIUS, roof), (0, roof))
    return cap


@cache
def diffuser():
    # Revolve a true circular arc from the 4 mm flat face to the vertical
    # tangent at the retaining foot. The first layer sits flat on the bed.
    outer, top_edge, neck = NECK, 42, 13.3
    width, drop = outer - top_edge, TOP - neck
    radius = (width**2 + drop**2) / (2 * width)
    mid = outer - radius + sqrt(radius**2 - (drop / 2)**2)
    curve = ThreePointArc((top_edge, TOP), (mid, neck + drop / 2), (outer, neck))
    walls = Polyline((outer, neck), (44.55, 12.5), (44.55, 11.65),
                     (42.15, 11.65), (42.15, 14), (41.15, TOP - LENS),
                     (38.85, TOP - LENS), (38, TOP - LENS + .85),
                     (38, TOP), (top_edge, TOP))
    profile = Face(Wire([*curve.edges(), *walls.edges()]))
    ring = revolve(Plane.XZ * profile, axis=Axis.Z)
    # Leave four gaps in the foot for the microphone washer seats.
    foot = disc(46, PCB_TOP, DECK) - disc(NECK, PCB, TOP)
    for angle in (45, 135, 225, 315):
        ring -= foot & (radial(angle) * block(44, 0, 6, 12, PCB_TOP, DECK))
    return ring


@cache
def clip():
    # Thicken the flexible stem inwards to preserve tooth travel and engagement.
    inside = 52.45 - 1.20
    leaf = turned((inside, 6.55), (52.15, 6.55), (CATCH, 7.35),
                  (CATCH, 8.05), (52.45, 8.55), (52.45, 13.8), (inside, 13.8))
    return leaf & block(52, 0, 5, 7, 5, 14)


@cache
def shoulder():
    # Flat top on the bed, with a thin outer lip sitting on the seam.
    ring = turned((OPENING, DECK), (54.4, DECK), (55, SEAM),
                  (52.4, SEAM), (52.4, 13.2), (50.3, 13.2),
                  (49.6, 12.5), (44.60, 12.5), (OPENING, 13.25))
    # Two stops share one 12 mm flange gap, with 0.30 mm at either end.
    # The short bevel guides the diffuser into place beside the washer.
    for sign in (-1, 1):
        profile = Plane.YZ * Polygon((sign * 4.1, 11.7), (sign * 5.4, 11.7),
                                     (sign * 5.7, 12), (sign * 5.7, 13.5),
                                     (sign * 4.1, 13.5), align=None)
        ring += radial(45) * Pos(44.6, 0) * extrude(profile, amount=1.3, both=True)
    # Locating key opposite USB and four detachable catches.
    ring += block(0, 52.2, 6, 2.6, 10.4, 13.9)
    for angle in CLIPS:
        ring += radial(angle) * clip()
    for x, y in MICS:
        here = Pos(x, y)
        ring += here * disc(3.25, LAND - .4, 13.5)
        ring -= here * disc(SEAT, PCB_TOP, LAND)
        ring -= here * disc(PORT, PCB_TOP, DECK + 1)
    for name in TIPS:
        for finger in stops(name):
            ring += finger
    # Trim the inboard edges of the washer retainers clear of the diffuser.
    ring -= disc(OPENING, PCB_TOP, TOP)
    return ring


def washer():
    return disc(2.5, PCB_TOP, LAND) - disc(1.5, PCB, DECK)


def parts():
    return dict(base=base(), centre=centre(), diffuser=diffuser(), shoulder=shoulder(),
                mute=button("mute"), reset=button("reset"), indicator=indicator())


def board_parts():
    pcb = disc(50, PCB, PCB_TOP)
    for x, y in MOUNTS:
        pcb -= Pos(x, y) * disc(1.1, PCB - 1, PCB_TOP + 1)
    for x, y in MICS:
        pcb -= Pos(x, y) * disc(.5, PCB - 1, PCB_TOP + 1)
    yield pcb, "#24483F"
    for angle in range(15, 360, 30):
        yield radial(angle) * block(40, 0, 2.1, 2.1, PCB_TOP, PCB_TOP + .85), "#FFF2BF"
    yield usb_profile(8.94, 3.16, 1.28, 45.2, USB_FACE), "#939A9F"
    yield JACK * block(0, -44.5, 6, 13, PCB - 5.4, PCB), "#262727"
    yield aux_profile(2.73, 51, AUX_FACE), "#262727"
    yield block(0, -16.2, 1.6, .8, PCB_TOP, PCB_TOP + 1.1), "#E56143"


def clearance(description, a, b):
    if not a.bounding_box().intersects(b.bounding_box()):
        return
    common = a & b
    if common and common.volume > 1e-5:
        raise ValueError(f"{description}: {common.volume:.4f} mm³ overlap")


def check_step(path, parts):
    board = import_step(path)
    components = [p for p in board.children if not p.label.startswith("SEEED_STUDIO_XIAO")]
    if len(components) != len(board.children) - 1 or len(components) < 12:
        raise ValueError("Expected Seeed's with-XIAO STEP assembly")
    for component in components:
        obj = Pos(-150, 80, PCB) * component
        for name, piece in parts.items():
            clearance(f"{name} vs {component.label}", piece, obj)
    print(f"Checked {len(components)} components of Seeed's STEP without XIAO")


def check_buttons():
    for name, tip in TIPS.items():
        side = orient(name)
        # The housing is fixed. Only the 2.9 × 1.4 mm switch tip retracts.
        body = side * block(tip - 2.35, 0, 2.7, 7.8, 6.115, 10.465)
        direction = 1 if name == "mute" else -1

        def moved(travel):
            return Pos(direction * travel, 0, 0) * button(name)

        for travel in (0, GAP, TRAVEL):
            reach = tip - max(0, travel - GAP)
            actuator = side * block((reach + tip - 1) / 2, 0, reach - tip + 1,
                                    2.9, SWITCH_Z - .7, SWITCH_Z + .7)
            cap = moved(travel)
            for fixed in (base(), shoulder(), body, actuator):
                clearance(f"{name} at {travel} mm", cap, fixed)
            if abs(cap.distance_to(actuator) - max(0, GAP - travel)) > .001:
                raise ValueError(f"{name} plunger misses the switch")
        # The window traps the ears outwards. Both lid fingers should carry
        # an inward press before the switch body takes the load.
        for stop, travel in [(base(), -.1), *((f, TRAVEL + .1) for f in stops(name))]:
            contact = stop & moved(travel)
            if not contact or contact.volume < .1:
                raise ValueError(f"{name} lacks a travel stop")
        if name == "reset":
            for angle in (-6, 6):
                twist = Pos(0, 0, SWITCH_Z) * Rot(angle, 0, 0) * Pos(0, 0, -SWITCH_Z)
                if not (base() & (twist * button(name))):
                    raise ValueError("Reset ears can rotate off the stops")
        print(f"{name}: {GAP} mm free, {TRAVEL-GAP:.2f} mm nominal switch stroke")


def check_ports(pieces):
    # Sweep a square-cornered USB-IF overmould, a slightly wider rounded
    # plug and a straight 9 mm AUX barrel from outside to the mating faces.
    aux = aux_profile(4.5, AUX_FACE, 80)
    usb = block(0, -(USB_FACE + 15), 12.35, 30, USB_Z - 3.25, USB_Z + 3.25)
    rounded = usb_profile(13, 7, 1.5, USB_FACE, 80)
    for label, plug in (("USB-C", usb), ("rounded USB-C", rounded), ("AUX", aux)):
        for name, piece in pieces.items():
            clearance(f"{label} insertion vs {name}", piece, plug)
        if label != "AUX":
            clearance(f"{label} vs AUX", plug, aux)
        gap = base().distance_to(plug)
        if gap < .3:
            raise ValueError(f"{label} plug only clears by {gap:.2f} mm")
        print(f"{label} minimum plug clearance {gap:.2f} mm")
    clearance("USB-C drop-in", base(), socket_path(radial(0), 9.54, USB_FACE + .3, USB_Z - 1.88))
    clearance("AUX drop-in", base(), socket_path(JACK, 6.5, AUX_FACE + .3, AUX_Z - 3))


def check(pieces):
    for name, piece in pieces.items():
        if not piece.is_valid or len(piece.solids()) != 1:
            raise ValueError(f"Invalid or disconnected part: {name}")
    for (name, a), (other, b) in combinations(pieces.items(), 2):
        if (name, other) == ("centre", "indicator"):
            # The optional pipe only fits after drilling from the underside.
            drilled = a - LIGHT * disc(GUIDE_RADIUS, 12, TOP + 1)
            if abs(a.volume - drilled.volume - pi * GUIDE_RADIUS**2 * LID_SKIN) > 1e-5:
                raise ValueError("Check the skin above the indicator guide")
            # Only the three 0.03 mm radial ribs should interfere after drilling.
            common = drilled & b
            if not common or len(common.solids()) != 3 or common.volume > .06:
                raise ValueError("Check indicator press fit")
            continue
        clearance(f"{name} vs {other}", a, b)
    hardware = [part for part, _ in board_parts()]  # check the switches separately
    hardware.append(block(-43.4, -14.6, 8.2, 9.1, PCB - 6.75, PCB))
    check_ports(pieces)
    for name, piece in pieces.items():
        for i, obj in enumerate(hardware):
            clearance(f"{name} vs hardware {i}", piece, obj)
    for x, y in MICS:
        here = Pos(x, y)
        gasket = here * washer()
        for name, piece in pieces.items():
            clearance(f"{name} vs microphone seal", piece, gasket)
            clearance(f"{name} vs sound path", piece, here * disc(PORT - .01, PCB_TOP, TOP + 1))
        # A washer moved up into the land should contact its whole annulus.
        overlap = (Pos(0, 0, .1) * gasket) & shoulder()
        if not overlap or overlap.volume < .999 * gasket.volume * .1 / (LAND - PCB_TOP):
            raise ValueError("Incomplete gasket seat")
    check_buttons()
    stack = [centre(), diffuser(), shoulder(), base()]
    for lower, upper in zip(stack, stack[1:]):
        contact = (Pos(0, 0, .5) * lower) & upper
        if not contact or contact.volume < .1:
            raise ValueError("Lid retention failed")
    # Check the swept volumes below the centre bevel and above the foot.
    clearance("Diffuser must pass over centre", diffuser(),
                 disc(38.84, PCB_TOP, TOP - LENS))
    clearance("Shoulder must pass over diffuser", shoulder(), disc(NECK + .10, PCB_TOP, TOP))
    for direction in (-1, 1):
        clearance("Diffuser alignment", shoulder(), radial(direction * .25) * diffuser())
        stop = shoulder() & (radial(direction * .6) * diffuser())
        if not stop or stop.volume < .01:
            raise ValueError("Diffuser can rotate past its stops")
    for angle in CLIPS:
        bent = radial(angle) * Pos(BORE - CATCH, 0, 0) * clip()
        for obj in hardware:
            clearance(f"Deflected latch at {angle} degrees", bent, obj)
    print(f"Four {2*PORT:g} mm bores, {DECK-LAND:.1f} mm long, {LAND-PCB_TOP:.1f} mm seal gap, "
          f"{TOP-LENS-PCB_TOP-.85:.2f} mm LED gap")


def pictures():
    lid = [(centre(), WHITE), (diffuser(), FROST), (shoulder(), WHITE)]
    pcb = list(board_parts())
    # Recessed dark faces make the two sockets readable in the rear view.
    pcb += [(usb_profile(8.1, 2.5, 1.2, USB_FACE, USB_FACE + .02), "#131517"),
            (aux_profile(1.8, AUX_FACE, AUX_FACE + .02), "#131517")]
    for x in (-48.4, 49.7):
        pcb.append((block(x, 0, 3.8, 7.8, PCB - 3.7, PCB), "#353535"))
    controls = [(button("mute"), WHITE), (button("reset"), OAK)]
    bottom = [(base(), OAK), *controls, *pcb]
    seals = [(Pos(x, y) * washer(), "#4A555C") for x, y in MICS]
    apart = [(base(), OAK),
             (Pos(-15, 0, 0) * button("mute"), WHITE), (Pos(15, 0, 0) * button("reset"), OAK),
             *((Pos(0, 0, 18) * p, c) for p, c in pcb),
             *((Pos(0, 0, z) * p, c) for z, (p, c) in zip((38, 65, 108), lid)),
             *((Pos(0, 0, 91) * p, c) for p, c in seals)]

    # Cut through a diagonal inlet. Show the underside mic schematically.
    cut = [(radial(45) * p, c) for p, c in bottom + lid + seals]
    r = hypot(*MICS[1])
    package = block(0, r, 2.6, 3.5, PCB - 1.4, PCB)
    package -= Pos(0, r) * disc(.3, PCB - .5, PCB_TOP)
    cut.append((package, "#8C9799"))
    panel = dict(parts=cut, plane=Plane.YZ, xlim=(32, 57), ylim=(2, 27),
                 title="Section through a microphone and an LED", notes=[
                     ("Diffuser", (40, TOP - .8), (38, 24)),
                     ("Short inlet", (r, 13.2), (51, 24)),
                     ("LED", (40, 11.45), (37, 6)),
                     ("Microphone", (r, 8.65), (44, 4)),
                     ("Seal", (r + 2, 11.4), (50, 6)),
                 ])
    return {"views": [
        dict(name="assembly-view.png", parts=apart, eye=(-90, 320, 200), focal=(0, 0, 58),
             size=(1000, 1280), zoom=1.14, paper=(.83, .84, .83)),
        dict(name="rear.png", parts=bottom + lid + seals, eye=(53, -300, 42), focal=(0, 0, 10),
             size=(1250, 560), zoom=2.48, paper=(.83, .84, .83)),
    ], "sections": [dict(name="section.png", panels=[panel])]}


def main():
    pieces = parts()
    check(pieces)
    if len(sys.argv) > 1:
        seals = {f"seal {i}": Pos(x, y) * washer() for i, (x, y) in enumerate(MICS)}
        # At full travel only the moving tip can enter the cap. Subtract
        # its swept zone so the fixed STEP geometry is still checked.
        pressed = {}
        for name, tip in TIPS.items():
            delta = TRAVEL if name == "mute" else -TRAVEL
            sweep = orient(name) * block(tip, 0, 1, 3, SWITCH_Z - .75, SWITCH_Z + .75)
            pressed[name + " pressed"] = (Pos(delta, 0, 0) * button(name)) - sweep
        check_step(sys.argv[1], {**pieces, **seals, **pressed})
    OUT.mkdir(exist_ok=True)
    for name, piece in pieces.items():
        piece.label = name
        piece.color = Color({"base": OAK, "reset": OAK, "diffuser": FROST, "indicator": FROST}.get(name, WHITE))
        height = DECK if name == "shoulder" else TOP
        if name == "base":
            printable = piece
        elif name == "mute":
            printable = Pos(53, 0, -4.5) * piece
        elif name == "reset":
            printable = Rot(0, -90, 0) * Pos(-TIPS[name] - GAP, 0, -SWITCH_Z) * piece
        else:
            printable = Pos(0, 0, height) * Rot(180, 0, 0) * piece
        if abs(printable.bounding_box().min.Z) > 1e-5:
            raise ValueError(f"{name} is not on the bed")
        if not export_stl(printable, OUT / f"{name}.stl", tolerance=.01, angular_tolerance=.08):
            raise ValueError(name)
    assembled = [piece for name, piece in pieces.items() if name != "indicator"]
    if not export_step(Compound(children=assembled), OUT / f"{ROOT.name}.step"):
        raise ValueError("STEP export failed")


if __name__ == "__main__":
    main()
