import {ControlsScreen} from './screens/controls-screen.mjs'
import {NotificationScreen} from './screens/notification-screen.mjs'
import {DIAL_ZONE_WIDTH, minuteTick, PANEL_WIDTH, type Screen, type ScreenHost, STAGE_WIDTH, STRIP_HEIGHT, STRIP_WIDTH} from './screens/screen.mjs'
import {Surface} from './surface.mjs'
import type {Dial} from './dial.mjs'
import type {NotificationFeed} from '../types.mjs'

const PANEL_HOLD_MILLISECONDS = 2500

// The fixed right-hand face: it belongs to one dial, whose turns it shows in
// place of the clock; every other face shares the stage to its left.
export interface StripPanel extends Screen {
    readonly dial: Dial

    showReading(reading: boolean): void
}

export interface TouchStripOptions {
    /** Candidate faces for the home page, in priority order; the first that applies shows. */
    resting: readonly Screen[]
    /** Faces that take the stage whenever they apply, ahead of the resting face. */
    alerts?: readonly Screen[]
    panel?: StripPanel
    dials: readonly Dial[]
    notifications?: NotificationFeed
    clock?: () => number
}

/**
 * The strip: a stage on the left and an optional fixed panel on the right.
 * The stage shows a resting face (the track, the weather), or inside a folder
 * the folder's controls unless the resting face already puts every one of
 * them over its knob. Either way, whatever the stage shows is what the knobs
 * under it control (`controlAt`).
 */
export class TouchStrip {
    readonly #resting: readonly Screen[]
    readonly #alerts: readonly Screen[]
    readonly #panel: StripPanel | undefined
    readonly #dials: readonly Dial[]
    readonly #notifications: NotificationFeed | undefined
    readonly #clock: () => number
    readonly #stage: Surface
    readonly #panelSurface = new Surface(PANEL_WIDTH, STRIP_HEIGHT)
    readonly #folderScreen = new ControlsScreen()
    readonly #notificationScreen: NotificationScreen
    #folder: readonly (Dial | null)[] | null = null
    #host: ScreenHost | null = null
    #preferred: Screen | null = null
    #panelUntil = 0
    #frames: NodeJS.Timeout | null = null
    #frameRate = 0
    #wake: NodeJS.Timeout | null = null

    constructor({resting, alerts = [], panel, dials, notifications, clock = Date.now}: TouchStripOptions) {
        this.#resting = resting
        this.#alerts = alerts
        this.#panel = panel
        this.#dials = dials
        this.#notifications = notifications
        this.#clock = clock
        this.#stage = new Surface(panel ? STAGE_WIDTH : STRIP_WIDTH, STRIP_HEIGHT)
        this.#notificationScreen = new NotificationScreen(clock)
    }

    /** Null on the home page; a folder's controls (perhaps none) inside one. */
    showPage(folder: readonly (Dial | null)[] | null): void {
        this.#folder = folder
        this.#folderScreen.show(folder ?? [])
        this.#host?.invalidate()
    }

    /** The control under the stage's `index`-th knob right now. */
    controlAt(index: number): Dial | null {
        return this.#stageControls()[index] ?? null
    }

