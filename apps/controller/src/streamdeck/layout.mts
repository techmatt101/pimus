import {isEntityOn, numericAttribute} from '../home-assistant/entity.mjs'
import {type Binding, voiceBinding} from './bindings.mjs'
import {AUDIO_WAITING, type Dial} from './dial.mjs'
import {DynamicDial} from './dials/dynamic-dial.mjs'
import {MediaDial} from './dials/media-dial.mjs'
import {PageDial} from './dials/page-dial.mjs'
import {VolumeDial} from './dials/volume-dial.mjs'
import type {PageGrid, PageRow, StreamDeckLayout, StreamDeckPage} from './grid.mjs'
import {AnnouncementScreen} from './screens/announcement-screen.mjs'
import {IdleScreen} from './screens/idle-screen.mjs'
import {NowPlayingScreen} from './screens/now-playing-screen.mjs'
import {ProvisioningScreen} from './screens/provisioning-screen.mjs'
import {StartingScreen} from './screens/starting-screen.mjs'
import type {ClockFormat} from './screens/screen.mjs'
import {TouchStrip} from './strip.mjs'
import {ActionTile, type ActionTileConfig} from './tiles/action-tile.mjs'
import {BrightnessTile} from './tiles/brightness-tile.mjs'
import {EntityToggleTile} from './tiles/entity-toggle-tile.mjs'
import {LevelTile} from './tiles/level-tile.mjs'
import {PlaylistTile} from './tiles/playlist-tile.mjs'
import {PowerTile} from './tiles/power-tile.mjs'
import {RemoteTile} from './tiles/remote-tile.mjs'
import {SceneTile} from './tiles/scene-tile.mjs'
import {SourceRouteTile} from './tiles/source-route-tile.mjs'
import {SourceTrimTile} from './tiles/source-trim-tile.mjs'
import type {SourceFaces} from './source-face.mjs'
import {TemperatureTile} from './tiles/temperature-tile.mjs'
import {TimerTile} from './tiles/timer-tile.mjs'
import {AUDIO_WAITING_CAPTION, type Tile} from './tile.mjs'
import {VoiceTile} from './tiles/voice-tile.mjs'
import type {ControlModel} from '../state.mjs'
import {
    AMP_CEILING_FLOOR,
    type AudioControls,
    type BrightnessControls,
    type HomeAssistantService,
    type LvaSender,
    type NotificationFeed,
    type PowerControls,
    type ProvisioningStatus,
    type RemoteTileFeed,
} from '../types.mjs'

const HA = {
    player: 'media_player.house_speakers',
    lights: 'light.office',
    fan: 'fan.office_ceiling_fan',
    blinds: 'cover.office_blinds',
    pc: 'device_tracker.techmatt_pc',
    satellite: 'assist_satellite.office_amp',
    presence: 'binary_sensor.office_presence',
    temperature: 'sensor.office_temperature',
    illuminance: 'sensor.office_sensor_illuminance',
    weather: 'weather.met_office_stafford',
    scenes: [
        {label: 'BRIGHT', entity: 'scene.office_bright', color: '#f9a825'},
        {label: 'WORK', entity: 'scene.office_work', color: '#0277bd'},
        {label: 'WARM', entity: 'scene.office_warm', color: '#bf360c'},
        {label: 'OFF', entity: 'scene.office_off', color: '#37474f'},
    ],
    playlists: [
        {label: 'MELLOW', media: {media_content_id: 'library://playlist/1', media_content_type: 'playlist'}},
        {label: 'ROCK', media: {media_content_id: 'library://playlist/2', media_content_type: 'playlist'}},
        {label: 'FOCUS', media: {media_content_id: 'library://playlist/3', media_content_type: 'playlist'}},
    ],
} as const

/**
 * The gains on the amp's path, in the order sound crosses them: the hardware
 * ceiling the manager only reads, then the two levels the dials move. Each
 * input's trim — the share of the music level it plays at, for balancing the
 * inputs so switching between them does not change how loud the room is —
 * follows on the LEVELS page, on one key that walks the sources the audio
 * services list.
 */
const LEVELS = {
    music: {label: 'MUSIC', icon: 'note', color: '#004d40'},
    voice: {label: 'VOICE', icon: 'voice', color: '#00565e'},
    ceiling: {label: 'AMP CEILING', icon: 'volume', color: '#263238'},
} as const

/**
 * How each source the audio services can publish is drawn, keyed by the name
 * they give it (inventory names the players' source in `audio.json`). A
 * source missing here still comes up, in the plain face with its name.
 */
