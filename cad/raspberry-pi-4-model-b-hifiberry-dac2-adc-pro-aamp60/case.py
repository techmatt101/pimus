# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0"]
# ///
"""Three-part enclosure for Raspberry Pi 4 Model B, DAC2 ADC Pro and AAmp60.

The stepped port carrier rocks into the tub on two toes and snaps into a
window in the rear wall. A flat, vented lid hooks into the carrier and snaps
into a slot in the tub, and comes off with the carrier and its cables in place.
"""
from math import radians, tan
from pathlib import Path

from build123d import (
    Align, Axis, Box, Color, Compound, Cylinder, Plane, Polygon, Pos, Rot, SlotOverall,
    export_step, export_stl, extrude, fillet,
)

OUT = Path(__file__).resolve().parent / "models"
MODEL_NAME = "raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60"

# X runs towards Ethernet, Y towards the GPIO header, and Z up from the tray.
# The origin in XY is the Pi's microSD-end corner on the USB-C edge.
#
# Two grids keep the slicer from rounding a fit. The tub prints floor down, so
# its heights are multiples of the 0.2 mm layer. The carrier prints port wall
# down, so its Y positions are multiples of 0.2 mm measured from FACE. Thin
# walls in either part are multiples of the 0.42 mm line.
LINE = 0.42
WALL = 4*LINE
FLOOR = 1.6

PI_BOTTOM = 8
PI_TOP = PI_BOTTOM + 1.6
PI_HOLES = [(x, y) for x in (3.5, 61.5) for y in (3.5, 52.5)]
DAC_BOTTOM = PI_TOP + 12
AMP_BOTTOM = PI_BOTTOM + 29
BOARDS = ((PI_BOTTOM, 85), (DAC_BOTTOM, 65), (AMP_BOTTOM, 65))

# The outline and socket datum. The 0.8 mm USB recess is cut into the tub.
X0, END = -4.8, 88.4
FRONT = -4.8
PANEL_LEFT, PANEL_RIGHT = 1.4, 62.85
FRAME_GAP = 0.28
Y1 = 56 + 4.8
MID_Y = 28
END_PORTS = ((9, 16.4, 16.0), (27, 16.4, 16.0), (45.75, 17.8, 13.5))
WINDOW_BOTTOM = PI_TOP - 0.8

# The port wall. Its inner face stops 0.6 mm inside the board edge, and steps
# back to BAND where a board edge passes.
FACE, BACK = -1.0, 0.6
BAND = -0.3
STOP = BACK + 0.1          # the sill face the carrier closes against
BOSS_POCKET = -0.3          # the wall steps back here for the two front bosses
WALL_FRONT = BACK + 0.2    # the tub's wall ends stay clear of that stop

CEILING = PI_BOTTOM + 43 + 5
TOP = CEILING + 1.6
LOW_TOP = 30.0
LEDGE_TOP = LOW_TOP + WALL

# The lower body is the full outline. From the deck line up the
# front stands at the port face, so the lid overhangs nothing, and a 45 degree
# shoulder joins the two. The shoulder stays under the deck's swing.
SHOULDER = 26.0
SHOULDER_TOP = SHOULDER + FACE - FRONT
TOWER_RADIUS = 3.4

# The AAmp60 height and terminal locations come from the photographed stack.
TERMINAL_FACE = 67.2
SPEAKER_IN = TERMINAL_FACE - WALL
SPEAKER_Y = (25.7, 30.8, 40.9, 46.0)
WIRE_Z = PI_BOTTOM + 35.6
SCREW_X = TERMINAL_FACE - 7.1
CORNER_X = TERMINAL_FACE - TOWER_RADIUS

# Side view registered against the Pi edge and the 58 mm mounting pitch.
DC_X = 12.4
DC_HOUSING_Z = 46.35
DC_AXIS_Z = 47.2
RCA_Z = DAC_BOTTOM + 9.69 - 1.0
RCA_X = (34.29, 51.435)
PI_AV_X = 54.0

# The panel rocks about its two lower toes.
PANEL_FOOT = 5.8
PIVOT_Y = (FACE + BACK)/2
TOE_X = (14, 46)
TOE_WIDTH = 7.2
TOE_BOTTOM = 2.6
ENTRY_ANGLE = 45
REAR_IN = Y1 - WALL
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
CATCH_X = (56.5, 62.5)
CATCH_WINDOW_X = (56.2, 62.8)
CATCH_WINDOW_Z = (51.0, 54.0)
CATCH_TIP = Y1 - 0.2
CATCH_TOP = CATCH_WINDOW_Z[1] - 0.35

