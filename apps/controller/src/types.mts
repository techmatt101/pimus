import type {Image} from '@napi-rs/canvas'
import type {RemoteDialFace, RemoteDialInput} from './remote/usb-protocol.mjs'

export interface PowerControls {
    forceSleep(): void

    shutdown(): void

    reboot(): void
}

export interface WifiControls {
    readonly enabled: boolean | undefined

    refresh(): void

    toggle(): void
}

export interface BrightnessControls {
    /** False with no illuminance sensor configured. */
    readonly autoAvailable: boolean
    readonly auto: boolean
    /** The lux the panel is fully lit at. */
    readonly brightLux: number

    setAuto(auto: boolean): void

    setBrightLux(lux: number): void

    /** Sets the lit level and switches to manual mode. */
    setBrightness(percent: number): void
}

export interface StreamDeckDeployment {
    enabled: boolean
    wifi_switch?: boolean
}

export interface SleepDeployment {
    usb_power_off: boolean
    /** The board's per-port disable attributes; empty where it has none. */
    usb_ports: string[]
}

export type ReSpeakerArray = 'xvf3800' | 'lite'

export interface ReSpeakerConfig {
    enabled: boolean
    array: ReSpeakerArray
    vendor_id: number
    product_id: number
    brightness: number
}

export interface DuckingConfig {
    enabled: boolean
}

export interface RemoteConfig {
    enabled: boolean
    transport?: 'lan' | 'usb'
    port: number
    /** Never in controller.json: `loadConfig` reads `REMOTE_TILES_TOKEN` from the Pi's secrets file. */
    token: string
}

export interface HomeAssistantConfig {
    enabled: boolean
    url: string
    /** Never in controller.json: `loadConfig` reads `HOME_ASSISTANT_TOKEN` from the Pi's secrets file. */
    token: string
    house?: HouseConfig
    room?: RoomConfig
}

// The house's and the room's entities, from inventory's `house` and `room`
// blocks; anything absent is a feature this unit does not have.
export interface HouseConfig {
    speakers?: string
    weather?: string
    calendar?: string
    cameras?: CameraConfig[]
}

export interface CameraConfig {
    label: string
    entity: string
}

export interface RoomConfig {
    lights?: string
    scenes?: SceneConfig[]
    radiator?: string
    fan?: string
    blinds?: string
    desk?: DeskConfig
    pc?: PcConfig
    satellite?: string
    player?: string
    presence?: string
    illuminance?: string
}

export interface SceneConfig {
    label: string
    entity: string
    color?: string
}

export interface DeskConfig {
    height: string
    status: string
    stop: string
    presets: DeskPresetConfig[]
}

export interface DeskPresetConfig {
    label: string
    button: string
    height: string
}

export interface PcConfig {
    tracker: string
    wake: string
}

export interface HomeAssistantEntity {
    entity_id: string
    state: string
    attributes: Record<string, unknown>
}

export interface HomeAssistantService {
    readonly connected: boolean

    entity(entityId: string): HomeAssistantEntity | undefined

    call(domain: string, service: string, entityId: string, data?: Record<string, unknown>): void

    /**
     * Runs as the device behind `deviceEntity`: the way to reach what Home
     * Assistant keeps per device rather than as an entity, such as a satellite's timers.
     */
    intent(name: string, data: Record<string, unknown>, deviceEntity: string): void

    /**
     * Shows a state ahead of Home Assistant, merged onto the cached attributes, until Home Assistant reports
     * one that agrees with it, or a few seconds after it reports one that does not; a no-op where nothing is cached.
     */
    patch(entityId: string, state: string, attributes: Record<string, unknown>): void

    /** True while a patched state is unconfirmed; one Home Assistant never confirms gives way to what it last reported. */
    pending(entityId: string): boolean

    watch(entityIds: readonly string[], listener: () => void): () => void

    listen(eventType: string, listener: (data: Record<string, unknown>) => void): () => void

    /** Runs a service that answers, and resolves with its answer; rejects when Home Assistant refuses it or is not connected. */
    ask(domain: string, service: string, data: Record<string, unknown>): Promise<unknown>

    /** The id of the first loaded config entry of an integration, such as the one an `ask` of Music Assistant names. */
    configEntry(domain: string): Promise<string | undefined>

    /** One JPEG still from a camera entity; undefined when Home Assistant could not supply one. */
    snapshot(cameraEntity: string): Promise<Uint8Array | undefined>
}

export interface Notification {
    title: string
    message: string
    color: string
    image?: Promise<Uint8Array | undefined>
    shownAt: number
    expiresAt: number
}

export interface RemoteTileFace {
    label: string
    color: string
    image?: Image
    stripLoading?: string
}

/** A tile slot, the strip and its dials, or everything the page shows. */
export type RemoteChange = number | 'stage' | 'page'

export interface RemoteTileFeed {
    connected(): boolean

    watch(listener: (change: RemoteChange) => void): () => void

    tile(slot: number): RemoteTileFace | undefined

    press(slot: number): void
    back?(): boolean
    strip?(): Image | undefined
    stripLoading?(): string | undefined
    dial?(index: number): RemoteDialFace | undefined
    dialInput?(index: number, input: RemoteDialInput): void
}

export interface NotificationFeed {
    current(now: number): Notification | undefined

    dismiss(): void
}

/** A camera's still on the strip, shown from one toggle to the next; one camera at a time. */
export interface CameraView {
    isOpen(entity: string): boolean

    toggle(camera: CameraConfig): void
}

