#!/usr/bin/env python3
"""Run pinned LVA with complete media-state peripheral events and a real cancel.

The controller speaks LVA's version 1 peripheral protocol (a client that names
no version gets it; 2.x keeps it frozen beside a version 2). On that protocol
LVA 2.1 emits a playing event but not pause, stop, or natural-completion
events; its `stop_pipeline` command only cancels a pipeline that has reached
speaking; its stop word is not listened for while it waits on Home Assistant;
its timer events carry no paused flag and report a cancel as a timer with no
time left; and nothing marks the end of the wait for speech to text, or
decides on the Pi that the speaker has finished. Keep the immutable upstream
checkout untouched and install these small runtime adapters until the
upstream protocol supplies them. The satellite's Home Assistant device also
gains a few Smart Amp entities (smartamp_ha_device.py).

Every adapter here names the LVA internals it hooks; a new LVA release is
checked against each of them, not only started.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from enum import Enum
from typing import Any, Callable, Dict, Iterable

from aioesphomeapi.api_pb2 import (
    MediaPlayerCommandRequest,
    VoiceAssistantAnnounceRequest,
    VoiceAssistantAudio,
    VoiceAssistantRequest,
)
from aioesphomeapi.model import (
    MediaPlayerCommand,
    VoiceAssistantEventType,
)

from linux_voice_assistant import __main__ as lva_main
from linux_voice_assistant.entity import MediaPlayerEntity
from linux_voice_assistant.peripheral_api import LVACommand, LVAEvent
from linux_voice_assistant.peripheral_api.v1 import PeripheralApiV1
from linux_voice_assistant.satellite import VoiceSatelliteProtocol
from linux_voice_assistant.timers import TimerStatus
from smartamp_ha_device import AudioLink, install_ha_device_adapter

_LOGGER = logging.getLogger("smartamp")

# Peripheral events that say a voice pipeline is live. A ringing timer is not
# one: LVA 2 rings timers from its own alarm, outside the satellite.
LIVE_PIPELINE_EVENTS = frozenset(
    {
        LVAEvent.WAKE_WORD_DETECTED,
        LVAEvent.LISTENING,
        LVAEvent.THINKING,
        LVAEvent.TTS_SPEAKING,
    }
)

# The phases of a pipeline a shouted "stop" abandons. Listening is deliberately
# absent: the words being listened for are the request itself, and "stop the
# music" would cancel that request instead of running it. A ringing timer arms
# the stop word itself (LVA's timer alarm), so it is not here either.
STOP_WORD_PHASES = frozenset({LVAEvent.THINKING, LVAEvent.TTS_SPEAKING})

# The voice detector scores one fixed 10ms frame of 16-bit mono 16kHz audio at a
# time, so the endpointer counts turn lengths in frames and never reads a clock.
ENDPOINT_FRAME_MILLISECONDS = 10
ENDPOINT_FRAME_BYTES = 160 * 2
# Above this the frame is speech; a negative score means the detector is still
# warming up and has nothing to say about the frame yet.
ENDPOINT_SPEECH_PROBABILITY = 0.5
# The detector's verdict flickers, dropping lone frames inside continuous
# speech, so a phrase is speech bridged across dips no longer than this; only a
# longer silence starts a new phrase. It must stay below the confident silence
# threshold, or a turn would end before a gap could ever be bridged.
ENDPOINT_PHRASE_GAP_MILLISECONDS = 200

# How long an announcement waits for a released output before it plays anyway.
# The rebuild takes about 2.3s on a Pi Zero 2 W, and an amp whose output never
# comes back must still tell Home Assistant the announcement is over.
ANNOUNCEMENT_HOLD_SECONDS = 6.0

# The events that mean the request is no longer being listened for, either
# because Home Assistant closed the stream itself or the run is over.
ENDPOINT_CLOSING_EVENTS = frozenset(
    {
        VoiceAssistantEventType.VOICE_ASSISTANT_STT_VAD_END,
        VoiceAssistantEventType.VOICE_ASSISTANT_STT_END,
        VoiceAssistantEventType.VOICE_ASSISTANT_RUN_END,
        VoiceAssistantEventType.VOICE_ASSISTANT_ERROR,
    }
)


class SmartampMediaEvent(str, Enum):
    """Events understood by the Smart Amp controller but absent from LVA's
    version 1 protocol, which reports playing and nothing after it."""

    PAUSED = "media_player_paused"
    IDLE = "media_player_idle"


class SmartampTimerEvent(str, Enum):
    """A cancelled timer, which upstream reports as a timer with no time left."""

    CANCELLED = "timer_cancelled"


class SmartampVoiceEvent(str, Enum):
    """The request has been heard in full and is being turned into words.

    Upstream reports listening and then thinking, and calls everything in
    between listening - but thinking only begins once Home Assistant has
    transcribed the request, which is the slowest part of the round trip on a
    machine without a GPU. A ring still showing "listening" through it invites
    the speaker to repeat themselves.
    """

    TRANSCRIBING = "transcribing"


# Everything the peripheral socket carries: upstream's own states and the ones
# these adapters add beside them.
PeripheralEvent = LVAEvent | SmartampMediaEvent | SmartampTimerEvent | SmartampVoiceEvent


def event_for_command(command: MediaPlayerCommand) -> LVAEvent | SmartampMediaEvent | None:
    if command == MediaPlayerCommand.PLAY:
        return LVAEvent.MEDIA_PLAYER_PLAYING
    if command == MediaPlayerCommand.PAUSE:
        return SmartampMediaEvent.PAUSED
    if command == MediaPlayerCommand.STOP:
        return SmartampMediaEvent.IDLE
    return None


def install_media_event_adapters() -> None:
    """Report the media player pausing and stopping, not only playing.

    Hooks PeripheralApiV1.emit_event and ._dispatch_command (the version 1
    handler holds the replay cache and the command dispatch in LVA 2),
    VoiceSatelliteProtocol.handle_message, and MediaPlayerEntity.play.
    """
    original_emit_event = PeripheralApiV1.emit_event

    async def emit_event(
        self: PeripheralApiV1,
        event: PeripheralEvent,
        data: dict[str, Any] | None = None,
    ) -> None:
        # Upstream's state cache only recognises its own enum. Cache the added
        # states here so a reconnecting controller receives the correct replay.
        if isinstance(event, (SmartampMediaEvent, SmartampVoiceEvent)):
            self._current_state = event  # type: ignore[assignment]  # pylint: disable=protected-access
            self._current_state_data = data or None  # pylint: disable=protected-access
        await original_emit_event(self, event, data)  # type: ignore[arg-type]

    PeripheralApiV1.emit_event = emit_event  # type: ignore[method-assign]

    original_dispatch = PeripheralApiV1._dispatch_command  # pylint: disable=protected-access

    async def dispatch(self: PeripheralApiV1, raw: str) -> None:
        await original_dispatch(self, raw)
        try:
            command = LVACommand(json.loads(raw).get("command", ""))
        except (AttributeError, json.JSONDecodeError, ValueError):
            return
        event = {
            LVACommand.RESUME_MEDIA_PLAYER: LVAEvent.MEDIA_PLAYER_PLAYING,
            LVACommand.PAUSE_MEDIA_PLAYER: SmartampMediaEvent.PAUSED,
            LVACommand.STOP_MEDIA_PLAYER: SmartampMediaEvent.IDLE,
        }.get(command)
        if event is not None:
            await self.emit_event(event)  # type: ignore[arg-type]

    PeripheralApiV1._dispatch_command = dispatch  # type: ignore[method-assign]  # pylint: disable=protected-access

    original_handle_message = VoiceSatelliteProtocol.handle_message

    def handle_message(
        self: VoiceSatelliteProtocol,
        message: Any,
    ) -> Iterable[Any]:
        yield from original_handle_message(self, message)
        if not isinstance(message, MediaPlayerCommandRequest) or not message.has_command:
            return
        try:
            event = event_for_command(MediaPlayerCommand(message.command))
        except ValueError:
            return
        if event is not None:
            self._emit(event)  # type: ignore[arg-type]  # pylint: disable=protected-access

    VoiceSatelliteProtocol.handle_message = handle_message  # type: ignore[method-assign]

    original_play = MediaPlayerEntity.play

    def play(
        self: MediaPlayerEntity,
        url: str | list[str],
        announcement: bool = False,
        done_callback: Callable[[], None] | None = None,
    ) -> Iterable[Any]:
        emitter = getattr(self.server, "_emit", None)

        def emit(event: PeripheralEvent) -> None:
            if callable(emitter):
                emitter(event)

        # Upstream skips the playing event for an announcement on the grounds
        # that tts_speaking covers it, which is only true of the satellite's own
        # announcements: one sent to this media player entity plays on the
        # voice bus with no event at all, so nothing ducks and nothing shows.
        if announcement:
            emit(LVAEvent.MEDIA_PLAYER_PLAYING)

        def finished() -> None:
            # An announcement over the entity's own music resumes it, so the
            # player is still playing once the announcement is done.
            if not (announcement and self.music_player.is_playing):
                emit(SmartampMediaEvent.IDLE)
            if done_callback is not None:
                done_callback()

        yield from original_play(self, url, announcement=announcement, done_callback=finished)

    MediaPlayerEntity.play = play  # type: ignore[method-assign]


def install_pipeline_cancel_adapter() -> None:
    """Make `stop_pipeline` abort the pipeline at every phase.

    LVA's `satellite.stop()` only really cancels a ringing timer or a TTS
    response that is still playing. Pressed while the satellite is listening or
    waiting on Home Assistant it leaves the microphone streaming, never withdraws
    the request from HA, and emits no idle event, so the control surface goes on
    showing a live pipeline. Worse, stopping the player during the wake chime
    fires that chime's done callback, which is what starts the stream.

    A cancel also has to outlive the moment it happens. Home Assistant may
    already be running the intent when the request is withdrawn, and upstream
    applies whatever that run reports next, so a reply generated a moment too
    late would start speaking after the amp had gone quiet. The cancel therefore
    holds until a new pipeline begins, and the ending it emits is marked, which
    is what lets the controller drop the ring and the duck at once instead of
    holding them for the output buffer a reply that ran out would still have.

    Hooks VoiceSatelliteProtocol.stop, ._send_continued_conversation_request,
    .handle_voice_event and ._emit, and reads its _pipeline_active,
    _continue_conversation, _is_streaming_audio, _tts_url, _tts_played,
    _tts_finished and timer_ringing, and the TTS player's _done_callback.
    """

    original_stop = VoiceSatelliteProtocol.stop

    def stop(self: VoiceSatelliteProtocol) -> None:
        # Set before anything is torn down: this is what marks the endings the
        # teardown emits, and what drops the abandoned run's remaining events.
        self._smartamp_cancelled = True
        player = self.state.tts_player
        ringing = self.timer_ringing
        active = self._pipeline_active  # pylint: disable=protected-access
        # A bound method compares equal to, never identical with, another
        # reference to itself.
        finishing_tts = player._done_callback == self._tts_finished  # pylint: disable=protected-access

        if not finishing_tts:
            # A pending chime callback starts audio streaming the moment the
            # player is stopped, restarting the pipeline this call cancels.
            player._done_callback = None  # pylint: disable=protected-access
        # Home Assistant can ask for the conversation to continue; a cancel must
        # not reopen the microphone.
        self._continue_conversation = False  # pylint: disable=protected-access
        self._is_streaming_audio = False  # pylint: disable=protected-access

        original_stop(self)

        if active and not ringing:
            # HA runs the pipeline until the satellite withdraws its request;
            # start=False is the abort.
            self.send_messages([VoiceAssistantRequest(start=False)])

        if not ringing and not finishing_tts:
            # Nothing was playing, so upstream's stop() emitted nothing and both
            # the ducking and the peripheral state would be left as they were.
            self._tts_url = None  # pylint: disable=protected-access
            self._tts_played = False  # pylint: disable=protected-access
            self.unduck()
            self._emit(LVAEvent.IDLE)  # pylint: disable=protected-access

    VoiceSatelliteProtocol.stop = stop  # type: ignore[method-assign]

    original_continue = VoiceSatelliteProtocol._send_continued_conversation_request  # pylint: disable=protected-access

    def send_continued_conversation_request(self: VoiceSatelliteProtocol) -> None:
        # The follow-up question's microphone opens from a timer that was
        # already running when the cancel came; it must not open now.
        if getattr(self, "_smartamp_cancelled", False):
            return
        original_continue(self)

    VoiceSatelliteProtocol._send_continued_conversation_request = send_continued_conversation_request  # type: ignore[method-assign]  # pylint: disable=protected-access

    original_handle_voice_event = VoiceSatelliteProtocol.handle_voice_event

    def handle_voice_event(
        self: VoiceSatelliteProtocol,
        event_type: VoiceAssistantEventType,
        data: Dict[str, str],
    ) -> None:
        if event_type == VoiceAssistantEventType.VOICE_ASSISTANT_RUN_START:
            self._smartamp_cancelled = False
        elif getattr(self, "_smartamp_cancelled", False):
            # The run this belongs to was cancelled; its reply must not arrive.
            return
        original_handle_voice_event(self, event_type, data)

    VoiceSatelliteProtocol.handle_voice_event = handle_voice_event  # type: ignore[method-assign]

    original_emit = VoiceSatelliteProtocol._emit  # pylint: disable=protected-access

    def emit(
        self: VoiceSatelliteProtocol,
        event: PeripheralEvent,
        data: dict[str, Any] | None = None,
    ) -> None:
        if event in LIVE_PIPELINE_EVENTS:
            # A pipeline is running again, so the last cancel is spent. An
            # announcement arrives this way too, without a run of its own.
            self._smartamp_cancelled = False
        elif getattr(self, "_smartamp_cancelled", False) and event in (
            LVAEvent.TTS_FINISHED,
            LVAEvent.IDLE,
        ):
            data = {**(data or {}), "cancelled": True}
        original_emit(self, event, data)  # type: ignore[arg-type]

    VoiceSatelliteProtocol._emit = emit  # type: ignore[method-assign]  # pylint: disable=protected-access


def install_stop_word_scope_adapter() -> None:
    """Listen for the stop word while thinking, not only over a spoken reply.

    LVA detects the stop word on every audio chunk, but only acts on it while
    the model's id sits in `active_wake_words`, and upstream only puts it there
    for a spoken reply, an announcement, and a ringing timer. An assistant
    waiting on Home Assistant is therefore the one phase where "stop" is heard,
    recognised, and then thrown away, leaving the deck as the only way out of a
    request that is taking too long or was never wanted. Arming per phase also
    re-arms after Home Assistant rebuilds the active set from a configuration
    change, which upstream's one-shot add does not survive. A ringing timer is
    left armed: LVA's timer alarm owns the stop word while it rings, and an
    idle from elsewhere (an unmute) must not take it away.

    Hooks VoiceSatelliteProtocol._emit, and reads its state's
    active_wake_words, stop_word and the satellite's timer_ringing.
    """

    original_emit = VoiceSatelliteProtocol._emit  # pylint: disable=protected-access

    def emit(
        self: VoiceSatelliteProtocol,
        event: PeripheralEvent,
        data: dict[str, Any] | None = None,
    ) -> None:
        if event in STOP_WORD_PHASES:
            self.state.active_wake_words.add(self.state.stop_word.id)
        elif event in (LVAEvent.LISTENING, LVAEvent.IDLE, LVAEvent.PIPELINE_ERROR) and not self.timer_ringing:
            self.state.active_wake_words.discard(self.state.stop_word.id)
        original_emit(self, event, data)  # type: ignore[arg-type]

    VoiceSatelliteProtocol._emit = emit  # type: ignore[method-assign]  # pylint: disable=protected-access


def install_transcribing_event_adapter() -> None:
    """Report the wait between the last word and the reply.

    Home Assistant reaching the intent is what upstream calls thinking, and the
    speech-to-text that runs first can take longer than everything else in the
    round trip put together. Upstream has no event for it, so a control surface
    shows listening the whole way through and the speaker cannot tell a request
    being worked on from one that was never heard.

    This is the half Home Assistant decides. The local endpointer emits the same
    event when it is the one that stopped listening, which happens before Home
    Assistant has said anything at all.

    Hooks VoiceSatelliteProtocol.handle_voice_event. LVA 2's own
    speech_detected starts at the beginning of speech and is not sent on the
    version 1 protocol, so it does not replace this.
    """

    original_handle_voice_event = VoiceSatelliteProtocol.handle_voice_event

    def handle_voice_event(
        self: VoiceSatelliteProtocol,
        event_type: VoiceAssistantEventType,
        data: Dict[str, str],
    ) -> None:
        # The end of speech, not the end of the stage: Home Assistant sends
        # STT_END once the words are ready, by which time thinking follows.
        if event_type == VoiceAssistantEventType.VOICE_ASSISTANT_STT_VAD_END:
            self._emit(SmartampVoiceEvent.TRANSCRIBING)  # pylint: disable=protected-access
        original_handle_voice_event(self, event_type, data)

    VoiceSatelliteProtocol.handle_voice_event = handle_voice_event  # type: ignore[method-assign]


def install_timer_detail_adapter() -> None:
    """Give peripheral timer events the facts needed to draw a countdown.

    Upstream forwards a timer's id, name, total and seconds-left, but not
    whether it is paused, so a paused timer is indistinguishable from a running
    one and a control surface counting down locally would keep counting. It
    reports a cancelled timer as an update with no time left, which a client
    reads as a timer at zero, not a timer gone. Emitting the instant of the
    event alongside keeps a countdown honest across a peripheral reconnect,
    when LVA replays the state it cached rather than a fresh reading.

    LVA 2 keeps its own timer list and its alarm emits every timer event
    straight to the peripheral API, so this reads the list there: a timer the
    list holds as paused is not active, and an update for one it holds as
    cancelled becomes `timer_cancelled`, in the same place in the stream, ahead
    of the idle (or the next timer's ticking) that upstream sends after it.

    Hooks PeripheralApiV1.emit_event, and reads the server state's timers.
    """

    original_emit_event = PeripheralApiV1.emit_event

    async def emit_event(
        self: PeripheralApiV1,
        event: PeripheralEvent,
        data: dict[str, Any] | None = None,
    ) -> None:
        if data is not None and "seconds_left" in data:
            state = self._state  # pylint: disable=protected-access
            timer = state.timers.timers.get(data.get("id")) if state is not None else None
            status = timer.status if timer is not None else None
            if event == LVAEvent.TIMER_UPDATED and status == TimerStatus.CANCELLED:
                event = SmartampTimerEvent.CANCELLED
            data = {**data, "is_active": status != TimerStatus.PAUSED, "emitted_at": time.time()}
        await original_emit_event(self, event, data)  # type: ignore[arg-type]

    PeripheralApiV1.emit_event = emit_event  # type: ignore[method-assign]


class TurnEndpointer:
    """How long a silence has to last before the request counts as finished.

    A single silence threshold cannot serve both "turn on the lamp" and a
    sentence with a pause in the middle of it, which is why Home Assistant's own
    figure is either slow or cuts people off. This one is chosen per turn from
    what has been heard so far: the short threshold applies only once enough
    speech has arrived and the speaker had got a phrase out before stopping,
    because trailing off after a single short word is what a mid-sentence pause
    sounds like. Below the minimum it never ends the turn at all, leaving a
    cough or a slammed door to Home Assistant's own detector.

    A phrase is not an unbroken run of speech frames: the detector's verdict
    flickers even mid-word, so dips no longer than the phrase gap are bridged
    into the phrase rather than splitting it. Without that, the final phrase
    always measured a frame or two and every turn took the patient wait.

    It holds nothing but frame counts, so a turn is replayable and there is no
    clock in it.
    """

    def __init__(
        self,
        silence_milliseconds: int,
        patient_silence_milliseconds: int,
        short_phrase_milliseconds: int,
        minimum_speech_milliseconds: int,
    ) -> None:
        self.silence_milliseconds = silence_milliseconds
        self.patient_silence_milliseconds = patient_silence_milliseconds
        self.short_phrase_milliseconds = short_phrase_milliseconds
        self.minimum_speech_milliseconds = minimum_speech_milliseconds
        self.speech = 0
        self.phrase = 0
        self.waited = 0

    def reset(self) -> None:
        self.speech = 0
        self.phrase = 0
        self.waited = 0

    def add(self, is_speech: bool) -> bool:
        """Add one frame, answering whether the turn ended on it."""
        if is_speech:
            self.speech += ENDPOINT_FRAME_MILLISECONDS
            if self.waited > ENDPOINT_PHRASE_GAP_MILLISECONDS:
                self.phrase = 0
            else:
                self.phrase += self.waited
            self.phrase += ENDPOINT_FRAME_MILLISECONDS
            self.waited = 0
            return False
        self.waited += ENDPOINT_FRAME_MILLISECONDS
        if self.speech < self.minimum_speech_milliseconds:
            return False
        return self.waited >= self.threshold

    @property
    def threshold(self) -> int:
        if self.phrase < self.short_phrase_milliseconds:
            return self.patient_silence_milliseconds
        return self.silence_milliseconds


class LocalEndpoint:
    """The endpointer's view of the microphone stream, in whole frames.

    Audio arrives in blocks of whatever size the input device was opened with,
    so the frames the detector wants are cut from a running buffer rather than
    from each block.
    """

    def __init__(self, vad: Any, endpointer: TurnEndpointer) -> None:
        self._vad = vad
        self._buffer = bytearray()
        self.endpointer = endpointer
        self.armed = False

    def arm(self) -> None:
        self._buffer.clear()
        self.endpointer.reset()
        self.armed = True

    def disarm(self) -> None:
        self.armed = False

    def ended(self, chunk: bytes) -> bool:
        self._buffer.extend(chunk)
        while len(self._buffer) >= ENDPOINT_FRAME_BYTES:
            frame = bytes(self._buffer[:ENDPOINT_FRAME_BYTES])
            del self._buffer[:ENDPOINT_FRAME_BYTES]
            probability = self._vad.process_10ms(frame)
            if probability < 0:
                continue
            if self.endpointer.add(probability > ENDPOINT_SPEECH_PROBABILITY):
                return True
        return False


def _endpoint_milliseconds(name: str) -> int:
    value = os.environ.get(name, "")
    try:
        return max(0, int(value))
    except ValueError:
        _LOGGER.warning("Ignoring non-numeric %s=%r", name, value)
        return 0


def install_local_endpoint_adapter() -> None:
    """Let the satellite decide it has heard the whole request.

    Nothing on this machine decides when the speaker stopped: upstream streams
    the microphone from the wake word onwards and waits to be told, and Home
    Assistant tells it after a fixed run of silence chosen by the satellite's
    "finished speaking detection" setting. Deciding here instead is what allows
    both answers at once - a short silence ends a request that sounded complete,
    while Home Assistant's own figure, turned up to relaxed, stays as the
    patient backstop for the turns this declines to end.

    The protocol already distinguishes the two ways a device can stop talking.
    An audio message marked `end` closes the speech-to-text stream and lets the
    pipeline run on to the intent, where the `start=False` request the cancel
    adapter sends aborts the run outright.

    Installed last, so its event wrapper sits outside the cancel adapter's and
    still sees the end of a run that was abandoned.
    """

    endpointer = TurnEndpointer(
        silence_milliseconds=_endpoint_milliseconds("SMARTAMP_ENDPOINT_SILENCE_MS"),
        patient_silence_milliseconds=_endpoint_milliseconds("SMARTAMP_ENDPOINT_PATIENT_SILENCE_MS"),
        short_phrase_milliseconds=_endpoint_milliseconds("SMARTAMP_ENDPOINT_SHORT_PHRASE_MS"),
        minimum_speech_milliseconds=_endpoint_milliseconds("SMARTAMP_ENDPOINT_MIN_SPEECH_MS"),
    )
    if not endpointer.silence_milliseconds:
        return

    try:
        from pymicro_vad import MicroVad  # pylint: disable=import-outside-toplevel
    except ImportError:
        # Leaves Home Assistant doing the whole job, which is what this unit did
        # before local endpointing existed. Losing voice over it would be worse.
        _LOGGER.warning("No local voice detector installed; Home Assistant will end each turn")
        return

    endpoint = LocalEndpoint(MicroVad(), endpointer)

    original_handle_audio = VoiceSatelliteProtocol.handle_audio

    def handle_audio(
        self: VoiceSatelliteProtocol,
        audio_chunk: bytes,
        audio_chunk_2: bytes | None = None,
    ) -> None:
        # Upstream first: the frames that ended the turn are part of the request
        # and Home Assistant has to have them before the stream is closed.
        original_handle_audio(self, audio_chunk, audio_chunk_2)
        if not endpoint.armed or not self._is_streaming_audio:  # pylint: disable=protected-access
            return
        if self.state.muted or not endpoint.ended(audio_chunk):
            return
        endpoint.disarm()
        self._is_streaming_audio = False  # pylint: disable=protected-access
        self.send_messages([VoiceAssistantAudio(data=b"", end=True)])
        # Home Assistant has not been asked anything yet, so nothing else will
        # say the amp stopped listening until the words come back.
        self._emit(SmartampVoiceEvent.TRANSCRIBING)  # pylint: disable=protected-access
        _LOGGER.debug(
            "Ended the turn locally after %dms of silence (%dms of speech, %dms final phrase)",
            endpointer.waited,
            endpointer.speech,
            endpointer.phrase,
        )

    VoiceSatelliteProtocol.handle_audio = handle_audio  # type: ignore[method-assign]

    original_handle_voice_event = VoiceSatelliteProtocol.handle_voice_event

    def handle_voice_event(
        self: VoiceSatelliteProtocol,
        event_type: VoiceAssistantEventType,
        data: Dict[str, str],
    ) -> None:
        # Armed at the speech-to-text stage rather than at the wake word: before
        # it there is no stream for an `end` to close, and the wake chime is
        # still playing into the room.
        if event_type == VoiceAssistantEventType.VOICE_ASSISTANT_STT_START:
            endpoint.arm()
        elif event_type in ENDPOINT_CLOSING_EVENTS:
            # Worth a line of its own: a turn Home Assistant ended first is the
            # one case where the thresholds are wrong and nothing else would
            # say so.
            if endpoint.armed and endpointer.speech:
                _LOGGER.debug(
                    "Home Assistant ended the turn first, after %dms of silence "
                    "(%dms of speech, %dms final phrase, needed %dms)",
                    endpointer.waited,
                    endpointer.speech,
                    endpointer.phrase,
                    endpointer.threshold,
                )
            endpoint.disarm()
        original_handle_voice_event(self, event_type, data)

    VoiceSatelliteProtocol.handle_voice_event = handle_voice_event  # type: ignore[method-assign]

    original_stop = VoiceSatelliteProtocol.stop

    def stop(self: VoiceSatelliteProtocol) -> None:
        # A cancelled request must not have its ending land in the next one.
        endpoint.disarm()
        original_stop(self)

    VoiceSatelliteProtocol.stop = stop  # type: ignore[method-assign]


def is_announcement(msg: Any) -> bool:
    """Either way Home Assistant announces: to the satellite, which is what a
    broadcast is, or to its media player entity with `announce` set."""
    if isinstance(msg, VoiceAssistantAnnounceRequest):
        return True
    return isinstance(msg, MediaPlayerCommandRequest) and msg.has_media_url and msg.has_announcement and msg.announcement


def install_announcement_hold_adapter(audio: AudioLink) -> None:
    """Hold an announcement to an idle amp until it can be heard.

    After a quiet spell the audio manager releases the output, and rebuilding
    it takes a Pi Zero 2 W over two seconds. A reply never meets that, because
    the wake word has already brought the output up, but an announcement
    arrives out of nowhere and upstream plays it at once: on kitchen-amp the
    first 2.3s of a 3.8s broadcast went into a muted output (December 2026).
    So the manager is told to wake and the request is handed to upstream only
    once the output is open. Nothing has started until then, so the events and
    the finish Home Assistant waits for all follow the sound as usual.

    Installed last, so a held request goes through every other adapter when it
    is let go. Hooks VoiceSatelliteProtocol.handle_message, and calls its
    send_messages.
    """

    original_handle_message = VoiceSatelliteProtocol.handle_message
    held: list[tuple[VoiceSatelliteProtocol, Any]] = []

    def release() -> None:
        # Runs on the event loop, from the manager's word, the limit, or both.
        audio.on_voice_ready = None
        waiting, held[:] = held[:], []
        for satellite, msg in waiting:
            try:
                satellite.send_messages(list(original_handle_message(satellite, msg)))
            except Exception:  # pylint: disable=broad-exception-caught
                _LOGGER.exception("Could not play a held announcement")

    def expire(batch: tuple[VoiceSatelliteProtocol, Any]) -> None:
        if held and held[0] is batch:
            _LOGGER.warning("Announcing without the output: not open in %.0fs", ANNOUNCEMENT_HOLD_SECONDS)
            release()

    def handle_message(self: VoiceSatelliteProtocol, msg: Any) -> Iterable[Any]:
        if not is_announcement(msg) or not (held or audio.voice_ready is False):
            yield from original_handle_message(self, msg)
            return
        request = (self, msg)
        held.append(request)
        if len(held) > 1:
            return
        _LOGGER.info("Holding an announcement until the output is open")
        loop = asyncio.get_running_loop()
        loop.call_later(ANNOUNCEMENT_HOLD_SECONDS, expire, request)
        audio.on_voice_ready = lambda: loop.call_soon_threadsafe(release)
        audio.wake()
        # The output may have opened between the first look and the callback.
        if audio.voice_ready is not False:
            release()

    VoiceSatelliteProtocol.handle_message = handle_message  # type: ignore[method-assign]


if __name__ == "__main__":
    install_media_event_adapters()
    install_pipeline_cancel_adapter()
    install_stop_word_scope_adapter()
    install_transcribing_event_adapter()
    install_timer_detail_adapter()
    install_local_endpoint_adapter()
    audio_link = install_ha_device_adapter()
    if audio_link is not None:
        install_announcement_hold_adapter(audio_link)
    lva_main.run()
