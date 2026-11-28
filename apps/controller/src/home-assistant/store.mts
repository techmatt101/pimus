import type {HomeAssistantEntity} from '../types.mjs'

interface Watcher {
    ids: ReadonlySet<string>
    listener: () => void
}

export class EntityStore {
    readonly #entities = new Map<string, HomeAssistantEntity>()
    readonly #watchers = new Set<Watcher>()

    get(entityId: string): HomeAssistantEntity | undefined {
        return this.#entities.get(entityId)
    }

    watched(): ReadonlySet<string> {
        const ids = new Set<string>()
        for (const watcher of this.#watchers) for (const id of watcher.ids) ids.add(id)
        return ids
    }

    watch(entityIds: readonly string[], listener: () => void): () => void {
        const watcher: Watcher = {ids: new Set(entityIds), listener}
        this.#watchers.add(watcher)
        return () => {
            this.#watchers.delete(watcher)
        }
    }

    differs(entity: HomeAssistantEntity): boolean {
        const previous = this.#entities.get(entity.entity_id)
        return !previous || !sameEntity(previous, entity)
    }

    // Home Assistant re-reports unchanged attributes freely, so an identical report is dropped.
    set(entity: HomeAssistantEntity): boolean {
        if (!this.differs(entity)) return false
        this.#entities.set(entity.entity_id, entity)
        this.#notify(entity.entity_id)
        return true
    }

    refresh(entityId: string): void {
        this.#notify(entityId)
    }

    replace(entities: readonly HomeAssistantEntity[]): void {
        this.#entities.clear()
        const watched = this.watched()
        for (const entity of entities) {
            if (watched.has(entity.entity_id)) this.#entities.set(entity.entity_id, entity)
        }
        this.#notifyAll()
    }

    remove(entityId: string): boolean {
        if (!this.#entities.delete(entityId)) return false
        this.#notify(entityId)
        return true
    }

    clear(): void {
        if (this.#entities.size === 0) return
        this.#entities.clear()
        this.#notifyAll()
    }

    #notify(entityId: string): void {
        // Copied so a listener may unsubscribe mid-notification.
        for (const watcher of [...this.#watchers]) if (watcher.ids.has(entityId)) watcher.listener()
    }

    #notifyAll(): void {
        for (const watcher of [...this.#watchers]) watcher.listener()
    }
}

function sameEntity(left: HomeAssistantEntity, right: HomeAssistantEntity): boolean {
    return left.state === right.state
        && JSON.stringify(left.attributes) === JSON.stringify(right.attributes)
}
