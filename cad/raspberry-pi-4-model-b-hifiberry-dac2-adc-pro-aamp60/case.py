# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0"]
# ///
"""Snap-fit enclosure for Raspberry Pi 4 Model B, DAC2 ADC Pro and AAmp60."""
from itertools import combinations, pairwise
from pathlib import Path

from build123d import (
    Align, Axis, Box, Color, Compound, Cylinder, Plane, Polygon, Pos,
    RectangleRounded, Rot, SlotOverall, chamfer, export_step, export_stl, extrude, fillet, loft,
)

OUT = Path(__file__).resolve().parent
MODEL_NAME = "raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60"

# X runs towards Ethernet, Y towards the GPIO header, and Z up from the tray.
# The origin in XY is the Pi's microSD-end corner on the USB-C edge.
PI_BOTTOM = 8
PI_TOP = PI_BOTTOM + 1.6
PI_HOLES = [(x, y) for x in (3.5, 61.5) for y in (3.5, 52.5)]
DAC_BOTTOM = PI_TOP + 12
X0, END = -4.8, 88.4
Y0, Y1 = -4.8, 56 + 4.8
FACE, BACK = -1.0, 0.6
END_RECESS = 0.8
END_PORTS = ((9, 16.4, 16.0), (27, 16.4, 16.0), (45.75, 17.8, 13.5))

# The AAmp60 height and terminal locations come from the photographed stack.
AMP_BOTTOM = PI_BOTTOM + 29
SPEAKER_Y = (25.7, 30.8, 40.9, 46.0)
WIRE_Z = PI_BOTTOM + 35.6
CEILING = PI_BOTTOM + 43 + 5
TERMINAL_FACE = 67.2
SCREW_X = TERMINAL_FACE - 7.1
LEDGE_TOP = 31.5

WALL = 1.68
FLOOR = 1.6
ROOF = 1.6
TOP = CEILING + ROOF
LEDGE = 1.4

PANEL_LEFT, PANEL_RIGHT = 1.4, 62.85
PANEL_FOOT, PANEL_TOP = 5.8, 54.0
CORNER = 2.6
PIVOT_Y = (FACE + BACK)/2
BEZEL_SPLIT = PANEL_TOP - CORNER - 0.8
SEAM_CLEARANCE = 0.22
ARCH_TOP = PANEL_TOP + 0.1
ARCH_RADIUS = CORNER + 0.25
TAB_CENTRES = (14, 46)
TAB_WIDTH = 7.2
TAB_BOTTOM = 2.6
TAB_LOCATING_CLEARANCE = 0.18
TAB_FLOATING_CLEARANCE = 0.43
# Side view registered against the Pi edge and the 58 mm mounting pitch.
# The DC housing is centred slightly below the barrel's mating axis.
DC_X = 12.4
DC_HOUSING_Z = 46.35
DC_AXIS_Z = 47.2
RCA_Z = DAC_BOTTOM + 9.69 - 1.0
RCA_X = (34.29, 51.435)
PI_AV_X = 54.0
START_ANGLE = 45
JOINT = TERMINAL_FACE - 5
LOW_BOTTOM = LEDGE_TOP - LEDGE
MID_Y = (Y0 + Y1)/2
# The release sits in the middle of the microSD end.
CLIP_WIDTH = 12
CLIP_START = MID_Y - CLIP_WIDTH/2
CLIP_DROP = 3.4
GROOVE_START = PANEL_LEFT + 4
GROOVE_END = PANEL_RIGHT - 4
LID_HOOK_Y = 19.8
LID_HOOK_WIDTH = 29.0
# Tangents of the 5 mm corners on the speaker wall.
FRONT_CORNER_Y = Y0 + 5
REAR_CORNER_Y = Y1 - 5
END_ARCH = (FRONT_CORNER_Y+1.2, REAR_CORNER_Y-1.2)
REAR_ARCH = (PANEL_LEFT-0.25, PANEL_RIGHT+0.25)
SPEAKER_SKIN = 1.34
VENT_WIDTH = 3.2


def block(x0, x1, y0, y1, z0, z1):
    return Pos(x0, y0, z0) * Box(x1-x0, y1-y0, z1-z0, align=(Align.MIN,) * 3)


