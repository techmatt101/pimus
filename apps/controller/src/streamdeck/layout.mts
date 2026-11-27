import {type HaActionName, timerLength} from '../actions/catalog.mjs'
import {isEntityOn, numericAttribute, numericState} from '../home-assistant/entity.mjs'
import {type Binding, haBinding, panelBinding, playerBinding, routeBinding, voiceBinding} from './bindings.mjs'
import {PlayerChoice} from './player-choice.mjs'
import {AUDIO_WAITING, type Dial} from './dial.mjs'
import {entityDial, formatTemperature} from './dials/entity-dial.mjs'
import {BrightnessDial} from './dials/brightness-dial.mjs'
import {kelvinColor, lightTemperatureDial} from './dials/light-temperature.mjs'
import {StageDial} from './dials/stage-dial.mjs'
import {DurationDial} from './duration-dial.mjs'
import {LevelDial} from './level-dial.mjs'
import {MediaDial} from './dials/media-dial.mjs'
import {VolumeDial} from './dials/volume-dial.mjs'
import type {PageRow, StreamDeckLayout, StreamDeckPage} from './grid.mjs'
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
import {PlayerTile} from './tiles/player-tile.mjs'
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
    type HouseConfig,
    type LvaSender,
    type NotificationFeed,
    type PowerControls,
    type ProvisioningStatus,
    type RemoteTileFeed,
    type RoomConfig,
} from '../types.mjs'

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

type Page = StreamDeckPage & {name: PageName}

/** A feature of the room: its key on HOME and the folder it opens. */
interface Feature {
    key: Tile
    pages: Page[]
}

const CLOCK_FORMAT: ClockFormat = '12h'

// The presence and illuminance entities are the room's (`room.presence`, `room.illuminance`).
export const SLEEP = {
    standbyMilliseconds: 3 * 60_000, // idle time before the panel dims
    sleepMilliseconds: 5 * 60_000, // empty-room time before the panel and USB power switch off
    dimPercent: 25, // dimmed brightness, as a percentage of the lit level
} as const

export const BRIGHTNESS = {
    minPercent: 15, // panel percent in an unlit room
    maxPercent: 100, // panel percent from brightLux up
    brightLux: 500, // lux at which the panel is fully lit; tuned live on SYSTEM's dial, not persisted
    jumpPercent: 20, // a change this big (lights on or off) lands at once
    settleMilliseconds: 60_000, // shortest spell between smaller changes
} as const

export interface ControllerServices {
    /** This unit's hostname, which is its inventory name: `office-amp`. */
    unit: string
    /** The house's and this room's entities; a feature the room does not list is left out. */
    house: HouseConfig
    room: RoomConfig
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
    const {unit, house, room, model, clock, lva, audio, ha, power, brightness, notifications, remote} = services
    const voice = (command: string): Binding => voiceBinding(lva, model, command)
    const key = (label: string, color: string, binding: Binding, icon?: ActionTileConfig['icon']): Tile =>
        new ActionTile(model, {label, color, binding, ...(icon ? {icon} : {})})
    const act = (command: HaActionName, entity: string, data?: Record<string, unknown>): Binding => haBinding(ha, command, entity, data)
    const folder = (page: PageName, config: Omit<StatusTileConfig, 'label' | 'page'>): Tile =>
        new StatusTile(ha, {label: page, page, ...config})
    const back = (page: PageName = 'HOME'): Tile => new BackTile(page)
    const row = (...tiles: Array<Tile | null>): PageRow => {
        if (tiles.length > 4) throw new Error(`a row holds four keys, not ${tiles.length}`)
        return [tiles[0] ?? null, tiles[1] ?? null, tiles[2] ?? null, tiles[3] ?? null]
    }
    const empty = row()

    const audioLevel = (read: () => number | undefined) => () => (model.audio.connected ? read() : undefined)
    const audioUnknown = (): string => (model.audio.connected ? '?' : AUDIO_WAITING)
    const musicLevel = (): string => {
        const {connected, musicVolume, volMuted} = model.audio
        if (!connected) return AUDIO_WAITING_CAPTION
        if (volMuted === true) return 'MUTED'
        return musicVolume === undefined ? '?' : `${musicVolume}%`
    }