# The lid's tooth snaps under the strip of wall above a slot in the microSD
# end, and the end wall bows out to let it. The tooth's holding face and the
# strip's inner edge are matching 45 degree ramps: the lid prints roof down,
# so a square face here would be a ledge printed in the air.
SNAP_Y = (22.0, 38.0)
SNAP_SLOT_Y = (21.5, 38.5)
SNAP_SLOT_Z = (50.4, 54.0)
SNAP_RAMP = 1.0
SNAP_REACH = 1.4
SNAP_LEG = X0 + WALL + 0.25
SNAP_TIP = X0 + WALL - SNAP_REACH
SNAP_LEAD = 30
# The lid's two hooks are wedges as well. Each sits under a 45 degree lintel
# in the carrier's speaker wall, where x + z is HOOK_SEAT. A wedge only lets
# go if the lid slides back, and two pegs stop that at the stiff corners of
# the microSD end.
HINGE_Y = (12.0, 39.0)
HOOK_WIDTH = 10.0
HOOK_SEAT = SPEAKER_IN + 54.9
RAMP_GAP = 0.07
LID_STOP = X0 + WALL + 0.3
LID_TILT = 6.5


def block(x0, x1, y0, y1, z0, z1):
    return Pos(x0, y0, z0) * Box(x1-x0, y1-y0, z1-z0, align=(Align.MIN,) * 3)


def peg(x, y, radius, z0, z1):
    return Pos(x, y, z0) * Cylinder(radius, z1-z0, align=(Align.CENTER, Align.CENTER, Align.MIN))


def along_y(x, z, radius, y0, y1):
    return Pos(x, y0, z) * Rot(-90, 0, 0) * Cylinder(
        radius, y1-y0, align=(Align.CENTER, Align.CENTER, Align.MIN))


def yz(x, width, points):
    return Pos(x, 0, 0)*extrude(Plane.YZ*Polygon(*points, align=None), amount=width, dir=(1, 0, 0))


def xz(y, depth, points):
    return Pos(0, y, 0)*extrude(Plane.XZ*Polygon(*points, align=None), amount=depth, dir=(0, 1, 0))


def rounded(body, axis, radius, where=lambda edge: True):
    return fillet([e for e in body.edges().filter_by(axis) if where(e.center())], radius)


def footprint(z0, z1, front, inset=0):
    """The tub in plan: square at the open port side, 5 mm radii at the rear."""
    body = block(X0+inset, END-inset, front, Y1-inset, z0, z1)
    return rounded(body, Axis.Z, 5-inset, lambda c: c.Y > MID_Y)


def walls(z0, z1):
    return footprint(z0, z1, WALL_FRONT) - footprint(z0-1, z1+1, WALL_FRONT-5, WALL)


def through_wall(x, z, width, height, radius):
    cutter = block(x-width/2, x+width/2, FACE-1, BACK+1, z-height/2, z+height/2)
    return rounded(cutter, Axis.Y, radius)


def catch():
    # A wedge grows off the inside of the speaker wall at 45 degrees in the
    # carrier's print and carries the tooth on its last layers. The square
    # top face holds under the strip above the window.
    lo, hi = CATCH_X
    side, foot = SPEAKER_IN + 0.1, CATCH_WINDOW_Z[0] + 0.6
    wedge = Pos(0, 0, foot)*extrude(Polygon((side, CARRIER_REAR-0.2-(side-lo)), (lo, CARRIER_REAR-0.2),
                                            (lo, CARRIER_REAR), (side, CARRIER_REAR), align=None), amount=3.6, dir=(0, 0, 1))
    return wedge + yz(lo, hi-lo, [(CARRIER_REAR-0.1, foot), (CARRIER_REAR, foot), (CATCH_TIP, foot+1.0),
                                  (CATCH_TIP, CATCH_TOP), (CARRIER_REAR-0.1, CATCH_TOP)])


