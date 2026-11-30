"""Entry point: `smartamp-selftest [options]` runs the tiers;
`smartamp-selftest observe <what>` watches for an outside stimulus;
`smartamp-selftest tune` measures the echo canceller and recommends its
tuning; `smartamp-selftest listen` measures how well the amp hears a talker
over its own music."""

from __future__ import annotations

import argparse
import json
import os
import socket
import sys
from pathlib import Path
from typing import TYPE_CHECKING

from .config import SelftestConfig
from .observe import OBSERVATIONS, observe
from .report import Check, Outcome, Report
from .runtime import Runtime
from .session import Options, Session
from .tiers import TIER_NAMES, TIERS

if TYPE_CHECKING:
    from .listen import ListenOptions
    from .tune import TuneOptions


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="smartamp-selftest")
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--json", action="store_true", help="print the report as JSON")
    parser.add_argument("--silent", action="store_true", help="skip the audible tiers")
    parser.add_argument("--force", action="store_true",
                        help="test even while something is playing")
    parser.add_argument("--restart", action="store_true",
                        help="include the tier that restarts the daemons")
    parser.add_argument("--only", default="", help="comma-separated tiers to run")
    parser.add_argument("--skip", default="", help="comma-separated tiers to skip")
    parser.add_argument("--level", type=int, default=None,
                        help="music level for the acoustic tier")
    parser.add_argument("--min-rise-db", type=float, default=None,
                        help="how far the array must hear the speaker rise")
    subparsers = parser.add_subparsers(dest="mode")
    watch = subparsers.add_parser("observe", help="watch for an outside stimulus")
    watch.add_argument("what", choices=sorted(OBSERVATIONS))
    watch.add_argument("--seconds", type=float, default=15.0)
    watch.add_argument("--marker", default="")
    tune = subparsers.add_parser(
        "tune", help="measure the echo canceller and recommend its tuning (loud; reboots the DSP)")
    tune.add_argument("--json", dest="tune_json", action="store_true",
                      help="print the report as JSON")
    tune.add_argument("--level", dest="tune_level", type=int, default=None,
                      help="music level to measure at, in percent (default 60)")
    tune.add_argument("--amplitude", type=float, default=None,
                      help="peak of the noise stimulus, 0 to 1 (default 0.3)")
    tune.add_argument("--mics", default=None,
                      help="comma-separated microphones to measure the lag of (default 0,1,2,3)")
    tune.add_argument("--skip-verify", action="store_true",
                      help="measure and recommend without rebooting the DSP to verify")
    tune.add_argument("--apply", action="store_true",
                      help="leave the recommended registers in place until the array next enumerates")
    tune.add_argument("--force", dest="tune_force", action="store_true",
                      help="tune even while something is playing")
    tune.add_argument("--headrooms", default=None,
                      help="comma-separated output headrooms, in 48 kHz frames, to repeat the reference check at")
    listen = subparsers.add_parser(
        "listen", help="measure speech from a second loudspeaker over the amp's music (as loud as its plan)")
    listen.add_argument("--plan", type=Path, required=True,
                        help="the scenes and speech tracks, as tools/e2e/src/listen.mjs writes them")
    listen.add_argument("--json", dest="listen_json", action="store_true",
                        help="print the report as JSON")
    listen.add_argument("--save", type=Path, default=None,
                        help="a directory to keep each scene's recording in")
    listen.add_argument("--force", dest="listen_force", action="store_true",
                        help="test even while something is playing")
    args = parser.parse_args(argv)

    config = SelftestConfig.load(args.config)
    if os.geteuid() not in (0, config.uid):
        print("smartamp-selftest must run as root (sudo) or as the service account", file=sys.stderr)
        return 2
    tuning = args.mode == "tune"
    listening = args.mode == "listen"
    options = Options(
        silent=bool(args.silent),
        force=(bool(args.force) or (tuning and bool(args.tune_force))
               or (listening and bool(args.listen_force))),
        restart=bool(args.restart),
        only=_names(args.only),
        skip=_names(args.skip),
        music_volume=args.level,
        min_rise_db=args.min_rise_db,
    )
    unknown = (options.only | options.skip) - set(TIER_NAMES)
    if unknown:
        parser.error(f"unknown tiers {sorted(unknown)}; choose from {', '.join(TIER_NAMES)}")

    report = Report(host=socket.gethostname())
    session = Session(config, Runtime(config), report, options)
    if args.mode == "observe":
        return _observe(session, str(args.what), float(args.seconds), str(args.marker))
    if tuning:
        return _tune(session, _tune_options(parser, args, options.force),
                     as_json=bool(args.json or args.tune_json))
    if listening:
        return _listen(session, parser, args, options.force)
    return _run(session, report, as_json=bool(args.json))


def _names(value: str) -> set[str]:
    return {name.strip() for name in value.split(",") if name.strip()}


