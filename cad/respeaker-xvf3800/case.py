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
from math import hypot
from pathlib import Path
import sys

from build123d import (
    Align, Box, Color, Compound, Cylinder, Plane, Polygon, Pos, Rot,
    export_step, export_stl, import_step, revolve, Axis,
)

OUT = Path(__file__).resolve().parent / "models"
WHITE, OAK, FROST = "#F3F1EA", "#BD8B59", "#B4C1C3"
PCB, THICK = 9.8, 1.2
BOARD_TOP = PCB + THICK
TOP, SEAM = 19.6, 13.6
LENS = 1.6
SEAL = 0.8  # compressed height of 1 mm foam
LAND = BOARD_TOP + SEAL
MICS = [(-33.019, 32.981), (32.981, 33.019), (33.019, -32.981), (-32.981, -33.019)]
MOUNTS = [(-21.354, 24.5), (21.354, 24.5), (0, -34)]
CLIPS = (28, 115, 207, 325)
BORE, STEM, TOOTH = 52.7, 52.45, 53.05
JACK = Rot(0, 0, 20)
CENTRED = (Align.CENTER, Align.CENTER, Align.MIN)


def disc(radius, low, high):
    return Pos(0, 0, low) * Cylinder(radius, high - low, align=CENTRED)


def block(x, y, w, d, low, high):
    return Pos(x, y, low) * Box(w, d, high - low, align=CENTRED)


def turned(*rz):
    return revolve(Plane.XZ * Polygon(*rz, align=None), axis=Axis.Z)


def radial(degrees):
    return Rot(0, 0, degrees)


def aperture(angle, width, low):
    # Open to the seam so that the populated board can drop straight in.
    return radial(angle) * block(0, -53, width, 12, low, TOP)


@cache
def base():
    # A 45 degree underside and an internal detent with a printable upper ramp.
    tub = turned((0, 0), (51.5, 0), (54.4, 2.9), (54.8, 3.5), (55, 4.2),
                 (55, SEAM - .25), (54.75, SEAM), (BORE, SEAM),
                 (BORE, 8.35), (53.35, 7.7), (53.35, 6.5), (BORE, 5.85),
                 (BORE, 2.4), (0, 2.4))
    tub -= aperture(0, 15, 4.2)
    tub -= aperture(20, 10.4, 2.6)
    for side in (-90, 90):
        tub -= aperture(side, 11, 5.2)
    # The key on the bezel goes here. The round detent alone cannot register the mics.
    tub -= block(0, 52.7, 6.4, 2.2, 10, TOP)
    for angle in (45, 135, 225, 315):
        tub -= radial(angle) * Pos(40, 0) * disc(4.2, -1, .8)
    for x, y in MOUNTS:
        stud = turned((0, 2), (3.4, 2), (2.45, 3.4), (2.45, PCB),
                      (.9, PCB), (.9, BOARD_TOP + 1.6), (.65, BOARD_TOP + 1.85), (0, BOARD_TOP + 1.85))
        tub += Pos(x, y) * stud
    return tub


def clip():
    # Slice a narrow leaf from a surface of revolution so every point on the
    # catch sees the same deflection. The lead-in faces down during assembly.
    leaf = turned((51.25, 6.45), (52.15, 6.45), (TOOTH, 7.35), (TOOTH, 7.95),
                  (STEM, 8.55), (STEM, 16.6), (51.25, 16.6))
    return leaf & block(52, 0, 5, 7, 5, 17)


@cache
def bezel():
    # Wide white shoulder, rolled to the seam. Each radius change at the
    # bed is at most one layer height per layer. Print with the face down.
    rim = turned((42.2, TOP), (51.8, TOP), (53.9, TOP - 2.1), (54.5, 16.7),
                 (54.86, 15.9), (55, 15.1), (55, SEAM + .25), (54.75, SEAM),
                 (53, SEAM), (53, 16.4), (44, 16.4), (44, LAND),
                 (42.95, LAND), (42.95, TOP - LENS), (42.2, TOP - LENS + .75))
    # Key and four sprung latches are independent of the acoustic sealing lands.
    rim += block(0, 52.2, 6, 2.6, 10.4, 17)
    spring = clip()
    for angle in CLIPS:
        rim += radial(angle) * spring
    for x, y in MICS:
        here = Pos(x, y)
        rim += here * disc(3, LAND, 17)
        # Flare out into the room. A narrow cylindrical tunnel the full
        # height of the optical chamber would load the microphones unnecessarily.
        rim -= here * turned((0, LAND - 1), (1.2, LAND - 1), (1.2, LAND + .5),
                             (2, TOP - .4), (2.4, TOP), (2.4, TOP + 1), (0, TOP + 1))
    return rim


