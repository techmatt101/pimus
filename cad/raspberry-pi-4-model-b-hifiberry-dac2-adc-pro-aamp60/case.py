# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0"]
# ///
"""Snap-fit enclosure for Raspberry Pi 4 Model B, DAC2 ADC Pro and AAmp60."""
from itertools import combinations
from pathlib import Path

from build123d import (
    Align, Axis, Box, Color, Compound, Cylinder, Plane, Polygon, Pos,
    RectangleRounded, Rot, SlotOverall, export_step, export_stl, extrude, fillet, loft,
)

OUT = Path(__file__).resolve().parent
MODEL_NAME = "raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60"

# X runs towards Ethernet, Y towards the GPIO header, and Z up from the tray.
# The origin in XY is the Pi's microSD-end corner on the USB-C edge.
PI_BOTTOM = 8
PI_TOP = PI_BOTTOM + 1.6
PI_HOLES = [(x, y) for x in (3.5, 61.5) for y in (3.5, 52.5)]
DAC_BOTTOM = PI_TOP + 12
X0, END = -9, 88.4
Y0, Y1 = -4.8, 56 + 4.8
FACE, BACK = -1.0, 0.6
END_PORTS = ((9, 16.4, 17.6), (27, 16.4, 17.6), (45.75, 17.8, 16.8))

# The AAmp60 height and terminal locations come from the photographed stack.
AMP_BOTTOM = PI_BOTTOM + 29
SPEAKER_Y = (25.7, 30.8, 40.9, 46.0)
SCREW_X = 63.1
WIRE_Z = PI_BOTTOM + 35.6
CEILING = PI_BOTTOM + 43 + 5
TERMINAL_FACE = 70.2
LEDGE_TOP = 31.5

WALL = 1.68
FLOOR = 1.6
ROOF = 1.6
TOP = CEILING + ROOF
LEDGE = 1.4

PANEL_LEFT, PANEL_RIGHT = 0.35, 60.85
PANEL_FOOT, PANEL_TOP = 5.8, 54.0
CORNER = 2.6
PIVOT_Y = (FACE + BACK)/2
BEZEL_SPLIT = PANEL_TOP - CORNER - 0.8
TAB_CENTRES = (14, 46)
TAB_WIDTH = 7.2
TAB_BOTTOM = 2.6
TAB_CLEARANCE = 0.18
# Side view registered against the Pi edge and the 58 mm mounting pitch.
# The DC housing is centred slightly below the barrel's mating axis.
DC_X = 12.4
DC_HOUSING_Z = 45.35
DC_AXIS_Z = 46.2
PI_AV_X = 54.0
START_ANGLE = 45
JOINT = 65.2
LOW_BOTTOM = LEDGE_TOP - LEDGE
KEY_Y = (5.1, 52.2)
# The sole release sits directly across from the centre of the port panel.
CLIP_CENTRE = (PANEL_LEFT + PANEL_RIGHT)/2
CLIP_WIDTH = 12
CLIP_START = CLIP_CENTRE - CLIP_WIDTH/2
# Front tangent of the 5 mm corner on the speaker wall.
CORNER_END_Y = Y0 + 5
SD_CENTRE_Y = 28.0
SD_FACE_X = -2.6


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


def bezel():
    # The same rounded opening continues through the fixed jambs and lid.
    # The reveal flares outwards, giving plug shoulders and the tilt path room.
    front = outline(FLOOR-0.1, CEILING, TERMINAL_FACE).intersect(
        block(X0-1, JOINT, Y0-1, -0.35, 0, TOP)).solids()[0]
    cutter = loft([aperture_profile(y, gap, PANEL_FOOT-0.65, PANEL_TOP-2.0) for y, gap in
                   ((Y0-0.5, 2.45), (Y0+0.3, 2.45), (FACE-0.5, 0.8),
                    (BACK+1, 0.8))], ruled=True)
    # Continue the front face around the same radius as the roof. The
    # speaker wall meets this post at its tangent with a sliding clearance.
    corner = outline(FLOOR-0.1, CEILING, TERMINAL_FACE).intersect(
        block(JOINT-0.2, TERMINAL_FACE+1, Y0-1, CORNER_END_Y, 0, TOP)).solids()[0]
    return (front + corner) - cutter