const SOURCE_FACES: SourceFaces = {
    sendspin: {icon: 'playlist', color: '#311b92'},
    aux: {icon: 'cable', color: '#4a148c'},
    usb: {icon: 'usb', color: '#0d47a1'},
}

const TIMER_SECONDS = 5 * 60

const CLOCK_FORMAT: ClockFormat = '12h'

export const SLEEP = {
    presence: HA.presence,
    /** How long without a touch or a live pipeline before the panel dims. */
    standbyMilliseconds: 3 * 60_000,
    /** How long the room must read empty before the panel and USB power switch off. */
    sleepMilliseconds: 5 * 60_000,
    /** Panel brightness while dimmed, as a percentage of the lit level. */
    dimPercent: 25,
} as const

export const BRIGHTNESS = {
    /** Clear this to leave the panel on the brightness it starts with. */
    illuminance: HA.illuminance,
    /** Panel percent in an unlit room, and once it reaches `brightLux`. */
    minPercent: 15,
    maxPercent: 100,
    /**
     * The lux the panel is fully lit at; the room's lamps read a few hundred.
     * The BRIGHTNESS key's dial tunes it live, so settle on a number there and
     * bring it back here — nothing on the Pi remembers it across a restart.
     */
    brightLux: 500,
    /** A change this big is the lights going on or off, and lands at once. */
    jumpPercent: 20,
    /** The shortest spell between smaller changes, which the sensor makes constantly. */
    settleMilliseconds: 60_000,
} as const

export interface ControllerServices {
    model: ControlModel
    clock: () => number
    lva: LvaSender
    audio: AudioControls
    ha: HomeAssistantService
    power: PowerControls
    brightness: BrightnessControls
    notifications?: NotificationFeed
    remote?: RemoteTileFeed
}

