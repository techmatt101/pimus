export function definePlugin(setup) {
    return (context) => {
        const cleanups = new Set()
        let press

        function track(cleanup) {
            const stop = () => {
                if (cleanups.delete(stop)) cleanup()
            }
            cleanups.add(stop)
            return stop
        }

        function dispose() {
            const errors = []
            for (const stop of cleanups) {
                try {
                    stop()
                } catch (error) {
                    errors.push(error)
                }
            }
            if (errors.length) throw new AggregateError(errors, 'Could not dispose plugin')
        }

        try {
            setup({
                ...context,
                onPress(handler) {
                    press = handler
                },
                onDispose: track,
                every(milliseconds, tick) {
                    validateDelay(milliseconds, 'Timer interval')
                    const id = setInterval(tick, milliseconds)
                    return track(() => clearInterval(id))
                },
                pollJson(url, settings) {
                    return track(pollJson(url, settings))
                },
            })
        } catch (error) {
            try {
                dispose()
            } catch (cleanupError) {
                throw new AggregateError([error, cleanupError], 'Could not start plugin')
            }
            throw error
        }

        return {press, dispose}
    }
}

function pollJson(url, {intervalMs = 30_000, timeoutMs = 5_000, onData, onError = console.error}) {
    validateDelay(intervalMs, 'Polling interval')
    validateDelay(timeoutMs, 'Request timeout')
    let active = true
    let retry
    let timeout
    let controller

    async function refresh() {
        controller = new AbortController()
        timeout = setTimeout(() => controller.abort(), timeoutMs)
        try {
            const response = await fetch(url, {signal: controller.signal, cache: 'no-store'})
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            const data = await response.json()
            if (active) onData(data)
        } catch (error) {
            if (active) onError(error)
        } finally {
            clearTimeout(timeout)
            if (active) retry = setTimeout(run, intervalMs)
        }
    }

    function run() {
        void refresh().catch(console.error)
    }

    run()
    return () => {
        active = false
        clearTimeout(retry)
        clearTimeout(timeout)
        controller?.abort()
    }
}

function validateDelay(milliseconds, name) {
    if (!Number.isInteger(milliseconds) || milliseconds < 1 || milliseconds > 2_147_483_647) {
        throw new RangeError(`${name} must be a positive integer within the timer range.`)
    }
}
