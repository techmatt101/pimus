import {definePlugin, type DialFace, type Face, type Page, type PageDial, type PageTile, type PluginSettings} from '@pimus/remote-plugin'
import {Octocle} from './client.mjs'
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
        state: 'ready', url: 'https://octocle.app', items: [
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

function summary(feed: OctocleFeed, snapshot: OctocleSnapshot, selected?: OctocleItem): Face {
    const {items, stopped, state} = snapshot
    let label = NAMES[feed]
    if (state === 'stale' && items.length) label += ' · Stale'
    else if (stopped && items.length) label += ' · Stopped'
    else if (items.length) label += ` · ${items.length}`
    return {
        label, color: BACKGROUNDS[feed],
        status: empty(feed, snapshot),
        rows: (selected ? [selected] : items).map((item) => ({
            label: feed === 'ci' && !selected ? item.label : item.title,
            detail: feed === 'ci'
                ? [item.detail.split(' ')[0], item.status].filter(Boolean).join(' · ')
                : `${item.status} · ${item.label}`,
            color: item.color,
        })),
    }
}

/** Compact lines for the narrow display above the middle dial. */
function titleLines(text: string): string[] {
    const width = 23
    const lines: string[] = []
    let rest = [...text]
    while (rest.length > width) {
        const space = rest.slice(0, width + 1).lastIndexOf(' ')
        const end = space > 0 ? space : width
        lines.push(rest.slice(0, end).join(''))
        rest = rest.slice(end)
        while (rest[0] === ' ') rest.shift()
    }
    if (rest.length) lines.push(rest.join(''))
    return lines
}

function move(index: number, steps: number, size: number): number {
    return Math.max(0, Math.min(size - 1, index + steps))
}

function octocleClient(scope: PluginSettings): Octocle {
    return scope.shared('client', () => {
        const login = typeof scope.values.login === 'string' ? scope.values.login.trim() : ''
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
                    {label: 'Open settings.yml', onSelect: scope.openSettings},
                    {label: 'Pair Octocle…', onSelect: () => client.pair()},
                    {label: 'Disconnect Octocle', onSelect: () => client.disconnect()},
                ],
            })
        }
        client.configure(login)
        scope.onDispose(() => client.dispose())
        menu()
        return client
    })
}