def snap():
    # The leg is rigid and thickens towards the lid. The upper face is a
    # 45 degree ramp that sits against the ramp on the strip. The longer
    # lower ramp leads the tooth past the top of the wall.
    lo, hi = SNAP_Y
    reach = SNAP_LEG - SNAP_TIP
    root = SNAP_SLOT_Z[1] + SNAP_RAMP + SNAP_LEG - (X0 + WALL) - RAMP_GAP
    tip = root - reach
    foot = tip - 0.4 - reach/tan(radians(SNAP_LEAD))
    return xz(lo, hi-lo, [(SNAP_LEG, CEILING+0.1), (SNAP_LEG, root), (SNAP_TIP, tip), (SNAP_TIP, tip-0.4),
                          (SNAP_LEG, foot), (SNAP_LEG, foot-0.4), (SNAP_LEG+2.0, foot-0.4),
                          (SNAP_LEG+3.4, CEILING+0.1)])


def carrier_pose(angle, lift=0):
    return Pos(0,PIVOT_Y,PANEL_FOOT)*Rot(angle,0,0)*Pos(0,0,lift)*Pos(0,-PIVOT_Y,-PANEL_FOOT)


def plan(end, front, radius, z0, z1):
    """An outline in plan: 5 mm radii at the rear, `radius` at the port side."""
    body = rounded(block(X0, end, front, Y1, z0, z1), Axis.Z, 5.0, lambda c: c.Y > MID_Y)
    return rounded(body, Axis.Z, radius, lambda c: c.Y < MID_Y)


def envelope():
    # The full outline, cut off above the plane of the shoulder,
    # then the tower at the port face and the deck beside it.
    outline = plan(END, FRONT, 5.0, -1, LEDGE_TOP) + plan(TERMINAL_FACE, FRONT, 5.0, -1, TOP+1)
    under = yz(X0-1, END-X0+2, [(FRONT-10, -5), (Y1+10, -5), (Y1+10, SHOULDER+Y1+10-FRONT),
                                (FRONT-10, SHOULDER-10)])
    deck = rounded(block(PANEL_RIGHT-1, END, FACE, Y1, LOW_TOP-1, LEDGE_TOP),
                   Axis.Z, 5.0, lambda c: c.X > END-1 and c.Y > MID_Y)
    return outline.intersect(under).solids()[0] + plan(TERMINAL_FACE, FACE, TOWER_RADIUS, -1, TOP+1) + deck