export interface ControllerConfig {
    voice_enabled: boolean
    lva_uri: string
    audio_socket: string
    ducking?: DuckingConfig
    streamdeck?: StreamDeckDeployment
    sleep?: SleepDeployment
    respeaker?: ReSpeakerConfig
    home_assistant?: HomeAssistantConfig
    remote?: RemoteConfig
}

export interface LvaEventData {
    muted?: boolean
    volume?: number
    ha_connected?: boolean
    status?: string
    id?: string
    name?: string
    total_seconds?: number
    seconds_left?: number
    /** Added by the launcher adapter; absent on a stock LVA. */
    is_active?: boolean
    /** Seconds since the epoch, added by the launcher adapter. */
    emitted_at?: number
    /** Added by the launcher adapter when a pipeline's reply was cut short. */
    cancelled?: boolean
    /** Manual panel level or automatic mode requested by ESPHome. */
    percent?: number
    auto?: boolean
}

export interface LvaMessage {
    event?: string
    data?: LvaEventData
}

export interface LvaSender {
    send(command: string, data?: Record<string, unknown>): void
}

/** Matches the audio manager's floor: about a decibel a point, so lower would silence the amp rather than trim it. */
export const AMP_CEILING_FLOOR = 70

export interface AudioControls {
    setVolume(command: string): unknown

    setSourceState(name: string, command: string): unknown

    setVoiceVolume(percent: number): unknown

    /** An absolute percent, where `setVolume` steps it. */
    setMusicVolume(percent: number): unknown

    setSourceTrim(name: string, percent: number): unknown

    /** No lower than `AMP_CEILING_FLOOR`. */
    setAmpCeiling(percent: number): unknown
}

export interface HealthState {
    network: boolean
    ha: boolean
    audio: boolean
    usbPlayback: boolean
}

/**
 * `endsAt` is absolute so a countdown survives LVA replaying a reading taken
 * before the controller connected; while paused `secondsLeft` is the reading.
 */
export interface TimerState {
    id: string
    name: string
    totalSeconds: number
    secondsLeft: number
    endsAt: number
    active: boolean
    ringing: boolean
}

export type PanelState = 'lit' | 'dim' | 'off'

export type ProvisioningStatus = 'updating' | 'stalled' | 'failed'

export const PIPELINE_PHASES = ['wake_word_detected', 'listening', 'transcribing', 'thinking', 'tts_speaking'] as const

export type PipelinePhase = (typeof PIPELINE_PHASES)[number]

export type AssistState =
    | Uppercase<PipelinePhase>
    | 'TIMER_RINGING'
    | 'PIPELINE_ERROR'
    | 'TIMER_TICKING'
    | 'IDLE'
    | 'DISCONNECTED'

export interface ControlState {
    assist: AssistState
    timer: TimerState | null
    micMuted: boolean
    media: boolean
    /** Only the panel sleeps: the wake word, LED ring, and playback keep running. */
    panel: PanelState
    brightness: number
    /** How the panel eases to the latest `brightness`; 0 lands at once. */
    brightnessFadeMilliseconds: number
    health: HealthState
}

/**
 * `trim` is the share of the music level the source plays at; a player with
 * no toggle reports no `enabled`; `available` while any of its streams is on the bus.
 */
export interface SourceState {
    enabled?: boolean
    trim?: number
    available?: boolean
}

export interface AudioState {
    sources: Record<string, SourceState | undefined>
    /**
     * Once the manager has answered, a name missing from `sources` is one the
     * hardware lacks; before then an empty map means nothing. Survives a manager restart.
     */
    routesKnown: boolean
    /** While false every reading is the last one heard and every change is refused. */
    connected: boolean
    /** Percent; undefined until the manager's first state event. */
    musicVolume?: number
    /** Percent; undefined until the manager's first state event. */
    voiceVolume?: number
    /** Every music path silent, voice still playing; undefined until the manager's first state event. */
    volMuted?: boolean
    /** Percent, read back from the card; undefined until the first state event or where the mixer is unreadable. */
    ampCeiling?: number
}

export interface UsbControlDevice {
    timeout: number

    open(): void

    close(): void

    controlTransfer(
        bmRequestType: number,
        bRequest: number,
        wValue: number,
        wIndex: number,
        // An IN transfer passes the byte count to read where an OUT passes its
        // payload, and answers with the buffer libusb filled.
        data: Buffer | number,
        callback: (error: unknown, buffer?: Buffer | number) => void,
    ): unknown
}

export type UsbDeviceFinder = (vendorId: number, productId: number) => UsbControlDevice | undefined

/**
 * The XVF3800 firmware's full effect set (2886:001a); only `Ring` and `Off` are
 * driven, because the firmware's own effects cannot be driven from live audio.
 */
export enum LedEffect {
    Off = 0,
    Breath = 1,
    Rainbow = 2,
    Solid = 3,
    Doa = 4,
    Ring = 5,
}

export const LED_COUNT = 12

export interface LedFrame {
    effect: LedEffect
    brightness: number
    /** Exactly LED_COUNT entries, for the Ring effect. */
    ring?: readonly number[]
}

export interface LedDevice {
    apply(frame: LedFrame): Promise<void>

    /** Forget the handle and everything delivered: the device re-enumerated. */
    reattach?(): void
}

export interface VoiceSensing {
    /** Radians clockwise from the array's zero mark; null with no speech to place. */
    direction: number | null
    /** Speech energy as the DSP reports it: unbounded, and zero for silence. */
    energy: number
}

export interface VoiceSensor {
    sense(): Promise<VoiceSensing>
}

/** Levels are scaled to 0..1. */
export interface LedSignals {
    micLevel(): number

    /** Radians clockwise from the array's zero mark, or null with no speaker placed. */
    micDirection(): number | null

    speechLevel(): number
}