def panel_pose(angle, lift=0):
    return Pos(0,PIVOT_Y,PANEL_FOOT)*Rot(angle,0,0)*Pos(0,0,lift)*Pos(0,-PIVOT_Y,-PANEL_FOOT)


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
    for x in (34.29, 51.435):
        opening = Pos(x, BACK+1, DAC_BOTTOM+9.69+1.0)*Rot(90,0,0)*SlotOverall(
            11.7, 9.7, rotation=90)
        panel -= extrude(opening, amount=BACK-FACE+2, dir=(0,-1,0))
        panel -= block(x-5.5, x+5.5, -0.67, BACK+1, 22.8, 36.8)
    panel -= panel_aperture(DC_X, DC_HOUSING_Z, 11.0, 12.0, 1.05)
    for x in TAB_CENTRES:
        panel += block(x-TAB_WIDTH/2,x+TAB_WIDTH/2,FACE,BACK,TAB_BOTTOM,PANEL_FOOT+1)
    return panel


def sd_card_recess(body):
    # Bring the wall towards the board below the vents, with sloping returns
    # at the sides and above the opening to keep the base printable flat.
    def wedge(clearance):
        edge = X0 - 1 + clearance
        face = SD_FACE_X + clearance
        ceiling = 10.5 + clearance
        section = xz(SD_CENTRE_Y - 21, 42,
                     [(edge, -1), (face, -1), (face, ceiling),
                      (edge, ceiling + face - edge)])
        plan = Polygon((edge, SD_CENTRE_Y - 19 - clearance),
                       (face, SD_CENTRE_Y - 15 - clearance),
                       (face, SD_CENTRE_Y + 15 + clearance),
                       (edge, SD_CENTRE_Y + 19 + clearance), align=None)
        return section.intersect(Pos(0, 0, -2)*extrude(plan, amount=24)).solids()[0]

    pocket = wedge(0)
    shell = wedge(WALL).intersect(
        block(X0, SD_FACE_X+WALL+1, 4, 52, 0, 20)).solids()[0]
    body = (body + shell) - pocket
    slot = yz(X0-1, 10, [(16, 3.3), (40, 3.3), (40, 8.8),
                         (37, 11.8), (19, 11.8), (16, 8.8)])
    scoop = block(X0-3, 2, 18.5, 37.5, -1, 4.1)
    scoop = fillet(scoop.edges().filter_by(Axis.Z), 2.3)
    return body.cut(slot, scoop)


