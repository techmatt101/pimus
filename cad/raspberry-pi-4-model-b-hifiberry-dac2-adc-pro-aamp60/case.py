# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0"]
# ///
"""Three-part enclosure for Raspberry Pi 4 Model B, DAC2 ADC Pro and AAmp60.

The stepped port carrier rocks into the tub on two toes and snaps into a
window in the rear wall. A flat, vented lid hooks into the carrier and snaps
into a slot in the tub, and comes off with the carrier and its cables in place.

Running it builds the three parts, checks that they fit, go together and hold,
and writes the STLs and the STEP assembly to models/.
"""
from math import radians, tan
from pathlib import Path
from typing import NamedTuple

from build123d import (
    Align, Axis, Box, Color, Compound, Cylinder, Location, Plane, Polygon, Pos, Rot, Shape,
    SlotOverall, export_step, export_stl, extrude, fillet,
)

OUT = Path(__file__).resolve().parent / "models"
MODEL_NAME = "raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60"


# ---------------------------------------------------------------- dimensions
#
# X runs towards Ethernet, Y towards the GPIO header, and Z up from the tray.
# The origin in XY is the Pi's microSD-end corner on the USB-C edge.
#
# Two grids keep the slicer from rounding a fit. The tub prints floor down, so
# its heights are multiples of the 0.2 mm layer. The carrier prints port wall
# down, so its Y positions are multiples of 0.2 mm measured from PORT_FACE.
# Thin walls in either part are multiples of the 0.42 mm line.
LINE = 0.42
WALL = 4 * LINE
FLOOR = 1.6

# The board stack: each board's underside and length, and the four screws.
PI_BOTTOM = 8
PI_TOP = PI_BOTTOM + 1.6
DAC_BOTTOM = PI_TOP + 12
AMP_BOTTOM = PI_BOTTOM + 29
BOARD_THICKNESS = 1.6
BOARDS = ((PI_BOTTOM, 85), (DAC_BOTTOM, 65), (AMP_BOTTOM, 65))
PI_HOLES = [(x, y) for x in (3.5, 61.5) for y in (3.5, 52.5)]
BOSS_RADIUS = 3.2
SCREW_HOLE_RADIUS = 1.45
SCREW_HEAD_RADIUS = 2.65
SCREW_HEAD_DEPTH = 2

# The outline.
SD_OUTSIDE, USB_OUTSIDE = -4.8, 88.4
POST_FRONT = -4.8
REAR_OUTSIDE = 56 + 4.8
REAR_INSIDE = REAR_OUTSIDE - WALL
MID_Y = 28
CORNER_RADIUS = 5.0
PANEL_LEFT, PANEL_RIGHT = 1.4, 62.85
FRAME_GAP = 0.28

# The port wall. Its inner face stops 0.6 mm inside the board edge, and steps
# back to BOARD_STEP where a board edge passes.
PORT_FACE, PORT_BACK = -1.0, 0.6
BOARD_STEP = -0.3
SILL_STOP = PORT_BACK + 0.1        # the sill face the carrier closes against
BOSS_POCKET = -0.3                 # the wall steps back here for the two front bosses
WALL_FRONT = PORT_BACK + 0.2       # the tub's wall ends stay clear of that stop

CEILING = PI_BOTTOM + 43 + 5
CASE_TOP = CEILING + 1.6
DECK_BOTTOM = 30.0
DECK_TOP = DECK_BOTTOM + WALL

# The lower body is the full outline. At the USB end the post rises flush
# with the top of the deck, so the corner has one flat top. The deck has to
# ride over it as the carrier rocks in, which is a squeeze on purpose: the
# deck then sits behind the post and holds the carrier in. At the microSD end
# the post stops at a flat ledge, under the panel's wing; above the ledges the
# front of the case is the carrier's port face, so the lid overhangs nothing.
# Behind the port face the tub stops 0.2 mm under the deck.
LEDGE = 29.4
WING_BOTTOM = DECK_BOTTOM
UNDER_DECK = DECK_BOTTOM - 0.2
DECK_LEAD_IN = 0.8
TOWER_RADIUS = 3.4

# Above the ledge the panel widens over the microSD-end post to where the
# case's corner starts to round, and laps in front of the tub's corner block.
WING_LEFT = SD_OUTSIDE + TOWER_RADIUS
WING_BACK = PORT_BACK + 0.2

# The AAmp60 height comes from the photographed stack, and the terminal
# positions from a photo of the first print through the speaker windows.
TERMINAL_FACE = 67.2
SPEAKER_INSIDE = TERMINAL_FACE - WALL
SPEAKER_Y = (27.0, 32.1, 39.7, 44.8)
SPEAKER_WINDOW_MARGIN = 3.0
WIRE_Z = PI_BOTTOM + 35.6
TERMINAL_SCREW_X = TERMINAL_FACE - 7.1
TOWER_CORNER_X = TERMINAL_FACE - TOWER_RADIUS


class Opening(NamedTuple):
    """A rounded rectangle through the port wall, centred on (x, z)."""
    x: float
    z: float
    width: float
    height: float
    radius: float


class EndPort(NamedTuple):
    """A socket window in the USB end wall, centred on y, above the Pi."""
    y: float
    width: float
    height: float


# Side view registered against the Pi edge and the 58 mm mounting pitch.
DC_X = 12.4
DC_AXIS_Z = 47.2
RCA_Z = DAC_BOTTOM + 9.69 - 1.0
RCA_X = (34.29, 51.435)
PI_AV_X = 54.0
PI_USB_C = Opening(11.2, 11.25, 10.5, 4.8, 1.45)
PI_HDMI = (Opening(26.0, 11.3, 8.4, 4.7, 0.85), Opening(39.5, 11.3, 8.4, 4.7, 0.85))
DAC_INPUT = Opening(17.018, DAC_BOTTOM + 4.15, 10.2, 7.3, 1.1)
DC_JACK = Opening(DC_X, 46.35, 11.0, 12.0, 1.05)
END_PORTS = (EndPort(9, 16.4, 16.0), EndPort(27, 16.4, 16.0), EndPort(45.75, 17.8, 13.5))
END_WINDOW_BOTTOM = PI_TOP - 0.8

