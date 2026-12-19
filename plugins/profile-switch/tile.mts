import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({setFace, onPress, profiles, switchProfile}) => {
    const choices = profiles?.() ?? []
    const active = choices.findIndex((choice) => choice.active)
    const next = choices.length > 1 ? choices[(active + 1) % choices.length] : undefined
    const status = switchProfile ? undefined : 'Update Pimus Remote'
    let switching = false
    setFace({layout: 'caption', icon: '⇄', color: '#3a3f5c', status})

    onPress(async () => {
        if (!switchProfile || !next || switching) return
        switching = true
        setFace({status: undefined})
        try {
            await switchProfile(next.id)
        } catch (error) {
            setFace({status: 'Switch failed'})
            throw error
        } finally {
            switching = false
        }
    })
})
