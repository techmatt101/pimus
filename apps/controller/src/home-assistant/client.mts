import WebSocket, {type RawData} from 'ws'

import {decodeAdded, decodeChanged, decodeRemoved} from './compressed.mjs'
import {Predictions} from './predictions.mjs'
import {EntityStore} from './store.mjs'
import {logger as componentLogger, type Logger} from '../log.mjs'
import type {HomeAssistantEntity, HomeAssistantService} from '../types.mjs'

interface EntityFeed {
    a?: unknown
    c?: unknown
    r?: unknown
}

interface HomeAssistantMessage {
    id?: number
    type?: string
    success?: boolean
    result?: unknown
    event?: EntityFeed & {
        event_type?: string
        data?: Record<string, unknown> & { entity_id?: string; new_state?: HomeAssistantEntity | null }
    }
}

function sameIds(wanted: readonly string[], subscribed: ReadonlySet<string>): boolean {
    return wanted.length === subscribed.size && wanted.every((id) => subscribed.has(id))
}

export interface HomeAssistantClientOptions {
    url: string
    token: string
    onStateChange?: () => void
    reconnectMilliseconds?: number
    WebSocketImpl?: typeof WebSocket
    fetchImpl?: typeof fetch
    logger?: Logger
    predictionTimeoutMilliseconds?: number
    predictionDisagreedMilliseconds?: number
}

function baseUrl(url: string): string {
    return url.replace(/\/+$/, '').replace(/\/api\/websocket$/, '')
}

export function websocketUrl(url: string): string {
    return `${baseUrl(url).replace(/^http/i, 'ws')}/api/websocket`
}

const SNAPSHOT_WIDTH = 360
const SNAPSHOT_TIMEOUT_MILLISECONDS = 5000

interface EntityRegistryEntry {
    device_id?: string | null
}

interface ConfigEntry {
    entry_id?: unknown
    state?: unknown
}

interface ServiceAnswer {
    response?: unknown
}

interface IntentResponse {
    response_type?: string
    speech?: {plain?: {speech?: string}}
    data?: {code?: string}
}

export class HomeAssistantClient implements HomeAssistantService {
    readonly url: string
    readonly #restUrl: string
    readonly #token: string
    readonly #fetch: typeof fetch
    readonly #pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>()
    readonly #devices = new Map<string, Promise<string | undefined>>()
    readonly #store = new EntityStore()
    readonly #predictions: Predictions
    readonly #onStateChange: () => void
    readonly #reconnectMilliseconds: number
    readonly #WebSocketImpl: typeof WebSocket
    readonly #logger: Logger
    #socket: WebSocket | null = null
    #reconnectTimer: NodeJS.Timeout | null = null
    #authenticated = false
    #rejected = false
    // Kept across reconnects: the subscriptions belong to the socket, the listeners do not.
    readonly #eventListeners = new Map<string, Set<(data: Record<string, unknown>) => void>>()
    // Home Assistant requires strictly increasing ids on an authenticated socket.
    #nextId = 1
    // A subscription's id list is fixed, so a new set replaces it rather than amending it.
    #entitiesSubscriptionId = 0
    #subscribedIds: ReadonlySet<string> = new Set()
    #entitiesQueued = false
    #primed = false

    constructor({
                    url,
                    token,
                    onStateChange = () => {
                    },
                    reconnectMilliseconds = 5000,
                    WebSocketImpl = WebSocket,
                    fetchImpl = fetch,
                    logger = componentLogger('ha'),
                    predictionTimeoutMilliseconds,
                    predictionDisagreedMilliseconds,
                }: HomeAssistantClientOptions) {
        this.#predictions = new Predictions(predictionTimeoutMilliseconds, predictionDisagreedMilliseconds)
        this.url = websocketUrl(url)
        this.#restUrl = baseUrl(url)
        this.#token = token
        this.#fetch = fetchImpl
        this.#onStateChange = onStateChange
        this.#reconnectMilliseconds = reconnectMilliseconds
        this.#WebSocketImpl = WebSocketImpl
        this.#logger = logger
    }

    get connected(): boolean {
        return this.#authenticated
    }

