const LONGEST_TIMER_MILLISECONDS = 0x7fffffff
const RELEASE_MILLISECONDS = 1500

// An unsettled promise holds nothing open: with no other handle, Node exits 13 at the top-level await.
export function keepAlive(): Promise<never> {
    return new Promise(() => {
        setInterval(() => {
        }, LONGEST_TIMER_MILLISECONDS)
    })
}

// The deck and ring keep their last image, so they are blanked on the way out, but a stuck USB write must not hold up the stop.
export function releaseOnExit(release: () => Promise<unknown>): void {
    const shutdown = (): void => {
        void Promise.race([
            release(),
            new Promise((resolve) => setTimeout(resolve, RELEASE_MILLISECONDS)),
        ]).finally(() => process.exit(0))
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
}
