"""The webhook: `POST /display` with a PNG body, and `GET /health`.

The contract is TRMNL HA's "raw" webhook format: the picture is the whole
request body, `Content-Type: image/png`, and whatever headers the schedule
names, which is where the bearer token goes. Any 2xx is success to it; a 4xx
raises a "screen not delivered" notification in Home Assistant and is not
retried, which is the right answer to a wrong token or a wrong size. The reply
is sent before the panel refreshes, since a refresh outlasts the sender's
patience.

This is the Pi's one inbound HTTP listener, and it takes pictures only: Home
Assistant's messages for the strip travel as the `smartamp_notify` event.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from . import png
from .config import EpaperConfig
from .refresher import Refresher


LOG = logging.getLogger(__name__)

DISPLAY_PATH = "/display"
HEALTH_PATH = "/health"


def _digest(token: str) -> bytes:
    # Hashing both sides first gives compare_digest equal lengths to compare,
    # so neither the token's length nor its prefix leaks through timing.
    return hashlib.sha256(token.encode("utf-8")).digest()


def create_server(
    config: EpaperConfig, token: str, refresher: Refresher, host: str = "0.0.0.0"
) -> ThreadingHTTPServer:
    if not token:
        raise ValueError("EPAPER_TOKEN is empty; the webhook will not listen without one")
    expected = _digest(token)
    accepted_size = config.accepted_size

    class Handler(BaseHTTPRequestHandler):
        server_version = "smartamp-epaper"
        # A sender that opens a connection and stalls is let go, so it cannot
        # hold a thread for ever.
        timeout = 15

        def do_GET(self) -> None:
            if self.path == HEALTH_PATH:
                self._reply(HTTPStatus.OK, refresher.snapshot())
            else:
                self._reply(HTTPStatus.NOT_FOUND, {"error": "not found"})

        def do_POST(self) -> None:
            if self.path != DISPLAY_PATH:
                self._reply(HTTPStatus.NOT_FOUND, {"error": "not found"})
                return
            if not self._authorised():
                self._reply(
                    HTTPStatus.UNAUTHORIZED,
                    {"error": "missing or wrong bearer token"},
                    {"WWW-Authenticate": 'Bearer realm="smartamp-epaper"'},
                )
                return
            content_type = self.headers.get("Content-Type", "").split(";")[0].strip().lower()
            if content_type != "image/png":
                self._reply(
                    HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
                    {"error": f"send image/png, not {content_type or 'nothing'}"},
                )
                return
            length_header = self.headers.get("Content-Length")
            if length_header is None or not length_header.isdigit():
                self._reply(HTTPStatus.LENGTH_REQUIRED, {"error": "Content-Length is required"})
                return
            length = int(length_header)
            if length > config.max_bytes:
                self._reply(
                    HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
                    {"error": f"{length} bytes is over the {config.max_bytes} byte limit"},
                )
                return
            body = self.rfile.read(length)
            size = png.size(body)
            if size is None:
                self._reply(HTTPStatus.BAD_REQUEST, {"error": "the body is not a PNG"})
                return
            if size != accepted_size:
                self._reply(
                    HTTPStatus.BAD_REQUEST,
                    {
                        "error": f"the picture is {size[0]}x{size[1]}; this panel takes "
                        f"{accepted_size[0]}x{accepted_size[1]}"
                    },
                )
                return
            self._reply(HTTPStatus.ACCEPTED, {"status": refresher.submit(body)})

        def _authorised(self) -> bool:
            scheme, _, given = self.headers.get("Authorization", "").partition(" ")
            return scheme.lower() == "bearer" and hmac.compare_digest(
                _digest(given.strip()), expected
            )

        def _reply(
            self,
            code: HTTPStatus,
            body: dict[str, Any],
            headers: dict[str, str] | None = None,
        ) -> None:
            payload = (json.dumps(body) + "\n").encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            for name, value in (headers or {}).items():
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: Any) -> None:
            LOG.debug("%s %s", self.address_string(), format % args)

        def log_request(self, code: int | str = "-", size: int | str = "-") -> None:
            LOG.info("%s %s %s %s", self.address_string(), self.command, self.path, code)

    server = ThreadingHTTPServer((host, config.port), Handler)
    server.daemon_threads = True
    return server
