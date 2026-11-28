import {type Binding, voiceBinding} from '../bindings.mjs'
import {withAlpha} from '../color.mjs'
import {drawIcon, type Surface} from '../surface.mjs'
import {FRAMES} from '../frames.mjs'
import {drawBackground, drawCaption, FACE_CENTER, type Tile} from '../tile.mjs'
import type {IconName} from '../icon-set.mjs'
import type {ControlModel, Unsubscribe} from '../../state.mjs'
import type {LvaSender} from '../../types.mjs'

const RIPPLE_PERIOD_MILLISECONDS = 1600
const RIPPLE_RADIUS = 52
const ORBIT_PERIOD_MILLISECONDS = 1200
const PULSE_PERIOD_MILLISECONDS = 900

type VoiceAnimation = 'ripple' | 'orbit' | 'pulse'

interface VoiceFace {
    background: string
    accent: string
    icon?: IconName
    iconColor: string
    caption: string
    animation?: VoiceAnimation
}

const IDLE_FACE: VoiceFace = {
    background: '#00272b',
    accent: '#4dd0e1',
    iconColor: '#4dd0e1',
    caption: 'VOICE',
}

// Colours track the ReSpeaker ring in voice/led-states.mts.
const MUTED_FACE: VoiceFace = {
    background: '#d50000',
    accent: '#d50000',
    icon: 'micOff',
    iconColor: '#ffffff',
    caption: 'MUTED',
}

const VOICE_FACES: ReadonlyMap<string, VoiceFace> = new Map(Object.entries({
    WAKE_WORD_DETECTED: {
        background: '#004d56',
        accent: '#00e5ff',
        iconColor: '#ffffff',
        caption: 'WAKE WORD',
        animation: 'pulse',
    },
    LISTENING: {
        background: '#006064',
        accent: '#00e5ff',
        iconColor: '#ffffff',
        caption: 'LISTENING',
        animation: 'ripple',
    },
    TRANSCRIBING: {
        background: '#00363a',
        accent: '#00e5ff',
        iconColor: '#ffffff',
        caption: 'HEARD YOU',
        animation: 'orbit',
    },
    THINKING: {
        background: '#311b92',
        accent: '#7c4dff',
        iconColor: '#ffffff',
        caption: 'THINKING',
        animation: 'orbit',
    },
    TTS_SPEAKING: {
        background: '#37474f',
        accent: '#ffffff',
        iconColor: '#ffffff',
        caption: 'SPEAKING',
        animation: 'pulse',
    },
    PIPELINE_ERROR: {
        background: '#3e0a12',
        accent: '#ff1744',
        iconColor: '#ff8a80',
        caption: 'ERROR',
        animation: 'pulse',
    },
    DISCONNECTED: {
        background: '#131a1d',
        accent: '#546e7a',
        iconColor: '#546e7a',
        caption: 'OFFLINE',
    },
}))

export class VoiceTile implements Tile {
    readonly #model: ControlModel
    readonly #toggle: Binding
    #unsubscribe: Unsubscribe | null = null
    #moving = false
    #phase = 0

    constructor(model: ControlModel, lva: LvaSender) {
        this.#model = model
        this.#toggle = voiceBinding(lva, model, 'listen_toggle')
    }

    press(): void {
        this.#toggle.run()
    }

    mount(): void {
        this.#unsubscribe = this.#model.subscribe(() => this.#followAssist())
        this.#followAssist()
    }

    unmount(): void {
        this.#unsubscribe?.()
        this.#unsubscribe = null
        this.#moving = false
    }

    animationMilliseconds(): number | undefined {
        const {animation} = this.#face()
        if (!animation) return undefined
        return animation === 'pulse' ? FRAMES.pulseMilliseconds : FRAMES.motionMilliseconds
    }

    #face(): VoiceFace {
        const {assist, micMuted} = this.#model.state
        return VOICE_FACES.get(assist) ?? (micMuted ? MUTED_FACE : IDLE_FACE)
    }

    #followAssist(): void {
        const moving = this.#face().animation !== undefined
        if (moving && !this.#moving) this.#phase = 0
        this.#moving = moving
    }

    draw(surface: Surface, deltaTime: number): void {
        const face = this.#face()
        drawBackground(surface, face.background)
        const x = surface.width / 2

        if (face.animation) {
            this.#phase += deltaTime
            if (face.animation === 'ripple') this.#drawRipple(surface, x, face.accent)
            else if (face.animation === 'orbit') this.#drawOrbit(surface, x, face.accent)
            else this.#drawPulse(surface, x, face.accent)
        }

        drawIcon(surface, face.icon ?? 'mic', {
            x,
            y: FACE_CENTER,
            size: 52,
            color: face.iconColor,
        })
        drawCaption(surface, face.caption)
    }

    #drawRipple(surface: Surface, x: number, accent: string): void {
        const {ctx} = surface
        const phase = (this.#phase % RIPPLE_PERIOD_MILLISECONDS) / RIPPLE_PERIOD_MILLISECONDS
        ctx.save()
        ctx.lineWidth = 3
        for (const offset of [0, 0.5]) {
            const step = (phase + offset) % 1
            ctx.strokeStyle = withAlpha(accent, 1 - step)
            ctx.beginPath()
            ctx.arc(x, FACE_CENTER, 18 + step * RIPPLE_RADIUS, 0, 2 * Math.PI)
            ctx.stroke()
        }
        ctx.restore()
    }

    #drawOrbit(surface: Surface, x: number, accent: string): void {
        const {ctx} = surface
        const angle = ((this.#phase % ORBIT_PERIOD_MILLISECONDS) / ORBIT_PERIOD_MILLISECONDS) * 2 * Math.PI
        ctx.save()
        ctx.strokeStyle = withAlpha(accent, 0.9)
        ctx.lineWidth = 4
        ctx.lineCap = 'round'
        ctx.beginPath()
        ctx.arc(x, FACE_CENTER, 36, angle, angle + Math.PI * 1.25)
        ctx.stroke()
        ctx.restore()
    }

    #drawPulse(surface: Surface, x: number, accent: string): void {
        const {ctx} = surface
        const step = (this.#phase % PULSE_PERIOD_MILLISECONDS) / PULSE_PERIOD_MILLISECONDS
        const swell = (1 - Math.cos(step * 2 * Math.PI)) / 2
        ctx.save()
        ctx.strokeStyle = withAlpha(accent, 0.3 + swell * 0.5)
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.arc(x, FACE_CENTER, 26 + swell * 10, 0, 2 * Math.PI)
        ctx.stroke()
        ctx.restore()
    }
}