def tub():
    tray = footprint(0, FLOOR, STOP)
    # Relieve the first layers under the stop so their flare cannot hold the
    # carrier off the sill.
    tray -= yz(X0-1, END-X0+2, [(STOP-1, -1), (STOP+0.4, -1), (STOP+0.4, 0),
                                (STOP, 0.4), (STOP-1, 0.4)])
    for x, y in PI_HOLES:
        tray += peg(x, y, 3.2, FLOOR-0.1, PI_BOTTOM)
    floor_slot = extrude(SlotOverall(10, 3.2, rotation=90), amount=FLOOR+2)
    floor_vents = [Pos(x+1.5,y+5,-1)*floor_slot
                   for x in range(9, 80, 7) for y in (9, 23, 37)]
    tray = tray.cut(*floor_vents)

    tall = walls(FLOOR-0.1, CEILING).intersect(
        block(X0-1, TERMINAL_FACE-0.3, -5, Y1+1, 0, TOP)).solids()[0]
    body = tray + tall + walls(FLOOR-0.1, LOW_TOP)

    # Nothing of the tub passes the stop but the two front bosses, which
    # need their full wall around the screw head. Each stands on a tongue of
    # floor and enters a pocket in the port wall.
    body -= block(X0-1, END+1, -20, STOP, -1, TOP)
    for x, y in PI_HOLES:
        if y - 3.2 < STOP:
            body += peg(x, y, 3.2, FLOOR-0.1, PI_BOTTOM)
            body += yz(x-3.3, 6.6, [(y-3.2+0.4, 0), (STOP+0.1, 0), (STOP+0.1, FLOOR),
                                    (y-3.2, FLOOR), (y-3.2, 0.4)])
    for x, y in PI_HOLES:
        body -= peg(x, y, 1.45, -1, PI_BOTTOM+1)
        body -= peg(x, y, 2.65, -1, 2)

    # The front posts. The envelope cuts their shoulder. The corner behind
    # the microSD-end post is solid so the tower's radius has a wall to cut.
    body += block(X0,END,FRONT,STOP+0.1,0,FLOOR)
    body += block(X0,PANEL_LEFT-FRAME_GAP,FRONT,-0.35,0,CEILING)
    body += block(X0,X0+WALL,FRONT,WALL_FRONT+0.2,0,CEILING)
    body += block(X0,-0.4,FACE,FACE+TOWER_RADIUS,0,CEILING)
    body += block(PANEL_RIGHT+FRAME_GAP,END,FRONT,FRONT+WALL,0,SHOULDER)
    body += block(END-WALL,END,FRONT,WALL_FRONT+0.2,0,LOW_TOP)
    # The low corner closes under the shoulder at 45 degrees, and stops
    # 0.2 mm under the deck.
    body += yz(PANEL_RIGHT+FRAME_GAP, END-PANEL_RIGHT-FRAME_GAP,
               [(FRONT,SHOULDER-1),(FRONT,SHOULDER+1),(FACE,SHOULDER_TOP+1),(BAND,SHOULDER_TOP+1),
                (BAND,28.4),(FRONT+WALL,28.4-(BAND-FRONT-WALL)),(FRONT+WALL,SHOULDER-1)])
    body -= block(PANEL_RIGHT,END+1,FRONT-1,WALL_FRONT+0.1,SHOULDER_TOP,LOW_TOP+1)
    # Flare the two inner jambs toward the exterior to clear plug shoulders.
    mouth = [(PANEL_LEFT-FRAME_GAP-0.75,FRONT-0.1),(PANEL_RIGHT+FRAME_GAP+0.75,FRONT-0.1),
             (PANEL_RIGHT+FRAME_GAP,FACE-0.1),(PANEL_LEFT-FRAME_GAP,FACE-0.1)]
    body -= Pos(0,0,FLOOR+0.05)*extrude(Polygon(*mouth,align=None),amount=CEILING,dir=(0,0,1))
    # The outside sill hides the two open-bottom sockets. It runs into the
    # post at each end, under the flare.
    body += block(PANEL_LEFT-1.3,PANEL_RIGHT+1.3,FRONT,FRONT+WALL,0,PANEL_FOOT-0.25)
    body += yz(PANEL_LEFT-1.3,PANEL_RIGHT-PANEL_LEFT+2.6,
               [(FRONT+WALL-0.24,FLOOR+0.45),(FACE-0.18,PANEL_FOOT-0.25),
                (FRONT+WALL-0.24,PANEL_FOOT-0.25)])
    for x, fit in zip(TOE_X, (0.18, 0.43)):
        half = TOE_WIDTH/2 + fit
        body += block(x-half,x+half,FRONT+WALL-0.1,FACE-0.2,FLOOR-0.1,4.4)
        body += block(x-5.1,x+5.1,FACE+0.2,3.8,FLOOR-0.1,PANEL_FOOT-0.65)
        body -= yz(x-half, 2*half, [(FACE-0.2,-1),(3.25,-1),(3.25,3.9),
                                   (BACK+0.2,6.35),(BACK+0.2,8),(FACE-0.2,8)])
        # A short lip overlaps the heel of the toe when the panel is upright.
        body += yz(x-3,6,[(FACE-0.35,3.35),(FACE+0.07,3.85),(FACE+0.55,3.85),
                            (FACE+0.55,4.4),(FACE-0.35,4.4)])
        for lo, hi in ((x-5.1,x-half),(x+half,x+5.1)):
            body += block(lo,hi,PIVOT_Y+0.1,1.5,FLOOR-0.1,PANEL_FOOT)
            body += block(lo,hi,BACK+0.2,1.5,PANEL_FOOT-0.1,PANEL_FOOT+0.65)
    # Maintain the full divider depth behind the external plug recess.
    for (y,w,h),(ny,nw,nh) in zip(END_PORTS,END_PORTS[1:]):
        body += block(END-WALL-0.8,END-WALL+0.1,y+w/2,ny-nw/2,FLOOR-0.1,PI_TOP+min(h,nh)+0.8)
    # Chamfer the upper corners to shorten the bridges across the port windows.
    for y, width, height in END_PORTS:
        a, b = y - width/2, y + width/2
        top = PI_TOP + height + 0.8
        body -= yz(84, END-83, [(a, WINDOW_BOTTOM), (b, WINDOW_BOTTOM), (b, top),
                                (b-1.2, top+1.2), (a+1.2, top+1.2), (a, top)])
    body -= block(END-0.8,END+1,-3.2,58.0,6,29)
    # Open the microSD window to the underside so fingers can pinch the card
    # through the flat wall. Chamfer the top corners to shorten the bridge.
    body -= yz(X0-1, 1.8-X0+1, [(16, -1), (40, -1), (40, 9.4),
                                (37.8, 11.6), (18.2, 11.6), (16, 9.4)])
    end_vent = extrude(Plane.YZ*SlotOverall(16, 3.2, rotation=90), amount=WALL+2,
                       dir=(1,0,0))
    rear_vent = extrude(Plane.XZ*SlotOverall(10, 3.2, rotation=90), amount=WALL+2,
                        dir=(0,1,0))
    body = body.cut(*[Pos(X0-1,y,27.2)*end_vent for y in (5,12,19,26,33,40,47,54)],
                    *[Pos(x+1.5,REAR_IN-1,12)*rear_vent for x in range(1,80,6)])
    # The lid's slot and the carrier's window. Each top edge is a bridge. The
    # inner edge of the strip above the slot is the ramp the lid's tooth
    # sits against.
    body -= rounded(block(X0-1,X0+WALL+1,*SNAP_SLOT_Y,*SNAP_SLOT_Z),Axis.X,0.6)
    body -= xz(SNAP_SLOT_Y[0], SNAP_SLOT_Y[1]-SNAP_SLOT_Y[0],
               [(X0+WALL+0.1,SNAP_SLOT_Z[1]-0.1), (X0+WALL-SNAP_RAMP,SNAP_SLOT_Z[1]-0.1),
                (X0+WALL-SNAP_RAMP,SNAP_SLOT_Z[1]), (X0+WALL,SNAP_SLOT_Z[1]+SNAP_RAMP),
                (X0+WALL+0.1,SNAP_SLOT_Z[1]+SNAP_RAMP)])
    body -= rounded(block(*CATCH_WINDOW_X,REAR_IN-1,Y1+1,*CATCH_WINDOW_Z),Axis.Y,0.6)

    # A buttress stiffens the free end of the tall rear wall and laps the
    # inside of the carrier's speaker wall, closing the corner between them. It
    # stands outside the board edge.
    lap = SPEAKER_IN - 0.25
    body += block(lap-3*LINE, lap, REAR_IN-2.5, REAR_IN+0.1, FLOOR-0.1, 47.8)

    return body.intersect(envelope()).solids()[0]


