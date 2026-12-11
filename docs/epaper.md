# E-paper panel

A unit can carry an e-paper panel on its GPIO header. It shows whatever
picture Home Assistant sends it. The Pi renders nothing itself: the
[TRMNL HA](https://github.com/usetrmnl/trmnl-home-assistant) add-on runs on
the Home Assistant machine. It screenshots a dashboard in headless Chromium,
dithers it to the panel's inks, and POSTs the finished PNG to a webhook on the
Pi, where `smartamp-epaper` puts it on the glass.

```text
Home Assistant host                          bedroom-amp
┌───────────────────────────┐   POST /display   ┌───────────────────────────┐
│ dashboard ─► TRMNL HA     │ ────────────────► │ smartamp-epaper :8471     │
│  (Chromium, ImageMagick   │  image/png 800x480│  token, size, newest wins │
│   dither to color-6a)     │  Bearer token     │  ─► inky_e673 ─► SPI0     │
└───────────────────────────┘ ◄──────────────── └───────────────────────────┘
                                  202 {"status": "queued"}
```

The panel, its pins, and how it shares the header with an Amp100 are in
[hardware](hardware.md#e-paper-panel). The settings are in
[configuration](configuration.md#e-paper-panel).

## The webhook

`smartamp-epaper` listens on `epaper_port` (8471) on every address. This is
the Pi's one inbound HTTP listener, and it takes pictures only. Messages for the
deck's strip still arrive as the `smartamp_notify` event.

| Request | Answer |
| --- | --- |
| `POST /display`, `Authorization: Bearer <EPAPER_TOKEN>`, `Content-Type: image/png`, the PNG as the whole body | `202 {"status": "queued"}`, or `{"status": "unchanged"}` when that exact picture is already up |
| no token, or the wrong one | `401` |
| not `image/png` | `415` |
| not a PNG, or not 800x480 (480x800 with `epaper_rotation` 90 or 270) | `400`, naming the size it wants |
| over 4 MB | `413` |
| `GET /health`, no token | `200` with the status below |

The answer comes back at once, because a refresh takes 20–40 seconds. Pictures
are not queued: one slot holds the next picture, and the newest one takes it.
A picture identical to the one on the glass is dropped. Refreshes are at least
`epaper_min_refresh_seconds` (180) apart, counted from the start of the last
one. A picture that arrives inside that gap waits for it rather than being
refused. TRMNL HA does not resend an unchanged picture for four hours, so a
refused one would leave the panel stale.

The daemon writes its status to
`/run/user/<uid>/smartamp-epaper-status.json`. `smartamp-doctor` reads it, and
so does `GET /health`:

```json
{"state": "idle", "pending": false, "shown_sha256": "…", "refreshes": 12,
 "last_refresh": "2026-12-11T07:30:41+00:00", "last_duration_seconds": 31.4,
 "last_error": null, "last_error_at": null}
```

`state` is `idle`, `refreshing`, or `waiting` (a picture is held for the
minimum gap). A failed refresh is logged, recorded in `last_error`, and leaves
the panel showing its previous picture. The same picture sent again is tried
again.

To try it from the control computer with any 800x480 PNG:

```sh
curl -i -X POST http://<bedroom-amp IP>:8471/display \
  -H "Authorization: Bearer $EPAPER_TOKEN" \
  -H "Content-Type: image/png" \
  --data-binary @test-800x480.png
```

## Setting up TRMNL HA

1. In Home Assistant, add `https://github.com/usetrmnl/trmnl-home-assistant`
   as an add-on repository and install **TRMNL HA** (tested against 0.15.9).
   Give it a long-lived access token in its configuration and start it.
2. Make a dashboard for the panel. It is 800x480 and can show six inks: black,
   white, red, green, blue, and yellow. Large type, flat colour, and no
   gradients survive dithering best. A view with `?kiosk`-style chrome hidden
   avoids the sidebar.
3. Put a long random `EPAPER_TOKEN` in the unit's secrets file
   ([configuration](configuration.md#secrets)) and provision it.
4. Add the schedule below. The add-on's form has no field for request headers,
   so the schedule goes in through its API or its **Import** button. Import
   *replaces every schedule*, so export first if you have others. Through the
   API, from a shell on the Home Assistant host or anything that can reach the
   add-on's port:

   ```sh
   curl -X POST http://<home assistant IP>:10000/api/schedules \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer <the add-on's direct_access_secret>" \
     --data @bedroom-epaper.json
   ```

   Without a `direct_access_secret` the add-on serves `/api/` only through
   Home Assistant's ingress, so use Import there instead, with the object
   below wrapped in `[ … ]`.
5. Press **Send Now** on the schedule. A refresh starts within a second or two.

### Example schedule

```json
{
  "name": "Bedroom e-paper",
  "enabled": true,
  "cron": "*/30 6-23 * * *",
  "interval_minutes": null,
  "webhook_url": "http://<bedroom-amp IP>:8471/display",
  "webhook_headers": { "Authorization": "Bearer <EPAPER_TOKEN>" },
  "webhook_format": { "format": "raw" },
  "align_to_check_in": false,
  "ha_mode": true,
  "dashboard_path": "/dashboard-bedroom/epaper",
  "viewport": { "width": 800, "height": 480 },
  "device": "schedule_inky_7_3",
  "crop": { "enabled": false, "x": 0, "y": 0, "width": 800, "height": 480 },
  "format": "png",
  "rotate": null,
  "zoom": 1,
  "wait": 2000,
  "theme": null,
  "lang": null,
  "dark": false,
  "invert": false,
  "dithering": {
    "enabled": true,
    "method": "floyd-steinberg",
    "palette": "color-6a",
    "gammaCorrection": true,
    "levelsEnabled": false,
    "blackLevel": 0,
    "whiteLevel": 100,
    "normalize": true,
    "saturationBoost": true
  }
}
```

What each choice is for:

- **`palette: color-6a`** is the Spectra 6 panel's six inks. The add-on's own
  `schedule_inky_7_3` preset uses `color-7a`, which adds orange for the
  original 7-colour ACeP panel; this panel has no orange, so those pixels would
  be remapped a second time on the Pi. Despite its name, `color-8a` "Spectra 6"
  adds cyan and orange as well. `device` only labels the schedule in the
  add-on's UI.
- **Dither on the Home Assistant host.** Its Floyd-Steinberg, with
  `normalize` and `saturationBoost`, is made for dashboards. The palette's
  pure RGB inks are exactly what the driver's palette is at
  `epaper_saturation: 0`, so the Pi's quantise maps one to one and adds no
  dither of its own. That keeps a second or two of CPU per picture off a Zero
  that is also running the voice assistant. To send undithered pictures
  instead (a photograph, say), turn `dithering.enabled` off and raise
  `epaper_saturation` toward 0.5, so the driver dithers to its measured inks.
- **`format: png`, `webhook_format: raw`.** The picture is the whole body.
  The webhook takes nothing else.
- **An IP address, not `bedroom-amp.local`.** The add-on runs in a container
  that may not resolve mDNS names. Give the amp a DHCP reservation.
- **`cron: "*/30 6-23 * * *"`.** The add-on skips a picture identical to the
  last one it sent (re-sending every four hours), and the Pi skips it again,
  so a frequent schedule costs little when nothing changes. The panel flashes
  through its inks for half a minute on each refresh, though, so keep it out
  of the night. `align_to_check_in` stays off, because the webhook answers no
  check-in time.
- **Portrait.** For a panel mounted on its side, either let the add-on turn
  it (`viewport` 480x800 and `rotate: 90`, the Pi left at `epaper_rotation:
  0`), or send 480x800 and set `epaper_rotation: 90` on the unit.

A wrong token or size comes back as a 4xx. The add-on raises a "screen not
delivered" notification in Home Assistant for that and does not retry. A
connection failure (the amp rebooting) is retried after 5, 15, and 40 seconds.
