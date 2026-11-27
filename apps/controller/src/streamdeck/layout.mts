import {type HaActionName, timerLength} from '../actions/catalog.mjs'
import {isEntityOn, numericAttribute, numericState} from '../home-assistant/entity.mjs'
import {type Binding, haBinding, panelBinding, routeBinding, voiceBinding} from './bindings.mjs'
import {AUDIO_WAITING, type Dial} from './dial.mjs'
import {entityDial, formatTemperature} from './dials/entity-dial.mjs'
import {BrightnessDial} from './dials/brightness-dial.mjs'
import {kelvinColor, lightTemperatureDial} from './dials/light-temperature.mjs'
import {StageDial} from './dials/stage-dial.mjs'
import {DurationDial} from './duration-dial.mjs'
import {LevelDial} from './level-dial.mjs'
import {MediaDial} from './dials/media-dial.mjs'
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
import {BackTile} from './tiles/back-tile.mjs'
import {DESK_AT_REST, DeskPresetTile} from './tiles/desk-tile.mjs'
import {EntityToggleTile} from './tiles/entity-toggle-tile.mjs'
import {StatusTile, type StatusTileConfig, type TileStatus} from './tiles/status-tile.mjs'
import {PlaylistTile} from './tiles/playlist-tile.mjs'
import {RemoteTile} from './tiles/remote-tile.mjs'
import {TimerTile} from './tiles/timer-tile.mjs'
import {AUDIO_WAITING_CAPTION, type Tile} from './tile.mjs'
import type {IconName} from './icon-set.mjs'
import {VoiceTile} from './tiles/voice-tile.mjs'
import type {ControlModel} from '../state.mjs'
import {
    AMP_CEILING_FLOOR,
    type AudioControls,
    type BrightnessControls,
    type HomeAssistantEntity,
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

const TIMER_SECONDS = 5 * 60

// Room temperature in Celsius to a key colour, coldest first.
const TEMPERATURE_COLORS: ReadonlyArray<readonly [below: number, color: string]> = [
    [16, '#0d47a1'],
    [19, '#00695c'],
    [22, '#2e7d32'],
    [25, '#b25a00'],
    [Infinity, '#b71c1c'],
]

const DESK_TRAVEL = {lowest: 58, highest: 130}

const LIGHT_SHADE = 0.6

function shade(color: string, amount: number): string {
    const value = Number.parseInt(color.slice(1), 16)
    return `#${[value >> 16, (value >> 8) & 0xff, value & 0xff].map((channel) => Math.round(channel * amount).toString(16).padStart(2, '0')).join('')}`
}

type PageName = 'HOME' | 'TIMER' | 'LIGHTS' | 'CLIMATE' | 'MUSIC' | 'DESK' | 'SYSTEM' | 'POWER' | 'LEVELS' | 'TRIM' | 'REMOTE'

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
    const key = (label: string, color: string, binding: Binding, icon?: ActionTileConfig['icon']): Tile =>
        new ActionTile(model, {label, color, binding, ...(icon ? {icon} : {})})

    const act = (command: HaActionName, entity: string, data?: Record<string, unknown>): Binding => haBinding(ha, command, entity, data)
    const folder = (page: PageName, config: Omit<StatusTileConfig, 'label' | 'page'>): Tile =>
        new StatusTile(ha, {label: page, page, ...config})
    const back = (page: PageName = 'HOME'): Tile => new BackTile(page)

    const lightsReading = (entity: HomeAssistantEntity | undefined, on: boolean | undefined): string => {
        if (on === undefined) return '?'
        if (!on) return 'OFF'
        const brightness = numericAttribute(entity, 'brightness')
        if (brightness === undefined) return 'ON'
        const percentage = Math.round((brightness / 255) * 100)
        return percentage > 0 && percentage < 100 ? `${percentage}%` : 'ON'
    }
    const lastScene = (): string | undefined => {
        let latest = Number.NEGATIVE_INFINITY
        let label: string | undefined
        for (const scene of HA.scenes) {
            const activated = Date.parse(ha.entity(scene.entity)?.state ?? '')
            if (activated > latest) {
                latest = activated
                label = scene.label
            }
        }
        return label
    }
    const sentence = (word: string): string => word.charAt(0) + word.slice(1).toLowerCase()
    // The light's own colour, darkened so white text stays readable: its colour
    // temperature's, or the colour it is set to.
    const lightColor = (light: HomeAssistantEntity | undefined): string | undefined => {
        const kelvin = numericAttribute(light, 'color_temp_kelvin')
        const rgb = light?.attributes.rgb_color
        const color = light?.attributes.color_mode === 'color_temp' && kelvin !== undefined
            ? kelvinColor(kelvin)
            : Array.isArray(rgb) && rgb.length === 3 ? `#${rgb.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}` : undefined
        return color === undefined ? undefined : shade(color, LIGHT_SHADE)
    }
    const temperatureColor = (celsius: number): string | undefined =>
        TEMPERATURE_COLORS.find(([below]) => celsius < below)?.[1]
    const musicLevel = (): string => {
        const {connected, musicVolume, volMuted} = model.audio
        if (!connected) return AUDIO_WAITING_CAPTION
        if (volMuted === true) return 'MUTED'
        return musicVolume === undefined ? '?' : `${musicVolume}%`
    }

    const audioLevel = (read: () => number | undefined) => () => (model.audio.connected ? read() : undefined)
    const audioUnknown = (): string => (model.audio.connected ? '?' : AUDIO_WAITING)

    const row = (...tiles: Array<Tile | null>): PageRow => {
        if (tiles.length > 4) throw new Error(`a row holds four keys, not ${tiles.length}`)
        return [tiles[0] ?? null, tiles[1] ?? null, tiles[2] ?? null, tiles[3] ?? null]
    }
    const empty = row()

    const climateStatus = (): TileStatus => {
        const radiator = ha.entity(HA.radiator)
        const room = numericAttribute(radiator, 'current_temperature')
        const target = numericAttribute(radiator, 'temperature')
        const off = radiator?.state === 'off'
        const heating = radiator?.attributes.hvac_action === 'heating'
        const color = room === undefined ? undefined : temperatureColor(room)
        return {
            headline: room === undefined ? '?' : formatTemperature(room),
            ...(radiator === undefined ? {} : {detail: off || target === undefined ? 'Heating off' : `Set to ${formatTemperature(target)}`}),
            ...(heating ? {tone: 'active', icon: 'flame'} : {}),
            ...(color ? {color} : {}),
        }
    }

    const homeGrid: PageGrid = [
        [
            new VoiceTile(model, lva),
            folder('LIGHTS', {
                icon: 'bulb',
                color: '#8a6a00',
                entities: [HA.lights, ...HA.scenes.map((scene) => scene.entity)],
                status: () => {
                    const lights = ha.entity(HA.lights)
                    const on = isEntityOn(lights)
                    const scene = lastScene()
                    const color = on ? lightColor(lights) : undefined
                    const kelvin = on ? numericAttribute(lights, 'color_temp_kelvin') : undefined
                    const detail = kelvin !== undefined ? `${Math.round(kelvin)} K` : scene ? `Scene ${sentence(scene)}` : undefined
                    return {
                        headline: lightsReading(lights, on),
                        ...(detail ? {detail} : {}),
                        ...(on === undefined ? {} : {tone: on ? 'active' : 'off', level: on ? (numericAttribute(lights, 'brightness') ?? 255) / 255 : 0}),
                        ...(color ? {color} : {}),
                    }
                },
            }),
            folder('CLIMATE', {
                icon: 'thermometer',
                color: '#37474f',
                entities: [HA.radiator],
                status: climateStatus,
            }),
            remote ? folder('REMOTE', {icon: 'computer', color: '#283593'}) : null,
        ],
        [
            new TimerTile(model, lva, clock, {page: 'TIMER'}),
            folder('MUSIC', {
                icon: 'note',
                color: '#00695c',
                entities: [HA.player],
                status: () => {
                    const player = ha.entity(HA.player)
                    if (!player) return {detail: '?'}
                    const title = player.attributes.media_title
                    const track = typeof title === 'string' ? title.trim() : ''
                    if (player.state === 'playing') return {detail: track || 'Playing', tone: 'active'}
                    if (player.state === 'paused') return {detail: track || 'Paused', icon: 'pause'}
                    return {detail: 'Stopped', tone: 'off'}
                },
            }),
            folder('DESK', {
                icon: 'desk',
                color: '#1e4d6b',
                entities: [HA.desk.height, HA.desk.status, HA.pc],
                status: () => {
                    const height = numericState(ha.entity(HA.desk.height))
                    const status = ha.entity(HA.desk.status)?.state.toLowerCase()
                    const pc = isEntityOn(ha.entity(HA.pc))
                    return {
                        headline: height === undefined ? '?' : `${Math.round(height)} cm`,
                        ...(pc === undefined ? {} : {detail: pc ? 'PC on' : 'PC off'}),
                        ...(status !== undefined && !DESK_AT_REST.has(status) ? {tone: 'active'} : {}),
                        ...(height === undefined ? {} : {level: (height - DESK_TRAVEL.lowest) / (DESK_TRAVEL.highest - DESK_TRAVEL.lowest)}),
                    }
                },
            }),
            folder('SYSTEM', {
                icon: 'settings',
                color: '#37474f',
                status: () => ({
                    detail: model.state.micMuted ? 'Mic muted' : `Screen ${model.state.brightness}%`,
                    level: model.state.brightness / 100,
                    ...(model.state.micMuted ? {tone: 'off' as const} : {}),
                }),
            }),
        ],
    ]

    const timerLengthDial = new DurationDial('LENGTH', TIMER_SECONDS, {
        onConfirm: (seconds) => startTimer(seconds),
        onChange: () => model.notify(),
    })
    function startTimer(seconds: number): void {
        act('timer_start', HA.satellite, timerLength(seconds)).run()
    }
    const timerKey = (label: string, color: string, icon: IconName, run: () => void): Tile =>
        key(label, color, {action: {type: 'ha', command: 'timer_start', entity: HA.satellite}, run}, icon)

    const timerGrid: PageGrid = [
        row(
            back(),
            timerKey('START', '#3e2000', 'timer', () => startTimer(timerLengthDial.seconds)),
            // Silenced over LVA, not Home Assistant, so the room goes quiet without a round trip.
            timerKey('CANCEL', '#37474f', 'alert', () => (model.state.timer?.ringing ? lva.send('stop_timer_ringing') : act('timer_cancel', HA.satellite).run())),
            timerKey('RESUME', '#2a2410', 'play', () => act('timer_resume', HA.satellite).run()),
        ),
        empty,
    ]

    const lightsGrid: PageGrid = [
        row(back(), ...HA.scenes.map((scene) => key(scene.label, scene.color, act('activate', scene.entity), 'bulb'))),
        empty,
    ]

    const musicGrid: PageGrid = [
        row(back(), ...HA.playlists.map((playlist) => new PlaylistTile(ha, {player: HA.player, ...playlist}))),
        row(key('CLEAR', '#4e342e', act('media_clear', HA.player), 'clearQueue')),
    ]

    const deskGrid: PageGrid = [
        row(
            back(),
            ...HA.desk.presets.map((preset) => new DeskPresetTile(ha, HA.desk, preset)),
            new EntityToggleTile(ha, {
                label: 'PC',
                entity: HA.pc,
                icon: 'computer',
                onColor: '#283593',
                offColor: '#151a30',
                // A device tracker cannot be switched; the press sends the wake-on-LAN packet.
                press: act('press', HA.wakePc),
            }),
        ),
        empty,
    ]

    const systemGrid: PageGrid = [
        row(
            back(),
            folder('LEVELS', {
                icon: 'volume',
                color: '#004d40',
                status: () => {
                    const {connected, musicVolume, voiceVolume, volMuted} = model.audio
                    const muted = connected && volMuted === true
                    return {
                        headline: musicLevel(),
                        ...(connected && voiceVolume !== undefined ? {detail: `Voice ${voiceVolume}%`} : {}),
                        ...(muted ? {tone: 'off', icon: 'volumeMute'} : {}),
                        ...(connected && musicVolume !== undefined ? {level: muted ? 0 : musicVolume / 100} : {}),
                    }
                },
            }),
            folder('TRIM', {icon: 'playlist', color: '#311b92'}),
            key('MIC', '#263238', voice('mic_mute'), {on: 'micOff', off: 'mic'}),
        ),
        row(
            key('AUX', '#4a148c', routeBinding(audio, 'aux', 'toggle'), 'cable'),
            key('USB', '#0d47a1', routeBinding(audio, 'usb', 'toggle'), 'usb'),
            null,
            folder('POWER', {icon: 'power', color: '#4e342e'}),
        ),
    ]

    const powerGrid: PageGrid = [
        row(
            back('SYSTEM'),
            key('SLEEP', '#263238', panelBinding(power, 'sleep'), 'moon'),
            key('REBOOT', '#4e342e', panelBinding(power, 'reboot'), 'restart'),
            key('SHUTDOWN', '#7f0000', panelBinding(power, 'shutdown'), 'power'),
        ),
        empty,
    ]

    const levelsGrid: PageGrid = [
        row(back('SYSTEM')),
        empty,
    ]

    const remoteGrid: PageGrid | null = remote
        ? [
            [
                back(),
                new RemoteTile(remote, {slot: 0}),
                new RemoteTile(remote, {slot: 1}),
                new RemoteTile(remote, {slot: 2}),
            ],
            [
                new RemoteTile(remote, {slot: 3}),
                new RemoteTile(remote, {slot: 4}),
                new RemoteTile(remote, {slot: 5}),
                null,
            ],
        ]
        : null

    // Each source's share of the music level, in the order the audio manager
    // lists them, so a unit offers exactly the sources it has.
    const trim = (index: number): Dial => {
        const source = (): string | undefined => Object.keys(model.audio.sources)[index]
        return new LevelDial(() => source()?.toUpperCase() ?? '', {
            read: audioLevel(() => {
                const name = source()
                return name === undefined ? undefined : model.audio.sources[name]?.trim
            }),
            apply: (percent) => {
                const name = source()
                if (name !== undefined) audio.setSourceTrim(name, percent)
            },
            unknown: audioUnknown,
            available: () => source() !== undefined,
        })
    }

    const media = new MediaDial(ha, {player: HA.player})

    const pages: Array<StreamDeckPage & {name: PageName}> = [
        {name: 'HOME', grid: homeGrid},
        {name: 'TIMER', grid: timerGrid, controls: [timerLengthDial]},
        {name: 'LIGHTS', grid: lightsGrid, controls: [entityDial(ha, 'BRIGHTNESS', HA.lights), lightTemperatureDial(ha, 'TEMPERATURE', HA.lights)]},
        {
            name: 'CLIMATE',
            grid: [
                row(back(), new StatusTile(ha, {label: 'ROOM', icon: 'thermometer', color: '#37474f', entities: [HA.radiator], status: climateStatus})),
                empty,
            ],
            controls: [
                entityDial(ha, 'HEAT', HA.radiator, act('climate_mode', HA.radiator)),
                entityDial(ha, 'FAN', HA.fan),
                entityDial(ha, 'BLINDS', HA.blinds),
            ],
        },
        {name: 'MUSIC', grid: musicGrid, controls: [media]},
        {name: 'DESK', grid: deskGrid},
        {name: 'SYSTEM', grid: systemGrid, controls: [new BrightnessDial('SCREEN', model, brightness)]},
        {name: 'POWER', grid: powerGrid},
        {
            name: 'LEVELS',
            grid: levelsGrid,
            controls: [
                new LevelDial('VOICE', {
                    read: audioLevel(() => model.audio.voiceVolume),
                    apply: (percent) => audio.setVoiceVolume(percent),
                    unknown: audioUnknown,
                }),
                new LevelDial('AMP CEILING', {
                    read: audioLevel(() => model.audio.ampCeiling),
                    apply: (percent) => audio.setAmpCeiling(percent),
                    unknown: audioUnknown,
                }, {floor: AMP_CEILING_FLOOR}),
            ],
        },
        {name: 'TRIM', grid: [row(back('SYSTEM')), empty], controls: [trim(0), trim(1), trim(2)]},
        ...(remoteGrid ? [{name: 'REMOTE' as const, grid: remoteGrid}] : []),
    ]

    const stage = (index: number): Dial => new StageDial(index, (at) => strip.controlAt(at))
    const volume = new VolumeDial(audio, model)
    const dials: Dial[] = [stage(0), stage(1), stage(2), volume]

    const starting = new StartingScreen(model, clock)
    const nowPlaying = new NowPlayingScreen(ha, clock, {player: HA.player, media})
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
