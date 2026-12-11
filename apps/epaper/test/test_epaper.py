from __future__ import annotations

import json
import struct
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zlib
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).parents[1] / "src"))
sys.path.insert(0, str(Path(__file__).parents[3] / "libs/audio-common/src"))

from epaper.config import EpaperConfig
from epaper.refresher import Refresher
from epaper.server import create_server


TOKEN = "correct horse battery staple"


def make_png(width: int, height: int, shade: int = 0) -> bytes:
    """A real, if tiny-bodied, PNG: one grey level over the whole picture."""

    def chunk(kind: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + kind
            + data
            + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
        )

    rows = b"".join(b"\x00" + bytes([shade]) * width for _ in range(height))
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(rows))
        + chunk(b"IEND", b"")
    )


def config(**overrides: Any) -> EpaperConfig:
    raw: dict[str, Any] = {
        "driver": "inky.inky_e673",
        "resolution": [800, 480],
        "pins": {"cs": 8, "dc": 22, "reset": 27, "busy": 26},
        "port": 0,
        "min_refresh_seconds": 180,
        "saturation": 0.0,
        "rotation": 0,
    }
    raw.update(overrides)
    return EpaperConfig.from_mapping(raw)


class FakePanel:
    def __init__(self) -> None:
        self.shown: list[bytes] = []
        self.fail_next = False

    def show(self, png: bytes) -> None:
        if self.fail_next:
            self.fail_next = False
            raise OSError("busy wait timed out")
        self.shown.append(png)


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class RefreshPolicyTest(unittest.TestCase):
    """What reaches the glass, driven step by step with a pinned clock."""

    def setUp(self) -> None:
        self.panel = FakePanel()
        self.clock = FakeClock()
        self.refresher = Refresher(self.panel, None, 180, clock=self.clock)

    def test_a_burst_refreshes_once_with_the_newest_picture(self) -> None:
        first, second, third = (make_png(800, 480, shade) for shade in (1, 2, 3))
        self.refresher.submit(first)
        self.assertEqual(self.refresher.step(), 0.0)
        self.refresher.submit(second)
        self.refresher.submit(third)
        self.clock.now += 180
        self.refresher.step()
        self.assertIsNone(self.refresher.step())
        self.assertEqual(self.panel.shown, [first, third])

    def test_a_picture_inside_the_gap_waits_rather_than_being_dropped(self) -> None:
        first, second = make_png(800, 480, 1), make_png(800, 480, 2)
        self.refresher.submit(first)
        self.refresher.step()
        self.clock.now += 60
        self.refresher.submit(second)
        self.assertAlmostEqual(self.refresher.step() or 0, 120)
        self.assertEqual(self.panel.shown, [first])
        self.assertEqual(self.refresher.snapshot()["state"], "waiting")
        self.clock.now += 120
        self.assertEqual(self.refresher.step(), 0.0)
        self.assertEqual(self.panel.shown, [first, second])

    def test_the_picture_already_up_is_not_drawn_again(self) -> None:
        picture = make_png(800, 480, 5)
        self.assertEqual(self.refresher.submit(picture), "queued")
        self.refresher.step()
        self.clock.now += 600
        self.assertEqual(self.refresher.submit(picture), "unchanged")
        self.assertIsNone(self.refresher.step())
        self.assertEqual(len(self.panel.shown), 1)

    def test_a_failed_refresh_is_reported_and_the_same_picture_tried_again(self) -> None:
        picture = make_png(800, 480, 7)
        self.panel.fail_next = True
        self.refresher.submit(picture)
        with self.assertLogs("epaper.refresher", level="ERROR"):
            self.refresher.step()
        self.assertIn("busy wait timed out", self.refresher.snapshot()["last_error"])
        self.clock.now += 180
        self.assertEqual(self.refresher.submit(picture), "queued")
        self.refresher.step()
        self.assertEqual(self.panel.shown, [picture])
        self.assertEqual(self.refresher.snapshot()["refreshes"], 1)

    def test_the_status_file_says_what_is_on_the_glass(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "status.json"
            refresher = Refresher(self.panel, path, 180, clock=self.clock)
            picture = make_png(800, 480, 9)
            refresher.submit(picture)
            refresher.step()
            published = json.loads(path.read_text())
        self.assertEqual(published["state"], "idle")
        self.assertEqual(published["refreshes"], 1)
        self.assertIsNotNone(published["last_refresh"])


class WebhookTest(unittest.TestCase):
    """The HTTP contract TRMNL HA's raw format posts to, over a real socket."""

    def setUp(self) -> None:
        self.panel = FakePanel()
        self.refresher = Refresher(self.panel, None, 0)
        self.server = create_server(config(), TOKEN, self.refresher, host="127.0.0.1")
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def post(
        self,
        body: bytes,
        token: str | None = TOKEN,
        content_type: str = "image/png",
    ) -> tuple[int, dict[str, Any]]:
        headers = {"Content-Type": content_type}
        if token is not None:
            headers["Authorization"] = f"Bearer {token}"
        request = urllib.request.Request(
            f"{self.url}/display", data=body, headers=headers, method="POST"
        )
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                return response.status, json.loads(response.read())
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def test_a_picture_is_accepted_and_reaches_the_panel(self) -> None:
        picture = make_png(800, 480, 3)
        self.assertEqual(self.post(picture), (202, {"status": "queued"}))
        self.refresher.step()
        self.assertEqual(self.panel.shown, [picture])
        self.assertEqual(self.post(picture), (202, {"status": "unchanged"}))

    def test_a_missing_or_wrong_token_is_refused(self) -> None:
        picture = make_png(800, 480)
        self.assertEqual(self.post(picture, token=None)[0], 401)
        self.assertEqual(self.post(picture, token="guess")[0], 401)
        self.assertIsNone(self.refresher.step())

    def test_the_wrong_size_or_kind_of_picture_is_refused(self) -> None:
        code, body = self.post(make_png(480, 800))
        self.assertEqual(code, 400)
        self.assertIn("800x480", body["error"])
        self.assertEqual(self.post(b"GIF89a not a png")[0], 400)
        self.assertEqual(self.post(make_png(800, 480), content_type="image/jpeg")[0], 415)
        self.assertIsNone(self.refresher.step())

    def test_a_portrait_mount_takes_a_portrait_picture(self) -> None:
        server = create_server(config(rotation=90), TOKEN, self.refresher, host="127.0.0.1")
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            self.url = f"http://127.0.0.1:{server.server_address[1]}"
            self.assertEqual(self.post(make_png(480, 800))[0], 202)
            self.assertEqual(self.post(make_png(800, 480))[0], 400)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_health_answers_without_a_token(self) -> None:
        with urllib.request.urlopen(f"{self.url}/health", timeout=5) as response:
            self.assertEqual(json.loads(response.read())["state"], "idle")

    def test_the_webhook_will_not_listen_without_a_token(self) -> None:
        with self.assertRaises(ValueError):
            create_server(config(), "", self.refresher, host="127.0.0.1")


if __name__ == "__main__":
    unittest.main()
