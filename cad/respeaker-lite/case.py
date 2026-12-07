# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0"]
# ///
"""Three-part desk stand for the Seeed ReSpeaker Lite (USB firmware).

A slim slab leans back 20 degrees in a low plinth. The slab's white face
carries the board; it hooks under the top of a black back on a 45 degree
tongue, swings shut, and clicks home at the bottom, where the plinth then
stops the click letting go. A right-angle USB-C plug fits inside at one end,
and its cable bends back within the board's height and leaves through the
back. The face is covered in a halftone dot pattern, a sound wave between
the two microphones, and only the dots over the microphones go through.

Running it builds the three parts, checks that they clear the board, the plug
and the cable, go together and hold, and writes the STLs and the STEP
assembly to models/.
"""
from functools import cache
from math import cos, exp, pi, radians, sin, sqrt, tan
from pathlib import Path
from typing import NamedTuple

from build123d import (
    Align, Axis, Box, CenterOf, Color, Compound, Cone, Cylinder, Edge, Face, Kind, Location, Plane, Polygon, Pos,
    Rot, Shape, Solid, Sphere, Vector, Wire, export_step, export_stl, extrude, fillet, loft, offset,
)

OUT = Path(__file__).resolve().parent / "models"
MODEL_NAME = "respeaker-lite"
WHITE, BLACK = "#F1F0EB", "#2A2C2E"


# ---------------------------------------------------------------- the slab's frame
#
# The slab is drawn in its own frame: u along it, to the right as you look at
# it; v up its face; w out of it, from 0 at the white front surface, so
# everything behind the face has a negative w. In the model these are X, Y
# and Z. SLAB places it on the desk, where X is the same, Y runs back and Z
# up; the plinth is drawn there.
TILT = 20.0                        # the slab leans back from vertical
SIN, COS, TAN = sin(radians(TILT)), cos(radians(TILT)), tan(radians(TILT))

# Every outline is a rectangle whose corners are curvature-continuous (G2):
# each is a quintic Bezier whose first three and last three control points
# lie on the two sides, so the bend starts from zero curvature instead of
# jumping to a radius. A corner's size is how far along each side it begins.
# The front edge of the back and the top edge of the plinth roll over on the
# same curve. Edges on the print bed are 45 degree chamfers instead, which do
# not sag.
CORNER_SHAPE = (1.0, 0.62, 0.26)   # control points along each side, as fractions of the size
FIT = 0.15                         # clearance between parts that touch

# The board, from Seeed's KiCad STEP model of the ReSpeaker Lite v1.1
# (https://files.seeedstudio.com/wiki/respeakerv3/ReSpeakerLitev1.1.step).
# Its microphones, buttons and LEDs are on the side the model calls the
# bottom, which faces the room; its sockets and chips are on the other side.
# The model's coordinates are kept, so each part can be checked against it.
STEP_CENTRE = (81.25, -90.955)     # the centre of the 82.0 x 34.0 mm PCB
PLATE = 2.0                        # the face's thickness
STANDOFF = 2.0                     # from the inside of the face to the PCB
PCB_FRONT = -PLATE - STANDOFF
CLEAR = 0.3                        # round the board, the plug and the cable

# The right-angle plug. Its head lies flat beside the end of the board and
# turns the cable down the slab; the cable then bends back through the back
# wall, all within the board's height. The head is an allowance, not a
# measurement: 12.5 mm out from the socket, 6.4 mm thick, 5.8 mm above the
# plug's axis and 17.5 mm below it, with its corners rounded.
HEAD_GAP, HEAD_DEPTH, HEAD_THICKNESS = 0.8, 12.5, 6.4
HEAD_ABOVE, HEAD_BELOW, HEAD_ROUND = 5.8, 17.5, 2.0
CABLE_RADIUS = 2.25
CABLE_STRAIGHT = 2.0               # cable below the head before it starts to bend
BEND = 6.0                         # the bend's radius, to the cable's centre
PLUG_LENGTH, PLUG_WIDTH, PLUG_THICK = 6.65, 8.4, 2.6   # the metal plug, out of the head
PORT_CLEAR, PORT_CORNER = 0.4, 1.0  # round the plug in the window it is passed through

# The board sits in the middle of the slab, so its microphones and its light
# are centred on the face. The plug's head needs room at one end, and the
# other end is given the same, so the slab is symmetrical.
HEAD_REACH = 123.12 - STEP_CENTRE[0] + HEAD_GAP + HEAD_DEPTH


class Box3(NamedTuple):
    """A box in the slab's frame."""
    u0: float
    u1: float
    v0: float
    v1: float
    w0: float
    w1: float