def _names_in_order(value: str) -> list[str]:
    names: list[str] = []
    for name in value.split(","):
        if name.strip() and name.strip() not in names:
            names.append(name.strip())
    return names


def _tune_options(parser: argparse.ArgumentParser, args: argparse.Namespace,
                  force: bool) -> TuneOptions:
    # Tuning is the one mode that needs numpy, so the tiers never import it.
    from .tune import DEFAULT_AMPLITUDE, DEFAULT_LEVEL, MAX_HEADROOM_FRAMES, MICS, TuneOptions

    level = DEFAULT_LEVEL if args.tune_level is None else int(args.tune_level)
    amplitude = DEFAULT_AMPLITUDE if args.amplitude is None else float(args.amplitude)
    if not 1 <= level <= 100:
        parser.error("--level must be a percent from 1 to 100")
    if not 0.0 < amplitude <= 1.0:
        parser.error("--amplitude must be above 0 and at most 1")
    mics = MICS
    if args.mics is not None:
        try:
            mics = tuple(sorted({int(mic) for mic in _names(str(args.mics))}))
        except ValueError:
            parser.error(f"--mics takes microphone numbers, not {args.mics!r}")
    if not mics or any(mic not in MICS for mic in mics):
        parser.error(f"--mics takes some of {','.join(str(mic) for mic in MICS)}")
    headrooms: tuple[int, ...] = ()
    if args.headrooms is not None:
        try:
            headrooms = tuple(int(frames) for frames in _names_in_order(str(args.headrooms)))
        except ValueError:
            parser.error(f"--headrooms takes frame counts, not {args.headrooms!r}")
        if not headrooms or any(not 0 <= frames <= MAX_HEADROOM_FRAMES for frames in headrooms):
            parser.error(f"--headrooms takes frame counts from 0 to {MAX_HEADROOM_FRAMES}")
    return TuneOptions(level=level, amplitude=amplitude, mics=mics,
                       skip_verify=bool(args.skip_verify), apply=bool(args.apply), force=force,
                       headrooms=headrooms)


def _run(session: Session, report: Report, *, as_json: bool) -> int:
    try:
        session.open()
    except OSError as error:
        report.add(Check("services", "audio manager socket", Outcome.FAIL,
                         f"{session.config.socket}: {error}"))
        _print(report, as_json)
        return report.exit_code
    try:
        for tier in TIERS:
            if session.options.only and tier.name not in session.options.only:
                continue
            if tier.name in session.options.skip:
                report.add(Check(tier.name, tier.name, Outcome.SKIP, "--skip"))
                continue
            try:
                tier.run(session)
            except Exception as error:  # noqa: BLE001 - one tier must not end the run
                report.add(Check(tier.name, f"{tier.name} tier", Outcome.FAIL,
                                 f"{type(error).__name__}: {error}"))
    finally:
        try:
            session.close()
        except Exception as error:  # noqa: BLE001
            report.add(Check("restore", "levels restored", Outcome.FAIL,
                             f"{type(error).__name__}: {error}"))
    _print(report, as_json)
    return report.exit_code


def _tune(session: Session, options: TuneOptions, *, as_json: bool) -> int:
    from .tune import TuneReport, run_tune

    try:
        session.open()
    except OSError as error:
        report = TuneReport.refused(socket.gethostname(), options,
                                    f"audio manager socket {session.config.socket}: {error}")
    else:
        try:
            report = run_tune(session, options)
        finally:
            session.control.close()
    print(report.render_json() if as_json else report.render_text())
    return report.exit_code


def _listen(session: Session, parser: argparse.ArgumentParser, args: argparse.Namespace,
            force: bool) -> int:
    # Like tuning, the one other mode that needs numpy.
    from .listen import ListenOptions, ListenReport, Plan, run_listen

    try:
        plan = Plan.load(Path(args.plan))
    except (OSError, ValueError, KeyError) as error:
        parser.error(f"--plan: {error}")
    listen_options: ListenOptions = ListenOptions(plan=plan, force=force, save=args.save)
    try:
        session.open()
    except OSError as error:
        report = ListenReport.refused(socket.gethostname(),
                                      f"audio manager socket {session.config.socket}: {error}")
    else:
        try:
            report = run_listen(session, listen_options)
        finally:
            session.control.close()
    print(report.render_json() if bool(args.json or args.listen_json) else report.render_text())
    return report.exit_code


def _observe(session: Session, what: str, seconds: float, marker: str) -> int:
    session.open()
    try:
        result = observe(session, what, seconds, marker)
    finally:
        session.close()
    print(json.dumps(result))
    return 0


def _print(report: Report, as_json: bool) -> None:
    print(report.render_json() if as_json else report.render_text())


if __name__ == "__main__":
    raise SystemExit(main())