    // The music controls act on the house's dynamic speaker group, or on this
    // amp alone (Music Assistant names it after the host); a restart goes back
    // to the first.
    const player = new PlayerChoice([
        ...(house.speakers ? [{label: 'HOUSE', entity: house.speakers, icon: 'home' as const}] : []),
        {label: 'THIS AMP', entity: `media_player.${unit.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`, icon: 'volume'},
    ], () => model.notify())

    const lights = (): Feature | null => {
        const {lights: light, scenes = []} = room
        if (!light && scenes.length === 0) return null
        const lastScene = (): string | undefined => {
            let latest = Number.NEGATIVE_INFINITY
            let label: string | undefined
            for (const scene of scenes) {
                const activated = Date.parse(ha.entity(scene.entity)?.state ?? '')
                if (activated > latest) {
                    latest = activated
                    label = scene.label
                }
            }
            return label
        }
        return {
            key: folder('LIGHTS', {
                icon: 'bulb',
                color: '#8a6a00',
                entities: [...(light ? [light] : []), ...scenes.map((scene) => scene.entity)],
                status: () => {
                    const scene = lastScene()
                    const sceneLine = scene ? `Scene ${sentence(scene)}` : undefined
                    if (!light) return sceneLine ? {detail: sceneLine} : {}
                    const entity = ha.entity(light)
                    const on = isEntityOn(entity)
                    const color = on ? lightColor(entity) : undefined
                    const kelvin = on ? numericAttribute(entity, 'color_temp_kelvin') : undefined
                    const detail = kelvin !== undefined ? `${Math.round(kelvin)} K` : sceneLine
                    return {
                        headline: lightsReading(entity, on),
                        ...(detail ? {detail} : {}),
                        ...(on === undefined ? {} : {tone: on ? 'active' : 'off', level: on ? (numericAttribute(entity, 'brightness') ?? 255) / 255 : 0}),
                        ...(color ? {color} : {}),
                    }
                },
            }),
            pages: [{
                name: 'LIGHTS',
                grid: [row(back(), ...scenes.map((scene) => key(scene.label, scene.color ?? '#5d4037', act('activate', scene.entity), 'bulb'))), empty],
                controls: light ? [entityDial(ha, 'BRIGHTNESS', light), lightTemperatureDial(ha, 'TEMPERATURE', light)] : [],
            }],
        }
    }

    const climate = (): Feature | null => {
        const {radiator, fan, blinds} = room
        if (!radiator && !fan && !blinds) return null
        const status = (): TileStatus => {
            if (!radiator) return {}
            const thermostat = ha.entity(radiator)
            const temperature = numericAttribute(thermostat, 'current_temperature')
            const target = numericAttribute(thermostat, 'temperature')
            const off = thermostat?.state === 'off'
            const heating = thermostat?.attributes.hvac_action === 'heating'
            const color = temperature === undefined ? undefined : temperatureColor(temperature)
            return {
                headline: temperature === undefined ? '?' : formatTemperature(temperature),
                ...(thermostat === undefined ? {} : {detail: off || target === undefined ? 'Heating off' : `Set to ${formatTemperature(target)}`}),
                ...(heating ? {tone: 'active', icon: 'flame'} : {}),
                ...(color ? {color} : {}),
            }
        }
        const reading = {icon: 'thermometer' as const, color: '#37474f', entities: radiator ? [radiator] : [], status}
        return {
            key: folder('CLIMATE', reading),
            pages: [{
                name: 'CLIMATE',
                grid: [row(back(), radiator ? new StatusTile(ha, {label: 'ROOM', ...reading}) : null), empty],
                controls: [
                    radiator ? entityDial(ha, 'HEAT', radiator, act('climate_mode', radiator)) : null,
                    fan ? entityDial(ha, 'FAN', fan) : null,
                    blinds ? entityDial(ha, 'BLINDS', blinds) : null,
                ].filter((control) => control !== null),
            }],
        }
    }