def carrier():
    # The deck and the central panel both start on the same print-bed plane.
    plate = block(PANEL_LEFT,PANEL_RIGHT,FACE,BACK,PANEL_FOOT,CEILING)
    plate += block(PANEL_RIGHT-0.15,TERMINAL_FACE,FACE,BACK,LOW_TOP,CEILING)
    deck = rounded(block(TERMINAL_FACE-0.1, END, FACE, Y1, LOW_TOP, LEDGE_TOP),
                   Axis.Z, 5, lambda c: c.X > END-1 and c.Y > MID_Y)
    speaker_wall = block(SPEAKER_IN, TERMINAL_FACE, FACE, CARRIER_REAR, LOW_TOP, CEILING)
    part = plate + deck + speaker_wall
    # The short bevel meets the fixed low sill without an abrupt raised edge.
    part -= yz(TERMINAL_FACE+0.05, END-TERMINAL_FACE+0.1,
               [(FACE-0.05,LOW_TOP+0.4),(FACE+1.28,LEDGE_TOP),(FACE+1.28,LEDGE_TOP+0.3),
                (FACE-0.05,LEDGE_TOP+0.3)])
    # Carry both skins around a rounded, set-back corner on the carrier.
    radius = TOWER_RADIUS
    cx, cy = CORNER_X, FACE+radius
    quadrant = block(cx,TERMINAL_FACE,FACE,cy,LEDGE_TOP,CEILING)
    arc = (peg(cx,cy,radius,LEDGE_TOP,CEILING) -
           peg(cx,cy,radius-(BACK-FACE),LEDGE_TOP-0.1,CEILING+0.1)) & quadrant
    part = (part-quadrant) + arc
    part += catch()
    # The lid's front lip sits in this bevel and holds the top of the panel.
    part -= yz(PANEL_LEFT-1, cx-PANEL_LEFT+1, [(FACE-0.5,CEILING-1.5),(FACE+1.0,CEILING),
                                               (FACE+1.0,CEILING+1),(FACE-0.5,CEILING+1)])
    for x in TOE_X:
        part += block(x-TOE_WIDTH/2,x+TOE_WIDTH/2,FACE,BACK,TOE_BOTTOM,PANEL_FOOT+0.1)
        part -= block(x-3.3,x+3.3,FACE-0.1,FACE+0.82,3.58,4.95)

    # Step the wall back where the three board edges pass behind it.
    for z, length in BOARDS:
        part -= block(-0.4, length+0.4, BAND, BACK+1, z-0.4, z+2.1)
    # Past the DAC the wall runs beside a stretch of the Pi with low parts
    # near its edge, so it clears those too.
    part -= block(BOARDS[1][1], BOARDS[0][1]+0.4, BAND, BACK+1, PI_BOTTOM-0.4, PI_TOP+2.4)
    for x, y in PI_HOLES:
        if y - 3.2 < STOP:
            part -= block(x-3.7, x+3.7, BOSS_POCKET, BACK+1, -1, PI_BOTTOM+0.4)
    for x, z, width, height, radius in ((11.2, 11.25, 10.5, 4.8, 1.45),
                                         (26.0, 11.3, 8.4, 4.7, 0.85),
                                         (39.5, 11.3, 8.4, 4.7, 0.85)):
        part -= through_wall(x, z, width, height, radius)
    part -= along_y(PI_AV_X, PI_TOP+3, 4.1, FACE-1, BACK+1)
    # The outer profiles and rear housing rebates, at the socket datum.
    part -= through_wall(17.018, DAC_BOTTOM+4.15, 10.2, 7.3, 1.1)
    part -= block(10.55,23.48,-0.25,BACK+1,21.85,29.4)
    for x in RCA_X:
        slot = Pos(x,BACK+1,RCA_Z+1)*Rot(90,0,0)*SlotOverall(11.7,9.7,rotation=90)
        part -= extrude(slot,amount=BACK-FACE+2,dir=(0,-1,0))
        part -= block(x-5.5,x+5.5,-0.67,BACK+1,20.8,36.8)
    part -= through_wall(DC_X, DC_HOUSING_Z, 11.0, 12.0, 1.05)

    for first, second in (SPEAKER_Y[:2], SPEAKER_Y[2:]):
        cut = block(SPEAKER_IN-1, TERMINAL_FACE+1, first-3.5, second+3.5, WIRE_Z-4.3, WIRE_Z+4.3)
        part -= rounded(cut, Axis.X, 1.8)
    for y in HINGE_Y:
        # Closed windows locate the hooks along Y. The lintel over each one
        # slopes down towards the outside, to sit on the hook's wedge.
        inside, outside = SPEAKER_IN-0.2, TERMINAL_FACE+1
        part -= xz(y-0.3, HOOK_WIDTH+0.6, [(inside,52.0), (outside,52.0),
                                           (outside,HOOK_SEAT-outside), (inside,HOOK_SEAT-inside)])
    return part.intersect(envelope()).solids()[0]