def peg(x, y, radius, z0, z1):
    return Pos(x, y, z0) * Cylinder(radius, z1-z0, align=(Align.CENTER, Align.CENTER, Align.MIN))


def along_y(x, z, radius, y0, y1):
    return Pos(x, y0, z) * Rot(-90, 0, 0) * Cylinder(
        radius, y1-y0, align=(Align.CENTER, Align.CENTER, Align.MIN))


def outline(z0, z1, end=END, inset=0):
    body = block(X0+inset, end-inset, Y0+inset, Y1-inset, z0, z1)
    return fillet(body.edges().filter_by(Axis.Z), 5-inset)


def yz(x, width, points):
    return Pos(x, 0, 0)*extrude(Plane.YZ*Polygon(*points, align=None), amount=width, dir=(1, 0, 0))


def xz(y, width, points):
    return Pos(0, y, 0)*extrude(Plane.XZ*Polygon(*points, align=None), amount=width, dir=(0, 1, 0))


def aperture_profile(y, gap, foot=PANEL_FOOT, top=PANEL_TOP):
    centre_x = (PANEL_RIGHT + PANEL_LEFT)/2
    centre_z = (foot + top)/2
    profile = RectangleRounded(PANEL_RIGHT-PANEL_LEFT+2*gap,
                               top-foot+2*gap, CORNER+gap)
    return Pos(centre_x, y, centre_z)*Rot(90,0,0)*profile


def arch_profile(lo, hi, clearance=0):
    bottom = BEZEL_SPLIT - 8
    profile = RectangleRounded(hi-lo+2*clearance, ARCH_TOP-bottom+2*clearance,
                               ARCH_RADIUS+clearance)
    return Pos((lo+hi)/2, (ARCH_TOP+bottom)/2)*profile


def rear_arch(clearance=0):
    return Pos(0, Y1-WALL-SEAM_CLEARANCE, 0)*extrude(
        Plane.XZ*arch_profile(*REAR_ARCH, clearance), amount=WALL+SEAM_CLEARANCE+1,
        dir=(0, 1, 0))


def end_arch(x, depth, clearance=0):
    return Pos(x, 0, 0)*extrude(Plane.YZ*arch_profile(*END_ARCH, clearance),
                               amount=depth, dir=(1, 0, 0))


def seam_wall(z0, z1, inset=WALL):
    wall = outline(z0, z1, TERMINAL_FACE)
    return wall - outline(z0-1, z1+1, TERMINAL_FACE, inset)


def bezel():
    # Match the cover perimeter with a small, tapered assembly clearance.
    # The face stays at the socket plane so wide plugs can still seat.
    front = outline(FLOOR-0.1, CEILING, TERMINAL_FACE).intersect(
        block(X0-1, JOINT, Y0-1, -0.35, 0, TOP)).solids()[0]
    cutter = loft([aperture_profile(y, gap, PANEL_FOOT+0.03, PANEL_TOP-0.5)
                   for y, gap in ((Y0-0.5, 0.34), (FACE-0.5, 0.22), (BACK+1, 0.22))], ruled=True)
    # Continue the front face around the same radius as the roof. The
    # speaker wall meets this post at its tangent with a sliding clearance.
    corner = outline(FLOOR-0.1, CEILING, TERMINAL_FACE).intersect(
        block(JOINT-0.2, TERMINAL_FACE+1, Y0-1, FRONT_CORNER_Y, 0, TOP)).solids()[0]
    return (front + corner) - cutter


def panel_pose(angle, lift=0):
    return Pos(0,PIVOT_Y,PANEL_FOOT)*Rot(angle,0,0)*Pos(0,0,lift)*Pos(0,-PIVOT_Y,-PANEL_FOOT)


def lid_pose(angle, offset=0, lift=0):
    return (Pos(TERMINAL_FACE+offset, 0, 52.2+lift)*Rot(0, angle, 0)
            *Pos(-TERMINAL_FACE, 0, -52.2))


def panel_aperture(x, z, width, height, radius, depth=FACE-1):
    cutter = block(x-width/2, x+width/2, depth, BACK+1, z-height/2, z+height/2)
    return fillet(cutter.edges().filter_by(Axis.Y), radius)