    const timer = (): Feature | null => {
        const {satellite} = room
        if (!satellite) return null
        const start = (seconds: number): void => {
            act('timer_start', satellite, timerLength(seconds)).run()
        }
        const length = new DurationDial('LENGTH', TIMER_SECONDS, {onConfirm: start, onChange: () => model.notify()})
        const timerKey = (label: string, color: string, icon: IconName, run: () => void): Tile =>
            key(label, color, {action: {type: 'ha', command: 'timer_start', entity: satellite}, run}, icon)
        return {
            key: new TimerTile(model, lva, clock, {page: 'TIMER'}),
            pages: [{
                name: 'TIMER',
                grid: [
                    row(
                        back(),
                        timerKey('START', '#3e2000', 'timer', () => start(length.seconds)),
                        // Silenced over LVA, not Home Assistant, so the room goes quiet without a round trip.
                        timerKey('CANCEL', '#37474f', 'alert', () => (model.state.timer?.ringing ? lva.send('stop_timer_ringing') : act('timer_cancel', satellite).run())),
                        timerKey('RESUME', '#2a2410', 'play', () => act('timer_resume', satellite).run()),
                    ),
                    empty,
                ],
                controls: [length],
            }],
        }
    }

    const music = (media: Dial): Feature => ({
        key: folder('MUSIC', {
            icon: 'note',
            color: '#00695c',
            entities: player.entities,
            status: () => {
                const playing = ha.entity(player.entity)
                if (!playing) return {detail: '?'}
                const title = playing.attributes.media_title
                const track = typeof title === 'string' ? title.trim() : ''
                if (playing.state === 'playing') return {detail: track || 'Playing', tone: 'active'}
                if (playing.state === 'paused') return {detail: track || 'Paused', icon: 'pause'}
                return {detail: 'Stopped', tone: 'off'}
            },
        }),
        pages: [{
            name: 'MUSIC',
            grid: [
                row(back(), ...(house.playlists ?? []).map(({label, ...media}) => new PlaylistTile(ha, {player, label, media}))),
                row(player.options.length > 1 ? new PlayerTile(player) : null, key('CLEAR', '#4e342e', playerBinding(ha, 'media_clear', player), 'clearQueue')),
            ],
            controls: [media],
        }],
    })

    const desk = (): Feature | null => {
        const {desk: device, pc} = room
        if (!device && !pc) return null
        return {
            key: folder('DESK', {
                icon: 'desk',
                color: '#1e4d6b',
                entities: [...(device ? [device.height, device.status] : []), ...(pc ? [pc.tracker] : [])],
                status: () => {
                    const height = device ? numericState(ha.entity(device.height)) : undefined
                    const status = device ? ha.entity(device.status)?.state.toLowerCase() : undefined
                    const on = pc ? isEntityOn(ha.entity(pc.tracker)) : undefined
                    return {
                        ...(device ? {headline: height === undefined ? '?' : `${Math.round(height)} cm`} : {}),
                        ...(on === undefined ? {} : {detail: on ? 'PC on' : 'PC off'}),
                        ...(status !== undefined && !DESK_AT_REST.has(status) ? {tone: 'active'} : {}),
                        ...(height === undefined ? {} : {level: (height - DESK_TRAVEL.lowest) / (DESK_TRAVEL.highest - DESK_TRAVEL.lowest)}),
                    }
                },
            }),
            pages: [{
                name: 'DESK',
                grid: [
                    row(
                        back(),
                        ...(device ? device.presets.map((preset) => new DeskPresetTile(ha, device, preset)) : []),
                        pc ? new EntityToggleTile(ha, {
                            label: 'PC',
                            entity: pc.tracker,
                            icon: 'computer',
                            onColor: '#283593',
                            offColor: '#151a30',
                            // A device tracker cannot be switched; the press sends the wake-on-LAN packet.
                            press: act('press', pc.wake),
                        }) : null,
                    ),
                    empty,
                ],
            }],
        }
    }

    const remoteTiles = (): Feature | null => remote
        ? {
            key: folder('REMOTE', {icon: 'computer', color: '#283593'}),
            pages: [{
                name: 'REMOTE',
                grid: [
                    row(back(), ...[0, 1, 2].map((slot) => new RemoteTile(remote, {slot}))),
                    row(...[3, 4, 5].map((slot) => new RemoteTile(remote, {slot}))),
                ],
            }],
        }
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