    entity(entityId: string): HomeAssistantEntity | undefined {
        return this.#store.get(entityId)
    }

    watch(entityIds: readonly string[], listener: () => void): () => void {
        const unwatch = this.#store.watch(entityIds, listener)
        // Re-subscribing hands back the new set's full state, so a newly mounted
        // tile draws at once rather than waiting for its entity to change.
        this.#queueEntities()
        return () => {
            unwatch()
            this.#queueEntities()
        }
    }

    // An event fired while the socket is down is missed, not delivered late.
    listen(eventType: string, listener: (data: Record<string, unknown>) => void): () => void {
        const listeners = this.#eventListeners.get(eventType)
        if (listeners) {
            listeners.add(listener)
        } else {
            this.#eventListeners.set(eventType, new Set([listener]))
            this.#subscribeEvent(eventType)
        }
        return () => {
            this.#eventListeners.get(eventType)?.delete(listener)
        }
    }

    call(domain: string, service: string, entityId: string, data?: Record<string, unknown>): void {
        this.#logger.debug('call', `${domain}.${service}`, entityId, data ? JSON.stringify(data) : '')
        this.#send({
            type: 'call_service',
            domain,
            service,
            target: {entity_id: entityId},
            ...(data ? {service_data: data} : {}),
        })
    }

    async ask(domain: string, service: string, data: Record<string, unknown>): Promise<unknown> {
        this.#logger.debug('ask', `${domain}.${service}`, JSON.stringify(data))
        const result = await this.#request({type: 'call_service', domain, service, service_data: data, return_response: true})
        return (result as ServiceAnswer | null)?.response
    }

    async configEntry(domain: string): Promise<string | undefined> {
        const entries = await this.#request({type: 'config_entries/get', domain})
        if (!Array.isArray(entries)) return undefined
        const loaded = (entries as ConfigEntry[]).find((entry) => entry.state === 'loaded' && typeof entry.entry_id === 'string')
        return loaded?.entry_id as string | undefined
    }

    // Intents have no WebSocket command; they go to the REST API on the same token.
    intent(name: string, data: Record<string, unknown>, deviceEntity: string): void {
        this.#logger.debug('intent', name, JSON.stringify(data), deviceEntity)
        void this.#postIntent(name, data, deviceEntity).catch((error: unknown) => {
            this.#logger.error(`Home Assistant rejected the ${name} intent`, error)
        })
    }

    async #postIntent(name: string, data: Record<string, unknown>, deviceEntity: string): Promise<void> {
        const deviceId = await this.#deviceIdFor(deviceEntity)
        if (deviceId === undefined) throw new Error(`no device behind ${deviceEntity}`)
        const response = await this.#fetch(`${this.#restUrl}/api/intent/handle`, {
            method: 'POST',
            headers: {authorization: `Bearer ${this.#token}`, 'content-type': 'application/json'},
            body: JSON.stringify({name, data, device_id: deviceId}),
        })
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
        // A refused intent still answers 200; the refusal is in the body.
        const answer = await response.json().catch(() => null) as IntentResponse | null
        if (answer?.response_type === 'error') throw new Error(answer.speech?.plain?.speech ?? answer.data?.code ?? 'error')
    }

    // Home Assistant scales a still to the width asked for when the camera allows it.
    async snapshot(cameraEntity: string): Promise<Uint8Array | undefined> {
        try {
            const response = await this.#fetch(`${this.#restUrl}/api/camera_proxy/${cameraEntity}?width=${SNAPSHOT_WIDTH}`, {
                headers: {authorization: `Bearer ${this.#token}`},
                signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MILLISECONDS),
            })
            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`)
            return new Uint8Array(await response.arrayBuffer())
        } catch (error) {
            this.#logger.error(`no still from ${cameraEntity}`, error)
            return undefined
        }
    }

    // Only the entity registry joins an entity to its device. A failed lookup is
    // dropped from the cache so the next press retries.
    #deviceIdFor(entityId: string): Promise<string | undefined> {
        const known = this.#devices.get(entityId)
        if (known) return known
        const lookup = this.#request({type: 'config/entity_registry/get', entity_id: entityId})
            .then((result) => (result as EntityRegistryEntry | null)?.device_id ?? undefined)
        this.#devices.set(entityId, lookup)
        void lookup.then((deviceId) => {
            if (deviceId === undefined) this.#devices.delete(entityId)
        }, () => this.#devices.delete(entityId))
        return lookup
    }

    patch(entityId: string, state: string, attributes: Record<string, unknown>): void {
        const current = this.#store.get(entityId)
        if (!current) return
        const predicted = {entity_id: entityId, state, attributes: {...current.attributes, ...attributes}}
        if (!this.#store.differs(predicted)) return
        // Held before the store tells its watchers, so the repaint they ask for already reads pending.
        this.#predictions.hold(current, state, attributes, () => this.#rollBack(entityId))
        this.#store.set(predicted)
        this.#onStateChange()
    }

    pending(entityId: string): boolean {
        return this.#predictions.has(entityId)
    }

    #rollBack(entityId: string): void {
        const confirmed = this.#predictions.settle(entityId)
        if (!confirmed) return
        this.#logger.info(`Home Assistant did not report ${entityId} as predicted; showing its last reported state`)
        if (!this.#store.set(confirmed)) this.#store.refresh(entityId)
        this.#onStateChange()
    }

    // Only a report that agrees with a prediction answers it: until then the reports are earlier
    // commands landing, or a group part of the way there, and stay off the cache for a few seconds.
    #adopt(entity: HomeAssistantEntity): boolean {
        const predicted = this.#predictions.has(entity.entity_id)
        if (this.#predictions.outlasts(entity)) return false
        const changed = this.#store.set(entity)
        if (predicted && !changed) this.#store.refresh(entity.entity_id)
        return changed || predicted
    }

    connect(): void {
        const socket = new this.#WebSocketImpl(this.url)
        this.#socket = socket
        socket.on('message', (raw: RawData) => this.#receive(raw))
        socket.on('close', () => {
            if (this.#socket !== socket) return
            this.#socket = null
            this.#authenticated = false
            this.#forgetSubscription()
            this.#failPending(new Error('the Home Assistant connection closed'))
            this.#predictions.clear()
            this.#store.clear()
            this.#onStateChange()
            this.#scheduleReconnect()
        })
        // A refused connection is an error then a close; this only stops 'error' from throwing.
        socket.on('error', () => {
        })
    }

    #receive(raw: RawData): void {
        let message: HomeAssistantMessage
        try {
            message = JSON.parse(raw.toString()) as HomeAssistantMessage
        } catch (error) {
            this.#logger.error('invalid Home Assistant message', error)
            return
        }

        if (message.type === 'auth_required') {
            // The auth handshake is the one exchange that carries no id.
            this.#socket?.send(JSON.stringify({type: 'auth', access_token: this.#token}))
            return
        }
        if (message.type === 'auth_invalid') {
            // The token is fixed for the life of the process, so retrying only repeats the rejection and risks an IP ban.
            this.#rejected = true
            this.#logger.error('Home Assistant rejected the access token; not reconnecting. Fix HOME_ASSISTANT_TOKEN in /etc/smartamp/secrets.env and restart the controller')
            return
        }
        if (message.type === 'auth_ok') {
            this.#authenticated = true
            this.#logger.info('connected to Home Assistant')
            for (const eventType of this.#eventListeners.keys()) this.#subscribeEvent(eventType)
            this.#subscribeEntities()
            this.#onStateChange()
            return
        }

        if (message.type === 'result') {
            const waiting = message.id === undefined ? undefined : this.#pending.get(message.id)
            if (waiting && message.id !== undefined) {
                this.#pending.delete(message.id)
                if (message.success === false) waiting.reject(new Error(JSON.stringify(message.result)))
                else waiting.resolve(message.result)
                return
            }
            if (message.success === false) {
                this.#logger.error('Home Assistant rejected a request', message.result)
            }
            return
        }

        if (message.type === 'event') {
            if (this.#entitiesSubscriptionId !== 0 && message.id === this.#entitiesSubscriptionId) {
                this.#applyEntityFeed(message.event ?? {})
                return
            }
            const eventType = message.event?.event_type
            const listeners = eventType ? this.#eventListeners.get(eventType) : undefined
            if (!listeners) return
            // Copied so a listener may unsubscribe mid-notification.
            for (const listener of [...listeners]) listener(message.event?.data ?? {})
        }
    }

    #scheduleReconnect(): void {
        if (this.#reconnectTimer || this.#rejected) return
        this.#reconnectTimer = setTimeout(() => {
            this.#reconnectTimer = null
            this.connect()
        }, this.#reconnectMilliseconds)
    }

    #request(payload: Record<string, unknown>): Promise<unknown> {
        return new Promise((resolve, reject) => {
            const id = this.#send(payload)
            if (id === 0) reject(new Error('not connected to Home Assistant'))
            else this.#pending.set(id, {resolve, reject})
        })
    }

    #send(payload: Record<string, unknown>): number {
        const socket = this.#socket
        if (!this.#authenticated || socket?.readyState !== this.#WebSocketImpl.OPEN) return 0
        const id = this.#nextId
        this.#nextId += 1
        socket.send(JSON.stringify({id, ...payload}))
        return id
    }

    #subscribeEvent(eventType: string): void {
        this.#send({type: 'subscribe_events', event_type: eventType})
    }

    #applyEntityFeed(feed: EntityFeed): void {
        let changed = false
        if (feed.a !== undefined) {
            const added = decodeAdded(feed.a)
            // A subscription's first block is the whole set, so it replaces the cache.
            if (this.#primed) {
                for (const entity of added) changed = this.#adopt(entity) || changed
            } else {
                this.#predictions.clear()
                this.#store.replace(added)
                this.#primed = true
                changed = true
            }
        }
        // A diff is against what Home Assistant last said, not against a prediction.
        const reported = (id: string) => this.#predictions.confirmed(id) ?? this.#store.get(id)
        for (const entity of decodeChanged(feed.c, reported)) changed = this.#adopt(entity) || changed
        for (const entityId of decodeRemoved(feed.r)) changed = this.#store.remove(entityId) || changed
        // Music Assistant re-reports a playing track constantly; an empty diff must not repaint.
        if (changed) this.#onStateChange()
    }

    #failPending(error: Error): void {
        const waiting = [...this.#pending.values()]
        this.#pending.clear()
        for (const request of waiting) request.reject(error)
    }

    #forgetSubscription(): void {
        this.#entitiesSubscriptionId = 0
        this.#subscribedIds = new Set()
        this.#primed = false
    }

    #subscribeEntities(): void {
        this.#entitiesQueued = false
        if (!this.#authenticated) return
        const wanted = [...this.#store.watched()].sort()
        if (sameIds(wanted, this.#subscribedIds)) return
        if (this.#entitiesSubscriptionId !== 0) {
            this.#send({type: 'unsubscribe_events', subscription: this.#entitiesSubscriptionId})
        }
        this.#forgetSubscription()
        if (wanted.length === 0) {
            this.#store.clear()
            this.#onStateChange()
            return
        }
        const id = this.#send({type: 'subscribe_entities', entity_ids: wanted})
        if (id === 0) return
        this.#entitiesSubscriptionId = id
        this.#subscribedIds = new Set(wanted)
    }

    // A page change unmounts and mounts many tiles; replace the subscription once, with the settled set.
    #queueEntities(): void {
        if (this.#entitiesQueued || !this.#authenticated) return
        this.#entitiesQueued = true
        setTimeout(() => this.#subscribeEntities(), 0).unref()
    }
}

export function createOfflineHomeAssistant(
    logger: Logger = componentLogger('ha'),
): HomeAssistantService {
    return {
        connected: false,
        entity: () => undefined,
        call: (domain, service, entityId) => {
            logger.info(`no Home Assistant configured; dropped ${domain}.${service} on ${entityId}`)
        },
        intent: (name, _data, deviceEntity) => {
            logger.info(`no Home Assistant configured; dropped ${name} for ${deviceEntity}`)
        },
        patch: () => {
        },
        pending: () => false,
        watch: () => () => {
        },
        listen: () => () => {
        },
        ask: () => Promise.reject(new Error('no Home Assistant configured')),
        configEntry: () => Promise.resolve(undefined),
        snapshot: () => Promise.resolve(undefined),
    }
}
