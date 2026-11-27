import {DialScreen} from './screens/dial-screen.mjs'
import {NotificationScreen} from './screens/notification-screen.mjs'
import {minuteTick, PANEL_WIDTH, type Screen, type ScreenHost, STAGE_WIDTH, STRIP_HEIGHT, STRIP_WIDTH} from './screens/screen.mjs'
import {Surface} from './surface.mjs'
import type {Dial} from './dial.mjs'
import type {Notification, NotificationFeed} from '../types.mjs'

export const DIAL_HOLD_MILLISECONDS = 2500

const ZONE_WIDTH = 200

// The fixed right-hand face: it belongs to one dial, whose turns it shows in
// place of the clock; every other face shares the stage to its left.
export interface StripPanel extends Screen {
    readonly dial: Dial

    showReading(reading: boolean): void
}

export interface TouchStripOptions {
    resting: readonly Screen[]
    alerts?: readonly Screen[]
    panel?: StripPanel
    dials: readonly Dial[]
    notifications?: NotificationFeed
    dialHoldMilliseconds?: number
    clock?: () => number
}

export class TouchStrip {
    readonly #resting: readonly Screen[]
    readonly #alerts: readonly Screen[]
    readonly #panel: StripPanel | undefined
    readonly #stage: Surface
    readonly #panelSurface: Surface
    readonly #dials: readonly Dial[]
    readonly #notifications: NotificationFeed | undefined
    readonly #dialHoldMilliseconds: number
    readonly #clock: () => number
    readonly #dialScreen: DialScreen
    readonly #notificationScreen: NotificationScreen
    #host: ScreenHost | null = null
    #preferred: Screen | null = null
    #dialIndex = -1
    #dialUntil = 0
    #panelUntil = 0
    #frames: NodeJS.Timeout | null = null
    #frameRate = 0
    #wake: NodeJS.Timeout | null = null

    constructor({
                    resting,
                    alerts = [],
                    panel,
                    dials,
                    notifications,
                    dialHoldMilliseconds = DIAL_HOLD_MILLISECONDS,
                    clock = Date.now,
                }: TouchStripOptions) {
        this.#resting = resting
        this.#alerts = alerts
        this.#panel = panel
        this.#stage = new Surface(panel ? STAGE_WIDTH : STRIP_WIDTH, STRIP_HEIGHT)
        this.#panelSurface = new Surface(PANEL_WIDTH, STRIP_HEIGHT)
        this.#dials = dials
        this.#notifications = notifications
        this.#dialHoldMilliseconds = dialHoldMilliseconds
        this.#clock = clock
        this.#dialScreen = new DialScreen()
        this.#notificationScreen = new NotificationScreen(clock)
    }

    get #screens(): Screen[] {
        const screens = [...this.#resting, ...this.#alerts, this.#dialScreen, this.#notificationScreen]
        return this.#panel ? [...screens, this.#panel] : screens
    }

    #faceScreen(): Screen {
        return this.#alerts.find((screen) => screen.applies?.() ?? false) ?? this.#restingScreen()
    }

    #restingScreen(): Screen {
        const candidates = this.#resting.filter((screen) => screen.applies?.() ?? true)
        if (this.#preferred && (candidates.length < 2 || !candidates.includes(this.#preferred))) this.#preferred = null
        return this.#preferred ?? candidates[0] ?? this.#resting[this.#resting.length - 1] ?? this.#dialScreen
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
        const dial = this.#dials[index]
        if (!dial || dial.silent) return
        if (dial === this.#panel?.dial) {
            this.#panelUntil = now + this.#dialHoldMilliseconds
            this.#host?.invalidate()
            return
        }
        this.#dialIndex = index
        this.#dialUntil = now + this.#dialHoldMilliseconds
        this.#host?.invalidate()
    }

    // A thunk, so the deck's dispatch queue keeps presses in physical order.
    pressAt(x: number, now = this.#clock()): (() => unknown) | undefined {
        if (this.#panel && x >= STAGE_WIDTH) return undefined
        if (this.#showingNotification(now)) {
            this.#notifications?.dismiss()
            this.#host?.invalidate()
            return undefined
        }
        const pinned = this.#pinnedDial()
        if (!pinned && now >= this.#dialUntil) {
            const hit = this.#faceScreen().pressAt?.(x)
            if (hit) return hit
        }
        const index = Math.max(0, Math.min(this.#dials.length - 1, Math.floor(x / ZONE_WIDTH)))
        if (this.#dials[index] === this.#panel?.dial) return undefined
        if (pinned && this.#dials[index] !== pinned) {
            pinned.autoRelease?.()
            return undefined
        }
        this.showDial(index, now)
        const press = this.#dials[index]?.press
        return press ? () => press.run() : undefined
    }

    draw(surface: Surface, deltaTime: number): void {
        const now = this.#clock()
        const pinned = this.#pinnedDial()
        const held = now < this.#dialUntil ? this.#dials[this.#dialIndex] : undefined
        const dial = pinned ?? held
        // Not consulted under a dial: a notification's time starts when it reaches the strip.
        const notification = dial ? undefined : this.#notifications?.current(now)
        const screen = this.#select(dial, notification)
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

        // Never wake for a pinned dial: its hold has passed, so it would spin at 16ms.
        const holds = [held && !pinned ? this.#dialUntil : undefined, panel && reading ? this.#panelUntil : undefined]
            .filter((until) => until !== undefined)
        if (this.#host) this.#arm(panel ? [screen, panel] : [screen], holds.length ? Math.min(...holds) : undefined)
    }

    #pinnedDial(): Dial | undefined {
        const index = this.#dials.findIndex((dial) => dial.pinned?.())
        return index >= 0 ? this.#dials[index] : undefined
    }

    #select(dial: Dial | undefined, notification: Notification | undefined): Screen {
        if (dial) {
            this.#dialScreen.show(dial)
            return this.#dialScreen
        }
        if (notification) {
            this.#notificationScreen.show(notification)
            return this.#notificationScreen
        }
        return this.#faceScreen()
    }

    #showingNotification(now: number): boolean {
        if (this.#pinnedDial()) return false
        return now >= this.#dialUntil && this.#notifications?.current(now) !== undefined
    }

    #arm(screens: readonly Screen[], wakeAt: number | undefined): void {
        // A dimmed panel still ticks each minute, so its clock stays honest.
        const animating = this.#host?.animating() ?? true
        const rates = screens.map((screen) => screen.animationMilliseconds?.()).filter((rate) => rate !== undefined)
        const rate = animating ? (rates.length ? Math.min(...rates) : undefined) : minuteTick(this.#clock())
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
