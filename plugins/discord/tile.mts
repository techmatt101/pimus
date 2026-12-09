import {definePlugin} from '@pimus/remote-plugin'
import {discordIcon} from './icon.mjs'

const COLOR = '#4250c5'

export default definePlugin(({options, setFace, onPress, pressShortcut}) => {
    const demo = options.demo === true
    setFace({color: COLOR, icon: '♪', demo})
    void discordIcon().then((image) => {
        if (image) setFace({image})
    }).catch(() => {})

    if (demo) {
        let muted = false
        setFace({status: 'Unmuted'})
        onPress(() => {
            muted = !muted
            setFace({status: muted ? 'Muted' : 'Unmuted', color: muted ? '#86384b' : COLOR})
        })
        return
    }

    if (!pressShortcut) {
        setFace({status: 'Set up keybind'})
        return
    }

    let sending = false
    onPress(async () => {
        if (sending) return
        sending = true
        setFace({status: 'Sending…'})
        try {
            const sent = await pressShortcut({
                app: 'discord',
                onOpening: () => setFace({status: 'Opening Discord…'}),
            })
            setFace({status: sent ? 'Shortcut sent' : 'Shortcut preview'})
        } catch (error) {
            setFace({status: String(error).includes('Accessibility') ? 'Allow Accessibility' : 'Shortcut failed'})
            throw error
        } finally {
            sending = false
        }
    })
})