@cache
def centre():
    # The outer bevel sits under the diffuser, which in turn sits under
    # the bezel. Pads over the mounting studs take up the vertical play.
    cap = turned((0, TOP), (37.8, TOP), (37.8, TOP - LENS + .95),
                 (38.75, TOP - LENS), (38.75, TOP - 2.4), (37, TOP - 2.4),
                 (37, 12.3), (35.9, 12.3), (35.9, TOP - 2.4), (0, TOP - 2.4))
    for x, y in MOUNTS:
        # A blind socket registers the centre and keeps the mute window over its LED.
        cap += Pos(x, y) * disc(2.7, LAND - .2, 18)
        cap -= Pos(x, y) * disc(1.2, BOARD_TOP, BOARD_TOP + 2.4)
    # Recessed sight line to the board's independent mute LED.
    light = Pos(0, -16.2)
    cap += light * disc(2.5, 12.6, 18)
    cap -= light * turned((0, 12), (1.5, 12), (1.5, 18), (.8, 18.7), (.8, TOP + 1), (0, TOP + 1))
    return cap


@cache
def diffuser():
    return turned((38, TOP), (42, TOP), (42, TOP - LENS + .8),
                  (42.8, TOP - LENS), (38.85, TOP - LENS), (38, TOP - LENS + .85))


def sample():
    # Three connected tracks, in ascending thickness from the short end.
    return (block(-14, 0, 12, 4, 0, 1.2) + block(0, 0, 16, 4, 0, 1.6)
            + block(18, 0, 20, 4, 0, 2))


def hardware():
    pcb = disc(50, PCB, BOARD_TOP)
    for x, y in MOUNTS:
        pcb -= Pos(x, y) * disc(1.1, PCB - 1, BOARD_TOP + 1)
    for x, y in MICS:
        pcb -= Pos(x, y) * disc(.5, PCB - 1, BOARD_TOP + 1)
    yield pcb, "#24483F"
    for angle in range(15, 360, 30):
        yield radial(angle) * block(40, 0, 2.1, 2.1, BOARD_TOP, BOARD_TOP + .85), "#FFF2BF"
    yield block(0, -49, 9, 8, PCB - 3.4, PCB), "#939A9F"
    yield JACK * block(0, -44.5, 6, 15, PCB - 5.4, PCB), "#262727"
    yield block(0, -16.2, 1.6, .8, BOARD_TOP, BOARD_TOP + 1.1), "#E56143"
    for x in (-48.4, 49.7):
        yield block(x, 0, 3.8, 7.8, PCB - 3.7, PCB), "#353535"


def clearance(description, a, b):
    if not a.bounding_box().intersects(b.bounding_box()):
        return
    common = a & b
    if common and common.volume > 1e-5:
        raise ValueError(f"{description}: {common.volume:.4f} mm³ overlap")


