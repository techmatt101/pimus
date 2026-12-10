import type {OctocleFeed, OctocleSnapshot} from './types.mjs'
import {field, openProblems, personalPipeline, records} from './data.mjs'

const API = 'https://api-octocle.twilltac.com/api/octocle'
const WEB = 'https://octocle.app'
const SOCKET = 'wss://uvq79gl32a.execute-api.eu-west-2.amazonaws.com/production'
const REFRESH_MS = 60_000
const REQUEST_MS = 12_000
const RENEW_WITHIN_MS = 7 * 24 * 60 * 60 * 1000
const FEEDS = ['ci', 'problems'] as const
const EMPTY = {state: 'loading', items: []} satisfies OctocleSnapshot

interface OctocleOptions {
    readCredential(): Promise<string | null>
    writeCredential(token: string | null): Promise<void>
    openBrowser(url: string): Promise<void>
    status(message: string): void
    fetch?: typeof fetch
    socket?: (url: string) => WebSocket
    refreshMs?: number
    pairPollMs?: number
    reconnectMs?: number
}

type Listener = (snapshot: OctocleSnapshot) => void

class HttpError extends Error {
    constructor(readonly status: number) { super(`Octocle HTTP ${status}`) }
}

function denied(error: unknown): boolean {
    return error instanceof HttpError && (error.status === 401 || error.status === 403)
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted()
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', abort)
            resolve()
        }, ms)
        function abort() {
            clearTimeout(timer)
            reject(signal.reason)
        }
        signal.addEventListener('abort', abort, {once: true})
    })
}

function message(value: unknown): unknown {
    if (typeof value !== 'string') return null
    try { return JSON.parse(value) } catch { return null }
}

export class Octocle {
    readonly #listeners: Record<OctocleFeed, Set<Listener>> = {ci: new Set(), problems: new Set()}
    readonly #snapshots: Record<OctocleFeed, OctocleSnapshot> = {ci: EMPTY, problems: EMPTY}
    #token: string | null | undefined
    #login = ''
    #run?: AbortController
    #pairing?: AbortController
    #pairTask?: Promise<void>
    #disconnecting = false
    #refresh?: (feed: OctocleFeed) => void

    constructor(private readonly options: OctocleOptions) {}

    configure(login: string): void {
        if (this.#login === login) return
        this.#login = login
        this.#restart()
    }

    readonly subscribe = (feed: OctocleFeed, listener: Listener): (() => void) => {
        const first = !this.#active()
        const listeners = this.#listeners[feed]
        listeners.add(listener)
        if (first) this.#restart()
        else {
            listener(this.#snapshots[feed])
            if (listeners.size === 1) this.#refresh?.(feed)
        }
        return () => {
            listeners.delete(listener)
            if (!this.#active()) this.#stop()
        }
    }

    pair(): Promise<void> {
        if (this.#disconnecting) return Promise.resolve()
        if (this.#pairTask) return this.#pairTask
        const controller = new AbortController()
        this.#pairing = controller
        this.#pairTask = this.#pair(controller.signal).finally(() => {
            this.#pairTask = undefined
            this.#pairing = undefined
        })
        return this.#pairTask
    }

    async disconnect(): Promise<void> {
        if (this.#disconnecting) return
        this.#disconnecting = true
        this.#pairing?.abort()
        try {
            await this.#pairTask
            this.#stop()
            const token = this.#token ?? await this.options.readCredential()
            await this.options.writeCredential(null)
            this.#token = null
            this.#reset('pair')
            if (token) {
                try {
                    await this.#request('/session', {method: 'DELETE', token})
                } catch (error) {
                    if (!denied(error)) {
                        this.options.status('Octocle removed locally · could not revoke session')
                        return
                    }
                }
            }
            this.options.status('Octocle disconnected')
        } catch {
            this.#restart()
            this.options.status('Could not remove Octocle credential')
        } finally {
            this.#disconnecting = false
        }
    }

    async #pair(signal: AbortSignal): Promise<void> {
        this.options.status('Starting Octocle pairing…')
        try {
            const previous = this.#token || await this.options.readCredential()
            signal.throwIfAborted()
            const code = await this.#request('/connected-device/code', {method: 'POST', signal})
            const reference = field(code, 'reference')
            const secret = field(code, 'device_secret')
            const pin = field(code, 'code')
            const expires = Date.parse(field(code, 'expires_at'))
            if (!reference || !secret || !/^\d{4}$/.test(pin) || !Number.isFinite(expires)) {
                throw new Error('Invalid pairing code')
            }
            this.options.status(`Approve Octocle code ${pin} in your browser`)
            await this.options.openBrowser(`${WEB}/tv?code=${pin}`)
            const path = `/connected-device/code/${encodeURIComponent(reference)}?device_secret=${encodeURIComponent(secret)}`
            while (Date.now() < expires) {
                await sleep(this.options.pairPollMs ?? 2500, signal)
                const response = await this.#request(path, {signal})
                const transfer = field(response, 'transfer_token')
                if (!transfer) continue
                const session = await this.#request('/session/transfer', {body: {token: transfer}, signal})
                const token = field(session, 'session_token')
                if (!token) throw new Error('Missing device session')
                signal.throwIfAborted()
                await this.options.writeCredential(token)
                this.#token = token
                if (!signal.aborted) {
                    this.#restart()
                    this.options.status('Octocle paired')
                    if (previous && previous !== token) {
                        void this.#request('/session', {method: 'DELETE', token: previous}).catch(() => {})
                    }
                }
                return
            }
            this.options.status('Octocle code expired · try pairing again')
        } catch (error) {
            if (signal.aborted) return
            this.options.status(error instanceof HttpError && [404, 410].includes(error.status)
                ? 'Octocle code expired · try pairing again'
                : 'Could not pair Octocle')
        }
    }

    dispose(): void {
        this.#pairing?.abort()
        this.#stop()
    }

    #active(): boolean {
        return FEEDS.some((feed) => this.#listeners[feed].size > 0)
    }

    #publish(feed: OctocleFeed, snapshot: OctocleSnapshot): void {
        this.#snapshots[feed] = snapshot
        for (const listener of this.#listeners[feed]) listener(snapshot)
    }

    #reset(state: OctocleSnapshot['state']): void {
        for (const feed of FEEDS) this.#publish(feed, {state, items: []})
    }

    #stop(): void {
        this.#run?.abort()
        this.#run = undefined
        this.#refresh = undefined
    }

    #restart(): void {
        this.#stop()
        if (!this.#active()) return
        this.#reset(this.#token === null ? 'pair' : 'loading')
        const controller = new AbortController()
        this.#run = controller
        void this.#load(controller.signal).catch((error: unknown) => {
            if (controller.signal.aborted) return
            if (denied(error)) this.#lost()
            else {
                this.#reset('stale')
                void sleep(this.options.refreshMs ?? REFRESH_MS, controller.signal)
                    .then(() => this.#restart()).catch(() => {})
            }
        })
    }

