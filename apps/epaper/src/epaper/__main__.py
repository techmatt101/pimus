"""Entry point: `python3 -m epaper --config ... --status ...`."""

from __future__ import annotations

import argparse
import logging
import os
import signal
import threading
from pathlib import Path
from types import FrameType

from .config import EpaperConfig
from .panel import InkyPanel
from .refresher import Refresher
from .server import create_server


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--status", type=Path, required=True)
    args = parser.parse_args()
    level = getattr(
        logging, os.environ.get("SMARTAMP_LOG_LEVEL", "info").upper(), logging.INFO
    )
    logging.basicConfig(level=level, format="%(asctime)s %(levelname)s %(message)s")

    config = EpaperConfig.load(args.config)
    refresher = Refresher(InkyPanel(config), args.status, config.min_refresh_seconds)
    server = create_server(config, os.environ.get("EPAPER_TOKEN", "").strip(), refresher)
    worker = threading.Thread(target=refresher.run, name="refresher", daemon=True)
    worker.start()

    def stop(_signal: int, _frame: FrameType | None) -> None:
        refresher.stop()
        # shutdown() waits for serve_forever to return, which runs on this
        # thread, so it is asked from another.
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    logging.info("listening on port %d", config.port)
    server.serve_forever()
    server.server_close()
    # A refresh in progress is left to finish: cutting the panel off mid-way
    # leaves it half drawn until the next one.
    worker.join(timeout=60)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
