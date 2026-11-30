# Speech for the listening test

The clips `make listen --tts elevenlabs` plays from the second loudspeaker
(`docs/e2e.md`, "Listening over music"). They are kept here so a run speaks
with the same recordings on any computer, which is what lets one wake ladder
be compared with the next.

`elevenlabs/<voice>-<start of its id>/<phrase>.mp3`: synthesised with
[ElevenLabs](https://elevenlabs.io) (`eleven_multilingual_v2`, 44.1 kHz, 128
kbit/s) in its premade voices, November 2026. Today that is "Okay Nabu" and
"Never mind." in George, Alice, Daniel, Lily, Dave and Dorothy (British), Fin
(Irish) and Charlie (Australian).

A phrase or a voice that is not here is synthesised the first time a run
asks for it, which needs an ElevenLabs API key, and saved in the same layout;
commit it. Nothing else belongs in this folder: macOS's `say` voices are
rendered afresh each run and not kept, because Apple licenses them for
personal use on the computer that has them, and recordings of a room are
reports (`tools/e2e/reports/`, not tracked).
