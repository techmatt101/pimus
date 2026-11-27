import {isVoiceActive} from '../../actions/catalog.mjs'
import {volumeBinding} from '../bindings.mjs'
import {AUDIO_WAITING, type Dial, percent} from '../dial.mjs'
import type {ControlModel} from '../../state.mjs'
import type {AudioControls} from '../../types.mjs'

const VOICE_STEP_PERCENT = 5

export class VolumeDial implements Dial {
    readonly left: () => unknown
    readonly right: () => unknown
    readonly press: () => unknown
    readonly #model: ControlModel
    readonly #audio: AudioControls
    readonly #masterLabel: string

    constructor(audio: AudioControls, model: ControlModel, label = 'VOLUME') {
        this.#model = model
        this.#audio = audio
        this.#masterLabel = label
        this.left = this.#stepped(volumeBinding(audio, 'down').run, -1)
        this.right = this.#stepped(volumeBinding(audio, 'up').run, 1)
        this.press = volumeBinding(audio, 'vol_mute').run
    }

    get label(): string {
        return this.#voiceHolds() ? 'VOICE' : this.#masterLabel
    }

    #voiceHolds(): boolean {
        return isVoiceActive(this.#model.state)
    }

    #stepped(music: () => unknown, direction: number): () => unknown {
        return () => {
            if (!this.#voiceHolds()) return music()
            const voice = this.#model.audio.voiceVolume
            if (voice !== undefined) this.#audio.setVoiceVolume(voice + direction * VOICE_STEP_PERCENT)
            return undefined
        }
    }

    #reading(): number | undefined {
        const {audio} = this.#model
        return this.#voiceHolds() ? audio.voiceVolume : audio.musicVolume
    }

    detail(): string {
        if (!this.#model.audio.connected) return AUDIO_WAITING
        if (!this.#voiceHolds() && this.#model.audio.volMuted === true) return 'MUTED'
        const reading = this.#reading()
        return reading === undefined ? '?' : percent(reading / 100)
    }

    level(): number | undefined {
        if (!this.#model.audio.connected) return undefined
        if (!this.#voiceHolds() && this.#model.audio.volMuted === true) return 0
        const reading = this.#reading()
        return reading === undefined ? undefined : reading / 100
    }
}
