import {definePlugin, type Face, type PluginSettings, type StripView} from '@pimus/remote-plugin'
import {Octocle} from './client.mjs'
import {drawOctocleStrip} from './strip.mjs'
import type {OctocleFeed, OctocleItem, OctocleSnapshot} from './types.mjs'

const NAMES = {ci: 'Your CI', problems: 'Problems'}
const BACKGROUNDS = {ci: '#16283b', problems: '#32222e'}
const INITIAL: OctocleSnapshot = {state: 'loading', items: []}
const STATUS: Record<OctocleSnapshot['state'], string> = {
    pair: 'Pair Octocle',
    loading: 'Loading…',
    login: 'Set Octocle login',
    ready: '',
    stale: 'Octocle unavailable',
    disabled: 'Problems disabled',
}

const DEMO: Record<OctocleFeed, OctocleSnapshot> = {
    ci: {
        state: 'ready', url: 'https://octocle.app', items: [
            {id: 'ci-1', label: 'frontend #128', title: 'Remember dashboard filters', status: 'Building', detail: '3/5 jobs', level: .6, color: '#73caff', at: 0},
            {id: 'ci-2', label: 'backend #42', title: 'Queue report exports', status: 'Queued', detail: '0/3 jobs', level: 0, color: '#f3c078', at: 0},
        ],
    },
    problems: {
        state: 'ready', url: 'https://octocle.app', unassigned: 1, items: [
            {id: 'log-1', label: 'payments', title: 'Payment gateway timed out during checkout', status: '12×', detail: '12 occurrences', color: '#f88484', at: 0},
            {id: 'log-2', label: 'web', title: 'Unable to load customer preferences', status: '3×', detail: '3 occurrences', color: '#f88484', at: 0},
        ],
    },
}

function empty(feed: OctocleFeed, snapshot: OctocleSnapshot): string {
    if (snapshot.stopped) return 'Pipeline stopped'
    if (snapshot.state !== 'ready') return STATUS[snapshot.state]
    return feed === 'ci' ? 'No pull requests' : 'No open problems'
}

function summary(feed: OctocleFeed, snapshot: OctocleSnapshot): Face {
    const {items, stopped, state} = snapshot
    let label = NAMES[feed]
    if (state === 'stale' && items.length) label += ' · Stale'
    else if (stopped && items.length) label += ' · Stopped'
    else if (items.length) label += ` · ${items.length}`
    return {
        label, layout: 'caption', color: BACKGROUNDS[feed],
        status: empty(feed, snapshot),
        rows: items.map((item) => ({
            label: feed === 'ci' ? item.label : item.title,
            detail: feed === 'ci'
                ? [item.detail.split(' ')[0], item.status].filter(Boolean).join(' · ')
                : `${item.status} · ${item.label}`,
            color: item.color,
        })),
    }
}

function move(index: number, steps: number, size: number): number {
    return Math.max(0, Math.min(size - 1, index + steps))
}

interface SharedOctocle {
    client: Octocle
    useLogin(login: string): void
}

function octocleClient(scope: PluginSettings): SharedOctocle {
    return scope.shared('client', () => {
        let login = ''
        const client = new Octocle({
            readCredential: () => scope.readSecret('display'),
            writeCredential: (value) => scope.writeSecret('display', value),
            openBrowser: (url) => scope.openUrl(url),
            status: menu,
        })
        function menu(message?: string): void {
            scope.setMenu({
                label: 'Octocle',
                items: [
                    ...(message ? [{label: message}] : []),
                    {label: login ? `CI login: ${login}` : 'CI login missing'},
                    {label: 'Pair Octocle…', onSelect: () => client.pair()},
                    {label: 'Disconnect Octocle', onSelect: () => client.disconnect()},
                ],
            })
        }
        scope.onDispose(() => client.dispose())
        menu()
        return {
            client,
            useLogin(next) {
                if (!next || next === login) return
                login = next
                client.configure(login)
                menu()
            },
        }
    })
}

export function octocleTile(homeFeed: OctocleFeed) {
    return definePlugin(({
        options, setFace, strip, openUrl, onDispose, onPress, pluginSettings,
    }) => {
        const demo = options.demo === true
        const scope = demo ? undefined : pluginSettings?.('octocle')
        const shared = scope && octocleClient(scope)
        shared?.useLogin(typeof options.login === 'string' ? options.login.trim() : '')
        const subscribe = shared?.client.subscribe
        const data: Record<OctocleFeed, OctocleSnapshot> = demo ? {...DEMO} : {ci: INITIAL, problems: INITIAL}
        let active = homeFeed
        let selectedId: string | undefined
        let titlePage = 0
        let stopOther: (() => void) | undefined
        let displayedFace = ''

        function current(): {items: readonly OctocleItem[]; index: number; item?: OctocleItem} {
            const {items} = data[active]
            const index = Math.max(0, items.findIndex(({id}) => id === selectedId))
            return {items, index, item: items[index]}
        }

        function showHomeTile(): void {
            const snapshot = data[homeFeed]
            const face = subscribe || demo ? summary(homeFeed, snapshot)
                : {...summary(homeFeed, snapshot), status: 'Update Pimus'}
            if (demo) face.demo = true
            if (subscribe || demo) face.stripLoading = homeFeed === 'problems' ? 'Loading problems…' : 'Loading CI…'
            const next = JSON.stringify(face)
            if (next !== displayedFace) {
                displayedFace = next
                setFace(face)
            }
        }

        function receive(feed: OctocleFeed, snapshot: OctocleSnapshot): void {
            data[feed] = snapshot
            if (feed === homeFeed) showHomeTile()
            if (feed === active) strip?.invalidate()
        }

        function stopOtherFeed(): void {
            stopOther?.()
            stopOther = undefined
        }

        const view: StripView = {
            draw(context) {
                const {item, index} = current()
                if (item?.id !== selectedId) titlePage = 0
                selectedId = item?.id
                const snapshot = data[active]
                titlePage = drawOctocleStrip(context, active, snapshot, {
                    item, index, titlePage, empty: snapshot.stopped || empty(active, snapshot), demo,
                })
            },
            onHide: stopOtherFeed,
            dials: [
                {
                    turn(steps) {
                        const {index, items} = current()
                        const next = items[move(index, steps, items.length)]
                        if (next?.id === selectedId) return
                        selectedId = next?.id
                        titlePage = 0
                        strip?.invalidate()
                    },
                    press() {
                        const url = current().item?.url || data[active].url
                        if (url) return openUrl(url)
                    },
                },
                {
                    turn(steps) {
                        if (titlePage === 0 && steps < 0) return
                        titlePage += steps
                        strip?.invalidate()
                    },
                },
                {
                    turn(steps) {
                        if (steps % 2 === 0) return
                        active = active === 'ci' ? 'problems' : 'ci'
                        selectedId = undefined
                        titlePage = 0
                        stopOtherFeed()
                        if (active !== homeFeed && !demo) {
                            const feed = active
                            stopOther = subscribe?.(feed, (snapshot) => receive(feed, snapshot))
                        }
                        strip?.invalidate()
                    },
                },
            ],
        }

        onPress(() => {
            if (strip?.isVisible()) {
                strip.hide()
                return
            }
            active = homeFeed
            selectedId = undefined
            titlePage = 0
            if ((subscribe || demo) && strip?.show(view)) return
            const url = data[homeFeed].url
            if (url) return openUrl(url)
        })

        showHomeTile()
        if (!demo && subscribe) onDispose(subscribe(homeFeed, (snapshot) => receive(homeFeed, snapshot)))
        onDispose(stopOtherFeed)
    })
}