    const system = (): Feature => ({
        key: folder('SYSTEM', {
            icon: 'settings',
            color: '#37474f',
            status: () => ({
                detail: model.state.micMuted ? 'Mic muted' : `Screen ${model.state.brightness}%`,
                level: model.state.brightness / 100,
                ...(model.state.micMuted ? {tone: 'off' as const} : {}),
            }),
        }),
        pages: [
            {
                name: 'SYSTEM',
                grid: [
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
                ],
                controls: [new BrightnessDial('SCREEN', model, brightness)],
            },
            {
                name: 'POWER',
                grid: [
                    row(
                        back('SYSTEM'),
                        key('SLEEP', '#263238', panelBinding(power, 'sleep'), 'moon'),
                        key('REBOOT', '#4e342e', panelBinding(power, 'reboot'), 'restart'),
                        key('SHUTDOWN', '#7f0000', panelBinding(power, 'shutdown'), 'power'),
                    ),
                    empty,
                ],
            },
            {
                name: 'LEVELS',
                grid: [row(back('SYSTEM')), empty],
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
        ],
    })

    const media = new MediaDial(ha, {player})

    // HOME keeps the same positions on every unit; a feature the room does not
    // list is a blank key, and its folder does not exist.
    const home: Array<Feature | null> = [
        null, lights(), climate(), remoteTiles(),
        timer(), music(media), desk(), system(),
    ]
    const homeKeys = home.map((feature) => feature?.key ?? null)
    const pages: Page[] = [
        {name: 'HOME', grid: [row(new VoiceTile(model, lva), ...homeKeys.slice(1, 4)), row(...homeKeys.slice(4, 8))]},
        ...home.flatMap((feature) => feature?.pages ?? []),
    ]

    const stage = (index: number): Dial => new StageDial(index, (at) => strip.controlAt(at))
    const volume = new VolumeDial(audio, model)
    const dials: Dial[] = [stage(0), stage(1), stage(2), volume]

    const starting = new StartingScreen(model, clock)
    const nowPlaying = new NowPlayingScreen(ha, clock, {player, media})
    const idle = new IdleScreen(ha, {player, ...(house.weather ? {weatherEntityId: house.weather} : {})})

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

function lightsReading(entity: HomeAssistantEntity | undefined, on: boolean | undefined): string {
    if (on === undefined) return '?'
    if (!on) return 'OFF'
    const brightness = numericAttribute(entity, 'brightness')
    if (brightness === undefined) return 'ON'
    const percentage = Math.round((brightness / 255) * 100)
    return percentage > 0 && percentage < 100 ? `${percentage}%` : 'ON'
}

function sentence(word: string): string {
    return word.charAt(0) + word.slice(1).toLowerCase()
}

// The light's own colour, darkened so white text stays readable: its colour
// temperature's, or the colour it is set to.
function lightColor(light: HomeAssistantEntity | undefined): string | undefined {
    const kelvin = numericAttribute(light, 'color_temp_kelvin')
    const rgb = light?.attributes.rgb_color
    const color = light?.attributes.color_mode === 'color_temp' && kelvin !== undefined
        ? kelvinColor(kelvin)
        : Array.isArray(rgb) && rgb.length === 3 ? `#${rgb.map((channel) => Number(channel).toString(16).padStart(2, '0')).join('')}` : undefined
    return color === undefined ? undefined : shade(color, LIGHT_SHADE)
}

function temperatureColor(celsius: number): string | undefined {
    return TEMPERATURE_COLORS.find(([below]) => celsius < below)?.[1]
}

export function createProvisioningLayout(status: ProvisioningStatus): StreamDeckLayout {
    const dark: PageRow = [null, null, null, null]
    return {
        pages: [{name: 'PROVISIONING', grid: [dark, dark]}],
        dials: [],
        strip: new TouchStrip({resting: [new ProvisioningScreen(status)], dials: []}),
    }
}
