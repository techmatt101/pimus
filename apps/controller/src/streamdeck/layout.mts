import {PlayerChoice} from './player-choice.mjs'
import type {Dial} from './dial.mjs'
import {MediaDial} from './dials/media-dial.mjs'
import {StageDial} from './dials/stage-dial.mjs'
import {VolumeDial} from './dials/volume-dial.mjs'
import {climate} from './features/climate.mjs'
import {houseFolder} from './features/house.mjs'
import {type Feature, type Page, row} from './features/feature.mjs'
import {lights} from './features/lights.mjs'
import {music} from './features/music.mjs'
import {office} from './features/office.mjs'
import {remoteTiles} from './features/remote.mjs'
import {system} from './features/system.mjs'
import {timer} from './features/timer.mjs'
import type {PageRow, StreamDeckLayout} from './grid.mjs'
import {AnnouncementScreen} from './screens/announcement-screen.mjs'
import {CameraScreen} from './screens/camera-screen.mjs'
import {ClockPanel} from './screens/clock-panel.mjs'
import {IdleScreen} from './screens/idle-screen.mjs'
import {NowPlayingScreen} from './screens/now-playing-screen.mjs'
import {ProvisioningScreen} from './screens/provisioning-screen.mjs'
import {StartingScreen} from './screens/starting-screen.mjs'
import {TimerAlertScreen} from './screens/timer-alert-screen.mjs'
import type {ClockFormat} from './screens/screen.mjs'
import {TouchStrip} from './strip.mjs'
import {TrackChange} from './track-change.mjs'
import {CalendarTile} from './tiles/calendar-tile.mjs'
import {VoiceTile} from './tiles/voice-tile.mjs'
import type {ControlModel} from '../state.mjs'
import type {
    AudioControls,
    BrightnessControls,
    HomeAssistantService,
    HouseConfig,
    LvaSender,
    NotificationFeed,
    PowerControls,
    ProvisioningStatus,
    RemoteTileFeed,
    RoomConfig,
    WifiControls,
} from '../types.mjs'

const CLOCK_FORMAT: ClockFormat = '12h'

export interface ControllerServices {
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
    wifi?: WifiControls
    notifications?: NotificationFeed
    remote?: RemoteTileFeed
}

export function createLayout(services: ControllerServices): StreamDeckLayout {
    const {house, room, model, clock, lva, audio, ha, notifications} = services

    const players = [
        ...(house.speakers ? [{label: 'House', entity: house.speakers, icon: 'home' as const}] : []),
        ...(room.player ? [{label: 'This amp', entity: room.player, icon: 'volume' as const}] : []),
    ]
    const player = players.length > 0 ? new PlayerChoice(players, () => model.notify()) : null
    const tracks = new TrackChange(ha, clock, () => model.notify())
    const media = player ? new MediaDial(ha, {player, tracks}) : null
    const cameras = house.cameras ?? []
    const cameraView = cameras.length > 0 ? new CameraScreen(ha, () => model.notify()) : undefined
    const calendar = house.calendar ? {key: new CalendarTile(ha, house.calendar, clock), pages: []} : null

    const home: Array<Feature | null> = [
        null, player && media ? music(services, player, tracks, media) : null, calendar, remoteTiles(services),
        timer(services), office(services, lights(services), climate(services)),
        houseFolder(services, cameras, cameraView), system(services),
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
    const nowPlaying = player && media ? new NowPlayingScreen(ha, clock, {player, tracks, media}) : null
    const idle = new IdleScreen(ha, {...(player ? {player} : {}), weatherEntityId: house.weather})

    const strip = new TouchStrip({
        resting: nowPlaying ? [starting, nowPlaying, idle] : [starting, idle],
        alerts: [new TimerAlertScreen(model, lva), new AnnouncementScreen(model), ...(cameraView ? [cameraView] : [])],
        panel: new ClockPanel(volume, model, clock, {clockFormat: CLOCK_FORMAT, quiet: () => starting.applies()}),
        dials,
        clock,
        notifications,
    })

    if (nowPlaying) idle.showNowPlayingOn(() => strip.showResting(nowPlaying))

    return {pages, dials, strip}
}

export function createProvisioningLayout(status: () => ProvisioningStatus): StreamDeckLayout {
    const dark: PageRow = [null, null, null, null]
    return {
        pages: [{name: 'PROVISIONING', grid: [dark, dark]}],
        dials: [],
        strip: new TouchStrip({resting: [new ProvisioningScreen(status)], dials: []}),
    }
}
