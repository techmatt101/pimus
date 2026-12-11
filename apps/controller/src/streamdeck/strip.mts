import {ControlsScreen} from './screens/controls-screen.mjs'
import {NotificationScreen} from './screens/notification-screen.mjs'
import {DIAL_ZONE_WIDTH, PANEL_WIDTH, type Screen, type ScreenHost, STAGE_WIDTH, STRIP_HEIGHT, STRIP_WIDTH} from './screens/screen.mjs'
import {Surface} from './surface.mjs'
import type {Dial} from './dial.mjs'
import {type Framed, soonest} from './frames.mjs'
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
export class TouchStrip implements Framed {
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
    #pageStage: Screen | undefined
    #folder: readonly (Dial | null)[] | null = null
    #host: ScreenHost | null = null
    #preferred: Screen | null = null
    #panelUntil = 0
    #drawn: readonly Screen[] = []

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
    showPage(folder: readonly (Dial | null)[] | null, stage?: Screen): void {
        this.#folder = folder
        if (stage !== this.#pageStage) {
            this.#pageStage?.unmount?.()
            this.#pageStage = stage
            if (this.#host) stage?.mount?.(this.#host)
        }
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
        for (const screen of this.#screens) screen.mount?.(host)
        this.#pageStage?.mount?.(host)
    }

    unmount(): void {
        for (const screen of this.#screens) screen.unmount?.()
        this.#pageStage?.unmount?.()
        this.#drawn = []
        this.#host = null
    }

    animationMilliseconds(): number | undefined {
        return soonest(this.#drawn.map((screen) => screen.animationMilliseconds?.()))
    }

    tickMilliseconds(): number | undefined {
        const held = this.#panelUntil - this.#clock()
        return soonest([...this.#drawn.map((screen) => screen.tickMilliseconds?.()), held > 0 ? held : undefined])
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
        if (panel) {
            panel.showReading(now < this.#panelUntil)
            this.#panelSurface.reset()
            panel.draw(this.#panelSurface, deltaTime)
            surface.ctx.drawImage(this.#panelSurface.canvas, STAGE_WIDTH, 0)
        }

        this.#drawn = panel ? [screen, panel] : [screen]
    }

    get #screens(): Screen[] {
        const screens = [...this.#resting, ...this.#alerts, this.#folderScreen, this.#notificationScreen]
        return this.#panel ? [...screens, this.#panel] : screens
    }

    #stageScreen(): Screen {
        const alert = this.#alerts.find((screen) => screen.applies?.() ?? false)
        if (alert) return alert
        return this.#activePageStage() ?? (this.#showsFolder() ? this.#folderScreen : this.#restingScreen())
    }

    #stageControls(): readonly (Dial | null)[] {
        if (this.#activePageStage() || this.#showsFolder()) return this.#folder ?? []
        return this.#restingScreen().controls?.() ?? []
    }

    #activePageStage(): Screen | undefined {
        return this.#pageStage?.applies?.() === false ? undefined : this.#pageStage
    }

    #showsFolder(): boolean {
        const folder = this.#folder
        if (!folder) return false
        const resting = this.#restingScreen().controls?.() ?? []
        return folder.some((control, index) =>
            control !== null && resting[index] !== control && (!control.restWhenUnavailable || control.available?.() !== false))
    }

    #restingScreen(): Screen {
        const candidates = this.#resting.filter((screen) => screen.applies?.() ?? true)
        if (this.#preferred && (candidates.length < 2 || !candidates.includes(this.#preferred))) this.#preferred = null
        return this.#preferred ?? candidates[0] ?? this.#resting[this.#resting.length - 1] ?? this.#folderScreen
    }
}
