import {definePlugin, type DiscordVoiceState} from '@pimus/remote-plugin'
import {discordIcon, microphoneIcon} from './icon.mjs'

const COLOR = '#4250c5'
const POLL_MS = 1000

export default definePlugin(({options, setFace, onPress, every, pressShortcut, readDiscordVoice, toggleDiscordVoice}) => {
    const demo = options.demo === true
    const images: Partial<Record<DiscordVoiceState, ImageBitmap | undefined>> = {}
    let state: DiscordVoiceState = 'closed'
    let feedback: string | undefined
    let sending = false
    let refreshing = false
    let presses = 0

    function draw(): void {
        const muted = state === 'muted'
        const known = muted || state === 'unmuted'
        setFace({
            label: known ? (muted ? 'Muted' : 'Unmuted') : 'Discord',
            layout: 'caption',
            color: muted ? '#853749' : COLOR,
            icon: known ? '🎙' : '♪',
            image: images[known ? state : 'closed'],
            status: feedback ?? (state === 'permission' ? 'Allow Accessibility' : undefined),
            demo,
        })
    }

    async function refresh(): Promise<void> {
        if (sending || refreshing || !readDiscordVoice) return
        const revision = presses
        refreshing = true
        try {
            const next = await readDiscordVoice()
            if (revision === presses && next !== state) {
                state = next
                feedback = undefined
                draw()
            }
        } catch {
            if (revision === presses && state !== 'unavailable') {
                state = 'unavailable'
                draw()
            }
        } finally {
            refreshing = false
        }
    }

    draw()
    void Promise.all([discordIcon(), microphoneIcon(true), microphoneIcon(false)]).then(([logo, muted, unmuted]) => {
        images.closed = logo
        images.muted = muted
        images.unmuted = unmuted
        if (images[state] || (!['muted', 'unmuted'].includes(state) && logo)) draw()
    }).catch(() => {})

    if (demo) {
        onPress(() => {
            state = state === 'muted' ? 'unmuted' : 'muted'
            draw()
        })
        return
    }
    if (!readDiscordVoice || !toggleDiscordVoice) {
        // Older companions can still send a configured keybind. It has no readable mute state.
        if (pressShortcut) onPress(async () => { await pressShortcut({app: 'discord'}) })
        return
    }

    void refresh()
    every(POLL_MS, () => void refresh())
    onPress(async () => {
        if (sending) return
        sending = true
        presses++
        feedback = undefined
        try {
            await toggleDiscordVoice(() => {
                feedback = 'Opening Discord…'
                draw()
            })
            state = await readDiscordVoice()
            feedback = undefined
        } catch (error) {
            feedback = String(error).includes('Accessibility') ? 'Allow Accessibility' : 'Mute unavailable'
            throw error
        } finally {
            sending = false
            draw()
        }
    })
})