def base():
    tray = outline(0, FLOOR, END)
    for x, y in PI_HOLES:
        tray += peg(x, y, 3.2, FLOOR-0.1, PI_BOTTOM)
        tray -= peg(x, y, 1.45, -1, PI_BOTTOM+1)
        tray -= peg(x, y, 2.65, -1, 2)
    floor_vents = [block(x, x+3, y, y+10, -1, FLOOR+1)
                   for x in range(9, 80, 7) for y in (9, 23, 37)]
    tray = tray.cut(*floor_vents)
    outer = outline(FLOOR-0.1, LOW_BOTTOM-0.25, END)
    lower = outer - outline(FLOOR-1, LOW_BOTTOM, END, inset=WALL)
    upper = outline(LOW_BOTTOM-0.3, CEILING, TERMINAL_FACE)
    upper -= outline(LOW_BOTTOM-1, CEILING+1, TERMINAL_FACE, WALL)
    # Only the fixed side walls rise above the ledge. The removable riser
    # clears the Pi USB connectors during vertical installation.
    upper -= block(JOINT, END+1, Y0-1, Y1+1, FLOOR, TOP+1)
    walls = lower + upper
    walls -= block(X0-1, JOINT, Y0-1, -0.50, FLOOR-1, TOP+1)
    walls -= block(X0-1, JOINT+0.22, Y0-1, -0.13, BEZEL_SPLIT, TOP+1)
    # All end-port notches are open to the top for dropping the stack in.
    for y, width, _ in END_PORTS:
        walls -= block(84, END+1, y-width/2, y+width/2, PI_TOP-0.8, CEILING+1)
    walls -= block(84.4, 85.45, -0.4, 56.4, PI_BOTTOM-0.4, CEILING+1)
    body = tray + walls
    # Keep one skin behind the bevel. The bottom shoulders and upper lid
    # locate the panel, so it needs no full-height ribs behind the frame.
    front = bezel() - block(X0-1, TERMINAL_FACE+1, Y0-1, BACK+1, BEZEL_SPLIT, TOP+1)
    front -= outline(FLOOR-0.2, BEZEL_SPLIT+0.1, TERMINAL_FACE, WALL)
    body += front

    half_slot = TAB_WIDTH/2 + TAB_CLEARANCE
    for x in TAB_CENTRES:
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
        rail = outline(LOW_BOTTOM-0.4, LEDGE_TOP, END).intersect(
            block(JOINT, END+1, lo, hi, LOW_BOTTOM-1, LEDGE_TOP+1)).solids()[0]
        body += rail
        inside = hi-1.0 if lo==Y0 else lo-0.25
        body -= block(72.05, END+1, inside, inside+1.25, LOW_BOTTOM-0.05, LEDGE_TOP-0.44)
    # Flare the window on the outer face so the button is reachable with
    # a thumb. The inner edge of the window is the retaining shoulder.
    profiles = []
    for y, w, h in ((Y1+0.3, 18, 8), (Y1-0.15, 18, 8),
                    (Y1-WALL+0.55, CLIP_WIDTH+0.8, 4.6), (Y1-WALL-1, CLIP_WIDTH+0.8, 4.6)):
        profiles.append(Pos(CLIP_CENTRE,y,44.0)*Rot(90,0,0)*RectangleRounded(w,h,0.7))
    body -= loft(profiles, ruled=True)
    # Give chunky overmoulds room at the socket shoulders even when a socket
    # nose sits just behind the new end rim. The window dividers remain.
    body -= block(END-0.8, END+1, -3.2, 58.0, 6, 29)
    # Clear the Pi edge beside the fixed rounded post.
    body -= block(JOINT-0.5, TERMINAL_FACE+0.4, -0.2, 0.4, PI_BOTTOM-0.35, PI_TOP+0.35)
    body = sd_card_recess(body)
    for y in (5, 12, 19, 26, 33, 40, 47, 54):
        vent = block(X0-1, X0+WALL+1, y-1.6, y+1.6, 19.2, 35.2)
        body -= fillet(vent.edges().filter_by(Axis.X), 1.4)
    for x in range(1, 80, 6):
        body -= block(x, x+3, Y1-WALL-1, Y1+1, 7, 17)
    return body


def lower_lid():
    # The flat ledge is printed underside-down with the speaker wall upright.
    shelf = outline(LOW_BOTTOM, LEDGE_TOP, END).intersect(
        block(JOINT+0.25, END+1, Y0-1, Y1+1, LOW_BOTTOM-1, LEDGE_TOP+1)).solids()[0]
    for lo, hi, lip_lo, lip_hi in ((Y0-1, Y0+2.6, Y0+1.65, Y0+2.65),
                                    (Y1-2.6, Y1+1, Y1-2.65, Y1-1.65)):
        shelf -= block(JOINT, END+1, lo, hi, LOW_BOTTOM-1, LEDGE_TOP+1)
        shelf += block(72.3, 81.7, lip_lo, lip_hi, LOW_BOTTOM+0.18, LEDGE_TOP-0.66)
    # The open-ended notch passes the fixed rounded post as the shelf slides.
    post_clearance = block(JOINT-1, TERMINAL_FACE+0.25, Y0-1, CORNER_END_Y+0.25, LOW_BOTTOM-1, TOP)
    shelf -= post_clearance
    ring = outline(LEDGE_TOP-0.1, CEILING-0.25, TERMINAL_FACE)
    ring -= outline(LEDGE_TOP-1, CEILING+1, TERMINAL_FACE, WALL)
    riser = ring.intersect(block(JOINT+0.25, TERMINAL_FACE+1, Y0+2.6, Y1-2.6,
                                 LOW_BOTTOM, CEILING+1)).solids()[0]
    riser -= post_clearance
    part = shelf + riser
    for first, second in (SPEAKER_Y[:2], SPEAKER_Y[2:]):
        cut = block(JOINT-1, TERMINAL_FACE+1, first-3.5, second+3.5, WIRE_Z-4.3, WIRE_Z+4.3)
        part -= fillet(cut.edges().filter_by(Axis.X), 1.8)
    # Taper the pocket supports so they grow out of the terminal wall.
    anchor_x = TERMINAL_FACE - WALL + 0.15
    for y in KEY_Y:
        part += xz(y-3.2, 6.4, [(anchor_x, 48.1), (anchor_x, CEILING-0.25),
                                  (64.45, CEILING-0.25), (64.45, 52.1)])
        part -= block(65.15, 67.05, y-2.25, y+2.25, 52.2, TOP)
    return part