def check(parts):
    for name, piece in parts.items():
        if not piece.is_valid or len(piece.solids()) != 1:
            raise ValueError(f"Invalid or disconnected part: {name}")
    for (name, a), (other, b) in combinations(parts.items(), 2):
        clearance(f"{name} vs {other}", a, b)
    # Envelopes extend out through the side and include the connector overmould.
    obstacles = [*(p for p, _ in hardware()), block(0, -58, 14, 14, 4.6, 11.6),
                 JACK * block(0, -58, 9, 14, 2.7, 11.7),
                 block(-55, 0, 12, 5, 6, 10), block(55, 0, 12, 5, 6, 10),
                 block(-43.4, -14.6, 8.2, 9.1, PCB - 6.75, PCB)]
    for name, piece in parts.items():
        for i, obj in enumerate(obstacles):
            clearance(f"{name} vs hardware {i}", piece, obj)
    for x, y in MICS:
        clearance("sound path", bezel(), Pos(x, y) * disc(1.19, BOARD_TOP, TOP + 1))
        if abs(hypot(x, y) - 40) < 6:
            raise ValueError("Microphone too close to diffuser")
    # The two overlapping tapers must actually trap the inner pieces.
    lift = Pos(0, 0, .5)
    for inner, outer in ((centre(), diffuser()), (diffuser(), bezel()), (bezel(), base())):
        collision = (lift * inner) & outer
        if not collision or collision.volume < .1:
            raise ValueError("Loose lid or diffuser")
    # Exercise the movable portion of each latch at maximum inward travel.
    flex = TOOTH - BORE
    for angle in CLIPS:
        sprung = radial(angle) * Pos(-flex, 0, 0) * clip()
        for obj in obstacles:
            clearance(f"Deflected clip at {angle} degrees", sprung, obj)
    if not (0 < flex < 51.25 - 50 and STEM < BORE and TOOTH < 53.35):
        raise ValueError("Clip cannot engage or pass the board")
    print(f"110 × {TOP} mm, {TOP-LENS-BOARD_TOP-.85:.2f} mm LED gap, {flex:.2f} mm clip travel")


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


def pictures():
    lid = [(centre(), WHITE), (diffuser(), FROST), (bezel(), WHITE)]
    pcb = list(hardware())
    built = [(base(), OAK), *pcb, *lid]
    apart = [(base(), OAK), *((Pos(0, 0, 18) * piece, colour) for piece, colour in pcb),
             *((Pos(0, 0, z) * piece, colour) for z, (piece, colour) in zip((38, 65, 90), lid))]
    # Rotate the diagonal through one microphone and its LED into the YZ section plane.
    parts = [(radial(45) * piece, colour) for piece, colour in built]
    parts.append((Pos(0, hypot(33, 33)) * (disc(2.5, BOARD_TOP, LAND)
                  - disc(1.4, PCB, TOP)), "#645D59"))
    return {"views": [
        dict(name="assembly-view.png", parts=apart, eye=(-90, 320, 218), focal=(0, 0, 50),
             size=(1000, 1280), zoom=1.1, paper=(.83, .84, .83)),
        dict(name="rear.png", parts=built, eye=(95, -300, 72), focal=(0, 0, 10),
             size=(1250, 560), zoom=1.76, paper=(.83, .84, .83)),
    ], "sections": [dict(name="section.png", panels=[
        dict(parts=parts, plane=Plane.YZ, xlim=(31, 58), ylim=(3, 28),
             title="Section through a microphone and an LED", notes=[
                ("Frosted ring", (40, 19), (38, 24)),
                ("Flared inlet", (46.67, 18.2), (49, 24)),
                ("Foam seal", (48.5, 11.4), (48.5, 5)),
                ("LED", (40, 11.45), (38, 6)),
             ])
    ])]}


def main():
    parts = dict(base=base(), bezel=bezel(), centre=centre(), diffuser=diffuser())
    check(parts)
    if len(sys.argv) > 1:
        check_step(sys.argv[1], parts)
    OUT.mkdir(exist_ok=True)
    for (name, piece), colour in zip(parts.items(), (OAK, WHITE, WHITE, FROST)):
        piece.label, piece.color = name, Color(colour)
        printable = piece if name == "base" else Pos(0, 0, TOP) * Rot(180, 0, 0) * piece
        if abs(printable.bounding_box().min.Z) > 1e-5:
            raise ValueError(f"{name} off bed")
        if not export_stl(printable, OUT / f"{name}.stl", tolerance=.01, angular_tolerance=.08):
            raise ValueError(name)
    if not export_step(Compound(children=list(parts.values())), OUT / "respeaker-xvf3800.step"):
        raise ValueError("STEP export failed")
    if not export_stl(sample(), OUT / "sample.stl"):
        raise ValueError("sample export failed")


if __name__ == "__main__":
    main()
