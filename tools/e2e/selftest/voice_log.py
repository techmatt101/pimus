"""What the voice assistant is doing, read live from its own log.

`listen` needs to know three things the music ducking cannot tell it: when
the assistant is actually listening (so the words after a wake phrase are
said into an open microphone, not before it opens), when a conversation is
still running (so a phrase spoken into one is not counted as a missed wake),
and when it has gone quiet again (so a scene starts on an idle assistant).
Linux Voice Assistant logs every pipeline event at INFO with its own clock,
so this follows its journal for the run and keeps them.

The events, as LVA 2.1 logs them (1.x named the player without `[tts]`, and
either reads the same here):

    ... INFO:MpvMediaPlayer[tts]:Playing 1 URL(s): .../wake_word_triggered.flac
    ... Voice event: type=VOICE_ASSISTANT_RUN_START, data={...}
    ... Voice event: type=VOICE_ASSISTANT_STT_START, data={}
    ... Voice event: type=VOICE_ASSISTANT_STT_END, data={'text': ' Never mind.'}
    ... Voice event: type=VOICE_ASSISTANT_INTENT_END, data={..., 'continue_conversation': '1', ...}
    ... Voice event: type=VOICE_ASSISTANT_RUN_END, data={}

A conversation opens with the wake chime or a run starting, and ends with a
run ending whose intent did not ask to continue: an agent that answers with
a question (`continue_conversation` 1) starts another run on its own, which
is the assistant listening again with nobody having woken it.
"""

from __future__ import annotations

import ast
import re
import subprocess
import threading
from dataclasses import dataclass
from datetime import datetime
from typing import Callable, cast

LINE = re.compile(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+) (.*)$")
EVENT = re.compile(r"Voice event: type=VOICE_ASSISTANT_([A-Z_]+), data=(\{.*\})\s*$")
WAKE_CHIME = "wake_word_triggered"

WAKE = "WAKE"
RUN_START = "RUN_START"
STT_START = "STT_START"
STT_END = "STT_END"
INTENT_END = "INTENT_END"
RUN_END = "RUN_END"
KINDS = (WAKE, RUN_START, STT_START, STT_END, INTENT_END, RUN_END)


@dataclass(frozen=True)
class VoiceEvent:
    """One pipeline event: `at` is LVA's own clock as epoch seconds, `text`
    the transcript of an STT_END, and `continues` whether an INTENT_END asked
    for the conversation to go on."""

    at: float
    kind: str
    text: str = ""
    continues: bool = False


def parse(line: str) -> VoiceEvent | None:
    """One line of LVA's log as an event, or None for any other line."""
    match = LINE.match(line.strip())
    if match is None:
        return None
    try:
        at = datetime.strptime(match.group(1), "%Y-%m-%d %H:%M:%S.%f").timestamp()
    except ValueError:
        return None
    rest = match.group(2)
    if "MpvMediaPlayer" in rest and WAKE_CHIME in rest:
        return VoiceEvent(at, WAKE)
    event = EVENT.search(rest)
    if event is None or event.group(1) not in KINDS:
        return None
    kind = event.group(1)
    try:
        data: object = ast.literal_eval(event.group(2))
    except (ValueError, SyntaxError):
        data = {}
    fields = cast(dict[object, object], data) if isinstance(data, dict) else {}
    if kind == STT_END:
        return VoiceEvent(at, kind, text=str(fields.get("text", "")).strip())
    if kind == INTENT_END:
        return VoiceEvent(at, kind, continues=str(fields.get("continue_conversation", "0")) in ("1", "True", "true"))
    return VoiceEvent(at, kind)


def conversations(events: list[VoiceEvent], now: float) -> list[tuple[float, float]]:
    """The spans the assistant was in a conversation, as (start, end) epoch
    seconds; one still running ends at `now`."""
    spans: list[tuple[float, float]] = []
    opened: float | None = None
    continuing = False
    for event in sorted(events, key=lambda item: item.at):
        if event.kind in (WAKE, RUN_START, STT_START):
            if opened is None:
                opened = event.at
        elif event.kind == INTENT_END:
            continuing = event.continues
        elif event.kind == RUN_END and opened is not None:
            if continuing:
                continuing = False
                continue
            spans.append((opened, event.at))
            opened = None
    if opened is not None:
        spans.append((opened, now))
    return spans


class VoiceLog:
    """Follows the assistant's journal for the length of a run. `spawn`
    starts the follower process (Runtime.follow_journal), so a test can hand
    it lines instead."""

    def __init__(self, spawn: Callable[[], subprocess.Popen[bytes]]) -> None:
        self._spawn = spawn
        self._lock = threading.Lock()
        self._events: list[VoiceEvent] = []
        self._process: subprocess.Popen[bytes] | None = None
        self._reader: threading.Thread | None = None

    def start(self) -> None:
        self._process = self._spawn()
        self._reader = threading.Thread(target=self._read, name="smartamp-listen-voice-log", daemon=True)
        self._reader.start()

    def stop(self) -> None:
        process, self._process = self._process, None
        if process is not None and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

    def _read(self) -> None:
        process = self._process
        stdout = process.stdout if process is not None else None
        if stdout is None:
            return
        for raw in stdout:
            self.add(raw.decode("utf-8", "replace"))

    def add(self, line: str) -> None:
        event = parse(line)
        if event is not None:
            with self._lock:
                self._events.append(event)

    def events(self, since: float = 0.0) -> list[VoiceEvent]:
        with self._lock:
            return [event for event in self._events if event.at >= since]

    def busy(self, now: float) -> bool:
        """Whether a conversation is running now."""
        spans = conversations(self.events(), now)
        return bool(spans) and spans[-1][1] >= now

    def quiet_since(self, now: float) -> float:
        """Seconds since the last conversation ended, or `now` itself when
        there has been none: how long the assistant has been idle."""
        spans = conversations(self.events(), now)
        if not spans:
            return now
        return max(0.0, now - spans[-1][1])