# The panel rocks about its two lower toes. The first toe locates the panel
# along X; the second has more room for the printed pitch to vary.
PANEL_FOOT = 5.8
SILL_TOP = PANEL_FOOT - 0.25
PIVOT_Y = (PORT_FACE + PORT_BACK) / 2
TOE_X = (14, 46)
TOE_FIT = (0.18, 0.43)
TOE_WIDTH = 7.2
TOE_BOTTOM = 2.6
ENTRY_ANGLE = 45
CARRIER_REAR = 58.8

# The catches are sized and shaped for a printer. Each one reaches about
# 1.4 mm past the edge it holds, so a rounded corner or a short tooth still
# leaves most of it, and none has a face that prints as a ledge over thin air:
# a holding face is a 45 degree slope, a bridge, or a wall in its part's print.
# Nothing thin bends. A tooth is rigid and the wall it passes gives way, where
# the wall has a long free edge.
#
# The carrier's tooth is the top of its print, so its faces print as walls and
# its top can be square. It snaps into a window near the free corner of the
# tall rear wall, above the tallest part on the amplifier.
CARRIER_TOOTH_X = (56.5, 62.5)
CARRIER_WINDOW_X = (56.2, 62.8)
CARRIER_WINDOW_Z = (51.0, 54.0)
CARRIER_TOOTH_TIP = REAR_OUTSIDE - 0.2
CARRIER_TOOTH_TOP = CARRIER_WINDOW_Z[1] - 0.35

# The lid's tooth snaps under the strip of wall above a slot in the microSD
# end, and the end wall bows out to let it. The tooth's holding face and the
# strip's inner edge are matching 45 degree ramps: the lid prints roof down,
# so a square face here would be a ledge printed in the air.
LID_TOOTH_Y = (22.0, 38.0)
LID_SLOT_Y = (21.5, 38.5)
LID_SLOT_Z = (50.4, 54.0)
LID_SLOT_RAMP = 1.0
LID_TOOTH_REACH = 1.4
LID_TOOTH_LEG = SD_OUTSIDE + WALL + 0.25
LID_TOOTH_TIP = SD_OUTSIDE + WALL - LID_TOOTH_REACH
LID_TOOTH_LEAD = 30

# The lid's two hooks are wedges as well. Each sits under a 45 degree lintel
# in the carrier's speaker wall, where x + z is HOOK_SEAT. A wedge only lets
# go if the lid slides back, and two pegs stop that at the stiff corners of
# the microSD end.
HOOK_Y = (12.0, 39.0)
HOOK_WIDTH = 10.0
HOOK_SEAT = SPEAKER_INSIDE + 54.9
RAMP_GAP = 0.07
LID_PEG_X = SD_OUTSIDE + WALL + 0.3
LID_PEG_Y = (PORT_FACE + TOWER_RADIUS + 0.25, 52.6)
LID_TILT = 6.5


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


def along_y(x: float, z: float, radius: float, y0: float, y1: float) -> Shape:
    return Pos(x, y0, z) * Rot(-90, 0, 0) * Cylinder(
        radius, y1 - y0, align=(Align.CENTER, Align.CENTER, Align.MIN))


def yz(x: float, width: float, points) -> Shape:
    """A profile drawn in Y and Z, extruded `width` along X from x."""
    profile = Plane.YZ * Polygon(*points, align=None)
    return Pos(x, 0, 0) * extrude(profile, amount=width, dir=(1, 0, 0))


def xz(y: float, depth: float, points) -> Shape:
    """A profile drawn in X and Z, extruded `depth` along Y from y."""
    profile = Plane.XZ * Polygon(*points, align=None)
    return Pos(0, y, 0) * extrude(profile, amount=depth, dir=(0, 1, 0))


def rounded(body: Shape, axis: Axis, radius: float, where=lambda _: True) -> Shape:
    """Fillet the edges of `body` along `axis` whose centres `where` picks."""
    return fillet([e for e in body.edges().filter_by(axis) if where(e.center())], radius)


def at_rear(centre) -> bool:
    return centre.Y > MID_Y


def footprint(z0: float, z1: float, front: float, inset: float = 0) -> Shape:
    """The tub in plan: square at the open port side, rounded at the rear."""
    body = block(SD_OUTSIDE + inset, USB_OUTSIDE - inset, front, REAR_OUTSIDE - inset, z0, z1)
    return rounded(body, Axis.Z, CORNER_RADIUS - inset, at_rear)


def walls(z0: float, z1: float) -> Shape:
    inside = footprint(z0 - 1, z1 + 1, WALL_FRONT - 5, WALL)
    return footprint(z0, z1, WALL_FRONT) - inside


def plan(end: float, front: float, radius: float, z0: float, z1: float) -> Shape:
    """An outline in plan, rounded at the rear and by `radius` at the port side."""
    body = rounded(block(SD_OUTSIDE, end, front, REAR_OUTSIDE, z0, z1), Axis.Z, CORNER_RADIUS, at_rear)
    return rounded(body, Axis.Z, radius, lambda centre: centre.Y < MID_Y)


def deck_plate(x0: float, z0: float) -> Shape:
    """The deck over the USB end, rounded at its free rear corner."""
    body = block(x0, USB_OUTSIDE, PORT_FACE, REAR_OUTSIDE, z0, DECK_TOP)
    return rounded(body, Axis.Z, CORNER_RADIUS,
                   lambda centre: centre.X > USB_OUTSIDE - 1 and at_rear(centre))