    showResting(screen: Screen): void {
        if (!this.#resting.includes(screen)) return
        this.#preferred = screen
        this.#host?.invalidate()
    }

    mount(host: ScreenHost): void {
        if (this.#host) this.unmount()
        this.#host = host
        for (const screen of this.#screens) {
            screen.mount?.({invalidate: () => host.invalidate(), animating: () => host.animating()})
        }
    }

    unmount(): void {
        for (const screen of this.#screens) screen.unmount?.()
        this.#stopFrames()
        this.#stopWake()
        this.#host = null
    }

    showDial(index: number, now = this.#clock()): void {
        if (this.#dials[index] === this.#panel?.dial) this.#panelUntil = now + PANEL_HOLD_MILLISECONDS
        this.#host?.invalidate()
    }

    // A thunk, so the deck's dispatch queue keeps presses in physical order.
    pressAt(x: number, now = this.#clock()): (() => unknown) | undefined {
        if (this.#panel && x >= STAGE_WIDTH) return undefined
        if (this.#notifications?.current(now)) {
            this.#notifications.dismiss()
            this.#host?.invalidate()
            return undefined
        }
        const hit = this.#stageScreen().pressAt?.(x)
        if (hit) return hit
        const dial = this.#dials[Math.floor(x / DIAL_ZONE_WIDTH)]
        return dial === this.#panel?.dial ? undefined : dial?.press
    }

    draw(surface: Surface, deltaTime: number): void {
        const now = this.#clock()
        const notification = this.#notifications?.current(now)
        let screen: Screen
        if (notification) {
            this.#notificationScreen.show(notification)
            screen = this.#notificationScreen
        } else {
            screen = this.#stageScreen()
        }
        this.#stage.reset()
        screen.draw(this.#stage, deltaTime)
        surface.ctx.drawImage(this.#stage.canvas, 0, 0)

        const panel = this.#panel
        const reading = now < this.#panelUntil
        if (panel) {
            panel.showReading(reading)
            this.#panelSurface.reset()
            panel.draw(this.#panelSurface, deltaTime)
            surface.ctx.drawImage(this.#panelSurface.canvas, STAGE_WIDTH, 0)
        }

        if (this.#host) this.#arm(panel ? [screen, panel] : [screen], reading ? this.#panelUntil : undefined)
    }

    get #screens(): Screen[] {
        const screens = [...this.#resting, ...this.#alerts, this.#folderScreen, this.#notificationScreen]
        return this.#panel ? [...screens, this.#panel] : screens
    }

    #stageScreen(): Screen {
        const alert = this.#alerts.find((screen) => screen.applies?.() ?? false)
        if (alert) return alert
        return this.#showsFolder() ? this.#folderScreen : this.#restingScreen()
    }

    #stageControls(): readonly (Dial | null)[] {
        return this.#showsFolder() ? this.#folder ?? [] : this.#restingScreen().controls?.() ?? []
    }

    #showsFolder(): boolean {
        const folder = this.#folder
        if (!folder) return false
        const resting = this.#restingScreen().controls?.() ?? []
        return folder.some((control, index) => control !== null && resting[index] !== control)
    }

    #restingScreen(): Screen {
        const candidates = this.#resting.filter((screen) => screen.applies?.() ?? true)
        if (this.#preferred && (candidates.length < 2 || !candidates.includes(this.#preferred))) this.#preferred = null
        return this.#preferred ?? candidates[0] ?? this.#resting[this.#resting.length - 1] ?? this.#folderScreen
    }

    #arm(screens: readonly Screen[], wakeAt: number | undefined): void {
        const animating = this.#host?.animating() ?? true
        const rates = screens.map((screen) => screen.animationMilliseconds?.()).filter((rate) => rate !== undefined)
        const ticks = screens.map((screen) => screen.tickMilliseconds?.()).filter((tick) => tick !== undefined)
        const rate = animating
            ? (rates.length ? Math.min(...rates) : undefined)
            : (ticks.length ? Math.min(...ticks) : minuteTick(this.#clock()))
        if (rate !== this.#frameRate) {
            this.#stopFrames()
            this.#frameRate = rate ?? 0
            if (rate) {
                this.#frames = setInterval(() => this.#host?.invalidate(), rate)
                this.#frames.unref()
            }
        }

        this.#stopWake()
        if (wakeAt !== undefined) {
            this.#wake = setTimeout(() => this.#host?.invalidate(), Math.max(16, wakeAt - this.#clock()))
            this.#wake.unref()
        }
    }

    #stopFrames(): void {
        if (this.#frames) clearInterval(this.#frames)
        this.#frames = null
        this.#frameRate = 0
    }

    #stopWake(): void {
        if (this.#wake) clearTimeout(this.#wake)
        this.#wake = null
    }
}