export function octocleTile(homeFeed: OctocleFeed) {
    return definePlugin(({
        options, setFace, slot, dialCount, showPage, isPageVisible, updateTile, updateDial,
        openUrl, onDispose, onPress, pluginSettings,
    }) => {
        const demo = options.demo === true
        const scope = demo ? undefined : pluginSettings?.('octocle')
        const subscribe = scope && octocleClient(scope).subscribe
        const data: Record<OctocleFeed, OctocleSnapshot> = demo ? {...DEMO} : {ci: INITIAL, problems: INITIAL}
        const canSwitch = !!subscribe || demo
        const fallback: OctocleSnapshot = {state: 'disabled', items: []}
        let active = homeFeed
        let selectedId: string | undefined
        let titlePage = 0
        let preview: Page | undefined
        let previewTile: PageTile | undefined
        let stopOther: (() => void) | undefined
        let displayedFace = ''
        let displayedPreview = ''
        const itemDial: PageDial = {label: '', detail: ''}
        const titleDial: PageDial = {label: '', detail: ''}
        const feedDial: PageDial = {label: '', detail: ''}

        function current(): {items: readonly OctocleItem[]; index: number; item?: OctocleItem} {
            const {items} = data[active]
            const index = Math.max(0, items.findIndex(({id}) => id === selectedId))
            return {items, index, item: items[index]}
        }

        function showHomeTile(): void {
            const face = subscribe || demo
                ? summary(homeFeed, data[homeFeed])
                : {...summary(homeFeed, fallback), status: 'Update Pimus'}
            if (demo) face.demo = true
            const next = JSON.stringify(face)
            if (next !== displayedFace) {
                displayedFace = next
                setFace(face)
            }
        }

        function draw(changed = false): void {
            if (!preview || !previewTile || (!changed && !isPageVisible(preview))) return
            const snapshot = data[active]
            const {items, index, item} = current()
            if (item?.id !== selectedId) titlePage = 0
            selectedId = item?.id

            const lines = titleLines(item?.title || snapshot.stopped || empty(active, snapshot))
            const pages = Math.ceil(lines.length / 2)
            titlePage = move(titlePage, 0, pages)
            const titleAction = pages > 1 ? turnTitle : undefined
            const itemAction = items.length > 1 ? turnItem : undefined
            const openAction = item?.url || snapshot.url ? openCurrent : undefined
            // Turn and press handlers travel with the dial face. Send a fresh page if capabilities change.
            const newPage = changed || itemDial.turn !== itemAction || itemDial.press !== openAction || titleDial.turn !== titleAction
            itemDial.turn = itemAction
            itemDial.press = openAction
            titleDial.turn = titleAction

            const itemStatus = snapshot.state === 'stale' ? 'Stale' : item?.status
            const position = items.length > 1 ? ` · ${index + 1}/${items.length}` : ''
            const subtitle = lines[titlePage * 2 + 1]
            const date = item?.at && active === 'problems'
                ? new Date(item.at).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})
                : ''
            const faces: DialFace[] = [
                {
                    label: (item?.label || NAMES[active]) + position,
                    detail: [itemStatus, item?.level !== undefined ? item.detail : date].filter(Boolean).join(' · ') || '—',
                    level: item?.level, color: item?.color,
                },
                {label: subtitle ? lines[titlePage * 2] ?? '' : pages > 1 ? `${titlePage + 1}/${pages}` : '',
                    detail: subtitle ?? lines[titlePage * 2] ?? ''},
                {label: 'Turn to switch', detail: active === 'ci' ? 'Your CI' : 'Problems'},
            ]
            const key = summary(active, snapshot, item)
            const nextPreview = JSON.stringify(key)
            const dials = [itemDial, titleDial, canSwitch ? feedDial : null]
            if (newPage) {
                Object.assign(previewTile, key)
                dials.forEach((dial, index) => { if (dial) Object.assign(dial, faces[index]) })
                showPage(preview, dials.slice(0, dialCount()))
            } else {
                if (nextPreview !== displayedPreview) updateTile(previewTile, key)
                dials.forEach((dial, index) => {
                    const face = faces[index]
                    if (dial && face && (face.label !== dial.label || face.detail !== dial.detail ||
                        face.level !== dial.level || face.color !== dial.color)) updateDial(dial, face)
                })
            }
            displayedPreview = nextPreview
        }

        function turnItem(steps: number): void {
            const {index, items} = current()
            const next = items[move(index, steps, items.length)]
            if (next?.id === selectedId) return
            selectedId = next?.id
            titlePage = 0
            draw()
        }

        function turnTitle(steps: number): void {
            titlePage += steps
            draw()
        }

        function openCurrent(): void | Promise<void> {
            const url = current().item?.url || data[active].url
            if (url) return openUrl(url)
        }

        function receive(feed: OctocleFeed, snapshot: OctocleSnapshot): void {
            data[feed] = snapshot
            if (feed === homeFeed) showHomeTile()
            if (feed === active) draw()
            if (preview && !isPageVisible(preview)) stopOtherFeed()
        }

        function stopOtherFeed(): void {
            stopOther?.()
            stopOther = undefined
        }

        feedDial.turn = (steps) => {
            if (steps % 2 === 0) return
            active = active === 'ci' ? 'problems' : 'ci'
            selectedId = undefined
            titlePage = 0
            stopOtherFeed()
            if (active !== homeFeed && !demo) {
                const feed = active
                stopOther = subscribe?.(feed, (snapshot) => receive(feed, snapshot))
            }
            draw()
        }

        onPress(() => {
            const snapshot = data[homeFeed]
            if (!dialCount()) {
                if (snapshot.url) return openUrl(snapshot.url)
                return
            }
            if (!subscribe && !demo) return
            active = homeFeed
            stopOtherFeed()
            selectedId = undefined
            titlePage = 0
            previewTile = {...summary(homeFeed, snapshot), press: openCurrent}
            preview = [...Array<PageTile | null>(slot).fill(null), previewTile]
            draw(true)
        })

        showHomeTile()
        if (!demo && subscribe) onDispose(subscribe(homeFeed, (snapshot) => receive(homeFeed, snapshot)))
        onDispose(stopOtherFeed)
    })
}