def envelope() -> Shape:
    """The outside of the closed case. Each part is trimmed to it."""
    # The full outline up to the ledge, and up to the deck top at the USB
    # end, then the tower at the port face and the deck beside it.
    below_ledge = plan(USB_OUTSIDE, POST_FRONT, CORNER_RADIUS, -1, LEDGE)
    usb_end = plan(USB_OUTSIDE, POST_FRONT, CORNER_RADIUS, -1, DECK_TOP) & block(
        PANEL_RIGHT, USB_OUTSIDE + 1, POST_FRONT - 1, REAR_OUTSIDE + 1, -2, DECK_TOP + 1)
    tower = plan(TERMINAL_FACE, PORT_FACE, TOWER_RADIUS, -1, CASE_TOP + 1)
    deck = deck_plate(PANEL_RIGHT - 1, DECK_BOTTOM - 1)
    return below_ledge + usb_end + tower + deck


def trim(part: Shape) -> Shape:
    return single_solid(part.intersect(envelope()), 'the trimmed part')


def front_holes():
    """The two screw holes whose bosses reach the port wall."""
    return [(x, y) for x, y in PI_HOLES if y - BOSS_RADIUS < SILL_STOP]


def boss(x: float, y: float) -> Shape:
    return peg(x, y, BOSS_RADIUS, FLOOR - 0.1, PI_BOTTOM)


def carrier_pose(angle: float, lift: float = 0) -> Location:
    """The carrier tilted out by `angle` about its toes, then lifted."""
    return (Pos(0, PIVOT_Y, PANEL_FOOT) * Rot(angle, 0, 0) * Pos(0, 0, lift)
            * Pos(0, -PIVOT_Y, -PANEL_FOOT))


def lid_pose(angle: float, retreat: float = 0) -> Location:
    """The lid tilted up by `angle` about its hooks, then slid back."""
    return (Pos(TERMINAL_FACE - retreat, 0, CEILING) * Rot(0, angle, 0)
            * Pos(-TERMINAL_FACE, 0, -CEILING))


# ---------------------------------------------------------------- tub

def build_tub() -> Shape:
    body = tray() + tall_walls() + walls(FLOOR - 0.1, DECK_BOTTOM)
    body = open_port_side(body)
    body = add_front_posts(body)
    body = flare_port_mouth(body)
    body = add_sill(body)
    body = add_toe_sockets(body)
    body = shape_end_ports(body)
    body = open_microsd_window(body)
    body = cut_wall_vents(body)
    body = cut_catch_openings(body)
    body = add_buttress(body)
    return trim(body)


def tray() -> Shape:
    body = footprint(0, FLOOR, SILL_STOP)
    # Relieve the first layers under the stop so their flare cannot hold the
    # carrier off the sill.
    body -= yz(SD_OUTSIDE - 1, USB_OUTSIDE - SD_OUTSIDE + 2, [
        (SILL_STOP - 1, -1), (SILL_STOP + 0.4, -1), (SILL_STOP + 0.4, 0),
        (SILL_STOP, 0.4), (SILL_STOP - 1, 0.4)])
    for x, y in PI_HOLES:
        body += boss(x, y)
    slot = extrude(SlotOverall(10, 3.2, rotation=90), amount=FLOOR + 2)
    return body.cut(*[Pos(x + 1.5, y + 5, -1) * slot for x in range(9, 80, 7) for y in (9, 23, 37)])


def tall_walls() -> Shape:
    """The walls that rise to the lid, everywhere but under the deck."""
    beside_deck = block(SD_OUTSIDE - 1, TERMINAL_FACE - 0.3, -5, REAR_OUTSIDE + 1, 0, CASE_TOP)
    return single_solid(walls(FLOOR - 0.1, CEILING).intersect(beside_deck), 'the tall walls')


def open_port_side(body: Shape) -> Shape:
    # Nothing of the tub passes the stop but the two front bosses, which
    # need their full wall around the screw head. Each stands on a tongue of
    # floor and enters a pocket in the port wall.
    body -= block(SD_OUTSIDE - 1, USB_OUTSIDE + 1, -20, SILL_STOP, -1, CASE_TOP)
    for x, y in front_holes():
        body += boss(x, y)
        edge = y - BOSS_RADIUS
        body += yz(x - 3.3, 6.6, [(edge + 0.4, 0), (SILL_STOP + 0.1, 0), (SILL_STOP + 0.1, FLOOR),
                                  (edge, FLOOR), (edge, 0.4)])
    for x, y in PI_HOLES:
        body -= peg(x, y, SCREW_HOLE_RADIUS, -1, PI_BOTTOM + 1)
        body -= peg(x, y, SCREW_HEAD_RADIUS, -1, SCREW_HEAD_DEPTH)
    return body


def add_front_posts(body: Shape) -> Shape:
    # The envelope stops the microSD-end post at the ledge and the USB-end
    # post at the deck top. The corner behind the microSD-end post is solid
    # so the tower's radius has a wall to cut. The post at the USB end is
    # solid back to the board line, so nothing shows past the panel's edge.
    body += block(SD_OUTSIDE, USB_OUTSIDE, POST_FRONT, SILL_STOP + 0.1, 0, FLOOR)
    body += block(SD_OUTSIDE, PANEL_LEFT - FRAME_GAP, POST_FRONT, -0.35, 0, CEILING)
    body += block(SD_OUTSIDE, SD_OUTSIDE + WALL, POST_FRONT, WALL_FRONT + 0.2, 0, CEILING)
    body += block(SD_OUTSIDE, -0.4, PORT_FACE, PORT_FACE + TOWER_RADIUS, 0, CEILING)
    body += block(PANEL_RIGHT + FRAME_GAP, USB_OUTSIDE, POST_FRONT, BOARD_STEP, 0, UNDER_DECK)
    body += block(PANEL_RIGHT + FRAME_GAP, USB_OUTSIDE, POST_FRONT, PORT_FACE, 0, DECK_TOP)
    body += block(USB_OUTSIDE - WALL, USB_OUTSIDE, POST_FRONT, WALL_FRONT + 0.2, 0, DECK_BOTTOM)
    # Under the front of the deck the walls stop short of it.
    body -= block(PANEL_RIGHT, USB_OUTSIDE + 1, PORT_FACE, WALL_FRONT + 0.1, UNDER_DECK, DECK_BOTTOM + 1)
    # Above the ledge the panel's wing takes the front of the microSD-end
    # corner, and the tub's corner block stands behind it.
    body -= block(WING_LEFT - FRAME_GAP, PANEL_LEFT, PORT_FACE - 1, WING_BACK, UNDER_DECK, CEILING + 1)
    return body


