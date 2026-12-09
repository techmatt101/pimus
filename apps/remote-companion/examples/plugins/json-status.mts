import {definePlugin} from '@pimus/remote-plugin'

export default definePlugin(({options, setFace, pollJson, onPress, openUrl}) => {
    const {endpoint, dashboard, intervalSeconds = 30} = options
    if (typeof endpoint !== 'string' || !endpoint.startsWith('https://')) {
        throw new Error('Set options.endpoint to an HTTPS URL.')
    }
    if (typeof intervalSeconds !== 'number' || intervalSeconds < 5) {
        throw new Error('Set options.intervalSeconds to at least five seconds.')
    }

    setFace({status: 'Loading'})
    pollJson(endpoint, {
        intervalMs: intervalSeconds * 1000,
        onData(data) {
            if (!data || typeof data !== 'object' || !('status' in data) || typeof data.status !== 'string') {
                throw new Error('Expected a status string.')
            }
            setFace({status: data.status})
        },
        onError: () => setFace({status: 'Unavailable'}),
    })
    if (typeof dashboard === 'string') onPress(() => openUrl(dashboard))
})