def port_panel():
    blank = extrude(aperture_profile(BACK, 0), amount=BACK-FACE,
                    dir=(0,-1,0))
    panel = blank
    # Shallow rebates on the back leave room for the boards and mounting bosses.
    for x in (3.5, 61.5):
        panel -= block(x-3.6, x+3.6, -0.3, BACK+1, 3.0, PI_BOTTOM+0.4)
    for z, length in ((PI_BOTTOM, 78.7), (DAC_BOTTOM, 65), (AMP_BOTTOM, 65)):
        panel -= block(-0.4, length+0.4, -0.3, BACK+1, z-0.4, z+2.1)
    for x, z, width, height, radius in ((11.2, 11.25, 10.5, 4.8, 1.45),
                                         (26.0, 11.3, 8.4, 4.7, 0.85),
                                         (39.5, 11.3, 8.4, 4.7, 0.85)):
        panel -= panel_aperture(x, z, width, height, radius)
    panel -= along_y(PI_AV_X, PI_TOP+3, 4.1, FACE-1, BACK+1)
    # Matching the round jack needs a wider pocket behind its straight sides.
    panel -= panel_aperture(17.018, DAC_BOTTOM+4.15, 10.2, 7.3, 1.1)
    panel -= block(10.55, 23.48, -0.25, BACK+1, 21.85, 29.4)
    # The tips of the long RCA barrels cross higher in the apertures as the
    # panel swings in. The taller rounded opening clears their arc.
    for x in RCA_X:
        opening = Pos(x, BACK+1, RCA_Z+1.0)*Rot(90,0,0)*SlotOverall(
            11.7, 9.7, rotation=90)
        panel -= extrude(opening, amount=BACK-FACE+2, dir=(0,-1,0))
        panel -= block(x-5.5, x+5.5, -0.67, BACK+1, 20.8, 36.8)
    panel -= panel_aperture(DC_X, DC_HOUSING_Z, 11.0, 12.0, 1.05)
    for x in TAB_CENTRES:
        panel += block(x-TAB_WIDTH/2,x+TAB_WIDTH/2,FACE,BACK,TAB_BOTTOM,PANEL_FOOT+1)
    return panel