def flare_port_mouth(body: Shape) -> Shape:
    # Flare the two inner jambs toward the exterior to clear plug shoulders.
    left, right = PANEL_LEFT - FRAME_GAP, PANEL_RIGHT + FRAME_GAP
    mouth = Polygon((left - 0.75, POST_FRONT - 0.1), (right + 0.75, POST_FRONT - 0.1),
                    (right, PORT_FACE - 0.1), (left, PORT_FACE - 0.1), align=None)
    return body - Pos(0, 0, FLOOR + 0.05) * extrude(mouth, amount=CEILING, dir=(0, 0, 1))


def add_sill(body: Shape) -> Shape:
    # The outside sill hides the two open-bottom sockets. It runs into the
    # post at each end, under the flare.
    left, right = PANEL_LEFT - 1.3, PANEL_RIGHT + 1.3
    top = SILL_TOP
    body += block(left, right, POST_FRONT, POST_FRONT + WALL, 0, top)
    body += yz(left, PANEL_RIGHT - PANEL_LEFT + 2.6, [
        (POST_FRONT + WALL - 0.24, FLOOR + 0.45), (PORT_FACE - 0.18, top), (POST_FRONT + WALL - 0.24, top)])
    return body


def add_toe_sockets(body: Shape) -> Shape:
    for x, fit in zip(TOE_X, TOE_FIT, strict=True):
        half = TOE_WIDTH / 2 + fit
        body += block(x - half, x + half, POST_FRONT + WALL - 0.1, PORT_FACE - 0.2, FLOOR - 0.1, 4.4)
        body += block(x - 5.1, x + 5.1, PORT_FACE + 0.2, 3.8, FLOOR - 0.1, PANEL_FOOT - 0.9)
        body -= yz(x - half, 2 * half, [
            (PORT_FACE - 0.2, -1), (3.25, -1), (3.25, 3.9),
            (PORT_BACK + 0.2, 6.35), (PORT_BACK + 0.2, 8), (PORT_FACE - 0.2, 8)])
        for lo, hi in ((x - 5.1, x - half), (x + half, x + 5.1)):
            body += block(lo, hi, PIVOT_Y + 0.1, 1.5, FLOOR - 0.1, PANEL_FOOT)
            body += block(lo, hi, PORT_BACK + 0.2, 1.5, PANEL_FOOT - 0.1, PANEL_FOOT + 0.65)
    return body


def shape_end_ports(body: Shape) -> Shape:
    # Chamfer the upper corners to shorten the bridges across the windows.
    for port in END_PORTS:
        a, b = port.y - port.width / 2, port.y + port.width / 2
        top = PI_TOP + port.height + 0.8
        body -= yz(84, USB_OUTSIDE - 83, [
            (a, END_WINDOW_BOTTOM), (b, END_WINDOW_BOTTOM), (b, top),
            (b - 1.2, top + 1.2), (a + 1.2, top + 1.2), (a, top)])
    return body


def open_microsd_window(body: Shape) -> Shape:
    # Open the window to the underside so fingers can pinch the card through
    # the flat wall. Chamfer the top corners to shorten the bridge.
    return body - yz(SD_OUTSIDE - 1, 1.8 - SD_OUTSIDE + 1, [
        (16, -1), (40, -1), (40, 9.4), (37.8, 11.6), (18.2, 11.6), (16, 9.4)])


def cut_wall_vents(body: Shape) -> Shape:
    end_vent = extrude(Plane.YZ * SlotOverall(16, 3.2, rotation=90), amount=WALL + 2, dir=(1, 0, 0))
    rear_vent = extrude(Plane.XZ * SlotOverall(10, 3.2, rotation=90), amount=WALL + 2, dir=(0, 1, 0))
    return body.cut(*[Pos(SD_OUTSIDE - 1, y, 27.2) * end_vent for y in range(12, 48, 7)],
                    *[Pos(x + 1.5, REAR_INSIDE - 1, 12) * rear_vent for x in range(1, 80, 6)])


def cut_catch_openings(body: Shape) -> Shape:
    # The lid's slot and the carrier's window. Each top edge is a bridge. The
    # inner edge of the strip above the slot is the ramp the lid's tooth
    # sits against.
    inside, slot_top = SD_OUTSIDE + WALL, LID_SLOT_Z[1]
    body -= rounded(block(SD_OUTSIDE - 1, inside + 1, *LID_SLOT_Y, *LID_SLOT_Z), Axis.X, 0.6)
    body -= xz(LID_SLOT_Y[0], LID_SLOT_Y[1] - LID_SLOT_Y[0], [
        (inside + 0.1, slot_top - 0.1), (inside - LID_SLOT_RAMP, slot_top - 0.1),
        (inside - LID_SLOT_RAMP, slot_top), (inside, slot_top + LID_SLOT_RAMP),
        (inside + 0.1, slot_top + LID_SLOT_RAMP)])
    window = block(*CARRIER_WINDOW_X, REAR_INSIDE - 1, REAR_OUTSIDE + 1, *CARRIER_WINDOW_Z)
    return body - rounded(window, Axis.Y, 0.6)


def add_buttress(body: Shape) -> Shape:
    # A buttress stiffens the free end of the tall rear wall and laps the
    # inside of the carrier's speaker wall, closing the corner between them.
    # It stands outside the board edge.
    lap = SPEAKER_INSIDE - 0.25
    return body + block(lap - 3 * LINE, lap, REAR_INSIDE - 2.5, REAR_INSIDE + 0.1, FLOOR - 0.1, 47.8)


