# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["build123d==0.14.0", "vtk==9.7.2", "matplotlib==3.11.2"]
# ///
"""Draw the pictures in a case's guide from its case.py.

    uv run tools/cad/render.py [case folder]

A case whose case.py defines pictures() names its own views and sections;
the office amp case, the default, draws assembled.png, assembly-view.png,
rear.png and snaps.png. They go to the case's images folder. The parts are
built from the source, not read from the STLs, so the pictures can never show
a different model from the one that is checked.
"""
import importlib.util
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True      # importing case.py must not leave a cache beside it

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import vtk
from build123d import Plane, Pos, export_stl
from matplotlib.patches import PathPatch
from matplotlib.path import Path as Outline

DEFAULT = Path(__file__).resolve().parents[2] / "cad/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60"
TUB, CARRIER, LID = "#43605F", "#69847A", "#889F96"
PAPER = (0.955, 0.96, 0.955)
INK = "#16201f"


def load(folder):
    spec = importlib.util.spec_from_file_location("case", folder / "case.py")
    case = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(case)
    return case


def actors(shape, colour, scratch):
    """A shaded surface and its hard edges, by way of a throwaway STL."""
    path = Path(scratch) / f"{id(shape)}.stl"
    export_stl(shape, path, tolerance=0.01, angular_tolerance=0.05)
    reader = vtk.vtkSTLReader()
    reader.SetFileName(str(path))
    reader.Update()
    normals = vtk.vtkPolyDataNormals()
    normals.SetInputConnection(reader.GetOutputPort())
    normals.SetFeatureAngle(35)
    normals.SplittingOn()
    surface_map = vtk.vtkPolyDataMapper()
    surface_map.SetInputConnection(normals.GetOutputPort())
    surface = vtk.vtkActor()
    surface.SetMapper(surface_map)
    look = surface.GetProperty()
    look.SetColor(*[int(colour[i:i+2], 16) / 255 for i in (1, 3, 5)])
    look.SetAmbient(0.42)
    look.SetDiffuse(0.85)
    look.SetSpecular(0.08)
    look.SetSpecularPower(20)
    creases = vtk.vtkFeatureEdges()
    creases.SetInputConnection(reader.GetOutputPort())
    creases.BoundaryEdgesOff()
    creases.ManifoldEdgesOff()
    creases.NonManifoldEdgesOff()
    creases.FeatureEdgesOn()
    creases.SetFeatureAngle(35)
    creases.ColoringOff()
    edge_map = vtk.vtkPolyDataMapper()
    edge_map.SetInputConnection(creases.GetOutputPort())
    edge_map.SetResolveCoincidentTopologyToPolygonOffset()
    edges = vtk.vtkActor()
    edges.SetMapper(edge_map)
    edges.GetProperty().SetColor(0.09, 0.13, 0.12)
    edges.GetProperty().SetLineWidth(1.2)
    return [surface, edges]


def shot(path, groups, eye, focal=(41, 30, 26), size=(1100, 900), zoom=1.25, paper=PAPER):
    """An isometric view from `eye` towards `focal`, in millimetres."""
    scene = vtk.vtkRenderer()
    scene.SetBackground(*paper)
    for group in groups:
        for actor in group:
            scene.AddActor(actor)
    window = vtk.vtkRenderWindow()
    window.SetOffScreenRendering(1)
    window.SetSize(*size)
    window.SetMultiSamples(8)
    window.AddRenderer(scene)
    camera = scene.GetActiveCamera()
    camera.ParallelProjectionOn()
    camera.SetViewUp(0, 0, 1)
    # ResetCamera frames the model along the current view direction, so the
    # direction is set before it and again after it.
    for _ in range(2):
        camera.SetFocalPoint(*focal)
        camera.SetPosition(*eye)
        scene.ResetCamera()
    camera.Zoom(zoom)
    scene.ResetCameraClippingRange()
    lights = vtk.vtkLightKit()
    lights.SetKeyToFillRatio(1.6)
    lights.SetKeyToHeadRatio(2.2)
    lights.AddLightsToRenderer(scene)
    window.Render()
    grab = vtk.vtkWindowToImageFilter()
    grab.SetInput(window)
    grab.Update()
    writer = vtk.vtkPNGWriter()
    writer.SetFileName(str(path))
    writer.SetInputConnection(grab.GetOutputPort())
    writer.Write()


def outline(wire, flat):
    """The wire as one closed run of points. Its edges come in no order."""
    runs = [[flat(edge.position_at(i / 12)) for i in range(13)] for edge in wire.edges()]
    points = runs.pop(0)
    while runs:
        end = points[-1]
        gap, index, backwards = min(
            ((run[-1 if back else 0][0] - end[0])**2 + (run[-1 if back else 0][1] - end[1])**2, i, back)
            for i, run in enumerate(runs) for back in (False, True))
        run = runs.pop(index)
        points += run[::-1] if backwards else run
    return points


