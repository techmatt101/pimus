"""Build and slice-check a case's Bambu Studio print project.

    python3 tools/cad/plate.py <case folder> [--profile other.3mf]

Arranges the folder's STLs on one plate with the printer, process and filament
settings saved in the project it replaces, slices the plate to prove it prints,
and writes <folder name>.3mf. The STLs and the project are in the folder's
models directory, or in the folder itself when it has none. Settings changed and saved in Bambu Studio are
therefore kept. A folder with no project yet takes them from --profile.

The slice has to come back with no warnings and no support toolpaths, or the
project is left as it was. The slicer's floating-region warning is the one
check that sees a wall with nothing under it; the fit checks in case.py do not.

Standard library only. Needs Bambu Studio installed; BAMBU_STUDIO names the
binary when it is not in /Applications.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

STUDIO = "/Applications/BambuStudio.app/Contents/MacOS/BambuStudio"
SETTINGS = "Metadata/project_settings.config"
# Each preset file the command line loads, and the project setting that names it.
PRESETS = {"machine": "printer_settings_id", "process": "print_settings_id", "filament": "filament_settings_id"}


def presets(project, scratch):
    """Split the project's saved settings into the three preset files."""
    with zipfile.ZipFile(project) as archive:
        saved = json.loads(archive.read(SETTINGS))
    # An empty list crashes the command line's loader.
    saved = {key: value for key, value in saved.items() if value != []}
    machine = saved[PRESETS["machine"]]
    paths = {}
    for kind, key in PRESETS.items():
        name = saved[key][0] if isinstance(saved[key], list) else saved[key]
        preset = {**saved, "type": kind, "name": name, "from": "system"}
        if kind != "machine":
            preset["compatible_printers"] = [machine]
        paths[kind] = scratch / f"{kind}.json"
        paths[kind].write_text(json.dumps(preset))
    return paths


def studio(binary, paths, models, out, *extra):
    out.mkdir()
    command = [binary, "--datadir", str(out.parent / "data"), "--debug", "2",
               "--load-settings", f"{paths['machine']};{paths['process']}",
               "--load-filaments", str(paths["filament"]), "--arrange", "1", *extra,
               "--export-3mf", "plate.3mf", "--outputdir", str(out), *map(str, models)]
    run = subprocess.run(command, capture_output=True, text=True)
    if run.returncode or not (out / "plate.3mf").exists():
        sys.exit(f"Bambu Studio failed ({run.returncode}):\n{(run.stdout + run.stderr)[-2000:]}")
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("folder", type=Path)
    parser.add_argument("--profile", type=Path, help="a .3mf project to take the settings from")
    args = parser.parse_args()
    folder = args.folder.resolve()
    models = folder / "models" if (folder / "models").is_dir() else folder
    project = models / f"{folder.name}.3mf"
    profile = args.profile or project
    binary = os.environ.get("BAMBU_STUDIO", STUDIO)
    if not Path(binary).exists():
        sys.exit(f"Bambu Studio is not at {binary}; install it or set BAMBU_STUDIO")
    if not profile.exists():
        sys.exit(f"{profile} does not exist; pass --profile with a project that has the settings")
    stls = sorted(models.glob("*.stl"), key=lambda path: -path.stat().st_size)
    if not stls:
        sys.exit(f"no STLs in {models}; run the folder's case.py first")

    with tempfile.TemporaryDirectory() as temporary:
        scratch = Path(temporary)
        paths = presets(profile, scratch)
        copies = [Path(shutil.copy(stl, scratch)) for stl in stls]

        sliced = studio(binary, paths, copies, scratch / "sliced", "--slice", "0")
        result = json.loads((sliced / "result.json").read_text())
        plate = result["sliced_plates"][0]
        seconds = int(plate["total_predication"])
        grams = sum(filament["total_used_g"] for filament in plate["filaments"])
        supports = sum(gcode.read_text().count("; FEATURE: Support") for gcode in sliced.glob("plate_*.gcode"))
        warning = plate.get("warning_message") or ""
        print(f"{', '.join(stl.name for stl in stls)}: "
              f"{seconds // 3600} h {seconds % 3600 // 60} min, {grams:.2f} g")
        if result["error_string"] != "Success." or warning or supports:
            sys.exit(f"not printable as it stands: {result['error_string']} "
                     f"warning={warning!r} support toolpaths={supports}; {project.name} left alone")

        # The project people open is the plate before slicing, so it carries
        # no G-code for one machine's firmware.
        unsliced = studio(binary, paths, copies, scratch / "project")
        shutil.copy(unsliced / "plate.3mf", project)
    print(f"no warnings, no supports; wrote {project}")


if __name__ == "__main__":
    main()