# ---------------------------------------------------------------- carrier

def build_carrier() -> Shape:
    part = carrier_blank()
    part = cut_deck_lead_in(part)
    part = round_tower_corner(part)
    part += carrier_tooth()
    part = cut_lid_lip_seat(part)
    part = add_toes(part)
    part = clear_boards(part)
    part = cut_port_openings(part)
    part = cut_speaker_windows(part)
    part = cut_hook_windows(part)
    return trim(part)


def carrier_blank() -> Shape:
    # The deck and the central panel both start on the same print-bed plane.
    # Along the bottom the front of the panel comes down to the sill, so no
    # gap shows under the ports.
    panel = block(PANEL_LEFT, PANEL_RIGHT, PORT_FACE, PORT_BACK, PANEL_FOOT, CEILING)
    panel += block(PANEL_LEFT, PANEL_RIGHT, PORT_FACE, PIVOT_Y - 0.2, SILL_TOP + 0.05, PANEL_FOOT + 0.1)
    panel += block(WING_LEFT, PANEL_LEFT + 0.15, PORT_FACE, PORT_BACK, WING_BOTTOM, CEILING)
    panel += block(PANEL_RIGHT - 0.15, TERMINAL_FACE, PORT_FACE, PORT_BACK, DECK_BOTTOM, CEILING)
    deck = deck_plate(TERMINAL_FACE - 0.1, DECK_BOTTOM)
    speaker_wall = block(SPEAKER_INSIDE, TERMINAL_FACE, PORT_FACE, CARRIER_REAR, DECK_BOTTOM, CEILING)
    return panel + deck + speaker_wall


def cut_deck_lead_in(part: Shape) -> Shape:
    # A 45 degree lead-in under the front edge of the deck, hidden behind
    # the USB-end post, rides the deck up over the post as it goes in. It
    # stops short of the end face, so it does not show there.
    lead = DECK_LEAD_IN
    return part - yz(PANEL_RIGHT - 0.2, USB_OUTSIDE - 0.8 - PANEL_RIGHT + 0.2, [
        (PORT_FACE - 0.1, DECK_BOTTOM - 0.1), (PORT_FACE + lead + 0.1, DECK_BOTTOM - 0.1),
        (PORT_FACE - 0.1, DECK_BOTTOM + lead + 0.1)])


def round_tower_corner(part: Shape) -> Shape:
    # Carry both skins around the rounded corner above the deck.
    x, y = TOWER_CORNER_X, PORT_FACE + TOWER_RADIUS
    quadrant = block(x, TERMINAL_FACE, PORT_FACE, y, DECK_TOP, CEILING)
    skin = (peg(x, y, TOWER_RADIUS, DECK_TOP, CEILING)
            - peg(x, y, TOWER_RADIUS - (PORT_BACK - PORT_FACE), DECK_TOP - 0.1, CEILING + 0.1))
    return (part - quadrant) + (skin & quadrant)


def carrier_tooth() -> Shape:
    # A wedge grows off the inside of the speaker wall at 45 degrees in the
    # carrier's print and carries the tooth on its last layers. The square
    # top face holds under the strip above the window.
    lo, hi = CARRIER_TOOTH_X
    side, foot = SPEAKER_INSIDE + 0.1, CARRIER_WINDOW_Z[0] + 0.6
    wedge = Polygon((side, CARRIER_REAR - 0.2 - (side - lo)), (lo, CARRIER_REAR - 0.2),
                    (lo, CARRIER_REAR), (side, CARRIER_REAR), align=None)
    tooth = yz(lo, hi - lo, [
        (CARRIER_REAR - 0.1, foot), (CARRIER_REAR, foot), (CARRIER_TOOTH_TIP, foot + 1.0),
        (CARRIER_TOOTH_TIP, CARRIER_TOOTH_TOP), (CARRIER_REAR - 0.1, CARRIER_TOOTH_TOP)])
    return Pos(0, 0, foot) * extrude(wedge, amount=3.6, dir=(0, 0, 1)) + tooth


def cut_lid_lip_seat(part: Shape) -> Shape:
    # The lid's front lip sits in this bevel and holds the top of the panel.
    return part - yz(WING_LEFT - 1, TOWER_CORNER_X - WING_LEFT + 1, [
        (PORT_FACE - 0.5, CEILING - 1.5), (PORT_FACE + 1.0, CEILING),
        (PORT_FACE + 1.0, CEILING + 1), (PORT_FACE - 0.5, CEILING + 1)])


def add_toes(part: Shape) -> Shape:
    for x in TOE_X:
        part += block(x - TOE_WIDTH / 2, x + TOE_WIDTH / 2, PORT_FACE, PORT_BACK,
                      TOE_BOTTOM, PANEL_FOOT + 0.1)
    return part


def clear_boards(part: Shape) -> Shape:
    # Step the wall back where the three board edges pass behind it.
    for z, length in BOARDS:
        part -= block(-0.4, length + 0.4, BOARD_STEP, PORT_BACK + 1, z - 0.4, z + 2.1)
    # Past the DAC the wall runs beside a stretch of the Pi with low parts
    # near its edge, so it clears those too.
    (_, pi_length), (_, dac_length), _ = BOARDS
    part -= block(dac_length, pi_length + 0.4, BOARD_STEP, PORT_BACK + 1, PI_BOTTOM - 0.4, PI_TOP + 2.4)
    for x, _ in front_holes():
        part -= block(x - 3.7, x + 3.7, BOSS_POCKET, PORT_BACK + 1, -1, PI_BOTTOM + 0.4)
    return part


def through_wall(opening: Opening) -> Shape:
    x, z, width, height, radius = opening
    cutter = block(x - width / 2, x + width / 2, PORT_FACE - 1, PORT_BACK + 1, z - height / 2, z + height / 2)
    return rounded(cutter, Axis.Y, radius)


