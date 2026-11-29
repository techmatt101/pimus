// The playground reads a real house, and a key pressed in a browser to see what
// its face does should not have to move a desk or start a radiator to find out.
// This sits between the deck and the real Home Assistant client: everything the
// keys read passes straight through, and everything they send is logged and,
// while dry run is on, goes no further.

import type {PlaygroundBus} from './bus.mjs'

import type {HomeAssistantEntity, HomeAssistantService} from '../../../apps/controller/src/types.mjs'

interface Override {
    shown: HomeAssistantEntity
    /** The house's own report when the override was made; a newer one ends it. */
    over: HomeAssistantEntity | undefined
}

interface Watcher {
    ids: ReadonlySet<string>
    listener: () => void
}

export class GuardedHomeAssistant implements HomeAssistantService {
    private readonly overrides = new Map<string, Override>()
    private readonly watchers = new Set<Watcher>()

    constructor(
        private readonly house: HomeAssistantService,
        private readonly bus: PlaygroundBus,
        public dryRun: boolean,
    ) {
    }

    get connected(): boolean {
        return this.house.connected
    }

    entity(entityId: string): HomeAssistantEntity | undefined {
        const reported = this.house.entity(entityId)
        const override = this.overrides.get(entityId)
        if (!override) return reported
        if (override.over === reported) return override.shown
        this.overrides.delete(entityId)
        return reported
    }

    pending(entityId: string): boolean {
        return !this.overrides.has(entityId) && this.house.pending(entityId)
    }

    /**
     * Draws an entity in a state the house is not in, until the house next
     * reports it. Kept here rather than in the client's cache, where it would be
     * taken for a prediction and rolled back.
     */
    show(entityId: string, state: string, attributes: Record<string, unknown>): void {
        const reported = this.house.entity(entityId)
        this.overrides.set(entityId, {
            shown: {entity_id: entityId, state, attributes: {...reported?.attributes, ...attributes}},
            over: reported,
        })
        for (const watcher of [...this.watchers]) if (watcher.ids.has(entityId)) watcher.listener()
    }

    call(domain: string, service: string, entityId: string, data?: Record<string, unknown>): void {
        this.report(`${domain}.${service} ${entityId}`, data)
        if (!this.dryRun) this.house.call(domain, service, entityId, data)
    }

    intent(name: string, data: Record<string, unknown>, deviceEntity: string): void {
        this.report(`intent ${name} as ${deviceEntity}`, data)
        if (!this.dryRun) this.house.intent(name, data, deviceEntity)
    }

    patch(entityId: string, state: string, attributes: Record<string, unknown>): void {
        this.house.patch(entityId, state, attributes)
    }

    watch(entityIds: readonly string[], listener: () => void): () => void {
        const watcher: Watcher = {ids: new Set(entityIds), listener}
        this.watchers.add(watcher)
        const unwatch = this.house.watch(entityIds, listener)
        return () => {
            this.watchers.delete(watcher)
            unwatch()
        }
    }

    listen(eventType: string, listener: (data: Record<string, unknown>) => void): () => void {
        return this.house.listen(eventType, listener)
    }

    ask(domain: string, service: string, data: Record<string, unknown>): Promise<unknown> {
        return this.house.ask(domain, service, data)
    }

    configEntry(domain: string): Promise<string | undefined> {
        return this.house.configEntry(domain)
    }

    snapshot(cameraEntity: string): Promise<Uint8Array | undefined> {
        return this.house.snapshot(cameraEntity)
    }

    private report(what: string, data: Record<string, unknown> | undefined): void {
        const sent = this.dryRun ? `dry run, not sent: ${what}` : what
        this.bus.log('home-assistant', 'out', sent, data && Object.keys(data).length ? JSON.stringify(data) : undefined)
    }
}
