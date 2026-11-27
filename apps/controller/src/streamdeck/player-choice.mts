import {requireEntity} from '../actions/catalog.mjs'
import type {IconName} from './icon-set.mjs'

export interface PlayerOption {
    label: string
    entity: string
    icon: IconName
}

/** Which media player the deck's music controls act on; every music key, dial and face reads it as it acts. */
export class PlayerChoice {
    readonly options: readonly PlayerOption[]
    readonly #onChange: () => void
    #index = 0

    constructor(options: readonly PlayerOption[], onChange: () => void) {
        if (options.length === 0) throw new Error('a player choice needs at least one player')
        for (const option of options) requireEntity(option.entity, `${option.label} player`)
        this.options = options
        this.#onChange = onChange
    }

    get current(): PlayerOption {
        return this.options[this.#index] ?? (this.options[0] as PlayerOption)
    }

    get entity(): string {
        return this.current.entity
    }

    /** Every option's entity, so a face can stay subscribed to all of them and switch without waiting. */
    get entities(): readonly string[] {
        return this.options.map((option) => option.entity)
    }

    next(): void {
        this.#index = (this.#index + 1) % this.options.length
        this.#onChange()
    }
}