def section(axis, parts, plane, flat, xlim, ylim, title, notes):
    for solid, colour in parts:
        cut = solid.intersect(plane)
        for face in cut.faces() if cut is not None else []:
            points, codes = [], []
            for wire in [face.outer_wire(), *face.inner_wires()]:
                run = outline(wire, flat)
                points += run + [run[0]]
                codes += [Outline.MOVETO] + [Outline.LINETO] * (len(run) - 1) + [Outline.CLOSEPOLY]
            axis.add_patch(PathPatch(Outline(points, codes), fc=colour, ec=INK, lw=0.8))
    axis.set_xlim(*xlim)
    axis.set_ylim(*ylim)
    axis.set_aspect("equal")
    axis.axis("off")
    axis.set_title(title, fontsize=11.5, color=INK)
    for text, at, label in notes:
        axis.annotate(text, xy=at, xytext=label, fontsize=10.5, color=INK, ha="center",
                      arrowprops={"arrowstyle": "-", "color": INK, "lw": 0.7})


def snaps(path, case, parts):
    figure, (rear, end, hook) = plt.subplots(1, 3, figsize=(16.5, 5.4), dpi=110)
    figure.patch.set_facecolor("#f4f5f4")
    middle = sum(case.CARRIER_TOOTH_X) / 2
    section(rear, parts, Plane.YZ.offset(middle), lambda p: (p.Y, p.Z), (47.5, 66.5), (46.5, 59.5),
            "Carrier: top rear corner",
            [("lid", (53, 56.8), (51, 58.7)), ("tooth on the\ncarrier", (59.6, 52.9), (53.5, 49.0)),
             ("window in the\nrear wall", (60.0, 51.5), (64.0, 48.4)),
             ("this corner of the\nwall springs back", (60.0, 55.0), (64.0, 58.4))])
    middle = sum(case.LID_TOOTH_Y) / 2
    section(end, parts, Plane.XZ.offset(-middle), lambda p: (p.X, p.Z), (-14.5, 4.5), (46.5, 59.5),
            "Lid: microSD end",
            [("lid", (2.0, 56.8), (3.0, 58.7)), ("tooth", (-2.0, 52.0), (1.6, 48.6)),
             ("slot in the\nend wall", (-4.0, 51.0), (-10.2, 49.0)),
             ("this strip of wall\nbows outwards", (-4.3, 55.2), (-10.2, 58.0))])
    middle = case.HOOK_Y[0] + case.HOOK_WIDTH / 2
    section(hook, parts, Plane.XZ.offset(-middle), lambda p: (p.X, p.Z), (56.5, 75.5), (46.5, 59.5),
            "Lid: one of two hooks, speaker side",
            [("lid", (60, 56.8), (59, 58.7)), ("hook", (64.6, 53.4), (60.5, 49.6)),
             ("speaker wall of\nthe carrier", (66.4, 50.0), (71.5, 48.6)),
             ("sloped lintel", (66.6, 55.0), (71.5, 57.6))])
    figure.savefig(path, bbox_inches="tight", facecolor=figure.get_facecolor())


def draw(pictures, images):
    """The views and sections a case's pictures() names."""
    names = []
    with tempfile.TemporaryDirectory() as scratch:
        for view in pictures.get("views", []):
            groups = [actors(shape, colour, scratch) for shape, colour in view["parts"]]
            options = {key: view[key] for key in ("focal", "size", "zoom", "paper") if key in view}
            shot(images / view["name"], groups, view["eye"], **options)
            names.append(view["name"])
    for figure in pictures.get("sections", []):
        panels = figure["panels"]
        drawing, axes = plt.subplots(1, len(panels), figsize=(5.5 * len(panels), 5.6), dpi=110)
        drawing.patch.set_facecolor("#f4f5f4")
        for axis, panel in zip(axes if len(panels) > 1 else [axes], panels):
            section(axis, panel["parts"], panel["plane"], panel.get("flat", lambda p: (p.Y, p.Z)),
                    panel["xlim"], panel["ylim"], panel["title"], panel["notes"])
        drawing.savefig(images / figure["name"], bbox_inches="tight", facecolor=drawing.get_facecolor())
        names.append(figure["name"])
    return names


def main():
    folder = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT
    case = load(folder)
    images = folder / "images"
    images.mkdir(exist_ok=True)
    if hasattr(case, "pictures"):
        names = draw(case.pictures(), images)
        print(f"drew {', '.join(names)} in {images}")
        return
    tub, carrier, lid = case.build_tub(), case.build_carrier(), case.build_lid()
    with tempfile.TemporaryDirectory() as scratch:
        def closed():
            return [actors(tub, TUB, scratch), actors(carrier, CARRIER, scratch), actors(lid, LID, scratch)]
        shot(images / "assembled.png", closed(), (230, -200, 160))
        shot(images / "rear.png", closed(), (190, 230, 150))
        # The carrier part-way through its swing on the two toes, and the lid above.
        apart = [actors(tub, TUB, scratch), actors(case.carrier_pose(32, 6) * carrier, CARRIER, scratch),
                 actors(Pos(0, 0, 34) * lid, LID, scratch)]
        shot(images / "assembly-view.png", apart, (230, -200, 190), focal=(41, 20, 45), size=(1100, 1200), zoom=1.0)
    snaps(images / "snaps.png", case, [(tub, TUB), (carrier, CARRIER), (case.lid_plate() + case.lid_tooth(), LID)])
    print(f"drew assembled.png, assembly-view.png, rear.png and snaps.png in {images}")


if __name__ == "__main__":
    main()