def lid(vents=True, fitted=True):
    roof = plan(TERMINAL_FACE, FACE, TOWER_RADIUS, CEILING, TOP)
    # A 45 degree lip under the front edge sits in the bevel on the panel.
    roof += yz(PANEL_LEFT+0.1, CORNER_X-PANEL_LEFT-0.3, [(FACE,CEILING+0.1),(FACE,CEILING-0.8),
                                                        (FACE+0.8,CEILING),(FACE+0.8,CEILING+0.1)])
    # A peg behind the microSD-end post ties the lid to the tub, so the lid
    # holds the top of the carrier back as well as down. It and a second peg
    # at the rear corner stop the lid sliding back off its hooks.
    peg_y = FACE + TOWER_RADIUS + 0.25
    for y in (peg_y, 52.6):
        roof += block(LID_STOP, -0.7, y, y+1.6, CEILING-2.4, CEILING+0.1)
    if fitted:
        roof += snap()
    wedge = HOOK_SEAT - RAMP_GAP
    for y in HINGE_Y:
        roof += xz(y, HOOK_WIDTH, [(64.5,CEILING+0.1), (63.15,CEILING+0.1),
                                   (63.65,52.35), (66.65,52.35), (66.95,52.65),
                                   (66.95,wedge-66.95), (65.32,wedge-65.32), (65.32,55.38)])
    if not vents:
        return roof
    # The column nearest the speaker face includes the four screwdriver holes.
    rows = [SPEAKER_Y[0]-n*5.1 for n in (4, 3, 2, 1)] + [
        *SPEAKER_Y[:2], (SPEAKER_Y[1]+SPEAKER_Y[2])/2,
        *SPEAKER_Y[2:], SPEAKER_Y[-1]+5.1]
    holes = [peg(SCREW_X-6.25*col, y, 2.15, CEILING-1, TOP+1)
             for col in range(10) for y in rows]
    return roof.cut(*holes)