    #lost(): void {
        this.#stop()
        this.#token = null
        this.#reset('pair')
        this.options.status('Octocle needs pairing')
    }

    async #load(signal: AbortSignal): Promise<void> {
        const token = this.#token === undefined ? await this.options.readCredential() : this.#token
        signal.throwIfAborted()
        this.#token = token
        if (!token) {
            this.#reset('pair')
            return
        }

        const organisations = await this.#request('/organisations', {token, signal})
        // Octocle returns the primary paired organisation first, then any included organisations.
        const organisation = records(organisations, 'organisations')[0]
        const reference = field(organisation, 'reference')
        const name = field(organisation, 'name')
        if (!reference || !name) {
            this.#lost()
            return
        }
        const root = `${WEB}/org/${encodeURIComponent(name)}`
        const path = `/organisations/${encodeURIComponent(reference)}`
        const features = organisation?.features
        const hasProblems = !Array.isArray(features) || features.includes('problems')
        const login = this.#login
        const running = new Set<OctocleFeed>()
        const pending = new Set<OctocleFeed>()
        const refresh = async (feed: OctocleFeed): Promise<void> => {
            if (signal.aborted || !this.#listeners[feed].size) return
            if (running.has(feed)) {
                pending.add(feed)
                return
            }
            const url = feed === 'ci' ? `${root}/pipeline/dashboard` : `${root}/problems`
            if (feed === 'ci' && !login) {
                this.#publish(feed, {state: 'login', items: [], url})
                return
            }
            if (feed === 'problems' && !hasProblems) {
                this.#publish(feed, {state: 'disabled', items: []})
                return
            }
            running.add(feed)
            try {
                do {
                    pending.delete(feed)
                    const data = await this.#request(`${path}/${feed === 'ci' ? 'pipeline' : 'problems'}`, {token, signal})
                    signal.throwIfAborted()
                    this.#publish(feed, feed === 'ci' ? personalPipeline(data, login, url) : openProblems(data, url))
                } while (pending.has(feed) && this.#listeners[feed].size)
            } catch (error) {
                if (signal.aborted) return
                if (denied(error) || (feed === 'ci' && error instanceof HttpError && error.status === 404)) {
                    this.#lost()
                } else if (error instanceof HttpError && error.status === 404) {
                    this.#publish(feed, {state: 'disabled', items: []})
                } else {
                    this.#publish(feed, {...this.#snapshots[feed], state: 'stale'})
                }
            } finally {
                running.delete(feed)
                pending.delete(feed)
            }
        }
        this.#refresh = (feed) => { void refresh(feed) }
        const refreshAll = () => FEEDS.forEach((feed) => this.#refresh?.(feed))
        refreshAll()
        const interval = setInterval(refreshAll, this.options.refreshMs ?? REFRESH_MS)
        signal.addEventListener('abort', () => clearInterval(interval), {once: true})
        void this.#renew(token, signal)
        let delay = this.options.reconnectMs ?? 1000
        while (!signal.aborted) {
            try {
                await this.#listen(token, reference, signal, () => {
                    delay = this.options.reconnectMs ?? 1000
                    refreshAll()
                }, (feed) => this.#refresh?.(feed))
            } catch (error) {
                if (signal.aborted) return
                if (denied(error)) {
                    this.#lost()
                    return
                }
            }
            await sleep(delay, signal)
            delay = Math.min(delay * 2, 30_000)
        }
    }

    async #renew(token: string, signal: AbortSignal): Promise<void> {
        while (!signal.aborted) {
            let wait = REFRESH_MS
            try {
                const session = await this.#request('/session', {token, signal})
                let expires = Date.parse(field(session, 'expires_at'))
                if (expires - Date.now() < RENEW_WITHIN_MS) {
                    const extended = await this.#request('/session/extend', {method: 'POST', token, signal})
                    expires = Date.parse(field(extended, 'expires_at'))
                }
                if (Number.isFinite(expires)) wait = Math.min(24 * 60 * 60 * 1000, Math.max(REFRESH_MS, expires - Date.now() - RENEW_WITHIN_MS))
            } catch (error) {
                if (signal.aborted) return
                if (denied(error)) {
                    this.#lost()
                    return
                }
            }
            try { await sleep(wait, signal) } catch { return }
        }
    }

    #listen(token: string, reference: string, signal: AbortSignal, ready: () => void, refresh: (feed: OctocleFeed) => void): Promise<void> {
        return new Promise((resolve, reject) => {
            signal.throwIfAborted()
            const socket = this.options.socket?.(SOCKET) ?? new WebSocket(SOCKET)
            const attempt = new AbortController()
            let identified = false
            const timeout = setTimeout(() => finish(new Error('Octocle socket timed out')), REQUEST_MS * 2)
            const abort = () => finish()
            signal.addEventListener('abort', abort, {once: true})

            function finish(error?: unknown) {
                clearTimeout(timeout)
                signal.removeEventListener('abort', abort)
                attempt.abort()
                socket.onclose = socket.onopen = socket.onmessage = socket.onerror = null
                socket.close()
                if (error) reject(error)
                else resolve()
            }

            const send = (data: object) => {
                if (socket.readyState === 1) socket.send(JSON.stringify(data))
            }
            socket.onopen = () => send({message_type: 'identify_socket'})
            socket.onclose = () => finish()
            socket.onerror = () => finish(new Error('Octocle socket unavailable'))
            socket.onmessage = ({data}) => {
                const envelope = message(data)
                const type = field(envelope, 'type')
                const id = field(envelope, 'message_id')
                if (id) send({message_type: 'message_ack', data: id})
                if (type === 'identify_socket' && !identified) {
                    const connection = field(envelope, 'payload')
                    if (!connection) return
                    identified = true
                    void this.#request('/web-sockets/auth', {
                        body: {connection_id: connection, organisation_reference: reference},
                        token, signal: attempt.signal,
                    }).then(() => {
                        if (attempt.signal.aborted) return
                        clearTimeout(timeout)
                        ready()
                    }).catch((error: unknown) => {
                        if (!attempt.signal.aborted) finish(error)
                    })
                } else if (field(message(field(envelope, 'payload')), 'organisation_reference') === reference) {
                    if (type === 'pipeline_changed') refresh('ci')
                    if (type === 'problems_changed') refresh('problems')
                    if (type === 'session_logged_out') finish(new HttpError(401))
                }
            }
        })
    }

    async #request(path: string, options: {
        method?: string
        token?: string
        body?: object
        signal?: AbortSignal
    } = {}): Promise<unknown> {
        const {body, token, method, signal} = options
        signal?.throwIfAborted()
        const flight = new AbortController()
        const abort = () => flight.abort(signal?.reason)
        signal?.addEventListener('abort', abort, {once: true})
        const timeout = setTimeout(() => flight.abort(), REQUEST_MS)
        const headers = new Headers()
        if (token) headers.set('Authorization', `Bearer ${token}`)
        if (body) headers.set('Content-Type', 'application/json')
        try {
            const response = await (this.options.fetch ?? fetch)(API + path, {
                method: method ?? (body ? 'POST' : 'GET'),
                body: body && JSON.stringify(body),
                headers, signal: flight.signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
            })
            flight.signal.throwIfAborted()
            if (!response.ok) throw new HttpError(response.status)
            if (method === 'DELETE' || path === '/web-sockets/auth') return null
            const data: unknown = await response.json()
            flight.signal.throwIfAborted()
            return data
        } finally {
            clearTimeout(timeout)
            signal?.removeEventListener('abort', abort)
        }
    }
}