def cut_port_openings(part: Shape) -> Shape:
    # Each opening is a close fit at the face, with a rebate behind it for
    # the connector's housing.
    for opening in (PI_USB_C, *PI_HDMI):
        part -= through_wall(opening)
    part -= along_y(PI_AV_X, PI_TOP + 3, 4.1, PORT_FACE - 1, PORT_BACK + 1)
    part -= through_wall(DAC_INPUT)
    part -= block(10.55, 23.48, -0.25, PORT_BACK + 1, 21.85, 29.4)
    for x in RCA_X:
        slot = Pos(x, PORT_BACK + 1, RCA_Z + 1) * Rot(90, 0, 0) * SlotOverall(11.7, 9.7, rotation=90)
        part -= extrude(slot, amount=PORT_BACK - PORT_FACE + 2, dir=(0, -1, 0))
        part -= block(x - 5.5, x + 5.5, -0.67, PORT_BACK + 1, 20.8, 36.8)
    part -= through_wall(DC_JACK)
    return part


def cut_speaker_windows(part: Shape) -> Shape:
    # One window for each two-pole terminal block.
    for first, second in (SPEAKER_Y[:2], SPEAKER_Y[2:]):
        margin = SPEAKER_WINDOW_MARGIN
        window = block(SPEAKER_INSIDE - 1, TERMINAL_FACE + 1, first - margin, second + margin,
                       WIRE_Z - 4.3, WIRE_Z + 4.3)
        part -= rounded(window, Axis.X, 1.8)
    return part


def cut_hook_windows(part: Shape) -> Shape:
    # Closed windows locate the hooks along Y. The lintel over each one
    # slopes down towards the outside, to sit on the hook's wedge.
    inside, outside = SPEAKER_INSIDE - 0.2, TERMINAL_FACE + 1
    for y in HOOK_Y:
        part -= xz(y - 0.3, HOOK_WIDTH + 0.6, [
            (inside, 52.0), (outside, 52.0), (outside, HOOK_SEAT - outside), (inside, HOOK_SEAT - inside)])
    return part


# ---------------------------------------------------------------- lid

def build_lid() -> Shape:
    return (lid_plate() + lid_tooth()).cut(*lid_vents())


def lid_plate() -> Shape:
    """The lid without its tooth or vents: everything the checks hold rigid."""
    roof = plan(TERMINAL_FACE, PORT_FACE, TOWER_RADIUS, CEILING, CASE_TOP)
    # A 45 degree lip under the front edge sits in the bevel on the panel.
    roof += yz(WING_LEFT + 0.1, TOWER_CORNER_X - WING_LEFT - 0.3, [
        (PORT_FACE, CEILING + 0.1), (PORT_FACE, CEILING - 0.8),
        (PORT_FACE + 0.8, CEILING), (PORT_FACE + 0.8, CEILING + 0.1)])
    # The peg behind the microSD-end post ties the lid to the tub, so the lid
    # holds the top of the carrier back as well as down. It and the peg at
    # the rear corner stop the lid sliding back off its hooks.
    for y in LID_PEG_Y:
        roof += block(LID_PEG_X, -0.7, y, y + 1.6, CEILING - 2.4, CEILING + 0.1)
    for y in HOOK_Y:
        roof += hook(y)
    return roof


def hook(y: float) -> Shape:
    wedge = HOOK_SEAT - RAMP_GAP
    return xz(y, HOOK_WIDTH, [
        (64.5, CEILING + 0.1), (63.15, CEILING + 0.1), (63.65, 52.35), (66.65, 52.35), (66.95, 52.65),
        (66.95, wedge - 66.95), (65.32, wedge - 65.32), (65.32, 55.38)])


def lid_tooth() -> Shape:
    # The leg is rigid and thickens towards the lid. The upper face is a
    # 45 degree ramp that sits against the ramp on the strip. The longer
    # lower ramp leads the tooth past the top of the wall.
    lo, hi = LID_TOOTH_Y
    leg, tip_x = LID_TOOTH_LEG, LID_TOOTH_TIP
    reach = leg - tip_x
    root = LID_SLOT_Z[1] + LID_SLOT_RAMP + leg - (SD_OUTSIDE + WALL) - RAMP_GAP
    tip = root - reach
    foot = tip - 0.4 - reach / tan(radians(LID_TOOTH_LEAD))
    return xz(lo, hi - lo, [
        (leg, CEILING + 0.1), (leg, root), (tip_x, tip), (tip_x, tip - 0.4),
        (leg, foot), (leg, foot - 0.4), (leg + 2.0, foot - 0.4), (leg + 3.4, CEILING + 0.1)])


def lid_vents():
    # The column nearest the speaker face includes the four screwdriver
    # holes, so the rows follow the terminal screws at a 5.1 mm pitch, with
    # none between the two pairs. Three rows lead up to them from the port
    # face and one follows them, so the vents stop about as far from the
    # port face as from the rear.
    rows = [SPEAKER_Y[0] - n * 5.1 for n in (3, 2, 1)] + [*SPEAKER_Y, SPEAKER_Y[-1] + 5.1]
    return [peg(TERMINAL_SCREW_X - 6.25 * column, y, 2.15, CEILING - 1, CASE_TOP + 1)
            for column in range(10) for y in rows]


# ---------------------------------------------------------------- checks

SMALLEST_CLASH = 1e-3   # mm³; anything smaller is a rounding sliver
BOW_STEP = 0.05


def clash(a: Shape, b: Shape):
    """The solids two shapes share, ignoring rounding slivers."""
    common = a.intersect(b)
    return [] if common is None else [s for s in common.solids() if s.volume > SMALLEST_CLASH]


def described(hits):
    return [str(solid.bounding_box()) for solid in hits]


def bow(strip: Shape, tooth: Shape, poses, direction) -> float:
    """How far a wall strip must move for the tooth to pass through the poses."""
    moved = 0
    for pose in poses:
        while clash(Pos(*[moved * axis for axis in direction]) * strip, pose * tooth):
            moved += BOW_STEP
    return moved


