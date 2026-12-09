import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({options, setFace, onPress}) => {
    const start = options.start ?? 0
    if (typeof start !== 'number' || !Number.isSafeInteger(start)) {
        throw new Error('Counter needs an integer options.start.')
    }

    let count = start
    setFace({status: String(count)})
    onPress(() => setFace({status: String(++count)}))
})