def base():
    tray = outline(0, FLOOR, END)
    for x, y in PI_HOLES:
        tray += peg(x, y, 3.2, FLOOR-0.1, PI_BOTTOM)
        tray -= peg(x, y, 1.45, -1, PI_BOTTOM+1)
        tray -= peg(x, y, 2.65, -1, 2)
    floor_vent = extrude(SlotOverall(10, VENT_WIDTH, rotation=90), amount=FLOOR+2)
    floor_vents = [Pos(x+1.5, y+5, -1)*floor_vent
                   for x in range(9, 80, 7) for y in (9, 23, 37)]
    tray = tray.cut(*floor_vents)
    outer = outline(FLOOR-0.1, LOW_BOTTOM-0.25, END)
    lower = outer - outline(FLOOR-1, LOW_BOTTOM, END, inset=WALL)
    upper = outline(LOW_BOTTOM-0.3, CEILING, TERMINAL_FACE)
    upper -= outline(LOW_BOTTOM-1, CEILING+1, TERMINAL_FACE, WALL)
    # Keep the rounded return on the rear wall. The removable riser fills
    # the space between that return and the fixed front post.
    upper -= block(JOINT, END+1, Y0-1, REAR_CORNER_Y, FLOOR, TOP+1)
    walls = lower + upper
    panel_clear_x = PANEL_RIGHT + 0.22
    walls -= block(X0-1, panel_clear_x, Y0-1, -0.50, FLOOR-1, TOP+1)
    walls -= block(X0-1, panel_clear_x, Y0-1, -0.13, BEZEL_SPLIT, TOP+1)
    # Back the two narrow dividers from the inside. Their outside face stays
    # in the plug recess. Only the dividers move inward, so the socket noses
    # can still drop behind the lintels before the Pi slides into place.
    for (left_y, left_w, left_h), (right_y, right_w, right_h) in pairwise(END_PORTS):
        walls += block(END-WALL-END_RECESS, END-WALL+0.1,
                       left_y+left_w/2, right_y-right_w/2,
                       FLOOR-0.1, PI_TOP+min(left_h, right_h)+0.8)
    # Chamfer the upper corners to shorten the bridges across the port windows.
    for y, width, height in END_PORTS:
        lo, hi = y - width / 2, y + width / 2
        top = PI_TOP + height + 0.8
        walls -= yz(84, END-83, [(lo, PI_TOP-0.8), (hi, PI_TOP-0.8), (hi, top),
                                 (hi-1.2, top+1.2), (lo+1.2, top+1.2), (lo, top)])
    walls -= block(84.4, 85.45, -0.4, 56.4, PI_BOTTOM-0.4, CEILING+1)
    body = tray + walls
    # Keep one skin behind the bevel. The bottom shoulders and upper lid
    # locate the panel, so it needs no full-height ribs behind the frame.
    front = bezel() - block(X0-1, TERMINAL_FACE+1, Y0-1, BACK+1, BEZEL_SPLIT, TOP+1)
    front -= outline(FLOOR-0.2, BEZEL_SPLIT+0.1, TERMINAL_FACE, WALL)
    # Clear the lower corner of a wide USB-C plug beside the shorter end.
    front -= block(1.12, 2.4, Y0-1, FACE-0.18, 6.12, 8.1)
    body += front
    # Return the frame to the panel face so the narrow seam stays closed
    # when viewed from the side. The lower sill hides the tab recesses.
    jambs = ((PANEL_LEFT-1.52, PANEL_LEFT-0.22),
             (PANEL_RIGHT+0.22, PANEL_RIGHT+1.52))
    for lo, hi in jambs:
        body += block(lo, hi, Y0+WALL-0.24, FACE-0.08, PANEL_FOOT-0.5, BEZEL_SPLIT)
    body += yz(PANEL_LEFT-0.5, PANEL_RIGHT-PANEL_LEFT+1.0,
               [(Y0+WALL-0.24, FLOOR+0.45), (FACE-0.18, PANEL_FOOT-0.25),
                (Y0+WALL-0.24, PANEL_FOOT-0.25)])

    # Only the first tab locates the panel along X. The second can float
    # along the 32 mm pitch without adding play across the panel thickness.
    for x, clearance in zip(TAB_CENTRES, (TAB_LOCATING_CLEARANCE, TAB_FLOATING_CLEARANCE)):
        half_slot = TAB_WIDTH/2 + clearance
        # A short stop below the panel limits outward play at each tab.
        body += block(x-half_slot, x+half_slot, Y0+WALL-0.1, FACE-0.2, FLOOR-0.1, 4.4)
        body += block(x-5.1, x+5.1, FACE+0.2, 3.8, FLOOR-0.1, PANEL_FOOT-0.65)
        # The cut goes through the tray. The rear ramp clears the tab's
        # rotation while the narrow mouth and side walls locate it upright.
        body -= yz(x-half_slot, 2*half_slot,
                   [(FACE-0.2, -1), (3.25, -1), (3.25, 3.9),
                    (BACK+0.2, 6.35), (BACK+0.2, PANEL_FOOT+2),
                    (FACE-0.2, PANEL_FOOT+2)])
        # The shoulders carry the panel above the open slots. The upper lip
        # of the same supports locates the back of the panel when closed.
        for lo, hi in ((x-5.1, x-half_slot), (x+half_slot, x+5.1)):
            body += block(lo, hi, PIVOT_Y+0.1, 1.5, FLOOR-0.1, PANEL_FOOT)
            body += block(lo, hi, BACK+0.2, 1.5, PANEL_FOOT-0.1, PANEL_FOOT+0.65)
    # Receiver rails on the low side walls admit the lid from the USB end.
    for lo, hi in ((Y0, Y0+2.35), (Y1-2.35, Y1)):
        rail_start = panel_clear_x if lo == Y0 else JOINT
        rail = outline(LOW_BOTTOM-0.4, LEDGE_TOP, END).intersect(
            block(rail_start, END+1, lo, hi, LOW_BOTTOM-1, LEDGE_TOP+1)).solids()[0]
        body += rail
        inside = hi-1.0 if lo==Y0 else lo-0.25
        body -= block(72.05, END+1, inside, inside+1.25, LOW_BOTTOM-0.24, LOW_BOTTOM+1.02)
    # Move the top of the rear wall inside the matching lid groove. Its ramp
    # grows from the existing wall with a slope that can print upright.
    body -= block(X0-1, TERMINAL_FACE+1, Y1-5.4, Y1+1, BEZEL_SPLIT, TOP+1)
    body += yz(GROOVE_START, GROOVE_END-GROOVE_START,
               [(Y1-WALL+0.20, BEZEL_SPLIT-4.2), (Y1-WALL+0.20, BEZEL_SPLIT),
                (2*MID_Y-FACE, BEZEL_SPLIT), (2*MID_Y-FACE, PANEL_TOP),
                (2*MID_Y-BACK, PANEL_TOP), (2*MID_Y-BACK, BEZEL_SPLIT)])
    # The rear arch extends the base wall to the new seam on the same plane.
    body += seam_wall(BEZEL_SPLIT-0.1, ARCH_TOP).intersect(rear_arch())
    # Shape the matching arch at the microSD end. The roof fills the removed
    # portion of the exterior wall and follows its original outer contour.
    end_band = block(X0-1, X0+WALL+SEAM_CLEARANCE, Y0-1, REAR_CORNER_Y,
                     BEZEL_SPLIT, TOP)
    body -= end_band - end_arch(X0-1, WALL+SEAM_CLEARANCE+1)
    # Flare the window for thumb access. The inner edge retains the latch.
    profiles = []
    for x, w, h in ((X0-0.3, 18, 8), (X0+0.15, 18, 8),
                    (X0+WALL-0.55, CLIP_WIDTH+0.8, 4.6), (X0+WALL+1, CLIP_WIDTH+0.8, 4.6)):
        profiles.append(Pos(x,MID_Y,44.0-CLIP_DROP)*(Plane.YZ*RectangleRounded(w,h,0.7)))
    body -= loft(profiles, ruled=True)
    # Give chunky overmoulds room at the socket shoulders even when a socket
    # nose sits just behind the new end rim. The window dividers remain.
    body -= block(END-END_RECESS, END+1, -3.2, 58.0, 6, 29)
    # Keep both rounded posts clear of the PCB edges as the stack goes in.
    for lo, hi in ((-0.12, 0.4), (55.6, 56.12)):
        body -= block(JOINT-0.5, TERMINAL_FACE+0.4, lo, hi, PI_BOTTOM-0.35, CEILING+0.1)
    # Open the microSD window to the underside so fingers can pinch the card
    # through the flat wall. Chamfer the top corners to shorten the bridge.
    body -= yz(X0-1, 1.8-X0+1, [(16, -1), (40, -1), (40, 9.4),
                                (37.8, 11.6), (18.2, 11.6), (16, 9.4)])
    end_vent = extrude(Plane.YZ*SlotOverall(16, VENT_WIDTH, rotation=90), amount=WALL+2,
                       dir=(1, 0, 0))
    rear_vent = extrude(Plane.XZ*SlotOverall(10, VENT_WIDTH, rotation=90), amount=WALL+2,
                        dir=(0, 1, 0))
    vents = [Pos(X0-1, y, 27.2)*end_vent for y in (5, 12, 19, 26, 33, 40, 47, 54)]
    vents += [Pos(x+1.5, Y1-WALL-1, 12)*rear_vent for x in range(1, 80, 6)]
    return body.cut(*vents)


