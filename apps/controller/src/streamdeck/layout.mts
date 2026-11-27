import {isEntityOn, numericAttribute} from '../home-assistant/entity.mjs'
import {type Binding, haBinding, voiceBinding} from './bindings.mjs'
import {AUDIO_WAITING, type Dial} from './dial.mjs'
import {DynamicDial} from './dials/dynamic-dial.mjs'
import {MediaDial} from './dials/media-dial.mjs'
import {PageDial} from './dials/page-dial.mjs'
import {VolumeDial} from './dials/volume-dial.mjs'
import type {PageGrid, PageRow, StreamDeckLayout, StreamDeckPage} from './grid.mjs'
import {AnnouncementScreen} from './screens/announcement-screen.mjs'
import {ClockPanel} from './screens/clock-panel.mjs'
import {IdleScreen} from './screens/idle-screen.mjs'
import {NowPlayingScreen} from './screens/now-playing-screen.mjs'
import {ProvisioningScreen} from './screens/provisioning-screen.mjs'
import {StartingScreen} from './screens/starting-screen.mjs'
import type {ClockFormat} from './screens/screen.mjs'
import {TouchStrip} from './strip.mjs'
import {ActionTile, type ActionTileConfig} from './tiles/action-tile.mjs'
import {BrightnessTile} from './tiles/brightness-tile.mjs'
import {ClimateTile} from './tiles/climate-tile.mjs'
import {DeskTile} from './tiles/desk-tile.mjs'
import {EntityToggleTile} from './tiles/entity-toggle-tile.mjs'
import {LevelTile} from './tiles/level-tile.mjs'
import {PlaylistTile} from './tiles/playlist-tile.mjs'
import {PowerTile} from './tiles/power-tile.mjs'
import {RemoteTile} from './tiles/remote-tile.mjs'
import {SceneTile} from './tiles/scene-tile.mjs'
import {SourceRouteTile} from './tiles/source-route-tile.mjs'
import {SourceTrimTile} from './tiles/source-trim-tile.mjs'
import type {SourceFaces} from './source-face.mjs'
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
    wakePc: 'button.wake_on_lan_10_ff_e0_6c_3a_f3',
    satellite: 'assist_satellite.office_amp_voice_assist_satellite',
    presence: 'binary_sensor.office_presence',
    radiator: 'climate.office_radiator',
    illuminance: 'sensor.office_sensor_illuminance',
    weather: 'weather.met_office_stafford',
    scenes: [
        {label: 'DAY', entity: 'scene.office_bright', color: '#f9a825'},
        {label: 'TRON', entity: 'scene.office_tron', color: '#0277bd'},
    ],
    desk: {
        height: 'sensor.standing_desk_desk_height',
        status: 'sensor.standing_desk_desk_status',
        stop: 'button.standing_desk_desk_stop',
        presets: [
            {label: 'SIT', button: 'button.standing_desk_desk_m2', height: 'sensor.standing_desk_desk_m2_height'},
            {label: 'STAND', button: 'button.standing_desk_desk_m3', height: 'sensor.standing_desk_desk_m3_height'},
        ],
    },
    playlists: [
        {label: 'MELLOW', media: {media_content_id: 'library://playlist/1', media_content_type: 'playlist'}},
        {label: 'ROCK', media: {media_content_id: 'library://playlist/2', media_content_type: 'playlist'}},
        {label: 'FOCUS', media: {media_content_id: 'library://playlist/3', media_content_type: 'playlist'}},
    ],
} as const

const LEVELS = {
    music: {label: 'MUSIC', icon: 'note', color: '#004d40'},
    voice: {label: 'VOICE', icon: 'voice', color: '#00565e'},
    ceiling: {label: 'AMP CEILING', icon: 'volume', color: '#263238'},
} as const

const SOURCE_FACES: SourceFaces = {
    sendspin: {icon: 'playlist', color: '#311b92'},
    aux: {icon: 'cable', color: '#4a148c'},
    usb: {icon: 'usb', color: '#0d47a1'},
}

const TIMER_SECONDS = 5 * 60

const CLOCK_FORMAT: ClockFormat = '12h'

