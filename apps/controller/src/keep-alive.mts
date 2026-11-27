const LONGEST_TIMER_MILLISECONDS = 0x7fffffff

// An unsettled promise holds nothing open: with no other handle, Node exits 13 at the top-level await.
export function keepAlive(): Promise<never> {
    return new Promise(() => {
        setInterval(() => {
        }, LONGEST_TIMER_MILLISECONDS)
    })
}