def lower_lid():
    # The flat ledge is printed underside-down with the speaker wall upright.
    shelf = outline(LOW_BOTTOM, LEDGE_TOP, END).intersect(
        block(JOINT+0.25, END+1, Y0-1, Y1+1, LOW_BOTTOM-1, LEDGE_TOP+1)).solids()[0]
    for lo, hi, lip_lo, lip_hi in ((Y0-1, Y0+2.6, Y0+1.65, Y0+2.65),
                                    (Y1-2.6, Y1+1, Y1-2.65, Y1-1.65)):
        shelf -= block(JOINT, END+1, lo, hi, LOW_BOTTOM-1, LEDGE_TOP+1)
        tongue = block(72.3, 81.7, lip_lo, lip_hi, LOW_BOTTOM, LOW_BOTTOM+0.8)
        # The upper and outer leading edges guide the tongue into its slot.
        # Keep its underside on the bed and the remaining length full width.
        leading_face = tongue.faces().sort_by(Axis.X)[0]
        outer_y = lip_lo if lip_lo < MID_Y else lip_hi
        lead_edges = [edge for edge in leading_face.edges()
                      if abs(edge.center().Y-outer_y) < 1e-5
                      or abs(edge.center().Z-(LOW_BOTTOM+0.8)) < 1e-5]
        shelf += chamfer(lead_edges, 0.4)
    # Open-ended notches clear the fixed rounded returns as the shelf slides.
    post_clearances = [
        block(JOINT-1, TERMINAL_FACE+0.25, lo, hi, LOW_BOTTOM-1, TOP)
        for lo, hi in ((Y0-1, FRONT_CORNER_Y+0.25), (REAR_CORNER_Y-0.25, Y1+1))
    ]
    shelf = shelf.cut(*post_clearances)
    shelf -= block(JOINT, PANEL_RIGHT+0.25, Y0, BACK+0.25, LOW_BOTTOM-1, LEDGE_TOP+1)
    ring = outline(LEDGE_TOP-0.1, CEILING-0.25, TERMINAL_FACE)
    ring -= outline(LEDGE_TOP-1, CEILING+1, TERMINAL_FACE, WALL)
    riser = ring.intersect(block(JOINT+0.25, TERMINAL_FACE+1, Y0+2.6, Y1-2.6,
                                 LOW_BOTTOM, CEILING+1)).solids()[0]
    part = shelf + riser.cut(*post_clearances)
    for first, second in (SPEAKER_Y[:2], SPEAKER_Y[2:]):
        cut = block(JOINT-1, TERMINAL_FACE+1, first-3.5, second+3.5, WIRE_Z-4.3, WIRE_Z+4.3)
        part -= fillet(cut.edges().filter_by(Axis.X), 1.8)
    # The upper lid's wide hook catches under this continuous shoulder.
    anchor_x = TERMINAL_FACE - WALL + 0.15
    part += xz(LID_HOOK_Y-0.4, LID_HOOK_WIDTH+0.8,
               [(anchor_x, 48.1), (anchor_x, CEILING-0.25),
                (TERMINAL_FACE-4.85, CEILING-0.25), (TERMINAL_FACE-4.85, 51.25)])
    part -= xz(LID_HOOK_Y-0.4, LID_HOOK_WIDTH+0.8,
               [(TERMINAL_FACE-4.24, 51.35), (TERMINAL_FACE-0.8, 51.35),
                (TERMINAL_FACE-0.8, TOP), (TERMINAL_FACE-4.1, TOP),
                (TERMINAL_FACE-3.32, 53.65), (TERMINAL_FACE-4.24, 53.65)])
    # Rebate the speaker wall above the seam. The existing hook receiver
    # stays behind the exterior skirt, below the roof's approach path.
    rebate_x = TERMINAL_FACE-SPEAKER_SKIN-SEAM_CLEARANCE
    outer_band = block(JOINT, TERMINAL_FACE+1, FRONT_CORNER_Y, REAR_CORNER_Y,
                       BEZEL_SPLIT, TOP)
    backing = block(JOINT-0.1, rebate_x, LID_HOOK_Y-0.4, LID_HOOK_Y+LID_HOOK_WIDTH+0.4,
                    BEZEL_SPLIT-0.1, ARCH_TOP+0.3)
    part -= outer_band - end_arch(JOINT-1, TERMINAL_FACE+2-JOINT) - backing
    return part


