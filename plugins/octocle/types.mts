export type OctocleFeed = 'ci' | 'problems'

export interface OctocleItem {
    id: string
    label: string
    title: string
    status: string
    detail: string
    color: string
    at: number
    level?: number
    url?: string
}

export interface OctocleSnapshot {
    state: 'pair' | 'loading' | 'login' | 'ready' | 'stale' | 'disabled'
    items: readonly OctocleItem[]
    url?: string
    stopped?: string
    unassigned?: number
}