def stack():
    """The boards and the RCA barrels, as far as the carrier has to pass them."""
    boards = [block(0, length, 0, 56, z, z + BOARD_THICKNESS) for z, length in BOARDS]
    return boards + [along_y(x, RCA_Z, 4.15, -9.97, -0.67) for x in RCA_X]


def cables():
    """The plugs and wires in place, which the lid has to clear."""
    plugs = [along_y(DC_X, DC_AXIS_Z, 7, PORT_FACE - 14, PORT_FACE - 0.05)]
    plugs += [along_y(x, RCA_Z, 7, POST_FRONT - 16, PORT_FACE - 0.02) for x in RCA_X]
    return plugs + [speaker_wire(y, USB_OUTSIDE + 12) for y in SPEAKER_Y]


def speaker_wire(y: float, end: float) -> Shape:
    return block(SPEAKER_INSIDE - 0.5, end, y - 1.5, y + 1.5, WIRE_Z - 2, WIRE_Z + 2)


def check_solids(**parts):
    for name, solid in parts.items():
        require(solid.is_valid and len(solid.solids()) == 1, name, 'is not one valid solid')


def carrier_strip() -> Shape:
    """The region of rear wall the carrier's tooth bows on its way in."""
    return block(CARRIER_WINDOW_X[0] - 0.1, CARRIER_WINDOW_X[1] + 0.1, REAR_INSIDE - 0.1, REAR_OUTSIDE + 0.1,
                 CARRIER_WINDOW_Z[1] - 0.05, CEILING + 0.1)


def lid_strip() -> Shape:
    """The region of end wall the lid's tooth bows on its way in."""
    return block(SD_OUTSIDE - 0.1, SD_OUTSIDE + WALL + 0.1, LID_SLOT_Y[0] - 0.1, LID_SLOT_Y[1] + 0.1,
                 LID_SLOT_Z[1] - 0.05, CEILING + 0.1)


def post_top() -> Shape:
    """The top of the USB-end post, which the deck squeezes past."""
    return block(PANEL_RIGHT, USB_OUTSIDE + 0.1, POST_FRONT - 0.1, PORT_FACE + 0.01, UNDER_DECK - 0.4, DECK_TOP + 0.1)


def check_carrier_entry(tub: Shape, carrier: Shape):
    """The carrier lowers in at its entry angle and rocks upright, past the
    tub and the boards. Only the strip its tooth bows and the top of the
    USB-end post, which its deck squeezes past, may be in the way."""
    require(not clash(carrier, tub), 'carrier and tub overlap when closed')
    fixed = tub - carrier_strip() - post_top()
    poses = [(ENTRY_ANGLE, lift) for lift in (80, 65, 50, 35, 20, 12, 8, 6, 4, 2, 1)]
    poses += [(step / 2, 0) for step in range(2 * ENTRY_ANGLE, -1, -1)]
    obstacles = [('tub', fixed), *enumerate(stack())]
    for angle, lift in poses:
        moving = carrier_pose(angle, lift) * carrier
        for name, other in obstacles:
            hits = clash(moving, other)
            require(not hits, 'carrier entry', angle, lift, name, described(hits))


def check_carrier_tooth(tub: Shape) -> float:
    """The rear wall gives enough, but not too much, for the carrier's tooth."""
    tooth = carrier_tooth()
    lintel = single_solid(tub.intersect(carrier_strip()), 'the rear wall over the carrier window')
    snap_in = bow(lintel, tooth, [carrier_pose(step / 10) for step in range(40, 0, -1)], (0, 1, 0))
    require(1.0 <= snap_in <= 1.8, 'rear snap', snap_in)
    require(tooth.bounding_box().min.Z > AMP_BOTTOM + 14, 'catch reaches down to the amplifier')
    # It still catches printed 0.3 mm short and 0.2 mm to one side.
    for offset in (Pos(), Pos(0.2, -0.3, 0)):
        require(clash(carrier_pose(1.0) * offset * tooth, lintel), 'rear catch misses')
    return snap_in


def check_squeeze(tub: Shape, carrier: Shape) -> float:
    """How far the front of the deck lifts to pass the top of the USB-end
    post as the carrier rocks upright."""
    post = single_solid(tub.intersect(post_top()), 'the top of the USB-end post')
    deck = single_solid(carrier.intersect(
        block(PANEL_RIGHT, USB_OUTSIDE + 1, PORT_FACE - 1, 12, DECK_BOTTOM - 1, DECK_TOP + 1)), 'the front of the deck')
    rocking = [carrier_pose(step / 2) for step in range(2 * ENTRY_ANGLE, -1, -1)]
    lift = bow(post, deck, rocking, (0, 0, -1))
    require(lift <= 2.5, 'deck squeeze', lift)
    require(clash(Pos(0, -0.3, 0) * deck, post), 'the post does not hold the deck')
    return lift


def check_front(tub: Shape, carrier: Shape):
    """The toes stop the bottom of the fitted carrier moving towards the
    ports, and the panel's wing laps the tub's corner block, so the corner
    shows no gap through to the inside."""
    wing = block(WING_LEFT, PANEL_LEFT - FRAME_GAP, PORT_FACE, PORT_BACK, WING_BOTTOM, CEILING - 2)
    require(clash(Pos(0, 0.3, 0) * (carrier & wing), tub), 'the wing does not lap the corner block')
    for x in TOE_X:
        region = block(x - TOE_WIDTH / 2, x + TOE_WIDTH / 2, PORT_FACE, PORT_BACK, TOE_BOTTOM, PANEL_FOOT)
        toe = single_solid(carrier.intersect(region), f'the toe at {x}')
        require(clash(Pos(0, -0.3, 0) * toe, tub), 'front toe slides out', x)


