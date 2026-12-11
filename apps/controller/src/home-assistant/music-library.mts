import type {HomeAssistantService} from '../types.mjs'

export interface LibraryItem {
    name: string
    uri: string
    mediaType: string
    image?: string
}

// Music Assistant's library actions are integration-wide, so they name its config entry rather than an entity.
export async function favouritePlaylists(ha: HomeAssistantService, limit: number): Promise<LibraryItem[]> {
    const entry = await ha.configEntry('music_assistant')
    if (entry === undefined) throw new Error('Music Assistant is not set up in Home Assistant')
    const answer = await ha.ask('music_assistant', 'get_library', {
        config_entry_id: entry,
        media_type: 'playlist',
        favorite: true,
        order_by: 'sort_name',
        limit,
    })
    return libraryItems(answer)
}

function libraryItems(answer: unknown): LibraryItem[] {
    if (typeof answer !== 'object' || answer === null) throw new Error('Music Assistant sent no library')
    const items = (answer as {items?: unknown}).items
    if (!Array.isArray(items)) throw new Error('Music Assistant sent no library items')
    return items.flatMap((item: unknown) => {
        if (typeof item !== 'object' || item === null) return []
        const {name, uri, media_type: mediaType, image} = item as Record<string, unknown>
        if (typeof name !== 'string' || typeof uri !== 'string' || typeof mediaType !== 'string') return []
        return [{name, uri, mediaType, ...(typeof image === 'string' && /^https?:\/\//.test(image) ? {image} : {})}]
    })
}
