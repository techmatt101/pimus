import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({setFace, onPress, every}) => {
    let startedAt: number | undefined
    let stop: (() => void) | undefined
    setFace({status: '0:00'})

    onPress(() => {
        if (startedAt !== undefined) {
            stop?.()
            startedAt = undefined
            setFace({status: '0:00', color: '#38455e'})
            return
        }

        const start = Date.now()
        startedAt = start
        setFace({color: '#28534c'})
        stop = every(1000, () => {
            const seconds = Math.floor((Date.now() - start) / 1000)
            setFace({status: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`})
        })
    })
})