def stack():
    """The boards and the RCA barrels, as far as the carrier has to pass them."""
    parts = [block(0, length, 0, 56, z, z+1.6) for z, length in BOARDS]
    parts += [along_y(x, RCA_Z, 4.15, -9.97, -0.67) for x in RCA_X]
    return parts


def clash(a, b):
    common = a.intersect(b)
    return [] if common is None else [s for s in common.solids() if s.volume > 1e-3]


def bow(strip, tooth, poses, step):
    """How far a wall strip must move for the tooth to pass through the poses."""
    moved = 0
    for pose in poses:
        while clash(Pos(*[moved*axis for axis in step])*strip, pose*tooth):
            moved += 0.05
    return moved


def check_carrier(shell, frame):
    assert not clash(frame,shell), 'carrier and tub overlap when closed'
    boards = stack()
    # The tooth passes through the strip of wall above its window.
    # Everything else has to clear.
    strip = block(CATCH_WINDOW_X[0]-0.1,CATCH_WINDOW_X[1]+0.1,REAR_IN-0.1,Y1+0.1,
                  CATCH_WINDOW_Z[1]-0.05,CEILING+0.1)
    fixed = shell - strip
    poses = [(ENTRY_ANGLE,lift) for lift in (80,65,50,35,20,12,8,6,4,2,1)]
    poses += [(i/2,0) for i in range(2*ENTRY_ANGLE,-1,-1)]
    for angle,lift in poses:
        moving = carrier_pose(angle,lift)*frame
        for name,other in [('tub',fixed),*enumerate(boards)]:
            hit = clash(moving,other)
            assert not hit, ('carrier entry',angle,lift,name,[str(s.bounding_box()) for s in hit])
    tooth, lintel = catch(), shell.intersect(strip).solids()[0]
    snap_in = bow(lintel, tooth, [carrier_pose(i/10) for i in range(40,0,-1)], (0,1,0))
    assert 1.0 <= snap_in <= 1.8, ('rear snap', snap_in)
    assert tooth.bounding_box().min.Z > AMP_BOTTOM + 14, 'catch reaches down to the amplifier'
    # It still catches printed 0.3 mm short and 0.2 mm to one side.
    for offset in (Pos(),Pos(0.2,-0.3,0)):
        assert clash(carrier_pose(1.0)*offset*tooth,lintel), 'rear catch misses'
    for x in TOE_X:
        heel = frame.intersect(block(x-2.9,x+2.9,FACE,FACE+0.55,TOE_BOTTOM,3.58)).solids()[0]
        assert clash(Pos(0,0,0.55)*heel,shell), ('front toe lifts out',x)
    return snap_in


def check_access(*parts):
    for part in parts:
        for y in SPEAKER_Y:
            driver = peg(SCREW_X, y, 2, AMP_BOTTOM, TOP+8)
            assert not clash(part, driver), ('speaker screwdriver', y)
            wire = block(SPEAKER_IN-0.5, END+4, y-1.5, y+1.5, WIRE_Z-2, WIRE_Z+2)
            assert not clash(part, wire), ('speaker wire', y)
    dc_plug = along_y(DC_X, DC_AXIS_Z, 7, FACE-12, FACE-0.05)
    assert all(not clash(part, dc_plug) for part in parts), 'case crowds the DC plug'


def lid_pose(angle, retreat=0):
    return Pos(TERMINAL_FACE-retreat,0,CEILING)*Rot(0,angle,0)*Pos(-TERMINAL_FACE,0,-CEILING)