def seeed(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> Box3:
    """A box in the STEP model's coordinates, as it sits behind the face."""
    cx, cy = STEP_CENTRE
    u0, u1 = sorted((cx - x0, cx - x1))
    w0, w1 = sorted((PCB_FRONT - z0, PCB_FRONT - z1))
    return Box3(u0, u1, y0 - cy, y1 - cy, w0, w1)


def seeed_point(x: float, y: float) -> tuple[float, float]:
    return STEP_CENTRE[0] - x, y - STEP_CENTRE[1]


def centre(box: Box3) -> tuple[float, float]:
    return (box.u0 + box.u1) / 2, (box.v0 + box.v1) / 2


PCB = seeed(40.24, 122.26, -107.96, -73.95, 0, 1.51)
USB_C = seeed(115.34, 123.12, -84.67, -75.72, 0.64, 4.91)
JACK = seeed(109.24, 123.84, -105.78, -97.13, 0.99, 6.72)
SPEAKER_JST = seeed(114.18, 121.18, -94.92, -86.97, 1.59, 8.35)   # the deepest thing on the board
CHIPS = seeed(49.5, 113.3, -107.0, -74.8, 1.51, 3.75)             # everything else on the back
MICS = (seeed(44.40, 47.05, -92.70, -89.20, -1.28, -0.08), seeed(115.40, 118.05, -92.70, -89.20, -1.28, -0.08))
BUTTONS = (seeed(41.47, 46.07, -103.85, -100.64, -2.58, -0.08), seeed(49.16, 53.76, -103.80, -100.59, -2.58, -0.08))
LEDS = (seeed(80.14, 82.24, -91.90, -90.01, -0.65, -0.08),    # the WS2812, which the USB firmware leaves dark
        seeed(80.49, 82.09, -93.69, -92.88, -1.19, -0.08))    # the red mute light, lit only by the button
MOUNT_HOLES = (seeed_point(41.63, -76.38), seeed_point(99.34, -105.30))
MOUNT_RADIUS = 1.1                 # the board's two M2 holes
PCB_ROUND = 1.27                   # the PCB's corners

PLUG_V = centre(USB_C)[1]
PLUG_W = (USB_C.w0 + USB_C.w1) / 2
SOCKET_FACE = USB_C.u0
CABLE_X = SOCKET_FACE - HEAD_GAP - HEAD_DEPTH / 2
BEND_START = PLUG_V - HEAD_BELOW - CABLE_STRAIGHT
CABLE_V = BEND_START - BEND        # where the cable runs back through the back wall


# ---------------------------------------------------------------- the slab
#
# The inside is the board and the plug's head with CLEAR round them, and room
# below the board for the ridge that carries the face's tooth. The white face
# fills the front of it, inside a black rim; the black back is the rest.
HALF_IN = HEAD_REACH + CLEAR
IN_TOP = PCB.v1 + CLEAR
RIDGE = 1.2                        # the ridge's thickness, under the board
IN_BOTTOM = PCB.v0 - CLEAR - RIDGE - FIT
IN_BACK = SPEAKER_JST.w0 - 0.5
IN_CORNER, IN_FOOT = 3.2, 1.5      # the most that clears the board's rounded corners

WALL = 1.6                         # the rim round the face, at the top and the ends: four print lines
BOTTOM_WALL = 2.0
BACK_WALL = 1.6
HALF_OUT = HALF_IN + WALL
TOP_OUT = IN_TOP + WALL
BOTTOM_OUT = IN_BOTTOM - BOTTOM_WALL
BACK_OUT = IN_BACK - BACK_WALL
OUT_CORNER, OUT_FOOT = IN_CORNER + WALL, 3.5
ROLL = WALL - 0.2                  # the front edge rolls over nearly the whole rim, so it shows as one curve
BACK_CHAMFER = 0.6

# The face hooks in at the top. A tongue along its top edge, 45 degrees on
# its front, slides under a matching lip in the back's top wall as the face
# is tilted in by its bottom edge; the face then swings shut about that edge.
TONGUE_LIP = 0.6                   # the face is square to the rim this far back
TONGUE_REACH = 0.8                 # leaves the top wall 0.8 mm over the groove
TONGUE_BACK = -2.6
TONGUE_HALF = HALF_IN - IN_CORNER - 1.0
PIVOT = (IN_TOP - FIT, -TONGUE_LIP)

# It clicks home at the bottom. A rigid tooth on a ridge behind the face,
# 50 mm wide and reaching 1.4 mm, drops into a window in the back's bottom
# wall. Both its faces are 45 degree ramps, and so is the edge it holds
# against. The spring is the strip of bottom wall in front of the window,
# which bows outwards 54 mm long as the tooth passes. Standing in the plinth,
# that strip is on the plinth's floor and cannot bow, so the face is locked.
TOOTH_HALF = 25.0
TOOTH_REACH = 1.4
TOOTH_FRONT = -1.75
TOOTH_FLAT = 0.6
TOOTH_BACK = TOOTH_FRONT - 2 * TOOTH_REACH - TOOTH_FLAT
WINDOW_HALF = TOOTH_HALF + 2.0
STOP_REACH = 0.8                   # the ribs the face shuts against, under the board
STOP_U = (WINDOW_HALF + 0.5, HALF_IN - IN_FOOT - 0.5)
WINDOW_BACK = TOOTH_BACK - FIT

# The face. Two standoffs carry the board, and a pin on each goes up through
# one of its M2 holes, so the board is located without screws; the back holds
# it down. The pins stop just short of the board's back, where the chips are.
# Each microphone hears through the dots over it, which open into a chamber
# sealed by a ring that stands on the PCB round it. The board's buttons sit in
# shallow pockets and are enclosed: nothing reaches them.
STANDOFF_RADIUS = 2.5
PIN_RADIUS = MOUNT_RADIUS - FIT
PIN_LENGTH, PIN_TIP = PCB.w1 - PCB.w0 - 0.1, 0.4
RING_INNER, RING_OUTER = 3.8, 4.7
RING_END = PCB_FRONT + 0.05
POCKET_CLEAR = 0.3

# The dots: a hexagonal grid of blind dimples over the whole face, a halftone
# whose dots swell along a sound wave drawn between the two microphones and
# flat beyond them. The grid is spaced so that both microphones sit on a dot,
# and the seven dots over each go through.
MIC_SPAN = centre(MICS[0])[0] - centre(MICS[1])[0]
PITCH = MIC_SPAN / 27              # 2.63 mm, so the biggest dots keep 0.68 mm between them
ROW = PITCH * sqrt(3) / 2
DOT_SMALL, DOT_LARGE, MIC_DOT = 1.0, 1.95, 1.45   # 0.85 mm blind dots did not survive the first layer
DOT_DEPTH = 0.6
DOT_MARGIN = 1.0                   # plain face kept round the edge
WAVE_HEIGHT, WAVE_CYCLES, WAVE_WIDTH = 10.0, 2, 2.65
WAVE_HOLE = 1.45                   # dots this big, along the wave, go through, so it shows dark
RING_KEEP = 0.3                    # how far a hole stays from a microphone's ring, so the chamber stays sealed

# ---------------------------------------------------------------- the plinth
#
# The slab stands in a slot across a plinth narrower than itself, so it
# seems to float over the ends. SEAT is how high the bottom front edge of the
# slab sits. The lip in front of the slot rises only as far as the black rim
# under the face, so the plinth runs on into the rim and none of the white
# face is hidden.
SEAT = 7.2
SEAT_FIT = 0.2
BASE_HALF = 45.5
BASE_FRONT, BASE_BACK = -3.5, 26.0
BASE_TOP = SEAT + (IN_BOTTOM + FIT - BOTTOM_OUT) * COS
BASE_CORNER = 9.0
BASE_ROLL = 2.0
BASE_CHAMFER = 0.5

# Two ribs across the slot's floor drop into grooves in the slab's bottom, so
# the slab cannot slide along the slot or twist in it. They are outside the
# strip that bows for the click, which has to rest on the floor. A groove is
# open at the back and stops short of the front, its end sloping at 45
# degrees so that it prints.
KEY_U = 33.0                       # each key's centre, either side of the middle
KEY_WIDTH, KEY_DEPTH = 4.0, 1.0
KEY_FRONT = -1.5                   # the groove stops this far behind the front
KEY_TOP_GAP = 0.2                  # the rib stops short of the groove's roof, so the slab sits on the floor

SLAB = Pos(0, -BOTTOM_OUT * SIN, SEAT - BOTTOM_OUT * COS) * Rot(90 - TILT, 0, 0)


# ---------------------------------------------------------------- primitives

class FitError(Exception):
    """A part does not fit, go together, or hold as designed."""


def require(condition, *detail):
    if not condition:
        raise FitError(*detail)


def single_solid(shape: Shape | None, what: str) -> Shape:
    """The one solid in `shape`, which a boolean returns wrapped in a list."""
    solids = [] if shape is None else shape.solids()
    require(len(solids) == 1, what, f'is {len(solids)} solids, not one')
    return solids[0]


def block(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> Shape:
    return Pos(x0, y0, z0) * Box(x1 - x0, y1 - y0, z1 - z0, align=(Align.MIN,) * 3)


def peg(x: float, y: float, radius: float, z0: float, z1: float) -> Shape:
    return Pos(x, y, z0) * Cylinder(radius, z1 - z0, align=(Align.CENTER, Align.CENTER, Align.MIN))


def yz(x: float, width: float, points) -> Shape:
    """A profile drawn in Y and Z, extruded `width` along X from x."""
    profile = Plane.YZ * Polygon(*points, align=None)
    return Pos(x, 0, 0) * extrude(profile, amount=width, dir=(1, 0, 0))


def rod(a: Vector, b: Vector, radius: float) -> Shape:
    return Solid.make_cylinder(radius, (b - a).length, Plane(origin=a, z_dir=b - a))


def ball(at: Vector, radius: float) -> Shape:
    return Pos(at.X, at.Y, at.Z) * Sphere(radius)


def g2_corner(corner: Vector, along: Vector, across: Vector, size: float):
    """A quintic Bezier from `along` round `corner` to `across`, G2 to both."""
    first = [corner + along * (size * f) for f in CORNER_SHAPE]
    second = [corner + across * (size * f) for f in reversed(CORNER_SHAPE)]
    return Edge.make_bezier(*first, *second)


def outline(x0: float, x1: float, y0: float, y1: float, top: float, foot: float) -> Face:
    """A rectangle in X and Y with G2 corners, `top` above and `foot` below;
    a size of 0 leaves the corner square."""
    corners = [(Vector(x1, y1), top), (Vector(x0, y1), top), (Vector(x0, y0), foot), (Vector(x1, y0), foot)]
    ends, bends = [], []
    for index, (corner, size) in enumerate(corners):
        incoming = (corner - corners[index - 1][0]).normalized()
        outgoing = (corners[(index + 1) % 4][0] - corner).normalized()
        ends.append((corner - incoming * size, corner + outgoing * size))
        bends.append(g2_corner(corner, -incoming, outgoing, size) if size else None)
    edges = []
    for index, (_, leave) in enumerate(ends):
        if bends[index] is not None:
            edges.append(bends[index])
        edges.append(Edge.make_line(leave, ends[(index + 1) % 4][0]))
    return Face(Wire(edges))


def inset(face: Face, amount: float) -> Face:
    return face if amount <= 0 else offset(face, -amount, kind=Kind.ARC).faces()[0]


def prism(face: Face, z0: float, z1: float) -> Shape:
    return Pos(0, 0, z0) * extrude(face, amount=z1 - z0)


def rolled(face: Face, height: float, roll: float, chamfer: float) -> Shape:
    """`face` raised `height`, its top edge rolled over on the G2 curve and
    its bottom edge, the bed side, chamfered at 45 degrees."""
    curve = g2_corner(Vector(0, height), Vector(0, -1), Vector(-1, 0), roll)
    sections = []
    for step in range(9):
        point = curve @ (step / 8)
        sections.append(Pos(0, 0, point.Y) * inset(face, -point.X))
    top = loft(sections)
    foot = loft([inset(face, chamfer), Pos(0, 0, chamfer) * face], ruled=True)
    return single_solid(foot + prism(face, chamfer, height - roll) + top, 'a rolled body')


# ---------------------------------------------------------------- the face

def in_outline() -> Face:
    return outline(-HALF_IN, HALF_IN, IN_BOTTOM, IN_TOP, IN_CORNER, IN_FOOT)


@cache
def face_body() -> Shape:
    """The face without its dots, which do not change how anything fits."""
    within = prism(inset(in_outline(), FIT), PCB_FRONT, 0)
    body = prism(inset(in_outline(), FIT), -PLATE, 0) + tongue() + ridge()
    for u, v in MOUNT_HOLES:      # one is close to the board's corner, so its standoff is trimmed to the face
        body += within.intersect(peg(u, v, STANDOFF_RADIUS, PCB_FRONT, -PLATE + 0.2)) + pin(u, v)
    for mic in MICS:
        body += mic_ring(*centre(mic))
    return single_solid(body.cut(*(button_pocket(button) for button in BUTTONS)), 'the face')


def pin(u: float, v: float) -> Shape:
    """A pin up through one of the board's holes, its tip chamfered so the
    board drops on to it."""
    tip = PCB_FRONT - PIN_LENGTH
    return (peg(u, v, PIN_RADIUS, tip + PIN_TIP, PCB_FRONT + 0.1)
            + Pos(u, v, tip) * Cone(PIN_RADIUS - PIN_TIP, PIN_RADIUS, PIN_TIP + 0.01,
                                    align=(Align.CENTER, Align.CENTER, Align.MIN)))


def build_face() -> Shape:
    holes = [peg(u, v, d / 2, -PLATE - 0.5 if through else -DOT_DEPTH, 0.5) for u, v, d, through in dots()]
    return single_solid(face_body().cut(Compound(holes)), 'the dotted face')


def tongue() -> Shape:
    top = IN_TOP - FIT
    return yz(-TONGUE_HALF, 2 * TONGUE_HALF, [
        (top - 0.01, -TONGUE_LIP), (top + TONGUE_REACH, -TONGUE_LIP - TONGUE_REACH),
        (top + TONGUE_REACH, TONGUE_BACK), (top - 0.01, TONGUE_BACK)])


def ridge() -> Shape:
    """The ridge under the board and the tooth along its bottom."""
    root = IN_BOTTOM + FIT
    bar = block(-TOOTH_HALF, TOOTH_HALF, root, root + RIDGE, TOOTH_BACK, -PLATE + 0.2)
    tooth = yz(-TOOTH_HALF, 2 * TOOTH_HALF, [
        (root + 0.01, TOOTH_FRONT), (root - TOOTH_REACH, TOOTH_FRONT - TOOTH_REACH),
        (root - TOOTH_REACH, TOOTH_FRONT - TOOTH_REACH - TOOTH_FLAT), (root + 0.01, TOOTH_BACK)])
    return bar + tooth


def mic_ring(u: float, v: float) -> Shape:
    return peg(u, v, RING_OUTER, RING_END, -PLATE + 0.2) - peg(u, v, RING_INNER, RING_END - 1, -PLATE + 0.3)


def button_pocket(button: Box3) -> Shape:
    c = POCKET_CLEAR
    return block(button.u0 - c, button.u1 + c, button.v0 - c, button.v1 + c, -PLATE - 0.5, button.w1 + c)


def wave(u: float) -> float:
    """The sound wave's height at u: two cycles between the microphones,
    swelling in the middle, and a flat line beyond them."""
    start = centre(MICS[1])[0]
    t = (u - start) / MIC_SPAN
    if not 0 <= t <= 1:
        return 0.0
    return WAVE_HEIGHT * sin(pi * t) * sin(2 * pi * WAVE_CYCLES * t)


@cache
def dots() -> tuple[tuple[float, float, float, bool], ...]:
    """Every dot on the face: u, v, its diameter, and whether it goes through."""
    mic_u, mic_v = centre(MICS[1])
    area = inset(in_outline(), FIT + DOT_MARGIN)
    found = []
    for row in range(-12, 13):
        v = mic_v + row * ROW
        for column in range(-30, 50):
            u = mic_u + (column + (row % 2) / 2) * PITCH
            if abs(u) > HALF_IN or not IN_BOTTOM < v < IN_TOP:
                continue
            height, slope = wave(u), (wave(u + 0.01) - wave(u - 0.01)) / 0.02
            distance = abs(v - height) / sqrt(1 + slope ** 2)
            size = DOT_SMALL + (DOT_LARGE - DOT_SMALL) * exp(-(distance / WAVE_WIDTH) ** 2)
            mic = any((u - mu) ** 2 + (v - mv) ** 2 < (RING_INNER - 1) ** 2 for mu, mv in map(centre, MICS))
            if mic:
                size = MIC_DOT
            clear = min(sqrt((u - mu) ** 2 + (v - mv) ** 2) for mu, mv in map(centre, MICS)) - size / 2
            through = mic or (size >= WAVE_HOLE and clear >= RING_OUTER + RING_KEEP)
            if all(area.is_inside(Vector(u + du, v + dv, 0)) for du, dv in
                   ((size / 2, 0), (-size / 2, 0), (0, size / 2), (0, -size / 2))):
                found.append((u, v, size, through))
    return tuple(found)


# ---------------------------------------------------------------- the back

def build_back() -> Shape:
    body = Pos(0, 0, BACK_OUT) * rolled(
        outline(-HALF_OUT, HALF_OUT, BOTTOM_OUT, TOP_OUT, OUT_CORNER, OUT_FOOT), -BACK_OUT, ROLL, BACK_CHAMFER)
    body = body.cut(prism(in_outline(), IN_BACK, 1), groove(), window(), cable_port(), *keys(0, 0, 0))
    return single_solid(body + stops(), 'the back')


def stops() -> Shape:
    """Two ribs along the inside of the bottom wall, either side of the
    window, that the face shuts against. Their undersides slope at 45
    degrees, so they are not ledges in the print."""
    shut = -PLATE - FIT
    profile = [(IN_BOTTOM - 0.1, shut), (IN_BOTTOM + STOP_REACH, shut), (IN_BOTTOM - 0.1, shut - STOP_REACH - 0.1)]
    near, far = STOP_U
    return yz(near, far - near, profile) + yz(-far, far - near, profile)


def groove() -> Shape:
    """The slot under the lip that the face's tongue goes into."""
    line = IN_TOP - FIT - TONGUE_LIP + FIT * sqrt(2)      # v + w along the lip's 45 degree face
    low, high = IN_TOP - 0.05, IN_TOP + TONGUE_REACH
    back = TONGUE_BACK - FIT         # sloping away, so the tongue's corner clears it as the face swings
    return yz(-TONGUE_HALF - 0.5, 2 * TONGUE_HALF + 1, [
        (low, line - low), (high, line - high), (high, back), (low, back - (high - low))])


def window() -> Shape:
    """The window in the bottom wall that the tooth drops into."""
    line = TOOTH_FRONT - (IN_BOTTOM + FIT) + FIT * sqrt(2)   # w - v along the strip's 45 degree face
    inner, outer = IN_BOTTOM + 0.05, BOTTOM_OUT - 0.5
    return yz(-WINDOW_HALF, 2 * WINDOW_HALF, [
        (inner, inner + line), (outer, outer + line), (outer, WINDOW_BACK), (inner, WINDOW_BACK)])


def strip_region() -> Shape:
    """Where the strip in front of the window is: the part that bows."""
    return block(-WINDOW_HALF, WINDOW_HALF, BOTTOM_OUT - 0.5, IN_BOTTOM + 0.01, -4.3, 0.5)


def cable_port() -> Shape:
    """A window through the back wall at the plug's end, which the plug is
    passed through lying flat, with the face off, and the cable then leaves
    by. Its sill is as high as the stop ribs, so the plug clears them on its
    way through the slab and out of the front."""
    sill = IN_BOTTOM + STOP_REACH
    corner = (PORT_CORNER, PORT_CORNER)
    return prism(outline(-HALF_IN, SOCKET_FACE - HEAD_GAP + PLUG_LENGTH + PORT_CLEAR,
                         sill, sill + HEAD_THICKNESS + 2 * PORT_CLEAR, *corner), BACK_OUT - 1, IN_BACK + 0.5)


# ---------------------------------------------------------------- the plinth

def build_base() -> Shape:
    body = rolled(outline(-BASE_HALF, BASE_HALF, BASE_FRONT, BASE_BACK, BASE_CORNER, BASE_CORNER),
                  BASE_TOP, BASE_ROLL, BASE_CHAMFER)
    slot = SLAB * block(-BASE_HALF - 5, BASE_HALF + 5, BOTTOM_OUT, TOP_OUT + 30, BACK_OUT - SEAT_FIT, SEAT_FIT)
    ribs = [SLAB * rib for rib in keys(FIT, KEY_TOP_GAP, FIT * sqrt(2))]
    return single_solid(body.cut(slot) + ribs, 'the plinth')


def keys(side: float, top: float, end: float) -> list[Shape]:
    """The two keys between the slab's bottom and the plinth's floor: the
    grooves when given no gaps, and the ribs when given the gaps round them,
    at the sides, under the groove's roof and at its sloping end."""
    roof = BOTTOM_OUT + KEY_DEPTH - top
    line = BOTTOM_OUT + KEY_FRONT - end            # v + w along the sloping end
    back = BACK_OUT - (1 if not side else SEAT_FIT)
    profile = [(BOTTOM_OUT - 1, back), (roof, back), (roof, line - roof), (BOTTOM_OUT - 1, line - BOTTOM_OUT + 1)]
    width = KEY_WIDTH - 2 * side
    return [yz(sign * KEY_U - width / 2, width, profile) for sign in (-1, 1)]


# ---------------------------------------------------------------- what it holds

def board():
    """The ReSpeaker Lite as far as the case has to clear it, in the slab's frame."""
    pcb = fillet(block(*PCB).edges().filter_by(Axis.Z), PCB_ROUND)
    pcb = pcb.cut(*(peg(u, v, MOUNT_RADIUS, PCB.w0 - 1, PCB.w1 + 1) for u, v in MOUNT_HOLES))
    return [pcb, *(block(*part) for part in (USB_C, JACK, SPEAKER_JST, CHIPS, *MICS, *BUTTONS, *LEDS))]


def head() -> Shape:
    box = block(SOCKET_FACE - HEAD_GAP - HEAD_DEPTH, SOCKET_FACE - HEAD_GAP,
                PLUG_V - HEAD_BELOW, PLUG_V + HEAD_ABOVE,
                PLUG_W - HEAD_THICKNESS / 2, PLUG_W + HEAD_THICKNESS / 2)
    return fillet(box.edges().filter_by(Axis.Z), HEAD_ROUND)


def plug() -> Shape:
    """The head and the metal plug out of it, as they sit in the socket."""
    metal = block(SOCKET_FACE - HEAD_GAP, SOCKET_FACE - HEAD_GAP + PLUG_LENGTH,
                  PLUG_V - PLUG_WIDTH / 2, PLUG_V + PLUG_WIDTH / 2, PLUG_W - PLUG_THICK / 2, PLUG_W + PLUG_THICK / 2)
    return head() + metal


def cable():
    """The cable from the head, down, round the bend and out of the back."""
    start = Vector(CABLE_X, PLUG_V - HEAD_BELOW + 0.5, PLUG_W)
    arc = [Vector(CABLE_X, BEND_START - BEND * sin(radians(a)), PLUG_W - BEND + BEND * cos(radians(a)))
           for a in range(0, 91, 15)]
    away = Vector(CABLE_X, CABLE_V, BACK_OUT - 12)
    points = [start, *arc, away]
    return ([rod(a, b, CABLE_RADIUS) for a, b in zip(points, points[1:])]
            + [ball(p, CABLE_RADIUS) for p in arc])


# ---------------------------------------------------------------- checks

SMALLEST_CLASH = 1e-3   # mm³; anything smaller is a rounding sliver
BOW_STEP = 0.05


def clash(a: Shape, b: Shape):
    """The solids two shapes share, ignoring rounding slivers."""
    common = a.intersect(b)
    return [] if common is None else [s for s in common.solids() if s.volume > SMALLEST_CLASH]


def described(hits):
    return [str(solid.bounding_box()) for solid in hits]


def check_solids(**parts):
    for name, solid in parts.items():
        require(solid.is_valid and len(solid.solids()) == 1, name, 'is not one valid solid')


def check_contents(face: Shape, back: Shape, base: Shape):
    """The board, the plug and the cable clear the slab, and the slab and the
    cable clear the plinth."""
    hits = clash(face, back)
    require(not hits, 'the face and the back overlap', described(hits))
    for part, name in ((face, 'face'), (back, 'back')):
        for piece in [*board(), head(), *cable()]:
            hits = clash(part, piece)
            require(not hits, f'the {name} hits the board, plug or cable', described(hits))
    for piece, name in ((face, 'face'), (back, 'back'), *((c, 'cable') for c in cable())):
        hits = clash(SLAB * piece, base)
        require(not hits, f'the {name} hits the plinth', described(hits))


def swing(angle: float) -> Location:
    """The face tilted out by its bottom edge, about the tongue's root."""
    v, w = PIVOT
    return Pos(0, v, w) * Rot(-angle, 0, 0) * Pos(0, -v, -w)


def check_swing(face: Shape, back: Shape):
    """The face tilts in about its tongue without touching the back, the
    board or the plug touching it either, except for the tooth passing the
    strip in front of the window. The strip has to bow out by about the
    tooth's reach to let it by."""
    region = strip_region()
    rest = single_solid(back.cut(region), 'the back without its strip')
    strip = single_solid(back.intersect(region), 'the strip')
    moving = [face, *board(), head()]
    bow = 0.0
    for angle in (12, 10, 8, 6, 5, 4, 3, 2, 1.5, 1, 0.5, 0.25, 0):
        pose = swing(angle)
        for piece in moving:
            hits = clash(pose * piece, rest)
            require(not hits, f'the face hits the back {angle} degrees from shut', described(hits))
        while clash(Pos(0, -bow, 0) * strip, pose * face):
            bow += BOW_STEP
    require(1.1 <= bow <= 1.7, 'the strip bows the wrong amount for the tooth', bow)
    return bow


def check_threading(back: Shape):
    """With the face off, the plug passes in through the cable's window,
    lying flat with the cable trailing, and on through the slab and out of
    its open front without touching the back."""
    flat = (Pos(0, IN_BOTTOM + STOP_REACH + PORT_CLEAR + HEAD_THICKNESS / 2 - PLUG_V, 0)
            * Pos(0, PLUG_V, PLUG_W) * Rot(90, 0, 0) * Pos(0, -PLUG_V, -PLUG_W) * plug())
    box = flat.bounding_box()
    start, end = BACK_OUT - 0.5 - box.max.Z, 0.5 - box.min.Z
    steps = int((end - start) / 0.5) + 1
    for step in range(steps + 1):
        hits = clash(Pos(0, 0, start + (end - start) * step / steps) * flat, back)
        require(not hits, 'the plug does not pass through the slab', described(hits))


def check_hold(face: Shape, back: Shape, base: Shape):
    """Shut, the face cannot move but by riding over the tooth, and in the
    plinth the strip cannot bow to let it."""
    require(clash(Pos(0, 0, 0.6) * face, back), 'the face pulls straight out')
    require(clash(Pos(0, 0, -0.3) * face, back), 'the face can push in further')
    require(clash(Pos(0, 0.35, 0) * face, back), 'the face can slide up')
    require(clash(Pos(0, -0.35, 0) * face, back), 'the face can slide down')
    require(clash(Pos(0.4, 0, 0) * face, back), 'the face slides sideways')
    strip = single_solid(back.intersect(strip_region()), 'the strip')
    require(clash(SLAB * Pos(0, -0.3, 0) * strip, base), 'the strip can bow in the plinth')
    for shift in (0.3, -0.3):
        require(clash(SLAB * Pos(shift, 0, 0) * back, base), 'the slab slides along the plinth', shift)


def check_details(face: Shape, back: Shape, base: Shape):
    """Seven holes open into each sealed chamber, and the wave's holes keep
    clear of the rings and the standoffs; the rings stand where they should,
    the top corners keep their wall, the plinth keeps its floor, and the
    stand does not tip."""
    in_chambers = 0
    for u, v, size, through in dots():
        apart = [sqrt((u - mu) ** 2 + (v - mv) ** 2) for mu, mv in map(centre, MICS)]
        if min(apart) + size / 2 <= RING_INNER - 0.4:
            require(through, 'a dot over a microphone does not go through', u, v)
            in_chambers += 1
        elif through:
            require(min(apart) - size / 2 >= RING_OUTER + RING_KEEP, 'a hole breaks into a microphone ring', u, v)
            for hu, hv in MOUNT_HOLES:
                gap = sqrt((u - hu) ** 2 + (v - hv) ** 2) - size / 2 - STANDOFF_RADIUS
                require(gap >= 0.4, 'a hole breaks into a standoff', u, v)
    require(in_chambers == 14, 'the microphones do not have seven holes each', in_chambers)
    c = POCKET_CLEAR
    for button in BUTTONS:
        for u, v, size, through in dots():
            over = (button.u0 - c - size / 2 < u < button.u1 + c + size / 2
                    and button.v0 - c - size / 2 < v < button.v1 + c + size / 2)
            if over:
                skin = -DOT_DEPTH - (button.w1 + c)
                require(not through and skin >= 0.4, 'a dot breaks into a button pocket', u, v)
    require(0 < RING_END - PCB_FRONT <= 0.1, 'the rings do not meet the PCB')
    wall = corner_wall()
    require(wall >= WALL - 0.25, 'the top corners are thin', wall)
    floor = (SLAB * Pos(0, BOTTOM_OUT, BACK_OUT - SEAT_FIT)).position.Z
    require(floor >= 1.8, 'the plinth floor under the slot is thin', floor)
    weights = [(part.volume, part.center(CenterOf.MASS)) for part in (SLAB * face, SLAB * back, base)]
    mass = sum(v for v, _ in weights)
    balance = sum(v * c.Y for v, c in weights) / mass
    require(BASE_FRONT + 8 < balance < BASE_BACK - 8, 'the stand is near tipping', balance)
    return balance


def corner_wall() -> float:
    """The thinnest the rim gets round a top corner."""
    down, inwards = Vector(0, -1, 0), Vector(-1, 0, 0)
    outside = g2_corner(Vector(HALF_OUT, TOP_OUT), down, inwards, OUT_CORNER)
    inside = g2_corner(Vector(HALF_IN, IN_TOP), down, inwards, IN_CORNER)
    rim = [outside @ (i / 400) for i in range(401)]
    return min(min((point - other).length for other in rim) for point in (inside @ (i / 80) for i in range(81)))


# ---------------------------------------------------------------- output

class PrintPart(NamedTuple):
    name: str
    solid: Shape          # as it stands on the desk
    print_pose: Location
    colour: str


def export(parts):
    """Write each part as it prints, and the assembly as it stands."""
    OUT.mkdir(exist_ok=True)
    for part in parts:
        part.solid.label, part.solid.color = part.name, Color(part.colour)
        printable = part.print_pose * part.solid
        require(abs(printable.bounding_box().min.Z) < 1e-5, part.name, 'is not on the print bed')
        # Within 0.02 mm of the true surface. The angle is left wide, because the default of 0.1 rad
        # cuts each of the face's 728 dots into 63-sided circles, which is most of its mesh
        # and most of the time it takes to slice; 0.02 mm still governs every larger curve.
        require(export_stl(printable, OUT / f'{part.name}.stl', tolerance=0.02, angular_tolerance=0.5),
                'could not write', part.name)
    assembly = Compound(children=[part.solid for part in parts])
    require(export_step(assembly, OUT / f'{MODEL_NAME}.step'), 'could not write the STEP assembly')


def pictures():
    """The views and sections tools/cad/render.py draws for the guide."""
    face, back, base = build_face(), build_back(), build_base()
    green, grey = "#3F7356", "#8B9096"
    inside = [*((b, green) for b in board()), (head(), grey), *((c, grey) for c in cable())]
    standing = [(base, BLACK), (SLAB * back, BLACK), (SLAB * face, WHITE)]
    backdrop = (0.80, 0.82, 0.83)
    lift = Pos(0, 0, 30)
    out = Pos(0, 0, 34) * swing(14)
    apart = [(base, BLACK), (lift * SLAB * back, BLACK),
             *((lift * SLAB * out * piece, colour) for piece, colour in [(face, WHITE), *inside])]
    views = [
        {"name": "assembled.png", "parts": standing, "eye": (-130, -300, 120), "focal": (0, 12, 20),
         "paper": backdrop, "zoom": 1.2},
        {"name": "front.png", "parts": standing, "eye": (0, -300, 300 * TAN), "focal": (0, 8, 24),
         "paper": backdrop, "zoom": 1.25, "size": (1300, 700)},
        {"name": "rear.png", "parts": standing + [(SLAB * c, grey) for c in cable()],
         "eye": (170, 260, 140), "focal": (0, 12, 20), "paper": backdrop, "zoom": 1.2},
        {"name": "assembly-view.png", "parts": apart, "eye": (-230, -190, 200), "focal": (0, -6, 40),
         "paper": backdrop, "size": (1100, 1000), "zoom": 1.05},
    ]

    def at(u, v, w):
        point = (SLAB * Pos(u, v, w)).position
        return point.Y, point.Z

    parts = [(base, BLACK), (SLAB * back, BLACK), (SLAB * face_body(), WHITE),
             *((SLAB * piece, colour) for piece, colour in inside)]
    mic_u, mic_v = centre(MICS[0])
    frame = {"parts": parts, "xlim": (-14, 34), "ylim": (-5, 48)}
    panels = [
        {**frame, "plane": Plane.YZ.offset(0.5), "title": "Centre: the tongue and the click",
         "notes": [("tongue hooks\nunder the lip", at(0.5, IN_TOP + 0.6, -1.6), (-8, 44)),
                   ("tooth in the window;\nthe strip in front\nbows to pass it", at(0.5, IN_BOTTOM - 1, -3.0), (-6, 22)),
                   ("plinth", (22, 6), (29, 1))]},
        {**frame, "plane": Plane.YZ.offset(mic_u), "title": "Right: a microphone",
         "notes": [("dots through into\na chamber sealed\nagainst the board", at(mic_u, mic_v, -2.8), (-7, 30)),
                   ("board", at(mic_u, -8, PCB_FRONT - 0.7), (28, 22))]},
        {**frame, "plane": Plane.YZ.offset(CABLE_X), "title": "Left: the plug and the cable",
         "notes": [("right-angle plug\n(an allowance)", at(CABLE_X, PLUG_V, PLUG_W), (-6, 42)),
                   ("cable bends back\nout of its window", at(CABLE_X, CABLE_V, BACK_OUT - 4), (24, 0))]},
    ]
    return {"views": views, "sections": [{"name": "sections.png", "panels": panels}]}


def main():
    plain, back, base = face_body(), build_back(), build_base()
    check_solids(face=plain, back=back, base=base)
    check_contents(plain, back, base)
    bow = check_swing(plain, back)
    check_threading(back)
    check_hold(plain, back, base)
    balance = check_details(plain, back, base)
    face = build_face()
    check_solids(face=face)
    width, height, depth = 2 * HALF_OUT, TOP_OUT - BOTTOM_OUT, -BACK_OUT
    print(f'slab {width:.1f} x {height:.1f} x {depth:.2f} mm; {len(dots())} dots, {sum(t for *_, t in dots())} through; '
          f'the strip bows {bow:.2f} mm for the tooth; '
          f'balance {balance - BASE_FRONT:.1f} mm behind the front of a {BASE_BACK - BASE_FRONT:.1f} mm plinth; '
          f'corner wall {corner_wall():.2f} mm')
    export([
        PrintPart('face', SLAB * face, Rot(180, 0, 0) * SLAB.inverse(), WHITE),
        PrintPart('back', SLAB * back, Pos(0, 0, -BACK_OUT) * SLAB.inverse(), BLACK),
        PrintPart('plinth', base, Location(), BLACK),
    ])


if __name__ == '__main__':
    main()