def upper_lid():
    roof = outline(CEILING, TOP, TERMINAL_FACE)
    trim = bezel().intersect(block(X0-1, TERMINAL_FACE+1, Y0-1, BACK+1, BEZEL_SPLIT+0.22, TOP)).solids()[0]
    # The continuous bevel itself retains the panel from the outside.
    trim -= block(PANEL_LEFT-0.35, PANEL_RIGHT+0.35, FACE-0.25, BACK+1,
                  BEZEL_SPLIT, PANEL_TOP+0.3)
    # Clear the DC plug shoulder where the bevel crosses the socket face.
    trim -= along_y(DC_X, DC_AXIS_Z, 7.7, Y0-1, FACE-0.15)
    roof += trim
    roof += block(PANEL_LEFT+4, PANEL_RIGHT-4, BACK+0.25, BACK+1.6, PANEL_TOP-1.5, CEILING+0.1)
    for y in KEY_Y:
        roof += block(65.4, 66.8, y-2, y+2, 52.55, CEILING+0.1)
    rear = Y1-WALL-0.30
    roof += block(CLIP_START, CLIP_START+CLIP_WIDTH, rear-1.55, rear, 41.3, CEILING+0.1)
    roof += yz(CLIP_START, CLIP_WIDTH, [(rear-0.1, 41.3), (rear+1.25, 42.9),
                                        (rear+1.25, 45.6), (rear-0.1, 46.0)])
    # The driver axes define the pitch and phase of the entire grille.
    rows = [SPEAKER_Y[0]-n*5.1 for n in (4,3,2,1)] + [
        *SPEAKER_Y[:2], (SPEAKER_Y[1]+SPEAKER_Y[2])/2,
        *SPEAKER_Y[2:], SPEAKER_Y[-1]+5.1]
    holes = [peg(SCREW_X-7*col, y, 2.15, CEILING-1, TOP+1)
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
        clearance.append(along_y(x,DAC_BOTTOM+9.69,4.15,-9.97,-0.67))
    poses = [(START_ANGLE, lift) for lift in (12,8,6,4,2,1)]
    poses += [(angle, 0) for angle in range(START_ANGLE,-1,-1)]
    for angle, lift in poses:
        moving = panel_pose(angle, lift)*panel
        for fixed in clearance:
            assert not moving.intersect(fixed).solids(), ('panel installation', angle, lift)
    for a,b in combinations(parts,2):
        overlap = a[1].intersect(b[1]).solids()
        assert not overlap, (a[0], b[0], [str(v.bounding_box()) for v in overlap])
    for y in SPEAKER_Y:
        for part in (body, low, high):
            assert not part.intersect(peg(SCREW_X,y,2,AMP_BOTTOM,TOP+8)).solids()
            assert not part.intersect(block(67, END+4, y-1.5, y+1.5, WIRE_Z-2, WIRE_Z+2)).solids()
    for name, solid, placement, colour in parts:
        assert solid.is_valid and len(solid.solids())==1, name
        solid.label, solid.color = name, Color(colour)
        printable = placement*solid
        assert abs(printable.bounding_box().min.Z)<1e-5
        assert export_stl(printable,OUT/f'{name}.stl',tolerance=0.06)
    assert export_step(Compound(children=[part for _,part,_,_ in parts]), OUT / f'{MODEL_NAME}.step')


if __name__=='__main__':
    main()