def upper_lid():
    roof = outline(CEILING, TOP, TERMINAL_FACE)
    trim = bezel().intersect(block(X0-1, TERMINAL_FACE+1, Y0-1, BACK+1, BEZEL_SPLIT+0.22, TOP)).solids()[0]
    # Build the same groove on both edges. On the port side it receives
    # the panel itself. On the rear it receives the raised tongue.
    trim -= block(PANEL_LEFT-0.35, PANEL_RIGHT+0.35, FACE-0.25, BACK+1,
                  BEZEL_SPLIT, CEILING+0.1)
    trim -= yz(X0-1, TERMINAL_FACE-X0+2,
               [(-1.65, BEZEL_SPLIT), (2, BEZEL_SPLIT),
                (2, CEILING+1), (-0.45, CEILING+1)])
    inner_jaw = [(BACK+0.75, PANEL_TOP-0.6), (BACK+1.95, PANEL_TOP-0.6),
                 (BACK+1.95, CEILING+0.1), (BACK+0.35, CEILING+0.1),
                 (BACK+0.35, PANEL_TOP)]
    rear_trim = trim.mirror(Plane.XZ.offset(-MID_Y))
    skin = seam_wall(BEZEL_SPLIT+SEAM_CLEARANCE, CEILING+0.1)
    rear_skin = skin.intersect(
        block(X0-1, TERMINAL_FACE+1, REAR_CORNER_Y, Y1+1, BEZEL_SPLIT, TOP)).solids()[0]
    roof += (rear_trim + rear_skin) - rear_arch(SEAM_CLEARANCE)
    microsd_skin = skin.intersect(
        block(X0-1, X0+WALL, Y0-1, REAR_CORNER_Y, BEZEL_SPLIT, TOP)).solids()[0]
    roof += microsd_skin - end_arch(X0-1, WALL+1, SEAM_CLEARANCE)
    speaker_skin = skin.intersect(
        block(TERMINAL_FACE-SPEAKER_SKIN, TERMINAL_FACE+1,
              FRONT_CORNER_Y, REAR_CORNER_Y, BEZEL_SPLIT, TOP)).solids()[0]
    roof += speaker_skin - end_arch(TERMINAL_FACE-SPEAKER_SKIN, SPEAKER_SKIN+1, SEAM_CLEARANCE)
    roof += trim - along_y(DC_X, DC_AXIS_Z, 7.7, Y0-1, FACE-0.15)
    roof += yz(GROOVE_START, GROOVE_END-GROOVE_START, inner_jaw)
    roof += yz(GROOVE_START, GROOVE_END-GROOVE_START,
               [(2*MID_Y-y,z) for y,z in inner_jaw])

    # Optional 6 x 2 x 2 mm silicone sponge pads load both catches and
    # seat the panel. The ledges under the pads print directly on the roof.
    for y in (PIVOT_Y, 2*MID_Y-PIVOT_Y):
        for x in (24, 52):
            roof += block(x-3.5, x+3.5, y-1.0, y+1.0, CEILING-0.65, CEILING+0.1)

    # Engage the broad speaker-side hook first, then lower the latch end.
    roof += xz(LID_HOOK_Y, LID_HOOK_WIDTH,
               [(TERMINAL_FACE-3.38, CEILING+0.1), (TERMINAL_FACE-2.12, CEILING+0.1),
                (TERMINAL_FACE-1.95, 53.0), (TERMINAL_FACE-1.95, 51.7), (TERMINAL_FACE-3.0, 51.7),
                (TERMINAL_FACE-3.96, 52.15), (TERMINAL_FACE-3.96, 53.25),
                (TERMINAL_FACE-3.28, 53.25), (TERMINAL_FACE-3.0, 53.53),
                (TERMINAL_FACE-3.0, 54.15)])

    clip_x = X0+WALL+0.40
    roof += block(clip_x, clip_x+1.3, CLIP_START, CLIP_START+CLIP_WIDTH,
                  41.5-CLIP_DROP, CEILING+0.1)
    roof += xz(CLIP_START, CLIP_WIDTH,
               [(clip_x+0.1, 41.5-CLIP_DROP), (clip_x-1.70, 42.95-CLIP_DROP),
                (clip_x-1.70, 46.04-CLIP_DROP), (clip_x-0.72, 46.04-CLIP_DROP),
                (clip_x+0.1, 46.27-CLIP_DROP)])
    roof += xz(CLIP_START, CLIP_WIDTH,
               [(clip_x+2.1, CEILING+0.1), (clip_x+1.25, CEILING+0.1),
                (clip_x+1.25, CEILING-2.0), (clip_x+1.3, CEILING-2.0)])
    # The column nearest the speaker face includes the four screwdriver holes.
    rows = [SPEAKER_Y[0]-n*5.1 for n in (4,3,2,1)] + [
        *SPEAKER_Y[:2], (SPEAKER_Y[1]+SPEAKER_Y[2])/2,
        *SPEAKER_Y[2:], SPEAKER_Y[-1]+5.1]
    holes = [peg(SCREW_X-6.5*col, y, 2.15, CEILING-1, TOP+1)
             for col in range(10) for y in rows]
    return roof.cut(*holes)