export const SLEEP = {
    presence: HA.presence,
    standbyMilliseconds: 3 * 60_000, // idle time before the panel dims
    sleepMilliseconds: 5 * 60_000, // empty-room time before the panel and USB power switch off
    dimPercent: 25, // dimmed brightness, as a percentage of the lit level
} as const

export const BRIGHTNESS = {
    illuminance: HA.illuminance, // clear to keep the brightness the panel starts with
    minPercent: 15, // panel percent in an unlit room
    maxPercent: 100, // panel percent from brightLux up
    brightLux: 500, // lux at which the panel is fully lit; tuned live on the BRIGHTNESS dial, not persisted
    jumpPercent: 20, // a change this big (lights on or off) lands at once
    settleMilliseconds: 60_000, // shortest spell between smaller changes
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
    const press = (entity: string): Binding => haBinding(ha, 'press', entity)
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
                // A device tracker cannot be switched; the press sends the wake-on-LAN packet.
                press: press(HA.wakePc),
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

    const roomGrid: PageGrid = [
        [
            new ClimateTile(ha, dynamic, {label: 'HEAT', entity: HA.radiator}),
            new DeskTile(ha, dynamic, {label: 'DESK', ...HA.desk}),
            null,
            null,
        ],
        [null, null, null, null],
    ]

    const audioLevel = (read: () => number | undefined) => () => (model.audio.connected ? read() : undefined)
    const audioCaption = (caption: () => string) => () => (model.audio.connected ? caption() : AUDIO_WAITING_CAPTION)
    const audioUnknown = (): string => (model.audio.connected ? '?' : AUDIO_WAITING)

    const settingsGrid: PageGrid = [
        [
            new BrightnessTile(model, brightness, dynamic),
            key('MIC', '#263238', voice('mic_mute'), {on: 'micOff', off: 'mic'}),
            new SourceRouteTile(model, audio, dynamic, {faces: SOURCE_FACES}),
            new PowerTile(power, dynamic, clock),
        ],
        [
            new SourceTrimTile(model, audio, dynamic, {faces: SOURCE_FACES}),
            new LevelTile({
                ...LEVELS.music,
                read: audioLevel(() => model.audio.musicVolume),
                apply: (percent) => audio.setMusicVolume(percent),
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
            new LevelTile({
                ...LEVELS.ceiling,
                read: audioLevel(() => model.audio.ampCeiling),
                apply: (percent) => audio.setAmpCeiling(percent),
                floor: AMP_CEILING_FLOOR,
                caption: audioCaption(() => LEVELS.ceiling.label),
                unknown: audioUnknown,
            }, dynamic),
        ],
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
                null,
                null,
            ],
        ]
        : null

    const pages: StreamDeckPage[] = [
        {name: 'HOME', grid: mainGrid},
        {name: 'ROOM', grid: roomGrid},
        {name: 'SETTINGS', grid: settingsGrid},
        ...(remoteGrid ? [{name: 'REMOTE', grid: remoteGrid}] : []),
    ]

    const volume = new VolumeDial(audio, model)
    const dials: Dial[] = [
        new MediaDial(ha, {player: HA.player}),
        dynamic,
        new PageDial(clock),
        volume,
    ]

    const starting = new StartingScreen(model, clock)
    const nowPlaying = new NowPlayingScreen(ha, clock, {player: HA.player})
    const idle = new IdleScreen(ha, {player: HA.player, weatherEntityId: HA.weather})

    const strip = new TouchStrip({
        resting: [starting, nowPlaying, idle],
        alerts: [new AnnouncementScreen(model)],
        panel: new ClockPanel(volume, model, clock, {clockFormat: CLOCK_FORMAT, quiet: () => starting.applies()}),
        dials,
        clock,
        ...(notifications ? {notifications} : {}),
    })

    idle.showNowPlayingOn(() => strip.showResting(nowPlaying))
    dynamic.revealOn(() => strip.showDial(dials.indexOf(dynamic)))

    return {pages, dials, strip}
}

export function createProvisioningLayout(status: ProvisioningStatus): StreamDeckLayout {
    const dark: PageRow = [null, null, null, null]
    return {
        pages: [{name: 'PROVISIONING', grid: [dark, dark]}],
        dials: [],
        strip: new TouchStrip({resting: [new ProvisioningScreen(status)], dials: []}),
    }
}