def check_lid(body, frame):
    # The tooth is rigid. The lid has to clear everything with the tooth
    # pushed in by its overlap, and the tooth has to bow the wall strip.
    rigid, tooth = lid(False, False), snap()
    assert not clash(rigid+tooth,body) and not clash(rigid+tooth,frame), 'closed lid interference'
    poses = [(LID_TILT,1.6,h) for h in (20,15,8,4,2,1,0.5)]
    poses += [(LID_TILT,i/10,0) for i in range(16,-1,-1)]
    poses += [(i/4,0,0) for i in range(int(4*LID_TILT),-1,-1)]
    cables = [along_y(DC_X,DC_AXIS_Z,7,FACE-14,FACE-0.05)]
    cables += [along_y(x,RCA_Z,7,FRONT-16,FACE-0.02) for x in RCA_X]
    cables += [block(SPEAKER_IN-0.5,END+12,y-1.5,y+1.5,WIRE_Z-2,WIRE_Z+2) for y in SPEAKER_Y]
    for angle, retreat, lift in poses:
        pose = Pos(0,0,lift)*lid_pose(angle,retreat)
        for name, fixed in [('tub',body),('carrier',frame)]:
            hit = clash(pose*rigid, fixed)
            assert not hit, ('lid motion',name,angle,retreat,lift,[str(q.bounding_box()) for q in hit])
        pushed = pose*Pos(SNAP_REACH+0.1,0,0)*tooth
        assert all(not clash(pushed, p) for p in (body,frame)), ('tooth travel',angle)
        assert all(not clash(pose*rigid, cable) for cable in cables), ('wired lid motion',angle)
    strip = block(X0-0.1,X0+WALL+0.1,SNAP_SLOT_Y[0]-0.1,SNAP_SLOT_Y[1]+0.1,SNAP_SLOT_Z[1]-0.05,CEILING+0.1)
    lintel = body.intersect(strip).solids()[0]
    closing = [lid_pose(i/20) for i in range(int(20*LID_TILT),0,-1)]
    snap_in = bow(lintel, tooth, closing, (-1,0,0))
    assert 1.0 <= snap_in <= 1.8, ('lid snap', snap_in)
    # Printed 0.3 mm short, with the lid pushed 0.2 mm away, the wall still
    # has to give this much before the tooth lifts out.
    held = bow(lintel, Pos(0.5,0,0)*tooth, [Pos(0,0,i/10) for i in range(40)], (-1,0,0))
    assert held >= 0.8, ('lid tooth does not hold', held)
    # A fitted lid cannot follow the carrier forwards, so the carrier cannot
    # rock out under it.
    assert clash(Pos(0,-0.6,0)*rigid,body), 'lid is free to move towards the ports'
    assert clash(carrier_pose(1.2)*frame,rigid), 'carrier rocks out under the lid'
    # The hooks are wedges, so they hold for as long as the lid cannot slide
    # back. The pegs stop it within 0.5 mm, and a hook printed 0.3 mm short
    # is still under its lintel then.
    assert clash(Pos(-0.5,0,0)*rigid,body), 'lid is free to slide off its hooks'
    for y in HINGE_Y:
        toe = rigid.intersect(block(65.6,67,y,y+HOOK_WIDTH,52,55.2)).solids()[0]
        assert clash(Pos(-0.8,0,1.0)*toe,frame), 'speaker hook does not catch'
        assert not clash(Pos(-0.8,0,0.6)*toe,frame), 'speaker hook check is not measuring the lintel'
    return snap_in, held


def main():
    body, frame, roof = tub(), carrier(), lid()
    for name, solid in [('tub',body),('carrier',frame),('lid',roof)]:
        assert solid.is_valid and len(solid.solids()) == 1, name
    rear = check_carrier(body,frame)
    end, held = check_lid(body,frame)
    check_access(body,frame,roof)
    print(f'snaps: the rear wall gives {rear:.2f} mm for the carrier tooth, '
          f'the end wall {end:.2f} mm for the lid tooth ({held:.2f} mm if it prints 0.3 mm short)')
    parts = [('tub',body,Pos(),'#43605F'), ('port-carrier',frame,Pos(0,0,-FACE)*Rot(90,0,0),'#69847A'),
             ('clip-lid',roof,Pos(0,0,TOP)*Rot(180,0,0),'#889F96')]
    OUT.mkdir(exist_ok=True)
    for name, solid, pose, colour in parts:
        solid.label,solid.color = name,Color(colour)
        printable = pose*solid
        assert abs(printable.bounding_box().min.Z)<1e-5, name
        assert export_stl(printable,OUT/f'{name}.stl',tolerance=0.06)
    assert export_step(Compound(children=[p for _,p,_,_ in parts]),OUT/f'{MODEL_NAME}.step')


if __name__ == '__main__':
    main()