def main():
    body, low, high = base(), lower_lid(), upper_lid()
    panel = port_panel()
    dc_plug = along_y(DC_X, DC_AXIS_Z, 7, Y0-6, FACE-0.2)
    assert not high.intersect(dc_plug).solids(), 'Upper lid crowds the DC plug'
    parts = [('base',body,Pos(),'#43605F'), ('lower-top',low,Pos(0,0,-LOW_BOTTOM),'#648280'),
             ('upper-top',high,Pos(0,0,TOP)*Rot(180,0,0),'#648280'),
             ('port-panel',panel,Pos(0,0,-FACE)*Rot(90,0,0),'#AFB5A5')]
    # Exercise the bottom-tab entry and rotation with the boards in place.
    # The registered DAC STEP was also checked separately against this motion.
    clearance = [body]
    for z, length in ((PI_BOTTOM,85), (DAC_BOTTOM,65), (AMP_BOTTOM,65)):
        clearance.append(block(0,length,0,56,z,z+1.6))
    for x in (34.29,51.435):
        clearance.append(along_y(x,RCA_Z,4.15,-9.97,-0.67))
    poses = [(START_ANGLE, lift) for lift in (12,8,6,4,2,1)]
    poses += [(angle, 0) for angle in range(START_ANGLE,-1,-1)]
    for angle, lift in poses:
        moving = panel_pose(angle, lift)*panel
        for fixed in clearance:
            assert not moving.intersect(fixed).solids(), ('panel installation', angle, lift)
    for a,b in combinations(parts,2):
        overlap = a[1].intersect(b[1]).solids()
        assert not overlap, (a[0], b[0], [str(v.bounding_box()) for v in overlap])
    # The release flexes as the lid closes. Check the rigid lid and hook
    # as the lid starts just beyond the speaker wall and rocks into place.
    rigid_lid = high - block(X0-0.5, 1, CLIP_START-0.05,
                             CLIP_START+CLIP_WIDTH+0.05, 37, 49)
    lid_poses = [(15, 0.65, lift) for lift in (12, 8, 6, 4, 2, 1, 0.5, 0)]
    lid_poses += [(angle, min(0.65, 0.11*angle), 0) for angle in range(15, -1, -1)]
    for angle, offset, lift in lid_poses:
        moving = lid_pose(angle, offset, lift)*rigid_lid
        for fixed in (body, low, panel):
            assert not moving.intersect(fixed).solids(), ('upper lid installation', angle, offset, lift)
    lift_test = Pos(0,0,0.9)*high
    assert lift_test.intersect(body).solids(), 'End latch does not catch'
    assert lift_test.intersect(low).solids(), 'Speaker-side hook does not catch'
    # Check the speaker catch even if the hook prints 0.2 mm farther
    # toward the USB end. Isolate the tooth to exclude incidental contact.
    tooth, = high.intersect(block(TERMINAL_FACE-4.1, TERMINAL_FACE-3.32,
                                 LID_HOOK_Y, LID_HOOK_Y+LID_HOOK_WIDTH, 51.7, 53.25)).solids()
    assert (Pos(0.2,0,0.6)*tooth).intersect(low).solids(), 'Insufficient hook overlap'
    for part in (body, low, high):
        for y in SPEAKER_Y:
            driver = peg(SCREW_X, y, 2, AMP_BOTTOM, TOP+8)
            assert not part.intersect(driver).solids(), ('speaker screwdriver', y)
            wire = block(TERMINAL_FACE-WALL-0.5, END+4, y-1.5, y+1.5, WIRE_Z-2, WIRE_Z+2)
            assert not part.intersect(wire).solids(), ('speaker wire', y)
    for name, solid, placement, colour in parts:
        assert solid.is_valid and len(solid.solids())==1, name
        solid.label, solid.color = name, Color(colour)
        printable = placement*solid
        assert abs(printable.bounding_box().min.Z)<1e-5
        assert export_stl(printable,OUT/f'{name}.stl',tolerance=0.06)
    assert export_step(Compound(children=[part for _,part,_,_ in parts]), OUT / f'{MODEL_NAME}.step')


if __name__=='__main__':
    main()