export function createLayout(services: ControllerServices): StreamDeckLayout {
    const {model, clock, lva, audio, ha, power, brightness, notifications, remote} = services
    const voice = (command: string): Binding => voiceBinding(lva, model, command)
    const key = (label: string, color: string, binding: Binding, icon?: ActionTileConfig['icon']): Tile =>
        new ActionTile(model, {label, color, binding, ...(icon ? {icon} : {})})

    const dynamic = new DynamicDial(model)

    const mainGrid: PageGrid = [
        [
            new VoiceTile(model, lva),
            new PlaylistTile(ha, dynamic, {player: HA.player, playlists: HA.playlists}),
            new EntityToggleTile(ha, {
                label: 'PC',
                entity: HA.pc,
                icon: 'computer',
                onColor: '#283593',
                offColor: '#151a30',
            }),
            new TimerTile(model, ha, lva, clock, dynamic, {satellite: HA.satellite, duration: TIMER_SECONDS}),
        ],
        [
            new SceneTile(ha, dynamic, {scenes: HA.scenes}),
            new EntityToggleTile(ha, {
                label: 'FAN',
                entity: HA.fan,
                icon: 'fan',
                onColor: '#00695c',
                offColor: '#0d2320',
                spin: (_entity, phase) => (phase % 1200) / 1200,
                animationMilliseconds: 100,
                caption: (entity, on) => {
                    if (on === undefined) return '?'
                    if (!on) return 'OFF'
                    const percentage = numericAttribute(entity, 'percentage')
                    return percentage === undefined ? 'ON' : `${Math.round(percentage)}%`
                },
                dial: dynamic,
            }),
            new EntityToggleTile(ha, {
                label: 'BLINDS',
                entity: HA.blinds,
                icon: 'blinds',
                onColor: '#455a64',
                offColor: '#1c2429',
                // A cover reporting no position falls back to fully raised or down.
                level: (entity) => 1 - (numericAttribute(entity, 'current_position') ?? (isEntityOn(entity) ? 80 : 0)) / 100,
                caption: (entity, on) => {
                    if (on === undefined) return '?'
                    const position = numericAttribute(entity, 'current_position')
                    if (position !== undefined && position > 0 && position < 100) return `${Math.round(position)}%`
                    return on ? 'OPEN' : 'CLOSED'
                },
                dial: dynamic,
            }),
            new EntityToggleTile(ha, {
                label: 'LIGHTS',
                entity: HA.lights,
                icon: 'bulb',
                onColor: '#6b5200',
                offColor: '#1e1a0c',
                caption: (entity, on) => {
                    if (on === undefined) return '?'
                    if (!on) return 'OFF'
                    const brightness = numericAttribute(entity, 'brightness')
                    if (brightness === undefined) return 'ON'
                    const percentage = Math.round((brightness / 255) * 100)
                    return percentage > 0 && percentage < 100 ? `${percentage}%` : 'ON'
                },
                dial: dynamic,
            }),
        ],
    ]

    const infoGrid: PageGrid = [
        [
            new TemperatureTile(ha, {label: 'OFFICE', entity: HA.temperature}),
            null,
            null,
            null
        ],
        [
            null,
            null,
            null,
            null
        ],
    ]

    const settingsGrid: PageGrid = [
        [
            new BrightnessTile(model, brightness, dynamic),
            null,
            null,
            new PowerTile(power, dynamic, clock)
        ],
        [
            key('MUTE', '#7f0000', voice('mic_mute'), {on: 'micOff', off: 'mic'}),
            null,
            null,
            null,
        ],
    ]

    const audioLevel = (read: () => number | undefined) => () => (model.audio.connected ? read() : undefined)
    const audioCaption = (caption: () => string) => () => (model.audio.connected ? caption() : AUDIO_WAITING_CAPTION)
    const audioUnknown = (): string => (model.audio.connected ? '?' : AUDIO_WAITING)

    const levelsGrid: PageGrid = [
        [
            new LevelTile({
                ...LEVELS.ceiling,
                read: audioLevel(() => model.audio.ampCeiling),
                apply: (percent) => audio.setAmpCeiling(percent),
                floor: AMP_CEILING_FLOOR,
                caption: audioCaption(() => LEVELS.ceiling.label),
                unknown: audioUnknown,
            }, dynamic),
            new LevelTile({
                ...LEVELS.music,
                read: audioLevel(() => model.audio.musicVolume),
                apply: (percent) => audio.setMusicVolume(percent),
                // The mute is a gain beside the level, so the level itself
                // still reads where the dial left it while everything is
                // silent; say which of the two is showing.
                caption: audioCaption(() => (model.audio.volMuted === true ? 'MUSIC MUTED' : LEVELS.music.label)),
                unknown: audioUnknown,
            }, dynamic),
            new LevelTile({
                ...LEVELS.voice,
                read: audioLevel(() => model.audio.voiceVolume),
                apply: (percent) => audio.setVoiceVolume(percent),
                caption: audioCaption(() => LEVELS.voice.label),
                unknown: audioUnknown,
            }, dynamic),
            null,
        ],
        [
            new SourceTrimTile(model, audio, dynamic, {faces: SOURCE_FACES}), 
            new SourceRouteTile(model, audio, dynamic, {faces: SOURCE_FACES}),
            null, null],
    ]

    const remoteGrid: PageGrid | null = remote
        ? [
            [
                new RemoteTile(remote, {slot: 0}),
                new RemoteTile(remote, {slot: 1}),
                new RemoteTile(remote, {slot: 2}),
                new RemoteTile(remote, {slot: 3}),
            ],
            [
                new RemoteTile(remote, {slot: 4}),
                new RemoteTile(remote, {slot: 5}),
                new RemoteTile(remote, {slot: 6}),
                new RemoteTile(remote, {slot: 7}),
            ],
        ]
        : null

    const pages: StreamDeckPage[] = [
        {name: 'HOME', grid: mainGrid},
        {name: 'INFO', grid: infoGrid},
        {name: 'SETTINGS', grid: settingsGrid},
        {name: 'LEVELS', grid: levelsGrid},
        ...(remoteGrid ? [{name: 'REMOTE', grid: remoteGrid}] : []),
    ]

    const dials: Dial[] = [
        new VolumeDial(audio, model),
        new MediaDial(ha, {player: HA.player}),
        new PageDial(clock),
        dynamic,
    ]

    const starting = new StartingScreen(model, clock)
    const nowPlaying = new NowPlayingScreen(ha, model, clock, {player: HA.player, clockFormat: CLOCK_FORMAT})
    const idle = new IdleScreen(ha, model, clock, {player: HA.player, weatherEntityId: HA.weather, clockFormat: CLOCK_FORMAT})

    const strip = new TouchStrip({
        resting: [starting, nowPlaying, idle],
        alerts: [new AnnouncementScreen(model)],
        dials,
        clock,
        ...(notifications ? {notifications} : {}),
    })

    idle.showNowPlayingOn(() => strip.showResting(nowPlaying))
    nowPlaying.showIdleOn(() => strip.showResting(idle))
    dynamic.revealOn(() => strip.showDial(dials.indexOf(dynamic)))

    return {pages, dials, strip}
}

/** Dark keys, no dials, and the strip saying a provision is running or has failed. */
export function createProvisioningLayout(status: ProvisioningStatus): StreamDeckLayout {
    const dark: PageRow = [null, null, null, null]
    return {
        pages: [{name: 'PROVISIONING', grid: [dark, dark]}],
        dials: [],
        strip: new TouchStrip({resting: [new ProvisioningScreen(status)], dials: []}),
    }
}