def check_lid_path(tub: Shape, carrier: Shape):
    """The lid tilts in on its hooks, slides home and closes, past the tub,
    the carrier and the cables. The rigid tooth has to clear everything
    when pushed in by its reach."""
    plate, tooth = lid_plate(), lid_tooth()
    require(not clash(plate + tooth, tub) and not clash(plate + tooth, carrier), 'closed lid interference')
    poses = [(LID_TILT, 1.6, height) for height in (20, 15, 8, 4, 2, 1, 0.5)]
    poses += [(LID_TILT, step / 10, 0) for step in range(16, -1, -1)]
    poses += [(step / 4, 0, 0) for step in range(int(4 * LID_TILT), -1, -1)]
    wired = cables()
    for angle, retreat, lift in poses:
        pose = Pos(0, 0, lift) * lid_pose(angle, retreat)
        for name, fixed in (('tub', tub), ('carrier', carrier)):
            hits = clash(pose * plate, fixed)
            require(not hits, 'lid motion', name, angle, retreat, lift, described(hits))
        pushed = pose * Pos(LID_TOOTH_REACH + 0.1, 0, 0) * tooth
        require(not clash(pushed, tub) and not clash(pushed, carrier), 'tooth travel', angle)
        require(not any(clash(pose * plate, cable) for cable in wired), 'wired lid motion', angle)


def check_lid_tooth(tub: Shape):
    """The end wall gives enough, but not too much, for the lid's tooth, and
    has to give again to let it out."""
    tooth = lid_tooth()
    lintel = single_solid(tub.intersect(lid_strip()), 'the end wall over the lid slot')
    closing = [lid_pose(step / 20) for step in range(int(20 * LID_TILT), 0, -1)]
    snap_in = bow(lintel, tooth, closing, (-1, 0, 0))
    require(1.0 <= snap_in <= 1.8, 'lid snap', snap_in)
    # Printed 0.3 mm short, with the lid pushed 0.2 mm away, the wall still
    # has to give this much before the tooth lifts out.
    lifting = [Pos(0, 0, step / 10) for step in range(40)]
    held = bow(lintel, Pos(0.5, 0, 0) * tooth, lifting, (-1, 0, 0))
    require(held >= 0.8, 'lid tooth does not hold', held)
    return snap_in, held


def check_lid_retention(tub: Shape, carrier: Shape):
    plate = lid_plate()
    # A fitted lid cannot follow the carrier forwards, so the carrier cannot
    # rock out under it.
    require(clash(Pos(0, -0.6, 0) * plate, tub), 'lid is free to move towards the ports')
    require(clash(carrier_pose(1.2) * carrier, plate), 'carrier rocks out under the lid')
    # The hooks are wedges, so they hold for as long as the lid cannot slide
    # back. The pegs stop it within 0.5 mm, and a hook printed 0.3 mm short
    # is still under its lintel then.
    require(clash(Pos(-0.5, 0, 0) * plate, tub), 'lid is free to slide off its hooks')
    for y in HOOK_Y:
        toe = single_solid(plate.intersect(block(65.6, 67, y, y + HOOK_WIDTH, 52, 55.2)), f'the hook at {y}')
        require(clash(Pos(-0.8, 0, 1.0) * toe, carrier), 'speaker hook does not catch')
        require(not clash(Pos(-0.8, 0, 0.6) * toe, carrier), 'speaker hook check is not measuring the lintel')


def check_access(*parts: Shape):
    """A screwdriver reaches each terminal screw, each wire gets in, and the
    DC plug has room."""
    dc_plug = along_y(DC_X, DC_AXIS_Z, 7, PORT_FACE - 12, PORT_FACE - 0.05)
    for part in parts:
        for y in SPEAKER_Y:
            screwdriver = peg(TERMINAL_SCREW_X, y, 2, AMP_BOTTOM, CASE_TOP + 8)
            require(not clash(part, screwdriver), 'speaker screwdriver', y)
            require(not clash(part, speaker_wire(y, USB_OUTSIDE + 4)), 'speaker wire', y)
        require(not clash(part, dc_plug), 'case crowds the DC plug')


# ---------------------------------------------------------------- output

class PrintPart(NamedTuple):
    name: str
    solid: Shape
    print_pose: Location
    colour: str


def export(parts):
    """Write each part as it prints, and the assembly as it fits together."""
    OUT.mkdir(exist_ok=True)
    for part in parts:
        part.solid.label, part.solid.color = part.name, Color(part.colour)
        printable = part.print_pose * part.solid
        require(abs(printable.bounding_box().min.Z) < 1e-5, part.name, 'is not on the print bed')
        require(export_stl(printable, OUT / f'{part.name}.stl', tolerance=0.06), 'could not write', part.name)
    assembly = Compound(children=[part.solid for part in parts])
    require(export_step(assembly, OUT / f'{MODEL_NAME}.step'), 'could not write the STEP assembly')


def main():
    tub, carrier, lid = build_tub(), build_carrier(), build_lid()
    check_solids(tub=tub, carrier=carrier, lid=lid)
    check_carrier_entry(tub, carrier)
    rear = check_carrier_tooth(tub)
    check_front(tub, carrier)
    lift = check_squeeze(tub, carrier)
    check_lid_path(tub, carrier)
    end, held = check_lid_tooth(tub)
    check_lid_retention(tub, carrier)
    check_access(tub, carrier, lid)
    print(f'snaps: the rear wall gives {rear:.2f} mm for the carrier tooth, '
          f'the end wall {end:.2f} mm for the lid tooth ({held:.2f} mm if it prints 0.3 mm short); '
          f'the deck lifts {lift:.2f} mm to pass the USB-end post')
    export([
        PrintPart('tub', tub, Pos(), '#43605F'),
        PrintPart('port-carrier', carrier, Pos(0, 0, -PORT_FACE) * Rot(90, 0, 0), '#69847A'),
        PrintPart('clip-lid', lid, Pos(0, 0, CASE_TOP) * Rot(180, 0, 0), '#889F96'),
    ])


if __name__ == '__main__':
    main()
